// ═══════════════════════════════════════════════════════════════════
// ExecutionTimelineView.tsx
//
// Fase 0.7 — Waterfall atómico de una ejecución.
//
// Consume /api/actiontypes/executions/[id]/timeline. Renderiza cada
// span como una barra posicionada proporcionalmente al offset y
// duración dentro de la ejecución total. Nesting por parentSpanId →
// indentación visual. Click en un span expande su payload.
//
// Diseño
// ──────
// · Colores por familia de phase (validate, delegate, ot_sync, batch,
//   persist, load, input_mapping, output_mapping, probe_size, enqueue,
//   worker). `failed` sobrescribe a rojo.
// · Orden: DFS desde raíces (parentSpanId sin match en el conjunto)
//   para que las rows respeten la jerarquía visual.
// · standaloneEvents se muestran como marcadores verticales sobre la
//   barra de tiempo (tier_decision, batch.*, ot_sync.row.*, legacy.*).
// · Auto-refresh cada 2s si la ejecución está en curso (event_count
//   sigue creciendo y no hay execution.completed ni execution.failed).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import VersionBadge from './VersionBadge';

// ── Types ─────────────────────────────────────────────────────────

interface TimelineSpan {
  spanId: string;
  parentSpanId: string | null;
  phase: string;
  level: string;
  tsStart: string;
  tsEnd: string;
  durationMs: number;
  offsetMs: number;
  startPayload: Record<string, any>;
  endPayload: Record<string, any>;
  status: 'completed' | 'failed' | 'open' | 'point';
  source: string;
}

interface StandaloneEvent {
  spanId: string;
  parentSpanId: string | null;
  phase: string;
  level: string;
  ts: string;
  offsetMs: number;
  durationMs: number | null;
  payload: Record<string, any>;
  source: string;
}

interface TimelineResponse {
  execution: {
    id: string;
    actionTypeId: string;
    traceId: string;
    rootTraceId: string;
    startedAt: string | null;
    endedAt: string | null;
    durationMs: number;
    succeeded: boolean;
    eventCount: number;
    actionTypeVersionId: string | null;
    actionTypeVersionNumber: number | null;
  };
  spans: TimelineSpan[];
  standaloneEvents: StandaloneEvent[];
}

interface Props {
  executionId: string;
  isRunning?: boolean;  // si true, auto-refresh cada 2s
}

// ── Phase → color category ────────────────────────────────────────

const PHASE_COLORS: Record<string, string> = {
  execution:       '#2d72d2',
  load:            '#5c7080',
  validate:        '#2d72d2',
  input_mapping:   '#8A63D2',
  output_mapping:  '#8A63D2',
  probe_size:      '#9a6700',
  delegate:        '#8A63D2',
  ot_sync:         '#1A7F37',
  batch:           '#0d8c9c',
  enqueue:         '#9a6700',
  worker:          '#215db0',
  persist:         '#5c7080',
  idempotency:     '#0a6775',  // Fase 2 — teal marca replays y dedupe
  // Fase 3 — resiliencia operativa: paleta distintiva por familia
  rate_limit:      '#006670',  // teal profundo (distinto del idempotency)
  circuit_breaker: '#8e276a',  // magenta — "operador debe mirar"
};

const PHASE_ICONS: Record<string, string> = {
  execution:       'play',
  load:            'download',
  validate:        'tick',
  input_mapping:   'arrow-right',
  output_mapping:  'arrow-left',
  probe_size:      'ruler',
  delegate:        'exchange',
  ot_sync:         'cube',
  batch:           'layers',
  enqueue:         'time',
  worker:          'cog',
  persist:         'floppy-disk',
  tier_decision:   'flag',
  idempotency:     'duplicate',
  // Fase 3
  rate_limit:      'time',
  circuit_breaker: 'disable',
};

function phaseCategory(phase: string): string {
  const base = phase.split('.')[0];
  return base;
}

function phaseColor(phase: string, failed: boolean): string {
  if (failed) return '#CD4246';
  return PHASE_COLORS[phaseCategory(phase)] || '#5c7080';
}

function phaseIcon(phase: string): string {
  const cat = phaseCategory(phase);
  return PHASE_ICONS[cat] || 'dot';
}

// ── DFS tree ordering ─────────────────────────────────────────────

interface OrderedSpan {
  span: TimelineSpan;
  depth: number;
}

function orderSpansByTree(spans: TimelineSpan[]): OrderedSpan[] {
  const byId = new Map<string, TimelineSpan>();
  for (const s of spans) byId.set(s.spanId, s);

  const childrenOf = new Map<string | null, TimelineSpan[]>();
  for (const s of spans) {
    const parentKey = s.parentSpanId && byId.has(s.parentSpanId) ? s.parentSpanId : null;
    const list = childrenOf.get(parentKey) || [];
    list.push(s);
    childrenOf.set(parentKey, list);
  }

  // Sort children by offset
  for (const list of childrenOf.values()) {
    list.sort((a, b) => a.offsetMs - b.offsetMs);
  }

  const ordered: OrderedSpan[] = [];
  const walk = (parent: string | null, depth: number) => {
    const kids = childrenOf.get(parent) || [];
    for (const kid of kids) {
      ordered.push({ span: kid, depth });
      walk(kid.spanId, depth + 1);
    }
  };
  walk(null, 0);

  return ordered;
}

// ═════════════════════════════════════════════════════════════════
// COMPONENT
// ═════════════════════════════════════════════════════════════════

export default function ExecutionTimelineView({ executionId, isRunning }: Props) {
  const [data, setData] = useState<TimelineResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedSpan, setExpandedSpan] = useState<string | null>(null);
  const [expandedEvent, setExpandedEvent] = useState<string | null>(null);

  // ── Fetch + polling ──
  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch(`/api/actiontypes/executions/${executionId}/timeline`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Failed to load timeline');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();

    if (isRunning) {
      const id = setInterval(load, 2000);
      return () => { cancelled = true; clearInterval(id); };
    }

    return () => { cancelled = true; };
  }, [executionId, isRunning]);

  const ordered = useMemo(() => data ? orderSpansByTree(data.spans) : [], [data]);

  if (loading && !data) {
    return <Skeleton label="Loading timeline…" />;
  }
  if (error) {
    return <Skeleton label={`Timeline failed: ${error}`} tone="error" />;
  }
  if (!data) return null;

  const { execution, spans, standaloneEvents } = data;
  const total = Math.max(1, execution.durationMs); // avoid /0

  return (
    <div style={styles.root}>
      {/* ── Header ── */}
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <span style={styles.headerIcon}>
            {renderIconByName('timeline-area-chart', 14, '#5c7080')}
          </span>
          <span style={styles.headerTitle}>Timeline</span>
          <span style={styles.headerCount}>
            {spans.length} span{spans.length !== 1 ? 's' : ''}
            {standaloneEvents.length > 0 && ` · ${standaloneEvents.length} event${standaloneEvents.length !== 1 ? 's' : ''}`}
          </span>
        </div>
        <div style={styles.headerRight}>
          {execution.actionTypeVersionNumber != null && (
            <VersionBadge
              versionNumber={execution.actionTypeVersionNumber}
              tone="historic"
              size="sm"
              title={execution.actionTypeVersionId ?? undefined}
            />
          )}
          <code style={styles.traceId}>{execution.traceId.slice(0, 8)}…{execution.traceId.slice(-4)}</code>
          <span style={styles.headerDuration}>{formatDuration(execution.durationMs)}</span>
        </div>
      </div>

      {/* ── Standalone events strip (above the waterfall) ── */}
      {standaloneEvents.length > 0 && (
        <div style={styles.markersRow}>
          <div style={styles.markersLane}>
            {standaloneEvents.map(ev => (
              <EventMarker
                key={`${ev.spanId}-${ev.phase}-${ev.ts}`}
                event={ev}
                totalMs={total}
                expanded={expandedEvent === `${ev.spanId}:${ev.phase}`}
                onToggle={() => setExpandedEvent(
                  expandedEvent === `${ev.spanId}:${ev.phase}` ? null : `${ev.spanId}:${ev.phase}`,
                )}
              />
            ))}
          </div>
        </div>
      )}

      {/* ── Waterfall body ── */}
      <div style={styles.body}>
        {ordered.length === 0 ? (
          <div style={styles.empty}>No spans yet — waiting for first event…</div>
        ) : (
          ordered.map(({ span, depth }) => (
            <SpanRow
              key={span.spanId}
              span={span}
              depth={depth}
              totalMs={total}
              expanded={expandedSpan === span.spanId}
              onToggle={() => setExpandedSpan(expandedSpan === span.spanId ? null : span.spanId)}
            />
          ))
        )}
      </div>

      {/* ── Footer: scale reference ── */}
      <div style={styles.scaleRow}>
        <span style={styles.scaleTick}>0ms</span>
        <span style={styles.scaleLine} />
        <span style={styles.scaleTick}>{formatDuration(total)}</span>
      </div>

      {/* ── Expanded event detail (inline below everything) ── */}
      {expandedEvent && (() => {
        const ev = standaloneEvents.find(e => `${e.spanId}:${e.phase}` === expandedEvent);
        if (!ev) return null;
        return (
          <div style={styles.inlinePayload}>
            <div style={styles.inlinePayloadTitle}>
              {ev.phase}
              <span style={{ color: '#5c7080', fontWeight: 400 }}> · {new Date(ev.ts).toLocaleTimeString()}</span>
            </div>
            <pre style={styles.inlinePre}>{JSON.stringify(ev.payload, null, 2)}</pre>
          </div>
        );
      })()}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════
// SUBCOMPONENTS
// ═════════════════════════════════════════════════════════════════

function SpanRow({ span, depth, totalMs, expanded, onToggle }: {
  span: TimelineSpan;
  depth: number;
  totalMs: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const left   = (span.offsetMs / totalMs) * 100;
  const width  = Math.max(0.4, (span.durationMs / totalMs) * 100);
  const failed = span.status === 'failed';
  const open   = span.status === 'open';
  const color  = phaseColor(span.phase, failed);
  const indent = depth * 14;

  return (
    <>
      <div style={{ ...styles.spanRow, ...(expanded ? { background: 'var(--ws-bg-hover, rgba(0,0,0,0.03))' } : null) }}
        onClick={onToggle}
        onMouseEnter={e => { if (!expanded) (e.currentTarget as HTMLDivElement).style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.02))'; }}
        onMouseLeave={e => { if (!expanded) (e.currentTarget as HTMLDivElement).style.background = 'transparent'; }}
      >
        {/* Label column */}
        <div style={{ ...styles.spanLabel, paddingLeft: 12 + indent }}>
          {depth > 0 && <span style={styles.treeGlyph}>└</span>}
          <span style={{ color, display: 'inline-flex', alignItems: 'center' }}>
            {renderIconByName(phaseIcon(span.phase), 11, color)}
          </span>
          <span style={styles.spanPhase} title={span.phase}>{span.phase}</span>
          {open && <span style={styles.openBadge}>open</span>}
          {failed && <span style={styles.failedBadge}>failed</span>}
        </div>

        {/* Bar column */}
        <div style={styles.barTrack}>
          <div style={{
            ...styles.bar,
            left:  `${left}%`,
            width: `${width}%`,
            background: failed
              ? 'linear-gradient(90deg, #CD4246 0%, #e5484d 100%)'
              : `linear-gradient(90deg, ${color}cc 0%, ${color} 100%)`,
            boxShadow: failed ? '0 0 0 1px rgba(205,66,70,0.2)' : `0 0 0 1px ${color}20`,
          }}>
            {width > 18 && (
              <span style={styles.barLabel}>{formatDuration(span.durationMs)}</span>
            )}
          </div>
        </div>

        {/* Right duration */}
        <div style={styles.spanDuration}>{formatDuration(span.durationMs)}</div>
      </div>

      {expanded && (
        <div style={styles.spanDetail}>
          <div style={styles.detailGrid}>
            <DetailSnippet title="Start" ts={span.tsStart} payload={span.startPayload} accent={color} />
            <DetailSnippet title={failed ? 'Failed' : 'End'} ts={span.tsEnd} payload={span.endPayload} accent={failed ? '#CD4246' : color} />
          </div>
          <div style={styles.detailMeta}>
            <span><b>span</b> <code>{span.spanId}</code></span>
            {span.parentSpanId && <span><b>parent</b> <code>{span.parentSpanId}</code></span>}
            <span><b>source</b> {span.source}</span>
            <span><b>offset</b> {formatDuration(span.offsetMs)}</span>
          </div>
        </div>
      )}
    </>
  );
}

function DetailSnippet({ title, ts, payload, accent }: {
  title: string; ts: string; payload: Record<string, any>; accent: string;
}) {
  const hasPayload = payload && Object.keys(payload).length > 0;
  return (
    <div style={styles.snippet}>
      <div style={{ ...styles.snippetHeader, color: accent }}>
        <strong>{title}</strong>
        <span style={{ color: '#8b949e', fontWeight: 400, fontSize: 11 }}>
          {new Date(ts).toLocaleTimeString(undefined, { hour12: false })}.{new Date(ts).getMilliseconds().toString().padStart(3, '0')}
        </span>
      </div>
      {hasPayload
        ? <pre style={styles.snippetPre}>{JSON.stringify(payload, null, 2)}</pre>
        : <div style={styles.snippetEmpty}>no payload</div>
      }
    </div>
  );
}

function EventMarker({ event, totalMs, expanded, onToggle }: {
  event: StandaloneEvent;
  totalMs: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const left = (event.offsetMs / totalMs) * 100;
  // Resolución de color: errores y warnings sobrescriben; luego phase family,
  // y por último default info-blue. Esto hace que idempotency.hit sea teal
  // sin perder la semántica "error → rojo" para eventos problemáticos.
  const errorColor = event.level === 'error' ? '#CD4246'
    : event.level === 'warn' ? '#9A6700'
    : null;
  const phaseCat = phaseCategory(event.phase);
  const color = errorColor ?? PHASE_COLORS[phaseCat] ?? '#2d72d2';

  return (
    <div
      style={{ ...styles.marker, left: `${left}%`, borderColor: color, background: expanded ? color : `${color}1a` }}
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      title={`${event.phase} @ ${formatDuration(event.offsetMs)}`}
    >
      <span style={{ width: 5, height: 5, borderRadius: '50%', background: color }} />
    </div>
  );
}

function Skeleton({ label, tone }: { label: string; tone?: 'error' }) {
  return (
    <div style={{ ...styles.skeleton, color: tone === 'error' ? '#CD4246' : '#5c7080' }}>
      {renderIconByName(tone === 'error' ? 'warning-sign' : 'refresh', 13, tone === 'error' ? '#CD4246' : '#5c7080')}
      <span>{label}</span>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════
// HELPERS
// ═════════════════════════════════════════════════════════════════

function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms === 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}

// ═════════════════════════════════════════════════════════════════
// STYLES
// ═════════════════════════════════════════════════════════════════

const styles: Record<string, React.CSSProperties> = {
  root: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    background: 'var(--ws-bg-elevated, #fff)',
    overflow: 'hidden',
  },

  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '10px 14px',
    background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 8 },
  headerIcon: { display: 'inline-flex' },
  headerTitle: { fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)' },
  headerCount: {
    fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)',
    padding: '2px 8px', borderRadius: 10,
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.04))',
  },
  headerRight: { display: 'flex', alignItems: 'center', gap: 10 },
  traceId: {
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    fontSize: 10,
    padding: '2px 6px', borderRadius: 4,
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
  },
  headerDuration: {
    fontSize: 12, fontWeight: 600,
    color: 'var(--ws-text-secondary, #57606a)',
    fontVariantNumeric: 'tabular-nums',
  },

  // ── Markers strip ──
  markersRow: {
    position: 'relative',
    height: 18,
    borderBottom: '1px dashed var(--ws-border-subtle, rgba(0,0,0,0.04))',
    background: 'var(--ws-bg, #fafbfc)',
  },
  markersLane: {
    position: 'relative',
    height: '100%',
    marginLeft: 220, // align with bar track
    marginRight: 72,
  },
  marker: {
    position: 'absolute',
    top: '50%',
    transform: 'translate(-50%, -50%)',
    width: 11, height: 11,
    border: '1.5px solid',
    borderRadius: '50%',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: 'pointer',
    transition: 'all 0.15s',
  },

  // ── Body (waterfall) ──
  body: {
    display: 'flex', flexDirection: 'column',
    maxHeight: 480, overflowY: 'auto',
  },
  empty: {
    padding: 20,
    fontSize: 12,
    color: 'var(--ws-text-tertiary, #8b949e)',
    textAlign: 'center',
  },

  spanRow: {
    display: 'grid',
    gridTemplateColumns: '220px 1fr 72px',
    alignItems: 'center',
    minHeight: 30,
    padding: '4px 0',
    cursor: 'pointer',
    transition: 'background 0.1s',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.02))',
  },
  spanLabel: {
    display: 'flex', alignItems: 'center', gap: 6,
    overflow: 'hidden',
  },
  treeGlyph: {
    color: 'var(--ws-text-quaternary, #b0b8c4)',
    fontSize: 11, width: 10, textAlign: 'center', flexShrink: 0,
  },
  spanPhase: {
    fontSize: 12,
    color: 'var(--ws-text, #24292f)',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  openBadge: {
    fontSize: 9, padding: '1px 5px', borderRadius: 3,
    background: 'rgba(154,103,0,0.12)', color: '#9A6700',
    textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600,
  },
  failedBadge: {
    fontSize: 9, padding: '1px 5px', borderRadius: 3,
    background: 'rgba(205,66,70,0.12)', color: '#CD4246',
    textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600,
  },

  barTrack: {
    position: 'relative',
    height: 18,
    margin: '0 16px',
    background: 'var(--ws-bg, rgba(0,0,0,0.02))',
    borderRadius: 4,
  },
  bar: {
    position: 'absolute',
    top: 0, bottom: 0,
    borderRadius: 4,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: '#fff',
    fontSize: 10, fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
    overflow: 'hidden',
    transition: 'width 0.2s',
  },
  barLabel: {
    color: '#fff',
    padding: '0 6px',
    textShadow: '0 1px 0 rgba(0,0,0,0.2)',
    whiteSpace: 'nowrap',
  },
  spanDuration: {
    fontSize: 11, fontWeight: 500,
    color: 'var(--ws-text-secondary, #57606a)',
    textAlign: 'right',
    paddingRight: 12,
    fontVariantNumeric: 'tabular-nums',
  },

  // ── Span expanded detail ──
  spanDetail: {
    padding: '10px 16px 12px',
    background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
    display: 'flex', flexDirection: 'column', gap: 8,
  },
  detailGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 10,
  },
  snippet: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 6,
    background: 'var(--ws-bg-elevated, #fff)',
    overflow: 'hidden',
  },
  snippetHeader: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '6px 10px',
    fontSize: 12,
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
    background: 'var(--ws-bg, #fafbfc)',
  },
  snippetPre: {
    margin: 0,
    padding: 10,
    fontSize: 11,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    color: 'var(--ws-text, #24292f)',
    overflow: 'auto',
    maxHeight: 220,
    lineHeight: 1.45,
  },
  snippetEmpty: {
    padding: 10,
    fontSize: 11,
    fontStyle: 'italic',
    color: 'var(--ws-text-tertiary, #8b949e)',
  },
  detailMeta: {
    display: 'flex', gap: 16, flexWrap: 'wrap',
    fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },

  // ── Inline payload for standalone events ──
  inlinePayload: {
    padding: '10px 16px 14px',
    background: 'var(--ws-bg, #fafbfc)',
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
  },
  inlinePayloadTitle: {
    fontSize: 12, fontWeight: 600, marginBottom: 6,
    color: 'var(--ws-text, #24292f)',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  inlinePre: {
    margin: 0,
    padding: 10,
    fontSize: 11,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    color: 'var(--ws-text, #24292f)',
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 4,
    overflow: 'auto',
    maxHeight: 260,
    lineHeight: 1.45,
  },

  // ── Scale footer ──
  scaleRow: {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '6px 16px',
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
    background: 'var(--ws-bg, #fafbfc)',
    fontSize: 10,
    color: 'var(--ws-text-tertiary, #8b949e)',
    fontVariantNumeric: 'tabular-nums',
  },
  scaleTick: { flexShrink: 0 },
  scaleLine: {
    flex: 1, height: 1, background: 'var(--ws-border, rgba(0,0,0,0.06))',
  },

  // ── Skeleton / error ──
  skeleton: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
    padding: 24,
    fontSize: 12,
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    background: 'var(--ws-bg-elevated, #fff)',
  },
};
