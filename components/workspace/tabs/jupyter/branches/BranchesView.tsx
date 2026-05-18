'use client';

// components/workspace/tabs/jupyter/branches/BranchesView.tsx
//
// Main branch list panel — renders inside the notebook side-panel slot.
// Props mirror RailPanelBodyProps from side-panel/panels.tsx.
//
// Features:
//   - Lists all branches (active by default) for the current notebook
//   - Search/filter by name (client-side for snappy UX)
//   - Active branch highlighted with green badge
//   - Per-row: Checkout button, Archive (trash) with confirmation
//   - "New Branch" → opens CreateBranchModal
//   - All mutations refresh the list on success

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, GitBranch, Plus, Search, Trash2, GitMerge } from 'lucide-react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import CreateBranchModal from './CreateBranchModal';
import styles from './branches.module.css';

interface BranchesViewProps {
  notebookId: string;
  /** Optional — when provided, renders a back chevron in the header
   *  so the panel can sit in a full-overlay slot (JupyterTab usage). */
  onBack?: () => void;
}

export default function BranchesView({ notebookId, onBack }: BranchesViewProps) {
  const [branches, setBranches]           = useState<WorkspaceBranchDTO[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string | null>(null);
  const [loading, setLoading]             = useState(true);
  const [error, setError]                 = useState<string | null>(null);
  const [search, setSearch]               = useState('');
  const [modalOpen, setModalOpen]         = useState(false);
  const [checkingOut, setCheckingOut]     = useState<string | null>(null);
  const [archiving, setArchiving]         = useState<string | null>(null);

  // ── Fetch ────────────────────────────────────────────────────────
  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches?state=active&limit=200`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error(String(body?.message ?? body?.error ?? `HTTP ${res.status}`));
      setBranches(Array.isArray(body?.branches) ? (body.branches as WorkspaceBranchDTO[]) : []);
      setCurrentBranchId((body?.currentBranchId as string | null) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load branches');
    } finally {
      setLoading(false);
    }
  }, [notebookId]);

  useEffect(() => { refresh(); }, [refresh]);

  // ── Client-side search filter ─────────────────────────────────────
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) => b.name.toLowerCase().includes(q));
  }, [branches, search]);

  // ── Checkout ─────────────────────────────────────────────────────
  async function handleCheckout(branchId: string) {
    if (branchId === currentBranchId) return;
    setCheckingOut(branchId);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches/${branchId}/checkout`,
        { method: 'POST' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error(String(body?.message ?? `HTTP ${res.status}`));
      setCurrentBranchId(branchId);
      // Toast — the spec says: "Active branch set — kernel will relaunch on next use"
      if (body?.kernelTokenInvalidated) {
        // Simple browser notification; replace with your toast system
        console.info('[BranchesView] Active branch set — kernel will relaunch on next use');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setCheckingOut(null);
    }
  }

  // ── Archive ──────────────────────────────────────────────────────
  async function handleArchive(branch: WorkspaceBranchDTO) {
    const confirmed = window.confirm(
      `Archive branch "${branch.name}"? It will no longer be available for checkout.`,
    );
    if (!confirmed) return;
    setArchiving(branch.id);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches/${branch.id}`,
        { method: 'DELETE' },
      );
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({} as Record<string, unknown>));
        throw new Error(String(body?.message ?? body?.error ?? `HTTP ${res.status}`));
      }
      setBranches((curr) => curr.filter((b) => b.id !== branch.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Archive failed');
    } finally {
      setArchiving(null);
    }
  }

  // ── Render ───────────────────────────────────────────────────────
  return (
    <div className={styles.panel}>
      {/* Header */}
      <div className={styles.panelHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              title="Back"
              aria-label="Back"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'transparent',
                border: 'none',
                color: 'var(--ws-text-secondary)',
                cursor: 'pointer',
                padding: 2,
              }}
            >
              <ChevronLeft size={16} />
            </button>
          )}
          <span className={styles.panelTitle}>Branches</span>
        </div>
        <button
          type="button"
          className={styles.newBranchBtn}
          onClick={() => setModalOpen(true)}
          title="New branch"
        >
          <Plus size={12} /> New
        </button>
      </div>

      {/* Search */}
      <div className={styles.searchWrap}>
        <span className={styles.searchIcon}><Search size={13} /></span>
        <input
          className={styles.searchInput}
          placeholder="Search branches…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* Error banner */}
      {error && (
        <div className={styles.errorBanner}>
          <span>{error}</span>
          <button type="button" className={styles.retryBtn} onClick={() => { setError(null); refresh(); }}>
            Retry
          </button>
        </div>
      )}

      {/* Branch list */}
      <div className={styles.branchList}>
        {loading ? (
          <div className={styles.statePanel}>
            <div className={styles.spinner} />
            <span>Loading branches…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className={styles.statePanel}>
            <GitBranch size={24} style={{ opacity: 0.3 }} />
            <span>{search ? 'No branches match' : 'No branches yet'}</span>
          </div>
        ) : (
          filtered.map((branch) => (
            <BranchRow
              key={branch.id}
              branch={branch}
              isActive={branch.id === currentBranchId}
              isCheckingOut={checkingOut === branch.id}
              isArchiving={archiving === branch.id}
              onCheckout={() => handleCheckout(branch.id)}
              onArchive={() => handleArchive(branch)}
            />
          ))
        )}
      </div>

      {/* Create modal */}
      {modalOpen && (
        <CreateBranchModal
          notebookId={notebookId}
          currentBranchId={currentBranchId}
          branches={branches}
          onClose={() => setModalOpen(false)}
          onCreated={(newBranch) => {
            setBranches((curr) => [...curr, newBranch]);
            setModalOpen(false);
          }}
        />
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// BranchRow — a single row in the branch list
// ─────────────────────────────────────────────────────────────────

interface BranchRowProps {
  branch: WorkspaceBranchDTO;
  isActive: boolean;
  isCheckingOut: boolean;
  isArchiving: boolean;
  onCheckout: () => void;
  onArchive: () => void;
}

function BranchRow({
  branch, isActive, isCheckingOut, isArchiving, onCheckout, onArchive,
}: BranchRowProps) {
  return (
    <div className={styles.branchRow}>
      <span className={styles.branchIcon}>
        <GitBranch size={14} />
      </span>

      <div className={styles.branchInfo}>
        <div className={styles.branchName} title={branch.name}>
          {branch.name}
        </div>
        {branch.description && (
          <div className={styles.branchMeta} title={branch.description}>
            {branch.description}
          </div>
        )}
      </div>

      {/* Badges */}
      {isActive && <span className={styles.activeBadge}>active</span>}
      {branch.isProtected && !isActive && (
        <span className={styles.protectedBadge}>protected</span>
      )}

      {/* Row actions */}
      <div className={styles.rowActions}>
        {/* Checkout — only show when not already active */}
        {!isActive && (
          <button
            type="button"
            className={styles.actionBtn}
            title="Checkout this branch"
            disabled={isCheckingOut}
            onClick={onCheckout}
          >
            {isCheckingOut
              ? <div className={styles.spinner} style={{ width: 12, height: 12 }} />
              : <GitMerge size={13} />}
          </button>
        )}

        {/* Archive — only show on non-protected branches */}
        {!branch.isProtected && (
          <button
            type="button"
            className={`${styles.actionBtn} ${styles.actionBtnDanger}`}
            title="Archive this branch"
            disabled={isArchiving}
            onClick={onArchive}
          >
            {isArchiving
              ? <div className={styles.spinner} style={{ width: 12, height: 12 }} />
              : <Trash2 size={13} />}
          </button>
        )}
      </div>
    </div>
  );
}
