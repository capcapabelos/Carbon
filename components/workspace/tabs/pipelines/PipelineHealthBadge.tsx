'use client';

// components/workspace/tabs/pipelines/PipelineHealthBadge.tsx
// ═══════════════════════════════════════════════════════════════════
// Phase 7 — drop-in pipeline-health indicator.
//
// Fetches `/api/pipelines/<id>/health` on mount + every `pollMs` ms,
// renders a coloured pill with the count of recent error+warning
// problems and the most recent timestamp on hover. Click hooks to
// `onClick` so the parent can open a detail panel (the panel itself
// lives outside this component — see future iteration).
//
// Usage:
//   <PipelineHealthBadge pipelineId={p.id} days={30} pollMs={60_000} />
//
// Defaults: 30-day window, 60s polling. Pass `pollMs={0}` to disable
// polling and only fetch once on mount.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';

interface HealthSnapshot {
  totalProblems: number;
  bySeverity: { error: number; warning: number; info: number };
  lastProblem: string | null;
  windowDays: number;
}

interface Props {
  pipelineId: string;
  /** Aggregation window in days (1..365). Default 30. */
  days?: number;
  /** Polling interval in ms. Set to 0 to fetch only on mount. Default 60_000. */
  pollMs?: number;
  /** Click handler — typically opens a detail panel. */
  onClick?: () => void;
}

export default function PipelineHealthBadge({
  pipelineId, days = 30, pollMs = 60_000, onClick,
}: Props) {
  const [snap, setSnap] = useState<HealthSnapshot | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const fetchHealth = async () => {
      try {
        const r = await fetch(`/api/pipelines/${pipelineId}/health?days=${days}`, { cache: 'no-store' });
        if (!r.ok) return;
        const j = (await r.json()) as HealthSnapshot;
        if (!cancelled) {
          setSnap(j);
          setLoading(false);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    };
    fetchHealth();
    if (pollMs > 0) {
      const id = setInterval(fetchHealth, pollMs);
      return () => { cancelled = true; clearInterval(id); };
    }
    return () => { cancelled = true; };
  }, [pipelineId, days, pollMs]);

  if (loading) {
    return (
      <span style={loadingStyle} title="Loading pipeline health…">
        <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
      </span>
    );
  }
  if (!snap) return null;

  const errors   = snap.bySeverity.error;
  const warnings = snap.bySeverity.warning;
  const total    = errors + warnings;

  // Healthy state — green pill (or nothing if you'd rather hide).
  if (total === 0) {
    return (
      <button
        type="button"
        style={{ ...badgeStyle, ...healthyStyle }}
        title={`No issues in the last ${snap.windowDays} days`}
        onClick={onClick}
      >
        <CheckCircle2 size={11} />
        <span>Healthy</span>
      </button>
    );
  }

  const tone = errors > 0 ? errorStyle : warningStyle;
  const Icon = errors > 0 ? AlertCircle : AlertTriangle;
  const tooltip =
    `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'} ` +
    `in the last ${snap.windowDays} days` +
    (snap.lastProblem ? ` (last: ${new Date(snap.lastProblem).toLocaleString()})` : '');

  return (
    <button
      type="button"
      style={{ ...badgeStyle, ...tone }}
      title={tooltip}
      onClick={onClick}
    >
      <Icon size={11} />
      <span>{total}</span>
    </button>
  );
}

// Inline styles keep this component drop-in (no module CSS to wire).
// Override via parent CSS if needed.

const badgeStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  padding: '2px 7px',
  borderRadius: 999,
  fontSize: 11,
  fontWeight: 600,
  cursor: 'pointer',
  border: '1px solid transparent',
  fontFamily: 'inherit',
};

const healthyStyle: React.CSSProperties = {
  background: 'rgba(16, 185, 129, 0.10)',
  color: '#065f46',
  borderColor: 'rgba(16, 185, 129, 0.30)',
};

const warningStyle: React.CSSProperties = {
  background: 'rgba(245, 158, 11, 0.12)',
  color: '#92400e',
  borderColor: 'rgba(245, 158, 11, 0.40)',
};

const errorStyle: React.CSSProperties = {
  background: 'rgba(239, 68, 68, 0.10)',
  color: '#b91c1c',
  borderColor: 'rgba(239, 68, 68, 0.40)',
};

const loadingStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  padding: '2px 6px',
  color: '#94a3b8',
};
