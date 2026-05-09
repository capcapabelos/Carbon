// components/workspace/tabs/jupyter/pull-requests/PullRequestDiffView.tsx
//
// Renders the dataset-level diff for a PR.
// Wired to:
//   GET /api/notebooks/:id/pull-requests/:prNumber/diff
//     → { pullRequest, diff: DatasetDiffDTO[] }
//
// One card per dataset touched on either branch side.
// Empty array → "No changes between branches yet" state.
// schemaDiverged is always false in MVP (placeholder indicator).

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { GitMerge } from 'lucide-react';
import styles from './pull-requests.module.css';
import type { DatasetDiffDTO, PullRequestDiffResponse } from '@/lib/branches/types';

interface Props {
  notebookId: string;
  prNumber: number;
}

export default function PullRequestDiffView({ notebookId, prNumber }: Props) {
  const [diff, setDiff] = useState<DatasetDiffDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchDiff = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/notebooks/${notebookId}/pull-requests/${prNumber}/diff`,
        { cache: 'no-store' },
      );
      const body = await res.json().catch(() => ({} as Record<string, unknown>));
      if (!res.ok) throw new Error((body as { message?: string })?.message || `HTTP ${res.status}`);

      const typed = body as PullRequestDiffResponse;
      setDiff(Array.isArray(typed?.diff) ? typed.diff : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load diff');
    } finally {
      setLoading(false);
    }
  }, [notebookId, prNumber]);

  useEffect(() => { fetchDiff(); }, [fetchDiff]);

  if (loading) {
    return <div className={styles.loadingRow}>Computing diff…</div>;
  }

  if (error) {
    return (
      <div className={styles.errorRow}>
        {error}{' '}
        <button type="button" className={styles.secondaryBtn}
          style={{ padding: '2px 8px', fontSize: 12, marginLeft: 8 }}
          onClick={fetchDiff}>
          Retry
        </button>
      </div>
    );
  }

  if (diff.length === 0) {
    return (
      <div className={styles.diffEmpty}>
        <GitMerge size={28} style={{ opacity: 0.3 }} />
        <span style={{ fontWeight: 600 }}>No changes between branches yet</span>
        <span style={{ fontSize: 12, color: '#9ca3af' }}>
          The head branch has no committed dataset overrides. This is a valid PR — it can
          still be merged as a no-op.
        </span>
      </div>
    );
  }

  return (
    <div className={styles.diffGrid}>
      {diff.map((d) => (
        <DiffCard key={d.datasetId} dataset={d} />
      ))}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// DiffCard
// ─────────────────────────────────────────────────────────────────

function DiffCard({ dataset: d }: { dataset: DatasetDiffDTO }) {
  const rowDelta = d.headRowCount - d.baseRowCount;
  const deltaSign = rowDelta > 0 ? '+' : rowDelta < 0 ? '' : '±';

  return (
    <div className={styles.diffCard}>
      <div className={styles.diffCardHeader}>
        <span className={styles.diffDatasetName}>{d.datasetName}</span>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {/* Row delta pill */}
          {rowDelta !== 0 && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                background: rowDelta > 0 ? '#dcfce7' : '#fee2e2',
                color: rowDelta > 0 ? '#166534' : '#b91c1c',
              }}
            >
              {deltaSign}{rowDelta.toLocaleString()} rows
            </span>
          )}
          {/* Schema diverged indicator (always false in MVP) */}
          {d.schemaDiverged && (
            <span className={styles.diffSchemaBadge}>Schema changed</span>
          )}
        </div>
      </div>

      <div className={styles.diffCounts}>
        {/* Head side */}
        <div className={styles.diffSide}>
          <div className={styles.diffSideLabel}>Head branch</div>
          <div>
            <span className={styles.diffSideCount}>
              {d.headRowCount.toLocaleString()}
            </span>{' '}
            <span className={styles.diffSideSuffix}>rows</span>
          </div>
          {d.headHasOverride ? (
            <span className={styles.overrideBadge}>Override</span>
          ) : (
            <span className={styles.inheritsBadge}>Inherits main</span>
          )}
        </div>

        {/* Base side */}
        <div className={styles.diffSide}>
          <div className={styles.diffSideLabel}>Base branch</div>
          <div>
            <span className={styles.diffSideCount}>
              {d.baseRowCount.toLocaleString()}
            </span>{' '}
            <span className={styles.diffSideSuffix}>rows</span>
          </div>
          {d.baseHasOverride ? (
            <span className={styles.overrideBadge}>Override</span>
          ) : (
            <span className={styles.inheritsBadge}>Inherits main</span>
          )}
        </div>
      </div>
    </div>
  );
}
