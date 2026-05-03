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

import React, { useCallback, useMemo, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { useOrganization, useUser } from '@clerk/nextjs';
import { canSpawnJupyterKernel } from '@/lib/ml/jupyter/buildIframeUrl';
import type { Notebook } from '@/lib/notebooks/types';
import JupyterHomeView from './JupyterHomeView';
import JupyterEmbed from './JupyterEmbed';
import styles from './jupyter.module.css';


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

export default function JupyterTab({ deepState: _deepState }: JupyterTabProps) {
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

  const handleOpen = useCallback((notebook: Notebook) => {
    setSelected(notebook);
    // Fire-and-forget: stamp last_opened_at server-side.
    fetch(`/api/notebooks/${notebook.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastOpenedAt: 'now' }),
    }).catch(() => { /* non-fatal: open already happened */ });
  }, []);

  const handleBack = useCallback(() => setSelected(null), []);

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
          </>
        }
      >
        <JupyterEmbed
          hubUrl={hubUrl}
          notebookPath={selected.path}
          embedKey={selected.id}
        />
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
}: {
  children: React.ReactNode;
  breadcrumb?: React.ReactNode;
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
      </div>
      <div className={styles.body}>{children}</div>
    </div>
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
