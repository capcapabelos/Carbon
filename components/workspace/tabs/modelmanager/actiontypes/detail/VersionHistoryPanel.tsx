// ═══════════════════════════════════════════════════════════════════
// VersionHistoryPanel.tsx
//
// Fase 1.6 — Crown piece. Historial completo de versiones de un
// action_type con timeline expandible, KPIs, y diff side-by-side.
//
// Responsabilidades
// ─────────────────
// · KPI strip: total versions, current, creado, última edición
// · Timeline inversa (más nueva primero)
//     - Cada fila: VersionBadge · timestamp · actor · hash · execution count
//     - Click expande el snapshot completo
//     - Botón "View diff ↔ v_(n-1)" (si existe antecesor)
// · Modal-less diff: inline, side-by-side JSON, con highlight de cambios
//
// Diseño alineado con ExecutionHistoryPanel.tsx (sección + KPI + timeline).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import VersionBadge from './VersionBadge';
import IdempotencyBadge from './IdempotencyBadge';

// ── Types ─────────────────────────────────────────────────────────

interface VersionRecord {
  id: string;
  versionNumber: number;
  configHash: string;
  config: Record<string, any>;
  submission: Record<string, any>;
  kind: string;
  operation: string;
  targetObjectTypeId: string | null;
  targetLinkTypeId: string | null;
  createdBy: string | null;
  createdAt: string;
  current: boolean;
  executionCount: number;
  hitCount: number;
}

interface VersionsResponse {
  actionType: {
    id: string;
    name: string;
    kind: string;
    operation: string;
    currentVersionId: string | null;
    currentVersionNumber: number;
  };
  versions: VersionRecord[];
  totalVersions: number;
}

interface Props {
  actionTypeId: string;
}

// ═════════════════════════════════════════════════════════════════
// COMPONENT
// ═════════════════════════════════════════════════════════════════

export default function VersionHistoryPanel({ actionTypeId }: Props) {
  const [data, setData] = useState<VersionsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedVersion, setExpandedVersion] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/api/actiontypes/${actionTypeId}/versions`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(json => { if (!cancelled) setData(json); })
      .catch((err: Error) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [actionTypeId]);

  const kpis = useMemo(() => {
    if (!data || data.versions.length === 0) return null;
    const sorted = [...data.versions].sort((a, b) => a.versionNumber - b.versionNumber);
    const totalExecutions = data.versions.reduce((acc, v) => acc + v.executionCount, 0);
    const totalHits       = data.versions.reduce((acc, v) => acc + (v.hitCount || 0), 0);
    return {
      total: data.totalVersions,
      current: data.actionType.currentVersionNumber || 0,
      firstCreated: sorted[0].createdAt,
      lastEdited:   sorted[sorted.length - 1].createdAt,
      totalExecutions,
      totalHits,
      dedupeRate: totalExecutions > 0 ? Math.round((totalHits / (totalExecutions + totalHits)) * 100) : 0,
    };
  }, [data]);

  if (loading) return <Empty icon="refresh" label="Loading versions…" />;
  if (error)   return <Empty icon="warning-sign" label={`Failed to load: ${error}`} />;
  if (!data || data.versions.length === 0) {
    return <Empty icon="git-branch" label="No versions yet — this action type will snapshot its first version on next save." />;
  }

  const { versions, actionType } = data;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 960, margin: '0 auto', width: '100%' }}>
      {/* ── KPI strip ── */}
      {kpis && (
        <div style={styles.section}>
          <div style={styles.sectionHeader}>
            <span style={styles.sectionTitle}>
              {renderIconByName('git-branch', 14, '#5c7080')}
              Summary
            </span>
          </div>
          <div style={{
            ...styles.kpiGrid,
            gridTemplateColumns: kpis.totalHits > 0 ? 'repeat(5, 1fr)' : 'repeat(4, 1fr)',
          }}>
            <Kpi icon="list-detail-view" label="Total versions" value={kpis.total.toLocaleString()} />
            <Kpi icon="flag" label="Current" value={`v${kpis.current}`} accent="#215db0" />
            <Kpi icon="play" label="Total executions" value={kpis.totalExecutions.toLocaleString()} />
            {kpis.totalHits > 0 && (
              <Kpi
                icon="duplicate"
                label="Replays (dedupe)"
                value={`${kpis.totalHits.toLocaleString()} · ${kpis.dedupeRate}%`}
                accent="#0a6775"
              />
            )}
            <Kpi icon="history" label="Last edited" value={formatRelativeTime(kpis.lastEdited)} isLast />
          </div>
        </div>
      )}

      {/* ── Timeline ── */}
      <div style={styles.section}>
        <div style={styles.sectionHeader}>
          <span style={styles.sectionTitle}>
            {renderIconByName('timeline-line-chart', 14, '#5c7080')}
            Version timeline
            <span style={styles.sectionCount}>{versions.length.toLocaleString()}</span>
          </span>
        </div>
        <div>
          {versions.map((v, idx) => {
            const predecessor = versions[idx + 1] ?? null;
            const expanded    = expandedVersion === v.id;
            const showDiff    = !!diffMode[v.id] && !!predecessor;
            return (
              <VersionRow
                key={v.id}
                version={v}
                predecessor={predecessor}
                expanded={expanded}
                showDiff={showDiff}
                isLast={idx === versions.length - 1}
                onToggle={() => setExpandedVersion(expanded ? null : v.id)}
                onToggleDiff={() => setDiffMode(prev => ({ ...prev, [v.id]: !prev[v.id] }))}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════
// SUBCOMPONENTS
// ═════════════════════════════════════════════════════════════════

function VersionRow({ version, predecessor, expanded, showDiff, isLast, onToggle, onToggleDiff }: {
  version: VersionRecord;
  predecessor: VersionRecord | null;
  expanded: boolean;
  showDiff: boolean;
  isLast: boolean;
  onToggle: () => void;
  onToggleDiff: () => void;
}) {
  const executionsLabel = version.executionCount === 1
    ? '1 execution'
    : `${version.executionCount.toLocaleString()} executions`;

  return (
    <div style={{ ...styles.rowWrap, ...(isLast ? { borderBottom: 'none' } : null) }}>
      <div
        style={styles.rowMain}
        onClick={onToggle}
        onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-hover, rgba(0,0,0,0.03))')}
        onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
      >
        {/* Rail glyph */}
        <span style={{
          width: 9, height: 9, borderRadius: '50%', flexShrink: 0,
          background: version.current ? '#215db0' : 'var(--ws-border, rgba(0,0,0,0.2))',
          boxShadow:  version.current
            ? '0 0 0 3px rgba(45,114,210,0.15)'
            : '0 0 0 3px var(--ws-bg-hover, rgba(0,0,0,0.04))',
          border:     version.current ? '1.5px solid #fff' : 'none',
        }} />

        {/* Version badge + hash */}
        <VersionBadge
          versionNumber={version.versionNumber}
          tone={version.current ? 'current' : 'historic'}
          hash={version.configHash}
          size="md"
          title={version.configHash}
        />

        {/* Middle: actor + created */}
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ws-text, #24292f)' }}>
            {version.current ? 'Current version' : `Version ${version.versionNumber}`}
            {version.createdBy === 'system:backfill' && (
              <span style={styles.systemChip}>
                {renderIconByName('cog', 9, '#5c7080')} backfill
              </span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary, #8b949e)', marginTop: 1 }}>
            {formatAbsoluteTime(version.createdAt)}
            {version.createdBy && version.createdBy !== 'system:backfill' && (
              <> · by {version.createdBy.slice(0, 10)}…</>
            )}
          </div>
        </div>

        {/* Execution count chip */}
        <span style={styles.chip}>
          {renderIconByName('play', 10, '#5c7080')}
          <span>{executionsLabel}</span>
        </span>

        {/* Fase 2 — replays (dedupe) chip si hubo hits contra esta versión */}
        {version.hitCount > 0 && (
          <IdempotencyBadge tone="hits" count={version.hitCount} size="sm" />
        )}

        {/* Relative time */}
        <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary, #b0b8c4)', fontVariantNumeric: 'tabular-nums' }}>
          {formatRelativeTime(version.createdAt)}
        </span>

        {/* Chevron */}
        <span style={{ color: 'var(--ws-text-quaternary, #b0b8c4)', transform: expanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}>
          {renderIconByName('chevron-right', 12, 'currentColor')}
        </span>
      </div>

      {expanded && (
        <div style={styles.detail}>
          <DetailMetaRow label="Version">
            <VersionBadge
              versionNumber={version.versionNumber}
              tone={version.current ? 'current' : 'historic'}
              size="md"
            />
            {version.current && <span style={{ color: '#215db0', fontSize: 11, fontWeight: 600 }}>ACTIVE</span>}
          </DetailMetaRow>
          <DetailMetaRow label="Config hash">
            <code style={styles.hashCode} title={version.configHash}>{version.configHash}</code>
          </DetailMetaRow>
          <DetailMetaRow label="Kind · Operation">
            <span>{version.kind} · <code style={styles.inlineCode}>{version.operation}</code></span>
          </DetailMetaRow>
          <DetailMetaRow label="Created">
            <span>{new Date(version.createdAt).toLocaleString()}</span>
            {version.createdBy && (
              <span style={{ color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 8 }}>by {version.createdBy}</span>
            )}
          </DetailMetaRow>
          <DetailMetaRow label="Executions">
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{version.executionCount.toLocaleString()}</span>
          </DetailMetaRow>

          {/* Diff toggle (only if there's a predecessor) */}
          {predecessor && (
            <div style={styles.diffBar}>
              <button
                style={{
                  ...styles.diffButton,
                  ...(showDiff ? { background: 'rgba(45,114,210,0.1)', color: '#215db0' } : null),
                }}
                onClick={(e) => { e.stopPropagation(); onToggleDiff(); }}
              >
                {renderIconByName('comparison', 11, showDiff ? '#215db0' : '#5c7080')}
                <span>{showDiff ? `Hiding diff ↔ v${predecessor.versionNumber}` : `Compare with v${predecessor.versionNumber}`}</span>
              </button>
            </div>
          )}

          {/* Diff view */}
          {showDiff && predecessor && (
            <DiffView previous={predecessor} current={version} />
          )}

          {/* Snapshot */}
          {!showDiff && (
            <div style={styles.snapshotGrid}>
              <SnapshotBlock title="config" data={version.config} />
              <SnapshotBlock title="submission" data={version.submission} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function DiffView({ previous, current }: { previous: VersionRecord; current: VersionRecord }) {
  return (
    <div style={styles.snapshotGrid}>
      <DiffBlock
        title={`config · v${previous.versionNumber}`}
        data={previous.config}
        compareTo={current.config}
        direction="before"
      />
      <DiffBlock
        title={`config · v${current.versionNumber}`}
        data={current.config}
        compareTo={previous.config}
        direction="after"
      />
      <DiffBlock
        title={`submission · v${previous.versionNumber}`}
        data={previous.submission}
        compareTo={current.submission}
        direction="before"
      />
      <DiffBlock
        title={`submission · v${current.versionNumber}`}
        data={current.submission}
        compareTo={previous.submission}
        direction="after"
      />
    </div>
  );
}

function SnapshotBlock({ title, data }: { title: string; data: Record<string, any> }) {
  return (
    <div style={styles.snapshotBlock}>
      <div style={styles.snapshotHeader}>
        <strong>{title}</strong>
      </div>
      <pre style={styles.snapshotPre}>{JSON.stringify(data, null, 2)}</pre>
    </div>
  );
}

function DiffBlock({ title, data, compareTo, direction }: {
  title: string;
  data: Record<string, any>;
  compareTo: Record<string, any>;
  direction: 'before' | 'after';
}) {
  // Shallow diff key-by-key para highlight elegante.
  const allKeys = new Set([...Object.keys(data || {}), ...Object.keys(compareTo || {})]);
  const accentAdd = direction === 'after' ? '#1A7F37' : undefined;
  const accentRemove = direction === 'before' ? '#CD4246' : undefined;

  return (
    <div style={styles.snapshotBlock}>
      <div style={{
        ...styles.snapshotHeader,
        color: direction === 'after' ? '#1A7F37' : '#CD4246',
      }}>
        <strong>{title}</strong>
        <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: '0.05em', marginLeft: 6 }}>
          {direction === 'after' ? '▶ AFTER' : '◀ BEFORE'}
        </span>
      </div>
      <div style={styles.snapshotPre}>
        <span style={{ color: '#8b949e' }}>{'{'}</span>
        {Array.from(allKeys).sort().map((key, idx) => {
          const a = data?.[key];
          const b = compareTo?.[key];
          const sameKey = JSON.stringify(a) === JSON.stringify(b);
          const onlyInMine = a !== undefined && b === undefined;
          const onlyInOther = b !== undefined && a === undefined;
          const modified = !sameKey && a !== undefined && b !== undefined;

          let bg = 'transparent';
          let color = 'inherit';
          let marker = ' ';
          if (onlyInMine && direction === 'after')  { bg = 'rgba(26,127,55,0.08)';  color = accentAdd    || 'inherit'; marker = '+'; }
          if (onlyInMine && direction === 'before') { bg = 'rgba(205,66,70,0.08)'; color = accentRemove || 'inherit'; marker = '-'; }
          if (onlyInOther && direction === 'after')  { return null; }
          if (onlyInOther && direction === 'before') { return null; }
          if (modified)                              { bg = 'rgba(154,103,0,0.08)'; color = '#9A6700'; marker = '~'; }

          const value = a === undefined ? undefined : JSON.stringify(a, null, 2);
          if (value === undefined) return null;

          return (
            <div key={key} style={{
              padding: '1px 6px',
              background: bg,
              color,
              borderRadius: 3,
              margin: '1px 0',
              display: 'flex',
              gap: 6,
            }}>
              <span style={{ width: 10, opacity: 0.6 }}>{marker}</span>
              <span>
                <span style={{ opacity: 0.7 }}>{'  "' + key + '": '}</span>
                <span>{value}</span>
                <span style={{ opacity: 0.4 }}>,</span>
              </span>
            </div>
          );
        })}
        <span style={{ color: '#8b949e' }}>{'}'}</span>
      </div>
    </div>
  );
}

function Kpi({ icon, label, value, isLast, accent }: {
  icon: string; label: string; value: string; isLast?: boolean; accent?: string;
}) {
  return (
    <div style={{ ...styles.kpiCell, ...(isLast ? { borderRight: 'none' } : null) }}>
      <div style={styles.kpiLabel}>
        {renderIconByName(icon, 12, accent || '#5c7080')}
        <span>{label}</span>
      </div>
      <div style={{
        fontSize: 20, fontWeight: 600,
        color: accent || 'var(--ws-text, #24292f)',
        lineHeight: 1.15, fontVariantNumeric: 'tabular-nums',
      }}>
        {value}
      </div>
    </div>
  );
}

function DetailMetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={styles.metaRow}>
      <span style={styles.metaLabel}>{label}</span>
      <span style={styles.metaValue}>{children}</span>
    </div>
  );
}

function Empty({ icon, label }: { icon: string; label: string }) {
  return (
    <div style={styles.empty}>
      <span style={{ opacity: 0.3 }}>{renderIconByName(icon, 36, 'var(--ws-text-quaternary)')}</span>
      <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary, #8b949e)', textAlign: 'center', maxWidth: 320 }}>
        {label}
      </span>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════
// HELPERS
// ═════════════════════════════════════════════════════════════════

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
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ═════════════════════════════════════════════════════════════════
// STYLES
// ═════════════════════════════════════════════════════════════════

const styles: Record<string, React.CSSProperties> = {
  section: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 8,
    overflow: 'hidden',
    background: 'var(--ws-bg-elevated, #fff)',
  },
  sectionHeader: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '12px 16px',
    background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  sectionTitle: {
    display: 'flex', alignItems: 'center', gap: 8,
    fontSize: 13, fontWeight: 600,
    color: 'var(--ws-text, #24292f)',
  },
  sectionCount: {
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
    fontSize: 11, fontWeight: 600,
    padding: '1px 6px', borderRadius: 10,
  },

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

  rowWrap: {
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
  },
  rowMain: {
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '10px 14px',
    cursor: 'pointer',
    transition: 'background 0.1s',
  },
  chip: {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    padding: '2px 8px', borderRadius: 10,
    fontSize: 11, fontWeight: 500,
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
  },
  systemChip: {
    display: 'inline-flex', alignItems: 'center', gap: 3,
    fontSize: 9, padding: '1px 5px', borderRadius: 3,
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-tertiary, #8b949e)',
    textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600,
    marginLeft: 8,
  },

  detail: {
    padding: '12px 14px 14px 36px',
    display: 'flex', flexDirection: 'column', gap: 10,
    background: 'var(--ws-bg, #fafbfc)',
    borderTop: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
  },
  metaRow: {
    display: 'flex', gap: 12, alignItems: 'center',
  },
  metaLabel: {
    fontSize: 11, fontWeight: 600,
    color: 'var(--ws-text-tertiary, #8b949e)',
    letterSpacing: '0.04em', textTransform: 'uppercase',
    minWidth: 130,
  },
  metaValue: {
    flex: 1,
    fontSize: 12,
    color: 'var(--ws-text, #24292f)',
    display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
  },

  inlineCode: {
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    fontSize: 11,
    padding: '1px 5px',
    borderRadius: 3,
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  hashCode: {
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    fontSize: 10,
    padding: '2px 6px',
    borderRadius: 4,
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)',
    overflowWrap: 'anywhere',
    wordBreak: 'break-all',
  },

  diffBar: {
    display: 'flex', justifyContent: 'flex-end',
    marginTop: 4,
  },
  diffButton: {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    padding: '4px 10px', borderRadius: 5,
    background: 'var(--ws-bg-elevated, #fff)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.08))',
    fontSize: 11, fontWeight: 500,
    color: 'var(--ws-text-secondary, #57606a)',
    cursor: 'pointer',
    transition: 'background 0.1s, color 0.1s',
  },

  snapshotGrid: {
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 10,
  },
  snapshotBlock: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    borderRadius: 6,
    background: 'var(--ws-bg-elevated, #fff)',
    overflow: 'hidden',
  },
  snapshotHeader: {
    padding: '6px 10px',
    fontSize: 12,
    background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.04))',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    color: 'var(--ws-text-secondary, #57606a)',
    display: 'flex', alignItems: 'center',
  },
  snapshotPre: {
    margin: 0,
    padding: 10,
    fontSize: 11,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    color: 'var(--ws-text, #24292f)',
    maxHeight: 360,
    overflow: 'auto',
    lineHeight: 1.5,
    whiteSpace: 'pre-wrap',
  },

  empty: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    height: '100%', gap: 12, padding: 40,
  },
};
