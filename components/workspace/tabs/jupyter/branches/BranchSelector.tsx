'use client';

// components/workspace/tabs/jupyter/branches/BranchSelector.tsx
//
// Branch switcher in the JupyterTab notebook header (top-bar right, left
// of the pause/activate status). Foundry/Microsoft-style: a labelled
// "Branch" trigger that opens a Filter + Create + list popover.
//
// Usage in JupyterTab.tsx (top-bar actions slot):
//   <BranchSelector notebookId={selected.id} />

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Lock, Search } from 'lucide-react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import CreateBranchModal from './CreateBranchModal';
import styles from './branches.module.css';

interface BranchSelectorProps {
  notebookId: string;
}

export default function BranchSelector({ notebookId }: BranchSelectorProps) {
  const [branches, setBranches]               = useState<WorkspaceBranchDTO[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string | null>(null);
  const [loading, setLoading]                 = useState(true);
  const [open, setOpen]                       = useState(false);
  const [filter, setFilter]                   = useState('');
  const [checkingOut, setCheckingOut]         = useState<string | null>(null);
  const [showCreate, setShowCreate]           = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // ── Fetch branch list ─────────────────────────────────────────────
  const fetchBranches = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches?state=active&limit=100`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) return;
      setBranches(Array.isArray(body?.branches) ? (body.branches as WorkspaceBranchDTO[]) : []);
      setCurrentBranchId((body?.currentBranchId as string | null) ?? null);
    } finally {
      setLoading(false);
    }
  }, [notebookId]);

  useEffect(() => { fetchBranches(); }, [fetchBranches]);

  // ── Close on outside click / Escape ──────────────────────────────
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // ── Checkout ─────────────────────────────────────────────────────
  async function handleCheckout(branchId: string) {
    if (branchId === currentBranchId || checkingOut) return;
    setCheckingOut(branchId);
    setOpen(false);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches/${branchId}/checkout`,
        { method: 'POST' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) {
        console.warn('[BranchSelector] checkout failed:', body?.message);
        return;
      }
      setCurrentBranchId(branchId);
    } finally {
      setCheckingOut(null);
    }
  }

  function handleCreated(newBranch: WorkspaceBranchDTO) {
    setShowCreate(false);
    setBranches((prev) => [newBranch, ...prev.filter((b) => b.id !== newBranch.id)]);
    fetchBranches();
  }

  // ── Derived ───────────────────────────────────────────────────────
  const currentBranch = branches.find((b) => b.id === currentBranchId);
  const displayName   = currentBranch?.name ?? (loading ? '…' : 'main');
  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? branches.filter((b) => b.name.toLowerCase().includes(q)) : branches;
  }, [branches, filter]);

  return (
    <div className={styles.selectorWrap} ref={wrapRef}>
      <button
        type="button"
        className={`${styles.selectorTrigger} ${open ? styles.selectorTriggerOpen : ''}`}
        onClick={() => setOpen((o) => !o)}
        title={`Current branch: ${displayName}`}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <span className={styles.selectorChip}>
          <span className={styles.selectorChipIcon}>{renderIconByName('git-branch', 12)}</span>
          Branch
        </span>
        <span className={styles.selectorTriggerName}>{displayName}</span>
        <ChevronDown size={14} className={styles.selectorChevron} />
      </button>

      {open && (
        <div className={styles.selectorMenu} role="listbox" aria-label="Switch branch">
          <div className={styles.selectorFilterWrap}>
            <Search size={13} className={styles.selectorFilterIcon} />
            <input
              className={styles.selectorFilterInput}
              placeholder="Filter…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              autoFocus
            />
          </div>

          <button
            type="button"
            className={styles.selectorCreate}
            onClick={() => { setOpen(false); setShowCreate(true); }}
          >
            <span className={styles.selectorCreateIcon}>{renderIconByName('add', 14)}</span>
            Create new branch
          </button>

          <div className={styles.selectorList}>
            {loading ? (
              <div className={styles.selectorEmpty}>Loading…</div>
            ) : filtered.length === 0 ? (
              <div className={styles.selectorEmpty}>{filter ? 'No matches' : 'No branches'}</div>
            ) : (
              filtered.map((branch) => {
                const isActive  = branch.id === currentBranchId;
                const isLoading = checkingOut === branch.id;
                return (
                  <button
                    key={branch.id}
                    role="option"
                    aria-selected={isActive}
                    type="button"
                    className={`${styles.selectorItem} ${isActive ? styles.selectorItemActive : ''}`}
                    onClick={() => handleCheckout(branch.id)}
                    disabled={isActive || isLoading}
                  >
                    <span className={styles.selectorItemIcon}>{renderIconByName('git-branch', 12)}</span>
                    <span className={styles.selectorItemName} title={branch.name}>
                      {branch.name}
                    </span>
                    {branch.isProtected && (
                      <Lock size={11} className={styles.selectorItemLock} aria-label="Protected branch" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}

      {showCreate && (
        <CreateBranchModal
          notebookId={notebookId}
          currentBranchId={currentBranchId}
          branches={branches}
          onClose={() => setShowCreate(false)}
          onCreated={handleCreated}
        />
      )}
    </div>
  );
}
