// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/jupyter/JupyterTab.tsx
//
// JupyterTab as a workspace home: notebooks are first-class artifacts
// (rows in `notebooks`), the home is a grid over that table, and each
// item opens the embedded JupyterHub iframe pointed at that notebook's
// path.
//
//   home  ──click card──▶  embed(notebook.path)
//                          back button ──▶  home
//
// Role gating mirrors the platform RBAC:
//   owner / admin / editor → home + spawn JupyterLab
//   viewer / guest         → read-only stub for now (real viewer ships
//                            once the read-only nbviewer route lands)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Settings,
} from 'lucide-react';
import { useOrganization, useUser } from '@clerk/nextjs';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { canSpawnJupyterKernel } from '@/lib/ml/jupyter/buildIframeUrl';
import type { Notebook } from '@/lib/notebooks/types';
import JupyterHomeView from './JupyterHomeView';
import JupyterEmbed from './JupyterEmbed';
import ServerStatus from './ServerStatus';
import SidePanel from './side-panel/SidePanel';
import { RAIL_PANELS, type RailPanelId } from './side-panel/panels';
import { useNotebookServerLifecycle } from './useNotebookServerLifecycle';
import { renderIconByName } from '../modelmanager/objecttype/IconColorPicker';
import BranchesView from './branches/BranchesView';
import PullRequestsView from './PullRequestsView';
import BranchSelector from './branches/BranchSelector';
import styles from './jupyter.module.css';

const GitBranchIcon = ({ size }: { size?: number }) => renderIconByName('git-branch', size);
const GitPullIcon = ({ size }: { size?: number }) => renderIconByName('git-pull', size);


// ─────────────────────────────────────────────────────────────────
// Role normalisation
// ─────────────────────────────────────────────────────────────────

type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest';

function normaliseRole(raw: string | null | undefined): WorkspaceRole {
  const stripped = (raw ?? '').replace(/^org:/, '').toLowerCase();
  if (
    stripped === 'owner' ||
    stripped === 'admin' ||
    stripped === 'editor' ||
    stripped === 'viewer' ||
    stripped === 'guest'
  ) {
    return stripped;
  }
  // Clerk default org roles: admin | basic_member. Map basic_member →
  // editor since most platform roles default to editor-tier capability.
  return stripped === 'admin' ? 'admin' : 'editor';
}


// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

interface JupyterTabProps {
  deepState?: Record<string, unknown>;
}

export default function JupyterTab({ deepState }: JupyterTabProps) {
  const { user, isLoaded: userLoaded } = useUser();
  const { organization, membership, isLoaded: orgLoaded } = useOrganization();

  const role = useMemo(
    () => normaliseRole(membership?.role),
    [membership?.role],
  );
  const canSpawn = canSpawnJupyterKernel(role);

  const hubUrl = process.env.NEXT_PUBLIC_JUPYTER_HOST?.trim()
    ? `https://${process.env.NEXT_PUBLIC_JUPYTER_HOST.trim()}`
    : '';

  const [selected, setSelected] = useState<Notebook | null>(null);
  /** Set alongside `selected` when the caller pre-baked a seeded
   *  .ipynb (canvas "Analyze in Jupyter" path). When present, the
   *  iframe lands on /lab/tree/<defaultTabPath> instead of the file-
   *  browser root, so the user sees the seeded cell immediately. */
  const [defaultTabPath, setDefaultTabPath] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<RailPanelId | null>(null);
  const [branchesOpen, setBranchesOpen] = useState(false);
  const [pullRequestsOpen, setPullRequestsOpen] = useState(false);

  // ── Deep navigation: open a specific notebook on mount ──
  // Called from "Analyze in Jupyter" on a deployed dataset output
  // (lands here right after POST /api/notebooks created the notebook
  // and the canvas navigateTo'd). We fetch the full Notebook object
  // by id and select it. A ref sentinel prevents re-firing if the
  // user clicks the rail's Jupyter icon while still on the same
  // deep-linked notebook.
  const consumedDeepNotebookId = useRef<string | null>(null);
  useEffect(() => {
    const ds = deepState as { notebookId?: string; defaultTabPath?: string | null } | undefined;
    const targetId = typeof ds?.notebookId === 'string' ? ds.notebookId : null;
    const targetTab = typeof ds?.defaultTabPath === 'string' && ds.defaultTabPath
      ? ds.defaultTabPath
      : null;
    if (!targetId) return;
    if (consumedDeepNotebookId.current === targetId) return;
    consumedDeepNotebookId.current = targetId;

    // Silent fail if the notebook was deleted between create + nav
    // (e.g., user double-clicked + the other tab raced ahead). Falls
    // back to the home grid rather than a half-broken embed.
    fetch(`/api/notebooks/${targetId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { notebook?: Notebook } | null) => {
        if (body?.notebook) {
          setSelected(body.notebook);
          setDefaultTabPath(targetTab);
        }
      })
      .catch((err) => {
        console.warn('[JupyterTab] deep-link notebook fetch failed', err);
      });
  }, [deepState]);

  // Real lifecycle: GET /api/notebooks/:id/server with adaptive
  // polling + visibility-based check. Drives the iframe overlay +
  // the status pill in the topNav. The hook handles the empty case
  // (selected==null) by entering 'checking' until a real id arrives.
  const lifecycle = useNotebookServerLifecycle(selected?.id ?? null);

  // When the user leaves the embed (back to home) we collapse any open
  // side-panel — otherwise re-entering a different notebook would
  // briefly flash the previous panel state, which feels janky.
  const closePanel = useCallback(() => setActivePanel(null), []);
  const togglePanel = useCallback(
    (id: RailPanelId) =>
      setActivePanel((current) => (current === id ? null : id)),
    [],
  );

  const handleOpen = useCallback((notebook: Notebook) => {
    setSelected(notebook);
    // Manual open from the home grid never carries a default tab —
    // only the deep-link path sets one. Clear stale state in case the
    // user opened a seeded notebook before, went back, and is now
    // opening a different (un-seeded) one from the grid.
    setDefaultTabPath(null);
    // Fire-and-forget: stamp last_opened_at server-side.
    fetch(`/api/notebooks/${notebook.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastOpenedAt: 'now' }),
    }).catch(() => { /* non-fatal: open already happened */ });
  }, []);

  const handleBack = useCallback(() => {
    setSelected(null);
    setDefaultTabPath(null);
    closePanel();
    setBranchesOpen(false);
    setPullRequestsOpen(false);
  }, [closePanel]);

  // ── Loading: Clerk hydration ──
  if (!userLoaded || !orgLoaded) {
    return (
      <Shell>
        <Loading message="Loading workspace…" />
      </Shell>
    );
  }

  // ── No active org → nothing meaningful to show ──
  if (!organization || !user) {
    return (
      <Shell>
        <Empty
          title="No active workspace"
          desc="Select a workspace to access Jupyter."
        />
      </Shell>
    );
  }

  // ── Read-only roles: stub for now ──
  if (!canSpawn) {
    return (
      <Shell>
        <ReadOnlyStub role={role} />
      </Shell>
    );
  }

  // ── Hub not configured ──
  if (!hubUrl) {
    return (
      <Shell>
        <ErrorPanel message="Jupyter is not configured for this deployment." />
      </Shell>
    );
  }

  // ── Embed mode: a notebook is selected ──
  if (selected) {
    return (
      <Shell
        breadcrumb={
          <>
            <button
              type="button"
              className={styles.backButton}
              onClick={handleBack}
              aria-label="Back to notebooks"
            >
              <ChevronLeft size={14} />
              <span>Notebooks</span>
            </button>
            <span className={styles.breadcrumbSep}>/</span>
            <span className={styles.breadcrumbCurrent} title={selected.name}>{selected.name}</span>
            <BranchSelector notebookId={selected.id} />
          </>
        }
        actions={
          <ServerStatus
            status={lifecycle.status}
            errorMessage={lifecycle.error}
            onPause={lifecycle.pause}
            onResume={lifecycle.resume}
            onRestart={lifecycle.restart}
            onRetry={lifecycle.refresh}
          />
        }
      >
        <div className={styles.embedBody}>
          {branchesOpen ? (
            <BranchesView notebookId={selected.id} onBack={() => setBranchesOpen(false)} />
          ) : pullRequestsOpen ? (
            <PullRequestsView notebookId={selected.id} onBack={() => setPullRequestsOpen(false)} />
          ) : (
            <>
              <EmbedLeftRail
                activePanel={activePanel}
                onTogglePanel={togglePanel}
                onOpenBranches={() => setBranchesOpen(true)}
                onOpenPullRequests={() => setPullRequestsOpen(true)}
              />
              <SidePanel
                activePanel={activePanel}
                notebookId={selected.id}
                onClose={closePanel}
              />
              <div className={styles.embedFrame}>
                <div className={styles.embedFrameInner}>
                  <JupyterEmbed
                    hubUrl={hubUrl}
                    serverName={selected.id}
                    embedKey={selected.id}
                    defaultTabPath={defaultTabPath}
                    lifecycleStatus={lifecycle.status}
                    lifecycleError={lifecycle.error}
                    onResume={lifecycle.resume}
                    onRetry={lifecycle.refresh}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </Shell>
    );
  }

  // ── Home: notebooks grid ──
  return (
    <Shell>
      <JupyterHomeView userId={user.id} onOpen={handleOpen} />
    </Shell>
  );
}


// ─────────────────────────────────────────────────────────────────
// Sub-components — local; small and JupyterTab-specific
// ─────────────────────────────────────────────────────────────────

function Shell({
  children,
  breadcrumb,
  actions,
}: {
  children: React.ReactNode;
  breadcrumb?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className={styles.container}>
      <div className={styles.topNav}>
        <span className={styles.topNavIcon}>
          <img src="/logos/jupyter.svg" alt="" width={20} height={20} />
        </span>
        {breadcrumb ? (
          <div className={styles.breadcrumb}>{breadcrumb}</div>
        ) : (
          <span className={styles.topNavTitle}>Jupyter</span>
        )}
        {actions && <div className={styles.topNavRight}>{actions}</div>}
      </div>
      <div className={styles.body}>{children}</div>

      {/* React Query DevTools — scoped to the Jupyter tab only.
          React Query is only consumed by the ML side-panel hooks
          (useHubBridge / useMLModels / useMLNameAvailability /
          useMLRecentRuns); showing the floating logo on pipelines
          or dashboards would imply queries that don't exist there.
          Co-locating in Shell means the button mounts whenever any
          JupyterTab return path is active and unmounts the moment
          the user switches to another workspace tab. */}
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools
          initialIsOpen={false}
          buttonPosition="bottom-right"
          position="right"
        />
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// Embed chrome — left rail + top-right action slot
//
// The rail iterates the panel registry from side-panel/panels.tsx so
// adding a new tab is a one-line edit there (id + label + icon +
// Body component). The SidePanel itself owns the slide animation and
// the chrome — see side-panel/SidePanel.tsx.
// ─────────────────────────────────────────────────────────────────

function EmbedLeftRail({
  activePanel,
  onTogglePanel,
  onOpenBranches,
  onOpenPullRequests,
}: {
  activePanel: RailPanelId | null;
  onTogglePanel: (id: RailPanelId) => void;
  onOpenBranches: () => void;
  onOpenPullRequests: () => void;
}) {
  return (
    <nav className={styles.leftRail} aria-label="Notebook tools">
      <div className={styles.railGroup}>
        {RAIL_PANELS.map((p) => (
          <RailItem
            key={p.id}
            icon={p.icon}
            label={p.label}
            active={activePanel === p.id}
            onClick={() => onTogglePanel(p.id)}
          />
        ))}
        <RailItem icon={GitBranchIcon} label="Branches" onClick={onOpenBranches} />
        <RailItem icon={GitPullIcon} label="Pull requests" onClick={onOpenPullRequests} />
      </div>
      <div className={styles.railGroupBottom}>
        <RailItem icon={Settings} label="Notebook settings" disabled />
      </div>
    </nav>
  );
}


function RailItem({
  icon: Icon, label, active, onClick, disabled,
}: {
  icon: React.ComponentType<{ size?: number }>;
  label: string;
  active?: boolean;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={active ? styles.railItemActive : styles.railItem}
      title={disabled ? `${label} — coming soon` : label}
      aria-label={label}
      aria-pressed={active ? true : undefined}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={18} />
    </button>
  );
}




function Loading({ message }: { message: string }) {
  return (
    <div className={styles.statePanel}>
      <div className={styles.spinner} />
      <p className={styles.stateMessage}>{message}</p>
    </div>
  );
}


function Empty({ title, desc }: { title: string; desc: string }) {
  return (
    <div className={styles.statePanel}>
      <h3 className={styles.stateTitle}>{title}</h3>
      <p className={styles.stateDesc}>{desc}</p>
    </div>
  );
}


function ErrorPanel({ message }: { message: string }) {
  return (
    <div className={styles.statePanel}>
      <h3 className={styles.stateTitle}>Couldn't reach Jupyter</h3>
      <p className={styles.stateDesc}>{message}</p>
    </div>
  );
}


function ReadOnlyStub({ role }: { role: WorkspaceRole }) {
  return (
    <div className={styles.statePanel}>
      <img src="/logos/jupyter.svg" alt="" width={48} height={48} className={styles.stateIcon} />
      <h3 className={styles.stateTitle}>Read-only access</h3>
      <p className={styles.stateDesc}>
        Your role <code className={styles.roleCode}>{role}</code> doesn't have
        Jupyter execution privileges. Notebooks created by your team will be
        viewable here once the read-only viewer ships.
      </p>
      <p className={styles.stateDescSubtle}>
        Ask a workspace admin to upgrade your role to <code className={styles.roleCode}>editor</code> or
        higher to run notebooks.
      </p>
    </div>
  );
}
