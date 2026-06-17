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
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import InlineRename from '@/components/workspace/shared/InlineRename';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import FavoriteStar from '@/components/workspace/shared/FavoriteStar';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';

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
  const { navigateTo } = useWorkspace();

  // Breadcrumb deep-link → open Project & Files at the notebook's project
  // (root) or a specific ancestor folder. FilesTab consumes this deepState.
  const openInFiles = useCallback((projectId: string, folderId?: string | null) => {
    navigateTo({
      id: 'files',
      type: 'files',
      label: 'Files',
      deepState: folderId ? { projectId, folderId } : { projectId },
    });
  }, [navigateTo]);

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
  /** One-shot: File ▸ New notebook returns to the home grid and asks it
   *  to pop the create dialog on arrival. Cleared once the home consumes it. */
  const [homeCreateIntent, setHomeCreateIntent] = useState(false);
  /** +New deepState seed — destination project/folder the create dialog
   *  should pre-populate. null = no seed (manual / File ▸ New). */
  const [createSeed, setCreateSeed] = useState<
    { projectId: string; folderId: string | null; folderName: string | null } | null
  >(null);
  /** File ▸ Rename — inline edit of the open notebook's name in the breadcrumb. */
  const [renaming, setRenaming] = useState(false);
  /** File ▸ Move — relocate the open notebook in Project & Files. */
  const [moving, setMoving] = useState(false);
  /** File ▸ Share — resource details panel for the open notebook. */
  const [sharing, setSharing] = useState(false);
  // Favourite (pinned) — shared by the top-bar star + File ▸ Favorite item.
  const fav = useArtifactFavorite(selected?.fileId);
  // Reversible trash — File ▸ Move to trash / Restore from trash.
  const trash = useArtifactTrash(selected?.fileId);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);

  const handleRename = useCallback(async (next: string) => {
    if (!selected) return;
    const res = await fetch(`/api/notebooks/${selected.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: next }),
    });
    const body = await res.json().catch(() => ({} as any));
    if (!res.ok) throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
    setSelected((curr) => (curr ? { ...curr, ...(body.notebook ?? { name: next }) } : curr));
  }, [selected]);

  // Leave rename mode whenever the open notebook changes (back to home or
  // opening a different one) so the input never bleeds across notebooks.
  useEffect(() => { setRenaming(false); setMoving(false); setSharing(false); setConfirmAction(null); }, [selected?.id]);

  // ── Deep navigation: open a specific notebook on mount ──
  // Called from "Analyze in Jupyter" on a deployed dataset output
  // (lands here right after POST /api/notebooks created the notebook
  // and the canvas navigateTo'd). We fetch the full Notebook object
  // by id and select it. A ref sentinel prevents re-firing if the
  // user clicks the rail's Jupyter icon while still on the same
  // deep-linked notebook.
  const consumedDeepNotebookId = useRef<string | null>(null);

  // ── +New auto-create: pop the create dialog seeded at the destination ──
  // The uniform `create` deepState contract emitted by ProjectDetailView's
  // +New action. A one-shot ref keeps it from re-popping on re-render,
  // back-forward, or restore. Independent of the notebookId deep-link above.
  const consumedDeepCreate = useRef(false);
  useEffect(() => {
    const ds = deepState as {
      create?: string;
      locationProjectId?: string;
      locationFolderId?: string | null;
      locationFolderName?: string | null;
    } | undefined;
    if (ds?.create !== 'notebook') return;
    if (consumedDeepCreate.current) return;
    if (typeof ds.locationProjectId !== 'string') return;
    consumedDeepCreate.current = true;
    setCreateSeed({
      projectId: ds.locationProjectId,
      folderId: typeof ds.locationFolderId === 'string' ? ds.locationFolderId : null,
      folderName: typeof ds.locationFolderName === 'string' ? ds.locationFolderName : null,
    });
    setSelected(null);
    setHomeCreateIntent(true);
  }, [deepState]);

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
      <>
      <Shell
        onBack={handleBack}
        breadcrumb={
          <ArtifactBreadcrumb
            fileId={selected.fileId}
            name={selected.name}
            fallbackRoot="Notebooks"
            onOpenInFiles={openInFiles}
            onRootClick={handleBack}
            renameNode={renaming ? (
              <InlineRename
                value={selected.name}
                onSubmit={handleRename}
                onClose={() => setRenaming(false)}
                checkAvailability={(n) => checkArtifactNameAvailable(selected.fileId, n)}
              />
            ) : undefined}
            trailing={<FavoriteStar pinned={fav.pinned} onToggle={fav.toggle} />}
          />
        }
        menuBar={
          <AppMenuBar
            resourceNoun="notebook"
            pathLabel={`Notebooks / ${selected.name}`}
            fileId={selected.fileId}
            onNew={() => { handleBack(); setHomeCreateIntent(true); }}
            onOpen={handleBack}
            onRename={() => setRenaming(true)}
            onMove={() => setMoving(true)}
            onShare={() => setSharing(true)}
            favorite={fav.pinned}
            onToggleFavorite={fav.toggle}
            trashed={trash.trashed}
            onTrash={() => setConfirmAction('trash')}
            onRestore={() => setConfirmAction('restore')}
            leadingDivider
          />
        }
        actions={
          <>
            <BranchSelector notebookId={selected.id} />
            <ServerStatus
              status={lifecycle.status}
              errorMessage={lifecycle.error}
              onPause={lifecycle.pause}
              onResume={lifecycle.resume}
              onRestart={lifecycle.restart}
              onRetry={lifecycle.refresh}
            />
          </>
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
      {moving && (
        <MoveArtifactModal
          userId={user.id}
          fileId={selected.fileId}
          name={selected.name}
          fileType="notebook"
          onClose={() => setMoving(false)}
        />
      )}
      {sharing && (
        <ShareResourceModal
          fileId={selected.fileId}
          name={selected.name}
          fileType="notebook"
          onClose={() => setSharing(false)}
        />
      )}
      {confirmAction === 'trash' && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{selected.name}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => { await trash.trash(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title={<>Do you want to restore <strong>{selected.name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      </>
    );
  }

  // ── Home: notebooks grid ──
  return (
    <Shell>
      <JupyterHomeView
        userId={user.id}
        onOpen={handleOpen}
        autoCreate={homeCreateIntent}
        initialLocation={createSeed ?? undefined}
        onAutoCreateConsumed={() => setHomeCreateIntent(false)}
        onCreateDialogClosed={() => setCreateSeed(null)}
      />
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
  menuBar,
  onBack,
}: {
  children: React.ReactNode;
  breadcrumb?: React.ReactNode;
  actions?: React.ReactNode;
  /** File/Help menu strip — rendered inline right after the breadcrumb path
   *  (mirrors the saved-Map top bar). */
  menuBar?: React.ReactNode;
  /** Icon-block back affordance — set in embed mode to return to the
   *  notebooks home (the breadcrumb root then deep-links to the project). */
  onBack?: () => void;
}) {
  return (
    <div className={styles.container}>
      <AppTopBar
        iconNode={<img src="/logos/jupyter.svg" alt="" width={28} height={28} />}
        iconColor="#F37726"
        iconBg="#F3772614"
        onIconClick={onBack}
        title={breadcrumb ? undefined : 'Jupyter'}
        content={
          breadcrumb
            ? (
              <>
                {breadcrumb}
                {menuBar}
                <div style={{ flex: 1 }} />
                {actions}
              </>
            )
            : undefined
        }
      />
      <div className={styles.body}>{children}</div>

      {/* React Query DevTools — scoped to the Jupyter tab only.
          React Query is consumed by side-panel hooks like useHubBridge;
          showing the floating logo on pipelines or dashboards would
          imply queries that don't exist there. Co-locating in Shell
          means the button mounts whenever any JupyterTab return path
          is active and unmounts the moment the user switches to
          another workspace tab. */}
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
