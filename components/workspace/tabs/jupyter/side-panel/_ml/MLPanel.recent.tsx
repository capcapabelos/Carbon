// components/workspace/tabs/jupyter/side-panel/_ml/MLPanel.recent.tsx
//
// Zone 1: Recent Runs — shows the 5 most recent ML runs for the
// workspace with a visual status indicator.
//
// Status colours:
//   running  → blue spinner
//   finished → green dot
//   failed   → red dot
//   cancelled → grey dot
//   pending  → amber dot

'use client';

import React from 'react';
import { useMLRecentRuns, type MLRun, type RunStatus } from './hooks/useMLRecentRuns';
import sp from '../sidePanel.module.css';

// ─────────────────────────────────────────────────────────────────
// Status visual helpers
// ─────────────────────────────────────────────────────────────────

function statusDot(status: RunStatus) {
  const base: React.CSSProperties = {
    display: 'inline-block',
    width: 8,
    height: 8,
    borderRadius: '50%',
    flexShrink: 0,
  };

  if (status === 'running') {
    return (
      <span
        style={{
          ...base,
          backgroundColor: 'var(--ws-accent-primary, #4B83F0)',
          animation: 'mlPulse 1.4s ease-in-out infinite',
        }}
      />
    );
  }
  const colors: Record<RunStatus, string> = {
    finished:  'var(--ws-accent-success, #22c55e)',
    failed:    'var(--ws-accent-error,   #ef4444)',
    cancelled: 'var(--ws-text-secondary, #94a3b8)',
    pending:   'var(--ws-accent-warning, #f59e0b)',
    running:   'transparent',
  };
  return <span style={{ ...base, backgroundColor: colors[status] }} />;
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

// ─────────────────────────────────────────────────────────────────
// Run row
// ─────────────────────────────────────────────────────────────────

function RunRow({ run }: { run: MLRun }) {
  const timeRef = run.endedAt ?? run.startedAt;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '6px 12px',
        minHeight: 36,
      }}
    >
      {statusDot(run.status)}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 12,
            fontWeight: 500,
            color: 'var(--ws-text)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
          title={run.name}
        >
          {run.name}
        </div>
        {run.modelName && (
          <div
            style={{
              fontSize: 11,
              color: 'var(--ws-text-secondary)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            → {run.modelName}
          </div>
        )}
      </div>
      {timeRef && (
        <span style={{ fontSize: 11, color: 'var(--ws-text-secondary)', flexShrink: 0 }}>
          {formatRelativeTime(timeRef)}
        </span>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────
// Section
// ─────────────────────────────────────────────────────────────────

interface RecentRunsSectionProps {
  workspaceId: string;
}

export function RecentRunsSection({ workspaceId }: RecentRunsSectionProps) {
  const { runs, isLoading, isError } = useMLRecentRuns(workspaceId);

  return (
    <section>
      {/* Section header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 12px 4px',
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            color: 'var(--ws-text-secondary)',
          }}
        >
          Recent Runs
        </span>
        {runs.some((r) => r.status === 'running') && (
          <span
            style={{
              fontSize: 10,
              color: 'var(--ws-accent-primary)',
              fontWeight: 500,
            }}
          >
            Live
          </span>
        )}
      </div>

      {/* Content */}
      {isLoading && (
        <div className={sp.statusRow}>Loading runs…</div>
      )}
      {isError && (
        <div className={sp.statusRowError}>Couldn&apos;t load runs</div>
      )}
      {!isLoading && !isError && runs.length === 0 && (
        <div className={sp.statusRow} style={{ fontSize: 12 }}>
          No runs yet — start your first training below.
        </div>
      )}
      {!isLoading && runs.map((run) => (
        <RunRow key={run.id} run={run} />
      ))}
    </section>
  );
}
