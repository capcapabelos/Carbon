// components/workspace/tabs/jupyter/pull-requests/PullRequestCellDiffView.tsx
//
// Cell-level diff for a PR — Phase 4.0 render, Phase 6 polished.
// Wired to:
//   GET /api/notebooks/:id/pull-requests/:prNumber/cell-diff
//   POST /api/notebooks/:id/cells/snapshot  (manual capture)
//
// Visual language matches the rest of the PR detail surface
// (pull-requests.module.css): same card chrome, same secondaryBtn,
// same banner palette, same loading/error rows. Per-cell content
// uses tone-coloured strips (green added / red removed / amber
// modified / grey unchanged) overlaid on the canonical card.

'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Camera, FileMinus, FilePlus, FilePen } from 'lucide-react';
import styles from './pull-requests.module.css';
import type {
  CaptureCellSnapshotRequest,
  CaptureCellSnapshotResponse,
  CellDiffEntryDTO,
  PullRequestCellDiffResponse,
} from '@/lib/branches/types';

interface Props {
  notebookId: string;
  prNumber: number;
}

export default function PullRequestCellDiffView({ notebookId, prNumber }: Props) {
  const [data,    setData]    = useState<PullRequestCellDiffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState<string | null>(null);
  const [showUnchanged, setShowUnchanged] = useState(false);

  // Snapshot capture state (per-side)
  const [capturing, setCapturing] = useState<'head' | 'base' | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const fetchDiff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/cell-diff`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);
      setData(body as PullRequestCellDiffResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load cell diff');
    } finally {
      setLoading(false);
    }
  }, [notebookId, prNumber]);

  useEffect(() => { fetchDiff(); }, [fetchDiff]);

  const handleCapture = useCallback(async (side: 'head' | 'base') => {
    if (!data || capturing) return;
    setCapturing(side);
    setCaptureError(null);
    try {
      const branchId = side === 'head' ? data.pullRequest.headBranchId : data.pullRequest.baseBranchId;
      const reqBody: CaptureCellSnapshotRequest = { branchId, trigger: 'manual' };
      const res = await fetch(`/api/notebooks/${notebookId}/cells/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
      });
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);
      void (body as CaptureCellSnapshotResponse);
      await fetchDiff();
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : 'Snapshot failed');
    } finally {
      setCapturing(null);
    }
  }, [data, capturing, fetchDiff, notebookId]);

  // ── Derived counts ─────────────────────────────────────────────
  const counts = useMemo(() => {
    if (!data) return { added: 0, removed: 0, modified: 0, unchanged: 0 };
    return data.diff.reduce(
      (acc, e) => {
        acc[e.kind]++;
        return acc;
      },
      { added: 0, removed: 0, modified: 0, unchanged: 0 } as Record<CellDiffEntryDTO['kind'], number>,
    );
  }, [data]);

  const visibleDiff = useMemo(() => {
    if (!data) return [];
    return showUnchanged ? data.diff : data.diff.filter((e) => e.kind !== 'unchanged');
  }, [data, showUnchanged]);

  // ── Render: loading / error ────────────────────────────────────
  if (loading) {
    return <div className={styles.loadingRow}>Loading cell diff…</div>;
  }
  if (error || !data) {
    return <div className={styles.errorRow}>{error ?? 'Failed to load cell diff.'}</div>;
  }

  return (
    <div className={styles.diffGrid}>

      {/* Summary line */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap',
        fontSize: 12, color: '#374151',
      }}>
        <span><strong style={{ color: '#15803d' }}>+{counts.added}</strong> added</span>
        <span><strong style={{ color: '#b45309' }}>~{counts.modified}</strong> modified</span>
        <span><strong style={{ color: '#b91c1c' }}>−{counts.removed}</strong> removed</span>
        {counts.unchanged > 0 && (
          <span style={{ color: '#9ca3af' }}>{counts.unchanged} unchanged</span>
        )}
        {counts.unchanged > 0 && (
          <button
            type="button"
            onClick={() => setShowUnchanged((s) => !s)}
            className={styles.secondaryBtn}
            style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: 12 }}
          >
            {showUnchanged ? 'Hide unchanged' : 'Show unchanged'}
          </button>
        )}
      </div>

      {/* Missing-snapshot banner — matches the merge-blocked banner palette */}
      {data.missingSnapshots && (
        <MissingSnapshotsBanner
          headBranchName={data.pullRequest.headBranchName}
          baseBranchName={data.pullRequest.baseBranchName}
          headMissing={data.headSnapshotAt === null}
          baseMissing={data.baseSnapshotAt === null}
          capturing={capturing}
          captureError={captureError}
          onCapture={handleCapture}
        />
      )}

      {/* Empty diff */}
      {visibleDiff.length === 0 && !data.missingSnapshots && (
        <div className={styles.diffEmpty}>
          No cell differences between the latest snapshots.
        </div>
      )}

      {/* Cell cards */}
      {visibleDiff.map((entry) => (
        <CellDiffCard key={`${entry.kind}-${entry.cellId}`} entry={entry} />
      ))}

      {/* Footer — snapshot timestamps */}
      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
        {data.headSnapshotAt
          ? <>Head snapshot: <code>{new Date(data.headSnapshotAt).toLocaleString()}</code> · </>
          : <>Head snapshot: <em>none</em> · </>}
        {data.baseSnapshotAt
          ? <>Base snapshot: <code>{new Date(data.baseSnapshotAt).toLocaleString()}</code></>
          : <>Base snapshot: <em>none</em></>}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Missing-snapshot banner — uses the merge-blocked banner palette
// ─────────────────────────────────────────────────────────────────

function MissingSnapshotsBanner({
  headBranchName, baseBranchName,
  headMissing, baseMissing,
  capturing, captureError, onCapture,
}: {
  headBranchName: string;
  baseBranchName: string;
  headMissing: boolean;
  baseMissing: boolean;
  capturing: 'head' | 'base' | null;
  captureError: string | null;
  onCapture: (side: 'head' | 'base') => void;
}) {
  return (
    <div className={styles.mergeBlockedBanner} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
      <div>
        <strong>Cell-level diff is partial.</strong> Snapshots are missing for
        {headMissing && <> <code>{headBranchName}</code></>}
        {headMissing && baseMissing && ' and'}
        {baseMissing && <> <code>{baseBranchName}</code></>}.
        Capture one to populate the diff (you must be checked out on that
        branch with the notebook open in JupyterLab).
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
        {headMissing && (
          <button
            type="button"
            onClick={() => onCapture('head')}
            disabled={capturing !== null}
            className={styles.secondaryBtn}
          >
            <Camera size={13} aria-hidden="true" />
            {capturing === 'head' ? 'Capturing…' : `Capture ${headBranchName}`}
          </button>
        )}
        {baseMissing && (
          <button
            type="button"
            onClick={() => onCapture('base')}
            disabled={capturing !== null}
            className={styles.secondaryBtn}
          >
            <Camera size={13} aria-hidden="true" />
            {capturing === 'base' ? 'Capturing…' : `Capture ${baseBranchName}`}
          </button>
        )}
      </div>
      {captureError && (
        <div style={{ marginTop: 8, color: '#b91c1c', fontSize: 12 }}>
          {captureError}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// CellDiffCard — uses the .diffCard chrome with a tone-coloured strip
// ─────────────────────────────────────────────────────────────────

function CellDiffCard({ entry }: { entry: CellDiffEntryDTO }) {
  const palette =
    entry.kind === 'added'    ? { bar: '#15803d', bg: '#f0fdf4', label: 'Added' }    :
    entry.kind === 'removed'  ? { bar: '#b91c1c', bg: '#fef2f2', label: 'Removed' }  :
    entry.kind === 'modified' ? { bar: '#b45309', bg: '#fffbeb', label: 'Modified' } :
                                { bar: '#6b7280', bg: '#f9fafb', label: 'Unchanged' };

  const Icon =
    entry.kind === 'added'    ? FilePlus    :
    entry.kind === 'removed'  ? FileMinus   :
    entry.kind === 'modified' ? FilePen     :
                                null;

  const indexLabel =
    entry.kind === 'added'    ? `cell ${entry.headIndex! + 1} (head)`                       :
    entry.kind === 'removed'  ? `cell ${entry.baseIndex! + 1} (base)`                       :
                                `cell ${(entry.headIndex ?? entry.baseIndex)! + 1}`;

  return (
    <div className={styles.diffCard} style={{ padding: 0 }}>
      {/* Tone strip header — replaces the default .diffCardHeader to keep
          the colour-coding the diff needs */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8,
        padding: '8px 16px',
        background: palette.bg,
        borderBottom: '1px solid #e5e7eb',
        borderLeft: `3px solid ${palette.bar}`,
        fontSize: 12, fontWeight: 600, color: palette.bar,
      }}>
        {Icon && <Icon size={14} aria-hidden="true" />}
        <span>{palette.label}</span>
        <span style={{ color: '#6b7280', fontWeight: 400 }}>
          · {entry.cellType} · {indexLabel}
        </span>
      </div>

      {entry.kind === 'modified' && entry.headSource !== null && entry.baseSource !== null ? (
        <ModifiedSourceTwoUp head={entry.headSource} base={entry.baseSource} />
      ) : (
        <SourceBlock
          source={entry.headSource ?? entry.baseSource ?? ''}
          tone={entry.kind}
        />
      )}
    </div>
  );
}

function SourceBlock({ source, tone }: { source: string; tone: CellDiffEntryDTO['kind'] }) {
  const bg =
    tone === 'added'   ? '#f0fdf4' :
    tone === 'removed' ? '#fef2f2' :
                         '#ffffff';
  return (
    <pre style={{
      margin: 0, padding: 14,
      background: bg,
      fontFamily: 'ui-monospace, SFMono-Regular, monospace',
      fontSize: 12, lineHeight: 1.5,
      whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      color: '#111827',
    }}>{source || <em style={{ color: '#9ca3af' }}>(empty)</em>}</pre>
  );
}

function ModifiedSourceTwoUp({ head, base }: { head: string; base: string }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 0 }}>
      <div style={{ borderRight: '1px solid #e5e7eb' }}>
        <div style={{
          padding: '6px 14px', fontSize: 11, fontWeight: 600,
          color: '#b91c1c', background: '#fef2f2',
          borderBottom: '1px solid #e5e7eb',
          textTransform: 'uppercase', letterSpacing: '0.04em',
        }}>Base</div>
        <SourceBlock source={base} tone="removed" />
      </div>
      <div>
        <div style={{
          padding: '6px 14px', fontSize: 11, fontWeight: 600,
          color: '#15803d', background: '#f0fdf4',
          borderBottom: '1px solid #e5e7eb',
          textTransform: 'uppercase', letterSpacing: '0.04em',
        }}>Head</div>
        <SourceBlock source={head} tone="added" />
      </div>
    </div>
  );
}
