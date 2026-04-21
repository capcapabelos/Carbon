// ═══════════════════════════════════════════════════════════════════
// ExecutionChainBanner.tsx
//
// Fase 0.7 — Banner compacto que anuncia cuando una ejecución forma
// parte de una cadena (canvas workflow con N action types, o una
// ejecución anidada). Click → expande la cadena completa (swim lanes
// cronológicos).
//
// Sólo aparece si existen múltiples ejecuciones con el mismo
// root_trace_id (la cadena real tiene >1 nodo).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useState } from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import VersionBadge from './VersionBadge';

// ── Types ─────────────────────────────────────────────────────────

interface ChainExecution {
  id: string;
  actionTypeId: string;
  traceId: string;
  rootTraceId: string;
  service: string;
  resource: string;
  operation: string;
  succeeded: boolean;
  error: string | null;
  itemsProduced: number;
  objectsUpserted: number;
  objectsUpdated: number;
  errorCount: number;
  durationMs: number;
  eventCount: number;
  actionTypeVersionId: string | null;
  actionTypeVersionNumber: number | null;
  startedAt: string;
  offsetMs: number;
}

interface ChainResponse {
  rootTraceId: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  executions: ChainExecution[];
  counts: { total: number; succeeded: number; failed: number };
}

interface Props {
  traceId: string;
  currentExecutionId: string;
}

// ═════════════════════════════════════════════════════════════════
// COMPONENT
// ═════════════════════════════════════════════════════════════════

export default function ExecutionChainBanner({ traceId, currentExecutionId }: Props) {
  const [data, setData] = useState<ChainResponse | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/actiontypes/traces/${traceId}?scope=chain`)
      .then(r => r.ok ? r.json() : null)
      .then(json => { if (!cancelled && json && !json.error) setData(json); })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [traceId]);

  if (error || !data || data.executions.length <= 1) return null;

  const { counts, executions, durationMs } = data;
  const failed = counts.failed > 0;

  return (
    <div style={styles.root}>
      <div
        style={{ ...styles.header, cursor: 'pointer' }}
        onClick={() => setExpanded(x => !x)}
      >
        <span style={styles.headerLeft}>
          {renderIconByName('layers', 13, failed ? '#CD4246' : '#2d72d2')}
          <span style={styles.title}>
            Part of a chain · {counts.total} executions
          </span>
          <span style={styles.summary}>
            {counts.succeeded} ok
            {counts.failed > 0 && <> · <span style={{ color: '#CD4246' }}>{counts.failed} failed</span></>}
            <span style={{ color: '#8b949e' }}> · {formatDuration(durationMs)}</span>
          </span>
        </span>
        <span style={{ transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}>
          {renderIconByName('chevron-right', 12, '#8b949e')}
        </span>
      </div>

      {expanded && (
        <div style={styles.lanes}>
          {executions.map(ex => (
            <ChainLane
              key={ex.id}
              exec={ex}
              totalMs={durationMs}
              isCurrent={ex.id === currentExecutionId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════
// SUBCOMPONENTS
// ═════════════════════════════════════════════════════════════════

function ChainLane({ exec, totalMs, isCurrent }: {
  exec: ChainExecution;
  totalMs: number;
  isCurrent: boolean;
}) {
  const left  = (exec.offsetMs / Math.max(1, totalMs)) * 100;
  const width = Math.max(0.6, (exec.durationMs / Math.max(1, totalMs)) * 100);
  const color = exec.succeeded ? '#1A7F37' : '#CD4246';

  return (
    <div style={{
      ...styles.lane,
      ...(isCurrent ? { background: 'var(--ws-bg-hover, rgba(45,114,210,0.06))' } : null),
    }}>
      <div style={styles.laneLabel} title={`${exec.service} · ${exec.operation}`}>
        {isCurrent && <span style={styles.currentDot} />}
        <span style={styles.laneService}>{exec.service}</span>
        <span style={styles.laneOp}>{exec.operation}</span>
        {exec.actionTypeVersionNumber != null && (
          <VersionBadge
            versionNumber={exec.actionTypeVersionNumber}
            tone="historic"
            size="sm"
            title={exec.actionTypeVersionId ?? undefined}
          />
        )}
      </div>
      <div style={styles.laneTrack}>
        <div style={{
          ...styles.laneBar,
          left: `${left}%`,
          width: `${width}%`,
          background: `linear-gradient(90deg, ${color}cc 0%, ${color} 100%)`,
          boxShadow: `0 0 0 1px ${color}20`,
        }} />
      </div>
      <div style={styles.laneRight}>
        <span style={styles.laneMetric}>{formatDuration(exec.durationMs)}</span>
        {exec.objectsUpserted + exec.objectsUpdated > 0 && (
          <span style={styles.laneChip}>
            {renderIconByName('cube', 9, '#5c7080')}
            {exec.objectsUpserted + exec.objectsUpdated}
          </span>
        )}
        {exec.errorCount > 0 && (
          <span style={{ ...styles.laneChip, color: '#CD4246', background: 'rgba(205,66,70,0.08)' }}>
            {exec.errorCount} err
          </span>
        )}
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════
// HELPERS
// ═════════════════════════════════════════════════════════════════

function formatDuration(ms: number): string {
  if (!ms) return '—';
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
    marginBottom: 10,
  },
  header: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '8px 14px',
    background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
  },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 8 },
  title: { fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #24292f)' },
  summary: { fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)' },

  lanes: { display: 'flex', flexDirection: 'column', padding: '6px 0' },
  lane: {
    display: 'grid',
    gridTemplateColumns: '180px 1fr 150px',
    alignItems: 'center',
    padding: '4px 0',
    transition: 'background 0.1s',
  },
  laneLabel: {
    display: 'flex', alignItems: 'center', gap: 6,
    paddingLeft: 14, fontSize: 11,
    overflow: 'hidden',
  },
  currentDot: {
    width: 6, height: 6, borderRadius: '50%',
    background: '#2d72d2',
    flexShrink: 0,
  },
  laneService: {
    fontWeight: 600, color: 'var(--ws-text, #24292f)',
    textTransform: 'uppercase', letterSpacing: '0.03em', fontSize: 10,
  },
  laneOp: {
    color: 'var(--ws-text-secondary, #57606a)',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
  },
  laneTrack: {
    position: 'relative',
    height: 14,
    margin: '0 12px',
    background: 'var(--ws-bg, rgba(0,0,0,0.02))',
    borderRadius: 3,
  },
  laneBar: {
    position: 'absolute',
    top: 0, bottom: 0,
    borderRadius: 3,
  },
  laneRight: {
    display: 'flex', alignItems: 'center', gap: 6,
    justifyContent: 'flex-end',
    paddingRight: 14,
    fontSize: 10,
    color: 'var(--ws-text-secondary, #57606a)',
    fontVariantNumeric: 'tabular-nums',
  },
  laneMetric: { fontWeight: 600 },
  laneChip: {
    display: 'inline-flex', alignItems: 'center', gap: 3,
    padding: '1px 5px', borderRadius: 8,
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.04))',
    fontSize: 10,
  },
};
