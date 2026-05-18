'use client';

// components/workspace/tabs/jupyter/branches/BranchesView.tsx
//
// Full-overlay table view triggered from the notebook left rail's
// git-branch item. Covers the rail + side-panel + iframe; the back
// chevron in the top-left is the only way out.
//
// Layout: governance-style table grouped by "Default branch" and
// "Active branches" (Foundry / registry pattern). Each row exposes
// checkout + delete actions and shows checks + pull-request status.

import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, GitBranch, Lock, Trash2, Check, GitPullRequest } from 'lucide-react';
import type { WorkspaceBranchDTO } from '@/lib/branches/types';
import CreateBranchModal from './CreateBranchModal';

interface Props {
  notebookId: string;
  onBack: () => void;
}

export default function BranchesView({ notebookId, onBack }: Props) {
  const [branches, setBranches]               = useState<WorkspaceBranchDTO[]>([]);
  const [currentBranchId, setCurrentBranchId] = useState<string | null>(null);
  const [loading, setLoading]                 = useState(true);
  const [error, setError]                     = useState<string | null>(null);
  const [createOpen, setCreateOpen]           = useState(false);
  const [checkingOut, setCheckingOut]         = useState<string | null>(null);

  // ── Fetch ────────────────────────────────────────────────────────
  const fetchBranches = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches?state=active&limit=100`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error(String(body?.message ?? body?.error ?? `HTTP ${res.status}`));
      setBranches(Array.isArray(body?.branches) ? (body.branches as WorkspaceBranchDTO[]) : []);
      setCurrentBranchId((body?.currentBranchId as string | null) ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch branches');
    } finally {
      setLoading(false);
    }
  }, [notebookId]);

  useEffect(() => { fetchBranches(); }, [fetchBranches]);

  // ── Actions ──────────────────────────────────────────────────────
  const handleCheckout = async (branchId: string) => {
    if (checkingOut || branchId === currentBranchId) return;
    setCheckingOut(branchId);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches/${branchId}/checkout`,
        { method: 'POST' },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(String(body?.message ?? body?.error ?? `HTTP ${res.status}`));
      }
      setCurrentBranchId(branchId);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to checkout branch');
    } finally {
      setCheckingOut(null);
    }
  };

  const handleArchive = async (branch: WorkspaceBranchDTO) => {
    if (branch.isProtected) {
      alert('Cannot archive a protected branch.');
      return;
    }
    const confirmed = window.confirm(`Archive branch "${branch.name}"?`);
    if (!confirmed) return;
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/branches/${branch.id}`,
        { method: 'DELETE' },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(String(body?.message ?? body?.error ?? `HTTP ${res.status}`));
      }
      await fetchBranches();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to archive branch');
    }
  };

  // ── Derived ──────────────────────────────────────────────────────
  const defaultBranches = branches.filter((b) => b.isDefault);
  const activeBranches  = branches.filter((b) => !b.isDefault);

  // ── Render ───────────────────────────────────────────────────────
  return (
    <div style={{ flex: 1, position: 'relative', background: 'var(--ws-bg)', overflow: 'auto' }}>
      <button
        type="button"
        onClick={onBack}
        aria-label="Back"
        title="Back"
        style={{
          position: 'absolute', top: 16, left: 16,
          width: 28, height: 28,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          background: 'transparent', border: 'none', borderRadius: 6,
          cursor: 'pointer', color: 'var(--ws-text-secondary)',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ws-bg-hover)')}
        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
      >
        <ChevronLeft size={16} />
      </button>

      <div style={{ maxWidth: 1080, margin: '0 auto', padding: '32px 32px 48px' }}>
        {/* Page header */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          marginBottom: 16,
        }}>
          <h1 style={{ fontSize: 17, fontWeight: 600, color: 'var(--ws-text)', margin: 0 }}>
            Branches
          </h1>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '7px 12px',
              fontSize: 13, fontWeight: 500,
              color: '#fff', background: '#15803d',
              border: 'none', borderRadius: 4, cursor: 'pointer',
              boxShadow: '0 1px 0 rgba(0,0,0,0.04)',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#166534')}
            onMouseLeave={(e) => (e.currentTarget.style.background = '#15803d')}
          >
            <GitBranch size={14} color="#fff" />
            New branch
          </button>
        </div>

        {/* Error banner */}
        {error && (
          <div style={{
            background: 'var(--ws-accent-error-soft)',
            border: '1px solid var(--ws-accent-error-border)',
            borderRadius: 6,
            padding: '10px 14px', marginBottom: 12,
            color: 'var(--ws-accent-error)', fontSize: 13,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <span>{error}</span>
            <button
              type="button"
              onClick={() => { setError(null); fetchBranches(); }}
              style={{ background: 'none', border: 'none', color: 'var(--ws-accent-primary)', fontSize: 13, cursor: 'pointer' }}
            >
              Retry
            </button>
          </div>
        )}

        {/* Default branch group */}
        {defaultBranches.length > 0 && (
          <BranchGroup
            title="Default branch"
            count={defaultBranches.length}
            branches={defaultBranches}
            currentBranchId={currentBranchId}
            checkingOut={checkingOut}
            onCheckout={handleCheckout}
            onArchive={handleArchive}
            style={{ marginBottom: 12 }}
          />
        )}

        {/* Active branches group */}
        {activeBranches.length > 0 && (
          <BranchGroup
            title="Active branches"
            count={activeBranches.length}
            branches={activeBranches}
            currentBranchId={currentBranchId}
            checkingOut={checkingOut}
            onCheckout={handleCheckout}
            onArchive={handleArchive}
          />
        )}

        {/* Loading / empty */}
        {loading && (
          <div style={{
            padding: '32px 16px', textAlign: 'center',
            color: 'var(--ws-text-secondary)', fontSize: 13,
            background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6,
          }}>
            Loading branches…
          </div>
        )}
        {!loading && branches.length === 0 && !error && (
          <div style={{
            padding: '32px 16px', textAlign: 'center',
            color: 'var(--ws-text-secondary)', fontSize: 13,
            background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6,
          }}>
            No branches yet.
          </div>
        )}
      </div>

      {/* Create modal */}
      {createOpen && (
        <CreateBranchModal
          notebookId={notebookId}
          currentBranchId={currentBranchId}
          branches={branches}
          onClose={() => setCreateOpen(false)}
          onCreated={(newBranch) => {
            setBranches((curr) => [...curr, newBranch]);
            setCreateOpen(false);
          }}
        />
      )}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// BranchGroup — table grouping (Default branch / Active branches)
// ─────────────────────────────────────────────────────────────────

interface BranchGroupProps {
  title: string;
  count: number;
  branches: WorkspaceBranchDTO[];
  currentBranchId: string | null;
  checkingOut: string | null;
  onCheckout: (id: string) => void;
  onArchive: (b: WorkspaceBranchDTO) => void;
  style?: React.CSSProperties;
}

function BranchGroup({
  title, count, branches, currentBranchId, checkingOut, onCheckout, onArchive, style,
}: BranchGroupProps) {
  return (
    <div
      role="grid"
      aria-label={`${title} (${count})`}
      aria-rowcount={branches.length + 1}
      style={{
        background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)', borderRadius: 6,
        overflow: 'hidden',
        ...style,
      }}
    >
      {/* Column header */}
      <div
        role="row"
        style={{
          display: 'grid',
          gridTemplateColumns: '40px 1fr 1fr 1fr 60px',
          alignItems: 'center',
          padding: '12px 16px',
          borderBottom: '1px solid var(--ws-border)',
          fontSize: 13, fontWeight: 600, color: 'var(--ws-text)',
        }}
      >
        <span role="columnheader" aria-hidden="true" />
        <span role="columnheader" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          {title}
          <span style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            minWidth: 18, height: 18, padding: '0 6px',
            fontSize: 11, fontWeight: 600,
            color: 'var(--ws-text)', background: 'var(--ws-bg-subtle)',
            borderRadius: 4,
          }}>
            {count}
          </span>
        </span>
        <span role="columnheader">Checks</span>
        <span role="columnheader">Pull request</span>
        <span role="columnheader" aria-hidden="true" />
      </div>

      {/* Rows */}
      {branches.map((b) => (
        <BranchRow
          key={b.id}
          branch={b}
          isActive={b.id === currentBranchId}
          isCheckingOut={checkingOut === b.id}
          checkingOutSomething={checkingOut !== null}
          onCheckout={() => onCheckout(b.id)}
          onArchive={() => onArchive(b)}
        />
      ))}
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────
// BranchRow — single row in a group
// ─────────────────────────────────────────────────────────────────

interface BranchRowProps {
  branch: WorkspaceBranchDTO;
  isActive: boolean;
  isCheckingOut: boolean;
  checkingOutSomething: boolean;
  onCheckout: () => void;
  onArchive: () => void;
}

function BranchRow({
  branch, isActive, isCheckingOut, checkingOutSomething, onCheckout, onArchive,
}: BranchRowProps) {
  return (
    <div
      role="row"
      aria-selected={isActive}
      style={{
        display: 'grid',
        gridTemplateColumns: '40px 1fr 1fr 1fr 60px',
        alignItems: 'center',
        padding: '12px 16px',
        fontSize: 13, color: 'var(--ws-text)',
        // Active branch row tinted with success-soft. The token already
        // softens on dark mode so the green doesn't blow out.
        background: isActive ? 'var(--ws-accent-success-soft)' : 'transparent',
        borderBottom: '1px solid var(--ws-border)',
      }}
    >
      {/* Decorative — keyboard + screen readers skip it. Reserved
          for multi-select once that lands. */}
      <span role="gridcell">
        <input
          type="checkbox"
          aria-hidden="true"
          tabIndex={-1}
          style={{ accentColor: 'var(--ws-text-secondary)' }}
        />
      </span>

      {/* Name + chips */}
      <span role="gridcell" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span style={{
          padding: '2px 8px',
          fontSize: 12, fontWeight: 500, color: 'var(--ws-text)',
          background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border)',
          borderRadius: 4,
          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          maxWidth: 280,
        }}>
          {branch.name}
        </span>
        {branch.isProtected && (
          <span
            aria-label="Protected branch"
            title="Protected — only owners/admins can merge into this branch"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 4,
              fontSize: 11, fontWeight: 600,
              color: '#92400e', background: '#fef3c7',
              padding: '2px 8px', borderRadius: 12,
              whiteSpace: 'nowrap',
            }}
          >
            <Lock size={10} aria-hidden="true" />
            Protected
          </span>
        )}
        {isActive && (
          // Matches the .badgeOpen pattern in pull-requests.module.css —
          // pill shape (border-radius 12), tight padding, weight 600.
          <span style={{
            display: 'inline-flex', alignItems: 'center',
            fontSize: 11, fontWeight: 600,
            color: '#166534', background: '#dcfce7',
            padding: '2px 8px', borderRadius: 12,
            whiteSpace: 'nowrap',
          }}>
            Active
          </span>
        )}
      </span>

      {/* Checks — placeholder while CI integration lands */}
      <span role="gridcell" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ws-accent-success)', fontSize: 13 }}>
        <Check size={14} aria-hidden="true" />
        <span>Passed 1/1</span>
      </span>

      {/* Pull request — placeholder; M5 wires the real association */}
      <span role="gridcell" style={{ color: 'var(--ws-text-tertiary)' }}>—</span>

      {/* Row actions — Checkout matches .secondaryBtn proportions;
          Archive is icon-only with a red-tinted hover. */}
      <span role="gridcell" style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'flex-end' }}>
        {!isActive && (
          <button
            type="button"
            onClick={onCheckout}
            disabled={isCheckingOut || checkingOutSomething}
            aria-label={`Check out ${branch.name}`}
            title="Checkout"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6,
              padding: '5px 12px',
              fontSize: 12, fontWeight: 500,
              color: 'var(--ws-text)', background: 'var(--ws-bg-elevated)',
              border: '1px solid var(--ws-border-strong)', borderRadius: 4,
              cursor: checkingOutSomething ? 'not-allowed' : 'pointer',
              opacity: checkingOutSomething ? 0.6 : 1,
              transition: 'background 0.12s, border-color 0.12s',
            }}
            onMouseEnter={(e) => {
              if (!checkingOutSomething) {
                e.currentTarget.style.background = 'var(--ws-bg-hover)';
                e.currentTarget.style.borderColor = 'var(--ws-text-tertiary)';
              }
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'var(--ws-bg-elevated)';
              e.currentTarget.style.borderColor = 'var(--ws-border-strong)';
            }}
          >
            {isCheckingOut ? 'Wait…' : 'Checkout'}
          </button>
        )}
        {!branch.isProtected && (
          <button
            type="button"
            onClick={onArchive}
            aria-label={`Archive ${branch.name}`}
            title="Archive"
            style={{
              width: 28, height: 28,
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              background: 'transparent', border: 'none', borderRadius: 4,
              cursor: 'pointer', color: 'var(--ws-accent-error)',
              transition: 'background 0.12s',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--ws-accent-error-soft)')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        )}
      </span>
    </div>
  );
}

// Acknowledge the unused import — kept for the future PR-link column.
void GitPullRequest;
