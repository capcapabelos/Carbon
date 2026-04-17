// ═══════════════════════════════════════════════════════════════════
// ExecutionHistoryPanel.tsx
// Audit trail viewer for a single action_type.  Consumes the read-only
// /api/actiontypes/executions endpoint.  Two blocks: KPI strip on top
// (totals, success rate, avg duration, last run) and a reverse-chron
// list of individual runs with expandable per-run detail.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';

// ============================================================================
// TYPES
// ============================================================================

interface ExecutionRow {
  id: string;
  action_type_id: string;
  target_object_type_id: string | null;
  executed_by: string | null;
  execution_id: string | null;
  service: string;
  resource: string;
  operation: string;
  succeeded: boolean;
  error: string | null;
  items_produced: number;
  objects_upserted: number;
  objects_updated: number;
  objects_skipped: number;
  error_count: number;
  duration_ms: number;
  report: any;
  created_at: string;
}

interface Stats {
  total: number;
  succeeded: number;
  failed: number;
  lastRun: string | null;
  totals: {
    itemsProduced: number;
    objectsUpserted: number;
    objectsUpdated: number;
    objectsSkipped: number;
    errors: number;
  };
  avgDurationMs: number;
}

interface Props {
  actionTypeId: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ExecutionHistoryPanel({ actionTypeId }: Props) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [rows, setRows] = useState<ExecutionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      fetch(`/api/actiontypes/executions?actionTypeId=${actionTypeId}&stats=true`).then(r => r.ok ? r.json() : null),
      fetch(`/api/actiontypes/executions?actionTypeId=${actionTypeId}&limit=50`).then(r => r.ok ? r.json() : null),
    ])
      .then(([s, l]) => {
        if (cancelled) return;
        setStats(s?.stats ?? null);
        setRows(l?.executions ?? []);
      })
      .catch((err: Error) => { if (!cancelled) setError(err.message || 'Load failed'); })
      .finally(() => { if (!cancelled) setLoading(false); });

    return () => { cancelled = true; };
  }, [actionTypeId]);

  const toggleExpanded = (id: string) => {
    setExpanded(prev => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const successRate = useMemo(() => {
    if (!stats || stats.total === 0) return null;
    return Math.round((stats.succeeded / stats.total) * 100);
  }, [stats]);

  if (loading) return <Empty icon="refresh" label="Loading history…" />;
  if (error) return <Empty icon="warning-sign" label={`Failed to load: ${error}`} />;
  if (!stats || stats.total === 0) {
    return <Empty icon="time" label="No executions yet. This action type will appear here once it runs." />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '4px 2px' }}>
      {/* ── KPI strip ── */}
      <div style={styles.kpiGrid}>
        <Kpi icon="play" label="Total runs" value={stats.total.toLocaleString()} tone="neutral" />
        <Kpi icon="tick-circle" label="Success rate"
          value={successRate !== null ? `${successRate}%` : '—'}
          tone={successRate !== null ? (successRate >= 95 ? 'success' : successRate >= 70 ? 'warning' : 'error') : 'neutral'} />
        <Kpi icon="stopwatch" label="Avg duration" value={formatDuration(stats.avgDurationMs)} tone="neutral" />
        <Kpi icon="history" label="Last run"
          value={stats.lastRun ? formatRelativeTime(stats.lastRun) : '—'}
          tone="neutral" />
      </div>

      {/* ── Ontology impact ── */}
      <div style={styles.impactCard}>
        <div style={styles.impactHeader}>
          {renderIconByName('cube', 14, '#5c7080')}
          <span>Ontology impact</span>
        </div>
        <div style={styles.impactRow}>
          <ImpactCell label="Upserted" value={stats.totals.objectsUpserted} color="#1A7F37" />
          <ImpactCell label="Updated"  value={stats.totals.objectsUpdated}  color="#2d72d2" />
          <ImpactCell label="Skipped"  value={stats.totals.objectsSkipped}  color="#9A6700" />
          <ImpactCell label="Errors"   value={stats.totals.errors}          color="#CD4246" />
        </div>
      </div>

      {/* ── Timeline ── */}
      <div>
        <div style={styles.timelineLabel}>Recent executions</div>
        <div style={styles.timeline}>
          {rows.map(row => (
            <ExecutionItem
              key={row.id}
              row={row}
              expanded={expanded.has(row.id)}
              onToggle={() => toggleExpanded(row.id)}
            />
          ))}
          {stats.total > rows.length && (
            <div style={styles.timelineFooter}>
              Showing {rows.length} of {stats.total}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// SUBCOMPONENTS
// ============================================================================

function Kpi({ icon, label, value, tone }: {
  icon: string; label: string; value: string;
  tone: 'neutral' | 'success' | 'warning' | 'error';
}) {
  const toneColors = {
    neutral: { bg: 'var(--ws-bg-subtle, #fafbfc)', fg: 'var(--ws-text, #24292f)', accent: '#5c7080' },
    success: { bg: 'rgba(26,127,55,0.06)',          fg: '#1A7F37',                 accent: '#1A7F37' },
    warning: { bg: 'rgba(154,103,0,0.06)',          fg: '#9A6700',                 accent: '#9A6700' },
    error:   { bg: 'rgba(205,66,70,0.06)',          fg: '#CD4246',                 accent: '#CD4246' },
  }[tone];

  return (
    <div style={{ ...styles.kpiCard, background: toneColors.bg }}>
      <div style={styles.kpiHeader}>
        {renderIconByName(icon, 13, toneColors.accent)}
        <span style={{ color: 'var(--ws-text-tertiary, #8b949e)', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em' }}>
          {label.toUpperCase()}
        </span>
      </div>
      <div style={{ fontSize: 20, fontWeight: 600, color: toneColors.fg, marginTop: 4 }}>
        {value}
      </div>
    </div>
  );
}

function ImpactCell({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div style={styles.impactCell}>
      <div style={{ fontSize: 18, fontWeight: 600, color }}>{value.toLocaleString()}</div>
      <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        {label}
      </div>
    </div>
  );
}

function ExecutionItem({ row, expanded, onToggle }: {
  row: ExecutionRow; expanded: boolean; onToggle: () => void;
}) {
  const impact = row.objects_upserted + row.objects_updated;

  return (
    <div style={styles.itemWrap}>
      <div style={styles.itemMain} onClick={onToggle}>
        {/* Status dot */}
        <span style={{
          width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
          background: row.succeeded ? '#1A7F37' : '#CD4246',
          boxShadow: row.succeeded ? '0 0 0 3px rgba(26,127,55,0.15)' : '0 0 0 3px rgba(205,66,70,0.15)',
        }} />

        {/* Operation + service */}
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {row.operation} <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>on</span>{' '}
            {row.service}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
            {formatAbsoluteTime(row.created_at)}
            {row.executed_by && <> · by {row.executed_by.slice(0, 10)}…</>}
          </div>
        </div>

        {/* Impact summary */}
        {row.succeeded ? (
          impact > 0 ? (
            <span style={styles.itemChip}>
              {renderIconByName('cube', 10, '#5c7080')}
              <span>{impact} object{impact !== 1 ? 's' : ''}</span>
            </span>
          ) : null
        ) : (
          <span style={{ ...styles.itemChip, background: 'rgba(205,66,70,0.08)', color: '#CD4246' }}>
            {renderIconByName('warning-sign', 10, '#CD4246')}
            <span>Failed</span>
          </span>
        )}

        {/* Duration */}
        <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #b0b8c4)', fontVariantNumeric: 'tabular-nums' }}>
          {formatDuration(row.duration_ms)}
        </span>

        {/* Chevron */}
        <span style={{ color: 'var(--ws-text-quaternary, #b0b8c4)', transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}>
          {renderIconByName('chevron-right', 12, 'currentColor')}
        </span>
      </div>

      {expanded && (
        <div style={styles.itemDetail}>
          {row.error && (
            <DetailRow label="Error">
              <span style={{ color: '#CD4246' }}>{row.error}</span>
            </DetailRow>
          )}
          <DetailRow label="Resource / Operation">
            <span>{row.resource} · {row.operation}</span>
          </DetailRow>
          <DetailRow label="Items produced">
            <span>{row.items_produced}</span>
          </DetailRow>
          {(row.objects_upserted + row.objects_updated + row.objects_skipped + row.error_count) > 0 && (
            <DetailRow label="Ontology sync">
              <span style={{ display: 'flex', gap: 10, fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ color: '#1A7F37' }}>+{row.objects_upserted} upserted</span>
                <span style={{ color: '#2d72d2' }}>~{row.objects_updated} updated</span>
                {row.objects_skipped > 0 && <span style={{ color: '#9A6700' }}>{row.objects_skipped} skipped</span>}
                {row.error_count > 0 && <span style={{ color: '#CD4246' }}>{row.error_count} errors</span>}
              </span>
            </DetailRow>
          )}
          {row.execution_id && (
            <DetailRow label="Execution ID">
              <code style={styles.code}>{row.execution_id}</code>
            </DetailRow>
          )}
          {row.report?.timing && (
            <DetailRow label="Timing">
              <span style={{ display: 'flex', gap: 10, fontVariantNumeric: 'tabular-nums' }}>
                <span>validation {row.report.timing.validationMs}ms</span>
                <span>service {row.report.timing.serviceMs}ms</span>
                <span>sync {row.report.timing.syncMs}ms</span>
              </span>
            </DetailRow>
          )}
          {row.report?.validation?.warnings?.length > 0 && (
            <DetailRow label="Warnings">
              <ul style={{ margin: 0, paddingLeft: 16, color: '#9A6700' }}>
                {row.report.validation.warnings.map((w: any, i: number) => (
                  <li key={i} style={{ fontSize: 12 }}>{w.message}</li>
                ))}
              </ul>
            </DetailRow>
          )}
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={styles.detailRow}>
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', letterSpacing: '0.04em', textTransform: 'uppercase', minWidth: 130 }}>
        {label}
      </span>
      <span style={{ flex: 1, fontSize: 12, color: 'var(--ws-text, #24292f)' }}>
        {children}
      </span>
    </div>
  );
}

function Empty({ icon, label }: { icon: string; label: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 12, padding: 40 }}>
      <span style={{ opacity: 0.3 }}>{renderIconByName(icon, 36, 'var(--ws-text-quaternary)')}</span>
      <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center', maxWidth: 320 }}>
        {label}
      </span>
    </div>
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function formatDuration(ms: number): string {
  if (!ms) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

function formatRelativeTime(iso: string): string {
  const now = Date.now();
  const then = Date.parse(iso);
  const delta = Math.max(0, now - then);
  const s = Math.floor(delta / 1000);
  if (s < 60)        return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60)        return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)        return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7)         return `${d}d ago`;
  return new Date(iso).toLocaleDateString();
}

function formatAbsoluteTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

// ============================================================================
// INLINE STYLES (keeps the panel self-contained like the other detail blocks)
// ============================================================================

const styles: Record<string, React.CSSProperties> = {
  kpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
    gap: 10,
  },
  kpiCard: {
    padding: '12px 14px',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
  },
  kpiHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  impactCard: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    overflow: 'hidden',
    background: 'var(--ws-bg-elevated, #fff)',
  },
  impactHeader: {
    display: 'flex', alignItems: 'center', gap: 6,
    padding: '10px 14px',
    fontSize: 12, fontWeight: 600, color: 'var(--ws-text-secondary, #57606a)',
    background: 'var(--ws-bg-subtle, #fafbfc)',
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  impactRow: {
    display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)',
  },
  impactCell: {
    padding: '14px 16px',
    borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
    display: 'flex', flexDirection: 'column', gap: 2,
  },
  timelineLabel: {
    fontSize: 11, fontWeight: 700, color: 'var(--ws-text-tertiary, #8b949e)',
    letterSpacing: '0.06em', textTransform: 'uppercase',
    marginBottom: 8,
  },
  timeline: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    overflow: 'hidden',
    background: 'var(--ws-bg-elevated, #fff)',
  },
  timelineFooter: {
    padding: '10px 14px',
    fontSize: 12,
    color: 'var(--ws-text-tertiary, #8b949e)',
    textAlign: 'center',
    borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
  },
  itemWrap: {
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
  },
  itemMain: {
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '12px 14px',
    cursor: 'pointer',
    transition: 'background 0.1s',
  },
  itemChip: {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    padding: '2px 8px', borderRadius: 10,
    fontSize: 11, fontWeight: 500,
    background: 'var(--ws-bg-subtle, #f6f8fa)',
    color: 'var(--ws-text-secondary, #57606a)',
  },
  itemDetail: {
    padding: '10px 14px 14px 32px',
    display: 'flex', flexDirection: 'column', gap: 8,
    background: 'var(--ws-bg-subtle, #fafbfc)',
    borderTop: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
  },
  detailRow: {
    display: 'flex', gap: 12, alignItems: 'flex-start',
  },
  code: {
    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
    fontSize: 11,
    padding: '2px 6px',
    borderRadius: 4,
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
};
