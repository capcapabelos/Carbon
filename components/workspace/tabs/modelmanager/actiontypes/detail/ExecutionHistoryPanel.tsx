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
import ExecutionTimelineView from './ExecutionTimelineView';
import ExecutionChainBanner from './ExecutionChainBanner';
import VersionBadge from './VersionBadge';
import IdempotencyBadge from './IdempotencyBadge';
import ResilienceBadge from './ResilienceBadge';
import DenialBadge from './DenialBadge';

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
  trace_id: string | null;
  root_trace_id: string | null;
  event_count: number;
  action_type_version_id: string | null;
  action_type_version_number: number | null;
  idempotency_key: string | null;
  canonical_payload_hash: string | null;
  idempotency_user_key: string | null;
  ttl_expires_at: string | null;
  hit_count: number;
  // Fase 3.8 — resiliencia operativa (contadores del event stream)
  retry_count: number;
  cb_blocked_count: number;
  rate_limited_count: number;
  recovered: boolean;
  exhausted: boolean;
  // Fase 4 — submission permissions
  error_code: string | null;
  denial_context: Record<string, any> | null;
  report: any;
  created_at: string;
}

interface Stats {
  total: number;
  succeeded: number;
  failed: number;
  lastRun: string | null;
  // Fase 4.8 — submission permissions
  denied?: number;
  deniedRatePct?: number;
  topDeniedReasons?: Array<{ reason: string; count: number }>;
  totals: {
    itemsProduced: number;
    objectsUpserted: number;
    objectsUpdated: number;
    objectsSkipped: number;
    errors: number;
  };
  avgDurationMs: number;
  // Fase 5.9 — expression aggregates (null si ningún run tuvo exprs).
  expressions?: {
    runsWithExpressions: number;
    evalCount:           number;
    successCount:        number;
    errorCount:          number;
    timeoutCount:        number;
    avgMsPerRun:         number;
  } | null;
  // Fase 6.10 — chains: causality metrics per action_type.
  chains?: {
    roots:            number;
    links:            number;
    chainsWithLinks:  number;  // chains con ≥2 nodos
    maxDepth:         number;
    avgDepth:         number;
  } | null;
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 960, margin: '0 auto', width: '100%' }}>
      {/* ── KPI strip ── */}
      <div style={styles.section}>
        <div style={styles.sectionHeader}>
          <span style={styles.sectionTitle}>
            {renderIconByName('dashboard', 14, '#5c7080')}
            Summary
          </span>
        </div>
        {(() => {
          // Fase 6.10 — grid dinámico: 4 base + 1 por cada KPI condicional.
          const hasDenied = (stats.denied ?? 0) > 0;
          const hasExpr   = !!stats.expressions && stats.expressions.evalCount > 0;
          const hasChains = !!stats.chains && stats.chains.chainsWithLinks > 0;
          const cols = 4 + (hasDenied ? 1 : 0) + (hasExpr ? 1 : 0) + (hasChains ? 1 : 0);
          return (
            <div style={{ ...styles.kpiGrid, gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
              <Kpi icon="play" label="Total runs" value={stats.total.toLocaleString()} tone="neutral" />
              <Kpi icon="tick-circle" label="Success rate"
                value={successRate !== null ? `${successRate}%` : '—'}
                tone={successRate !== null ? (successRate >= 95 ? 'success' : successRate >= 70 ? 'warning' : 'error') : 'neutral'} />
              <Kpi icon="stopwatch" label="Avg duration" value={formatDuration(stats.avgDurationMs)} tone="neutral" />
              {hasDenied && (
                <Kpi
                  icon="disable"
                  label="Denied"
                  value={stats.denied!.toLocaleString()}
                  sub={stats.deniedRatePct != null ? `${stats.deniedRatePct}% of total` : undefined}
                  tone="error"
                  title={(stats.topDeniedReasons ?? [])
                    .map(r => `${r.reason}: ${r.count}`)
                    .join('\n') || undefined}
                />
              )}
              {hasExpr && (
                <Kpi
                  icon="function"
                  label="Expressions"
                  value={stats.expressions!.evalCount.toLocaleString()}
                  sub={`avg ${stats.expressions!.avgMsPerRun}ms/run · ${stats.expressions!.runsWithExpressions} runs`}
                  tone={
                    (stats.expressions!.errorCount + stats.expressions!.timeoutCount) > 0
                      ? 'warning'
                      : 'success'
                  }
                  title={[
                    `Evaluated: ${stats.expressions!.evalCount}`,
                    `Success:   ${stats.expressions!.successCount}`,
                    `Errors:    ${stats.expressions!.errorCount}`,
                    `Timeouts:  ${stats.expressions!.timeoutCount}`,
                  ].join('\n')}
                />
              )}
              {hasChains && (
                <Kpi
                  icon="diagram-tree"
                  label="Chains"
                  value={stats.chains!.chainsWithLinks.toLocaleString()}
                  sub={`depth max ${stats.chains!.maxDepth} · avg ${stats.chains!.avgDepth}`}
                  tone="neutral"
                  title={[
                    `Chains with links: ${stats.chains!.chainsWithLinks}`,
                    `Chain links:       ${stats.chains!.links}`,
                    `Max depth:         ${stats.chains!.maxDepth}`,
                    `Avg depth:         ${stats.chains!.avgDepth}`,
                  ].join('\n')}
                />
              )}
              <Kpi icon="history" label="Last run"
                value={stats.lastRun ? formatRelativeTime(stats.lastRun) : '—'}
                tone="neutral" isLast />
            </div>
          );
        })()}
      </div>

      {/* ── Ontology impact ── */}
      <div style={styles.section}>
        <div style={styles.sectionHeader}>
          <span style={styles.sectionTitle}>
            {renderIconByName('cube', 14, '#5c7080')}
            Ontology impact
          </span>
        </div>
        <div style={styles.impactRow}>
          <ImpactCell label="Upserted" value={stats.totals.objectsUpserted} color="#1A7F37" />
          <ImpactCell label="Updated"  value={stats.totals.objectsUpdated}  color="#2d72d2" />
          <ImpactCell label="Skipped"  value={stats.totals.objectsSkipped}  color="#9A6700" />
          <ImpactCell label="Errors"   value={stats.totals.errors}          color="#CD4246" isLast />
        </div>
      </div>

      {/* ── Timeline ── */}
      <div style={styles.section}>
        <div style={styles.sectionHeader}>
          <span style={styles.sectionTitle}>
            {renderIconByName('history', 14, '#5c7080')}
            Recent executions
            <span style={styles.sectionCount}>{rows.length.toLocaleString()}</span>
          </span>
        </div>
        <div>
          {rows.map((row, idx) => (
            <ExecutionItem
              key={row.id}
              row={row}
              expanded={expanded.has(row.id)}
              onToggle={() => toggleExpanded(row.id)}
              isLast={idx === rows.length - 1 && stats.total <= rows.length}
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

function Kpi({ icon, label, value, sub, tone, isLast, title }: {
  icon: string; label: string; value: string;
  sub?: string;
  tone: 'neutral' | 'success' | 'warning' | 'error';
  isLast?: boolean;
  /** Tooltip (útil para breakdowns — ej. top denied reasons). */
  title?: string;
}) {
  const toneFg = {
    neutral: 'var(--ws-text, #24292f)',
    success: '#1A7F37',
    warning: '#9A6700',
    error:   '#CD4246',
  }[tone];
  const toneAccent = {
    neutral: '#5c7080',
    success: '#1A7F37',
    warning: '#9A6700',
    error:   '#CD4246',
  }[tone];

  return (
    <div
      title={title}
      style={{ ...styles.kpiCell, ...(isLast ? { borderRight: 'none' } : null) }}
    >
      <div style={styles.kpiLabel}>
        {renderIconByName(icon, 12, toneAccent)}
        <span>{label}</span>
      </div>
      <div style={{ fontSize: 20, fontWeight: 600, color: toneFg, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 500, marginTop: -2 }}>
          {sub}
        </div>
      )}
    </div>
  );
}

function ImpactCell({ label, value, color, isLast }: { label: string; value: number; color: string; isLast?: boolean }) {
  return (
    <div style={{ ...styles.impactCell, ...(isLast ? { borderRight: 'none' } : null) }}>
      <div style={{ fontSize: 20, fontWeight: 600, color, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>
        {value.toLocaleString()}
      </div>
      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--ws-text-tertiary, #8b949e)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        {label}
      </div>
    </div>
  );
}

function ExecutionItem({ row, expanded, onToggle, isLast }: {
  row: ExecutionRow; expanded: boolean; onToggle: () => void; isLast?: boolean;
}) {
  const impact = row.objects_upserted + row.objects_updated;

  return (
    <div style={{ ...styles.itemWrap, ...(isLast ? { borderBottom: 'none' } : null) }}>
      <div style={styles.itemMain} onClick={onToggle}
        onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
        {/* Status dot */}
        <span style={{
          width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
          background: row.succeeded ? '#1A7F37' : '#CD4246',
          boxShadow: row.succeeded ? '0 0 0 3px rgba(26,127,55,0.15)' : '0 0 0 3px rgba(205,66,70,0.15)',
        }} />

        {/* Operation + service */}
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: 8,
            fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)',
            overflow: 'hidden', whiteSpace: 'nowrap',
          }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {row.operation} <span style={{ color: 'var(--ws-text-tertiary, #8b949e)' }}>on</span>{' '}
              {row.service}
            </span>
            {row.action_type_version_number != null && (
              <VersionBadge
                versionNumber={row.action_type_version_number}
                tone="historic"
                size="sm"
                title={row.action_type_version_id ?? undefined}
              />
            )}
            {row.idempotency_key && (
              <IdempotencyBadge
                tone="armed"
                size="sm"
                title={`idempotency_key: ${row.idempotency_key}`}
              />
            )}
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
        ) : row.error_code === 'PERMISSION_DENIED' ? (
          /* Fase 4 — denial reemplaza el chip genérico "Failed" con razón
             canónica del submission guard, en vez del genérico de error. */
          <DenialBadge
            reason={(row.denial_context?.reason as string | undefined) ?? 'PERMISSION_DENIED'}
            details={row.denial_context}
            size="sm"
          />
        ) : (
          <span style={{ ...styles.itemChip, background: 'rgba(205,66,70,0.08)', color: '#CD4246' }}>
            {renderIconByName('warning-sign', 10, '#CD4246')}
            <span>Failed</span>
          </span>
        )}

        {/* Fase 2 — replays chip: "esta execution original fue replayada N veces" */}
        {row.hit_count > 0 && (
          <IdempotencyBadge tone="hits" count={row.hit_count} size="sm" />
        )}

        {/* Fase 3.8 — Resiliencia operativa: chips condicionales. Cada uno
            aparece sólo si el event stream lo registra, manteniendo el row
            limpio cuando la ejecución fluyó sin obstáculos. */}
        {row.recovered && (
          <ResilienceBadge tone="recovered" size="sm" title="Retry succeeded where a prior attempt failed" />
        )}
        {row.retry_count > 0 && !row.recovered && (
          <ResilienceBadge tone="retried" count={row.retry_count} size="sm" />
        )}
        {row.cb_blocked_count > 0 && (
          <ResilienceBadge tone="cb-blocked" count={row.cb_blocked_count} size="sm" title="Circuit breaker rejected before reaching the service" />
        )}
        {row.rate_limited_count > 0 && (
          <ResilienceBadge tone="rate-limited" count={row.rate_limited_count} size="sm" title="Local rate limiter bucket was empty" />
        )}
        {row.exhausted && (
          <ResilienceBadge tone="exhausted" size="sm" title="Retry budget fully consumed" />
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
          {/* Chain banner — sólo aparece si root_trace_id agrupa >1 ejecuciones */}
          {row.trace_id && (
            <ExecutionChainBanner traceId={row.trace_id} currentExecutionId={row.id} />
          )}

          {/* Timeline waterfall — corazón de la observabilidad Fase 0 */}
          <ExecutionTimelineView
            executionId={row.id}
            isRunning={!row.succeeded && !row.error && row.duration_ms === 0}
          />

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
  // ── Section card chrome — mirrors objecttype.module.css .section / .sectionHeader ──
  section: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    overflow: 'hidden',
    background: 'var(--ws-bg-elevated, #fff)',
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  sectionTitle: {
    display: 'flex', alignItems: 'center', gap: 8,
    fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)',
  },
  sectionCount: {
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
    fontSize: 11, fontWeight: 600,
    padding: '1px 6px', borderRadius: 10,
  },

  // ── KPI strip (inside a section) ──
  kpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(4, 1fr)',
  },
  kpiCell: {
    padding: '14px 16px',
    borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
    display: 'flex', flexDirection: 'column', gap: 6,
  },
  kpiLabel: {
    display: 'flex', alignItems: 'center', gap: 6,
    fontSize: 11, fontWeight: 600, letterSpacing: '0.04em',
    textTransform: 'uppercase',
    color: 'var(--ws-text-tertiary, #8b949e)',
  },

  // ── Ontology impact row ──
  impactRow: {
    display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)',
  },
  impactCell: {
    padding: '14px 16px',
    borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
    display: 'flex', flexDirection: 'column', gap: 2,
  },

  // ── Timeline items ──
  timelineFooter: {
    padding: '10px 14px',
    fontSize: 12,
    color: 'var(--ws-text-tertiary, #8b949e)',
    textAlign: 'center',
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
    background: 'var(--ws-bg, #fafbfc)',
  },
  itemWrap: {
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
  },
  itemMain: {
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '10px 14px',
    cursor: 'pointer',
    transition: 'background 0.1s',
  },
  itemChip: {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    padding: '2px 8px', borderRadius: 10,
    fontSize: 11, fontWeight: 500,
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
  },
  itemDetail: {
    padding: '12px 14px 14px 36px',
    display: 'flex', flexDirection: 'column', gap: 10,
    background: 'var(--ws-bg, #fafbfc)',
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
  },
  detailRow: {
    display: 'flex', gap: 12, alignItems: 'flex-start',
  },
  code: {
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    fontSize: 11,
    padding: '2px 6px',
    borderRadius: 4,
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
};
