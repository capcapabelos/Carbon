// components/workspace/tabs/jupyter/pull-requests/PullRequestDetailView.tsx
//
// Detail view for a single Pull Request.
// Wired to:
//   GET  /api/notebooks/:id/pull-requests/:prNumber       → PullRequestDetailDTO
//   POST /api/notebooks/:id/pull-requests/:prNumber/merge  → MergePullRequestResponse
//   POST /api/notebooks/:id/pull-requests/:prNumber/close  → ClosePullRequestResponse
//
// Internal tabs: Diff (PullRequestDiffView) | Comments (PullRequestCommentThread)
//
// Merge button:
//   - Enabled when pr.mergeable === true
//   - Shows pr.mergeBlockedReason as tooltip + banner when false
//   - On success → toast-style update + calls onStateChange() to refresh list

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, GitMerge, MessageSquare } from 'lucide-react';
import { renderIconByName } from '../../modelmanager/objecttype/IconColorPicker';
import PullRequestDiffView from './PullRequestDiffView';
import PullRequestCellDiffView from './PullRequestCellDiffView';
import PullRequestCommentThread from './PullRequestCommentThread';
import styles from './pull-requests.module.css';
import type {
  ClosePullRequestRequest,
  ClosePullRequestResponse,
  MergePullRequestResponse,
  PullRequestDetailDTO,
  PullRequestDetailResponse,
  ReopenPullRequestResponse,
} from '@/lib/branches/types';

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

type DetailTab = 'diff' | 'cells' | 'comments';

interface Props {
  notebookId: string;
  prNumber: number;
  onBack: () => void;
  onStateChange: () => void; // called after merge or close
}

// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────

export default function PullRequestDetailView({
  notebookId,
  prNumber,
  onBack,
  onStateChange,
}: Props) {
  // ── PR data ────────────────────────────────────────────────────
  const [pr, setPr] = useState<PullRequestDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Active tab ─────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<DetailTab>('diff');

  // ── Action states ──────────────────────────────────────────────
  const [merging, setMerging] = useState(false);
  const [mergeResult, setMergeResult] = useState<string | null>(null); // success message
  const [mergeError, setMergeError] = useState<string | null>(null);

  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [mergeModalOpen, setMergeModalOpen] = useState(false);

  const [reopening, setReopening]     = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);

  // ── Fetch PR detail ────────────────────────────────────────────
  const fetchDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);

      const typed = body as PullRequestDetailResponse;
      setPr(typed.pullRequest);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pull request');
    } finally {
      setLoading(false);
    }
  }, [notebookId, prNumber]);

  useEffect(() => { fetchDetail(); }, [fetchDetail]);

  // ── Merge ──────────────────────────────────────────────────────
  const handleMerge = async () => {
    if (!pr || merging) return;
    setMerging(true);
    setMergeError(null);
    setMergeResult(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/merge`,
        { method: 'POST' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);

      const typed = body as MergePullRequestResponse;
      const count = typed.summary?.mergedDatasetCount ?? 0;
      setMergeResult(
        count === 0
          ? 'Merged (no dataset changes — PR was a no-op merge)'
          : `Merged ${count} dataset${count !== 1 ? 's' : ''} into ${pr.baseBranchName}`,
      );
      setMergeModalOpen(false);
      // Refresh local detail to reflect merged state
      await fetchDetail();
      onStateChange();
    } catch (err) {
      setMergeError(err instanceof Error ? err.message : 'Failed to merge');
    } finally {
      setMerging(false);
    }
  };

  // ── Reopen ─────────────────────────────────────────────────────
  // Closed → open. Idempotent on the server (already-open is a 200
  // no-op). No modal: reopening is a recoverable user action, unlike
  // close which captures an audit reason. Errors surface inline.
  const handleReopen = async () => {
    if (!pr || reopening) return;
    setReopening(true);
    setReopenError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/reopen`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);
      void (body as ReopenPullRequestResponse);
      await fetchDetail();
      onStateChange();
    } catch (err) {
      setReopenError(err instanceof Error ? err.message : 'Failed to reopen PR');
    } finally {
      setReopening(false);
    }
  };

  // ── Close ──────────────────────────────────────────────────────
  const handleClose = async (reason: string) => {
    if (!pr) return;
    try {
      const reqBody: ClosePullRequestRequest = { reason: reason.trim() || undefined };
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/close`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(reqBody),
        },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);

      void (body as ClosePullRequestResponse);
      setCloseModalOpen(false);
      await fetchDetail();
      onStateChange();
    } catch (err) {
      // Error surfaced inside the modal
      throw err;
    }
  };

  // ── Render: loading ────────────────────────────────────────────
  if (loading) {
    return (
      <div className={styles.page}>
        <div className={styles.inner} style={{ paddingTop: 64 }}>
          <div className={styles.loadingRow}>Loading pull request…</div>
        </div>
      </div>
    );
  }

  if (error || !pr) {
    return (
      <div className={styles.page}>
        <button type="button" onClick={onBack} className={styles.backBtn} aria-label="Back">
          {renderIconByName('chevron-left', 16)}
        </button>
        <div className={styles.inner} style={{ paddingTop: 64 }}>
          <div className={styles.errorRow}>{error ?? 'Pull request not found.'}</div>
        </div>
      </div>
    );
  }

  const isOpen = pr.state === 'open';

  return (
    <div className={styles.page}>
      {/* Back button */}
      <button type="button" onClick={onBack} className={styles.backBtn} aria-label="Back">
        {renderIconByName('chevron-left', 16)}
      </button>

      <div className={styles.inner}>
        {/* Detail header card */}
        <div className={styles.detailHeader}>
          <div className={styles.detailNumber}>
            PR #{pr.number} · <StateBadgeInline state={pr.state} />
          </div>
          <h1 className={styles.detailTitle}>{pr.title}</h1>

          {/* Branch row */}
          <div className={styles.detailBranchRow}>
            <BranchChip name={pr.headBranchName} />
            <ArrowRight size={14} className={styles.arrowIcon} />
            <BranchChip name={pr.baseBranchName} />
          </div>

          {/* Description */}
          {pr.description && (
            <div className={styles.detailDescription}>{pr.description}</div>
          )}

          {/* Merge blocked banner */}
          {!pr.mergeable && pr.mergeBlockedReason && isOpen && (
            <div className={styles.mergeBlockedBanner}>
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>{pr.mergeBlockedReason}</span>
            </div>
          )}

          {/* Merge result / success banner */}
          {mergeResult && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 14px',
                background: '#f0fdf4',
                border: '1px solid #bbf7d0',
                borderRadius: 4,
                fontSize: 13,
                color: '#166534',
                marginBottom: 16,
              }}
            >
              <CheckCircle2 size={14} style={{ flexShrink: 0 }} />
              {mergeResult}
            </div>
          )}

          {/* Merge error */}
          {mergeError && (
            <div className={styles.errorRow} style={{ marginBottom: 12 }}>{mergeError}</div>
          )}

          {/* Actions */}
          {isOpen && (
            <div className={styles.detailActions}>
              {/* Merge */}
              <button
                type="button"
                onClick={() => setMergeModalOpen(true)}
                disabled={!pr.mergeable || merging}
                title={!pr.mergeable ? (pr.mergeBlockedReason ?? 'Cannot merge') : 'Merge this PR'}
                className={styles.primaryBtn}
              >
                <GitMerge size={14} />
                {merging ? 'Merging…' : 'Merge pull request'}
              </button>

              {/* Close */}
              <button
                type="button"
                onClick={() => setCloseModalOpen(true)}
                className={styles.secondaryBtn}
              >
                Close
              </button>
            </div>
          )}

          {/* Terminal state info */}
          {pr.state === 'merged' && pr.mergedAt && (
            <div style={{ fontSize: 12, color: '#6b7280', marginTop: 8 }}>
              Merged on {new Date(pr.mergedAt).toLocaleString()}
              {pr.mergeTransactionIds?.length
                ? ` · ${pr.mergeTransactionIds.length} transaction${pr.mergeTransactionIds.length !== 1 ? 's' : ''}`
                : ''}
            </div>
          )}
          {pr.state === 'closed' && pr.closedAt && (
            <>
              <div style={{ fontSize: 12, color: '#6b7280', marginTop: 8 }}>
                Closed on {new Date(pr.closedAt).toLocaleString()}
                {pr.closedReason ? ` — "${pr.closedReason}"` : ''}
              </div>
              <div className={styles.detailActions} style={{ marginTop: 10 }}>
                <button
                  type="button"
                  onClick={handleReopen}
                  disabled={reopening}
                  className={styles.secondaryBtn}
                  aria-label="Reopen this pull request"
                >
                  {reopening ? 'Reopening…' : 'Reopen pull request'}
                </button>
              </div>
              {reopenError && (
                <div className={styles.errorRow} style={{ marginTop: 8 }}>{reopenError}</div>
              )}
            </>
          )}
        </div>

        {/* Internal tabs */}
        <div className={styles.detailTabs} role="tablist" aria-label="Pull request sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'diff'}
            onClick={() => setActiveTab('diff')}
            className={`${styles.detailTab} ${activeTab === 'diff' ? styles.detailTabActive : ''}`}
          >
            Dataset diff
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'cells'}
            onClick={() => setActiveTab('cells')}
            className={`${styles.detailTab} ${activeTab === 'cells' ? styles.detailTabActive : ''}`}
          >
            Cell diff
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'comments'}
            onClick={() => setActiveTab('comments')}
            className={`${styles.detailTab} ${activeTab === 'comments' ? styles.detailTabActive : ''}`}
          >
            <MessageSquare size={13} style={{ flexShrink: 0 }} />
            Comments
          </button>
        </div>

        {/* Tab content */}
        {activeTab === 'diff'  ? <PullRequestDiffView      notebookId={notebookId} prNumber={prNumber} /> :
         activeTab === 'cells' ? <PullRequestCellDiffView  notebookId={notebookId} prNumber={prNumber} /> :
                                 <PullRequestCommentThread notebookId={notebookId} prNumber={prNumber} />}
      </div>

      {/* Merge confirmation modal */}
      {mergeModalOpen && (
        <MergeModal
          headBranch={pr.headBranchName}
          baseBranch={pr.baseBranchName}
          onConfirm={handleMerge}
          onCancel={() => setMergeModalOpen(false)}
          loading={merging}
        />
      )}

      {/* Close confirmation modal */}
      {closeModalOpen && (
        <CloseModal
          prNumber={pr.number}
          onConfirm={handleClose}
          onCancel={() => setCloseModalOpen(false)}
        />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Helper sub-components
// ─────────────────────────────────────────────────────────────────

function BranchChip({ name }: { name: string }) {
  return (
    <span className={styles.branchChip}>
      {renderIconByName('git-branch', 11, '#374151')}
      {name}
    </span>
  );
}

function StateBadgeInline({ state }: { state: 'open' | 'merged' | 'closed' }) {
  if (state === 'open') return <span style={{ color: '#166534', fontWeight: 600 }}>Open</span>;
  if (state === 'merged') return <span style={{ color: '#6d28d9', fontWeight: 600 }}>Merged</span>;
  return <span style={{ color: '#6b7280', fontWeight: 600 }}>Closed</span>;
}

// ─────────────────────────────────────────────────────────────────
// Merge Confirmation Modal
// ─────────────────────────────────────────────────────────────────

function MergeModal({
  headBranch,
  baseBranch,
  onConfirm,
  onCancel,
  loading,
}: {
  headBranch: string;
  baseBranch: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading: boolean;
}) {
  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div className={styles.modal}>
        <p className={styles.modalTitle}>Merge pull request?</p>
        <p className={styles.modalDesc}>
          This will merge all dataset overrides from{' '}
          <strong>{headBranch}</strong> into <strong>{baseBranch}</strong>.
          The head branch will be marked as merged. This action cannot be undone.
        </p>
        <div className={styles.modalActions}>
          <button type="button" onClick={onCancel} className={styles.secondaryBtn}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={styles.primaryBtn}
          >
            {loading ? 'Merging…' : 'Confirm merge'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Close Confirmation Modal
// ─────────────────────────────────────────────────────────────────

function CloseModal({
  prNumber,
  onConfirm,
  onCancel,
}: {
  prNumber: number;
  onConfirm: (reason: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const [closing, setClosing] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const handleClose = async () => {
    setClosing(true);
    setErr(null);
    try {
      await onConfirm(reason);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to close PR');
    } finally {
      setClosing(false);
    }
  };

  return (
    <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div className={styles.modal}>
        <p className={styles.modalTitle}>Close PR #{prNumber}?</p>
        <p className={styles.modalDesc}>
          Closing a pull request does not delete the branches. You can create a new PR
          later if needed.
        </p>
        <div className={styles.field}>
          <div className={styles.fieldLabel} style={{ marginBottom: 6 }}>
            Reason <span style={{ color: '#9ca3af', fontWeight: 400 }}>(optional)</span>
          </div>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why are you closing this PR?"
            rows={3}
            className={styles.fieldTextarea}
          />
        </div>
        {err && <div className={styles.fieldError}>{err}</div>}
        <div className={styles.modalActions}>
          <button type="button" onClick={onCancel} className={styles.secondaryBtn}>
            Cancel
          </button>
          <button
            type="button"
            onClick={handleClose}
            disabled={closing}
            className={styles.dangerBtn}
          >
            {closing ? 'Closing…' : 'Close pull request'}
          </button>
        </div>
      </div>
    </div>
  );
}
