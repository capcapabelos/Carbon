'use client';

// components/workspace/tabs/jupyter/branches/BranchSelector.tsx
//
// Compact branch badge in the JupyterTab notebook header.
// Shows the current branch name and expands to a dropdown on click.
// Selecting a branch → POST checkout → UI updates current branch.
//
// Usage in JupyterTab.tsx (embed breadcrumb area):
//   <BranchSelector notebookId={selected.id} />

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, GitBranch, Lock } from 'lucide-react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import styles from './branches.module.css';

interface BranchSelectorProps {
  notebookId: string;
}

export default function BranchSelector({ notebookId }: BranchSelectorProps) {
  const [branches, setBranches]           = useState<WorkspaceBranchDTO[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string | null>(null);
  const [loading, setLoading]             = useState(true);
  const [open, setOpen]                   = useState(false);
  const [checkingOut, setCheckingOut]     = useState<string | null>(null);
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

  // ── Close dropdown on outside click ──────────────────────────────
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handler);
    return () => window.removeEventListener('mousedown', handler);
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
      if (body?.kernelTokenInvalidated) {
        // Replace with your toast system
        console.info('[BranchSelector] Active branch set — kernel will relaunch on next use');
      }
    } finally {
      setCheckingOut(null);
    }
  }

  // ── Derive display name ───────────────────────────────────────────
  const currentBranch = branches.find((b) => b.id === currentBranchId);
  const displayName   = currentBranch?.name ?? (loading ? '…' : 'main');

  return (
    <div className={styles.selectorWrap} ref={wrapRef}>
      {/* Badge trigger */}
      <button
        type="button"
        className={styles.selectorBadge}
        onClick={() => setOpen((o) => !o)}
        title={`Current branch: ${displayName}`}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <GitBranch size={12} className={styles.selectorBadgeIcon} />
        <span className={styles.selectorBranchName}>{displayName}</span>
        <ChevronDown size={11} className={styles.selectorChevron} />
      </button>

      {/* Dropdown */}
      {open && (
        <div className={styles.selectorDropdown} role="listbox" aria-label="Switch branch">
          <div className={styles.selectorDropdownHeader}>Switch branch</div>
          <div className={styles.selectorDropdownList}>
            {loading ? (
              <div className={styles.selectorLoading}>Loading…</div>
            ) : branches.length === 0 ? (
              <div className={styles.selectorLoading}>No branches</div>
            ) : (
              branches.map((branch) => {
                const isActive  = branch.id === currentBranchId;
                const isLoading = checkingOut === branch.id;
                return (
                  <button
                    key={branch.id}
                    role="option"
                    aria-selected={isActive}
                    type="button"
                    className={`${styles.selectorDropdownItem} ${isActive ? styles.selectorDropdownItemActive : ''}`}
                    onClick={() => handleCheckout(branch.id)}
                    disabled={isActive || isLoading}
                  >
                    {isActive ? (
                      <Check size={12} className={styles.selectorDropdownCheck} />
                    ) : (
                      <span className={styles.selectorDropdownSpacer} />
                    )}
                    <span className={styles.selectorDropdownName} title={branch.name}>
                      {branch.name}
                    </span>
                    {branch.isProtected && (
                      <Lock size={10} color="#64748b" aria-label="Protected branch" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
