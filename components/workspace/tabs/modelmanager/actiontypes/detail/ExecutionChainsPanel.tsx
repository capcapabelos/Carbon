// ═══════════════════════════════════════════════════════════════════
// ExecutionChainsPanel.tsx
//
// Fase 6.9 — Tab "Chains" en el detail view del action_type.
//
// Estructura
// ──────────
// · Header: KPI strip (total chains, max depth, active chains, blocks).
// · Chain list: cards compactas horizontales (root executions recientes
//   de este action_type), cada una con badge "N nodes / depth D".
// · DAG viewer: cuando se selecciona una chain → renderiza ExecutionChainGraph
//   (SVG hierarchical tree). Click en node → side panel con detail.
// · Side panel: metadata del node seleccionado + CTA para ver timeline.
//
// Fetches
// ───────
// 1. /api/actiontypes/executions?actionTypeId=X&limit=50 → list. Filter
//    client-side donde upstream_execution_id === null (roots).
// 2. Al seleccionar una chain: /api/actiontypes/chains/:rootId → DAG.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOrganization } from '@clerk/nextjs';
import { renderIconByName } from '../../objecttype/IconColorPicker';
import ExecutionChainGraph, { type ChainNode, type ChainEdge } from './ExecutionChainGraph';
import DenialBadge from './DenialBadge';

// ── Types ───────────────────────────────────────────────────────────

interface RootExecutionRow {
  id:                   string;
  service:              string;
  resource:             string;
  operation:            string;
  succeeded:            boolean;
  error_code:           string | null;
  depth:                number;
  upstream_execution_id: string | null;
  root_execution_id:    string;
  duration_ms:          number;
  items_produced:       number;
  created_at:           string;
}

interface ChainTreeResponse {
  root:   ChainNode;
  nodes:  ChainNode[];
  edges:  ChainEdge[];
  totalNodes: number;
  maxDepth:   number;
  summary: {
    succeeded: number;
    failed:    number;
    denied:    number;
    totalDurationMs: number;
    rootStartedAt:   string;
    latestActivity:  string;
    byActionType:    Array<{ actionTypeId: string; count: number }>;
    byDepth:         Array<{ depth: number; count: number }>;
  };
}

interface Props {
  actionTypeId: string;
}

// ────────────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────────────

export default function ExecutionChainsPanel({ actionTypeId }: Props) {
  const [roots,    setRoots]    = useState<RootExecutionRow[]>([]);
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState<string | null>(null);
  const [selectedRootId, setSelectedRootId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [tree,       setTree]       = useState<ChainTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);

  // Fase 6.11 — search bar para "jump to node".
  const [searchQuery, setSearchQuery] = useState('');

  // Fase 6.11 — kill-switch state.
  const { membership } = useOrganization();
  const isAdmin = useMemo(() => {
    const raw = (membership?.role ?? '').replace(/^org:/, '').toLowerCase();
    return raw === 'owner' || raw === 'admin';
  }, [membership]);
  const [killing, setKilling] = useState(false);
  const [killResult, setKillResult] = useState<string | null>(null);

  // Fase 6.11 — polling para real-time updates si la chain tiene inflight.
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Fetch roots list ──────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(null);
    fetch(`/api/actiontypes/executions?actionTypeId=${actionTypeId}&limit=50`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
      .then(json => {
        if (cancelled) return;
        const all: RootExecutionRow[] = json?.executions ?? [];
        const onlyRoots = all.filter(e => !e.upstream_execution_id);
        setRoots(onlyRoots);
        if (onlyRoots.length > 0 && !selectedRootId) {
          setSelectedRootId(onlyRoots[0].id);
        }
      })
      .catch((err: Error) => { if (!cancelled) setError(err.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [actionTypeId]);

  // ── Fetch selected chain tree (+ polling si hay inflight) ─────
  useEffect(() => {
    if (!selectedRootId) {
      setTree(null);
      if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; }
      return;
    }
    let cancelled = false;
    setTreeLoading(true); setSelectedNodeId(null); setKillResult(null);

    const fetchTree = async (isRefetch: boolean): Promise<ChainTreeResponse | null> => {
      try {
        const res = await fetch(`/api/actiontypes/chains/${selectedRootId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json() as ChainTreeResponse;
        if (!cancelled) {
          setTree(json);
          if (!isRefetch) setTreeLoading(false);
        }
        return json;
      } catch {
        if (!cancelled && !isRefetch) { setTree(null); setTreeLoading(false); }
        return null;
      }
    };

    // Fase 6.11 — polling: si hay al menos un node inflight (duration=0),
    // re-fetch cada 5s hasta que todo esté completado.
    const startPollingIfNeeded = (json: ChainTreeResponse | null) => {
      if (!json) return;
      const hasInflight = json.nodes.some(n => !n.durationMs && n.durationMs !== 0
        ? false
        : n.durationMs === 0);
      if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; }
      if (hasInflight) {
        pollTimerRef.current = setInterval(async () => {
          const fresh = await fetchTree(true);
          const stillInflight = fresh?.nodes.some(n => n.durationMs === 0) ?? false;
          if (!stillInflight && pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
        }, 5000);
      }
    };

    fetchTree(false).then(startPollingIfNeeded);

    return () => {
      cancelled = true;
      if (pollTimerRef.current) { clearInterval(pollTimerRef.current); pollTimerRef.current = null; }
    };
  }, [selectedRootId]);

  // Fase 6.11 — kill-switch admin-only.
  const handleKill = async () => {
    if (!selectedRootId || !isAdmin || killing) return;
    if (!window.confirm('Kill this chain? Inflight executions will be marked as CHAIN_KILLED and pending dispatch jobs will be drained. Committed ontology writes are NOT rolled back.')) return;
    setKilling(true); setKillResult(null);
    try {
      const res = await fetch(`/api/actiontypes/chains/${selectedRootId}/kill`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.message || `HTTP ${res.status}`);
      setKillResult(`Killed — ${json.killed?.executionsMarkedKilled ?? 0} rows · ${json.killed?.dispatchJobsRemoved ?? 0} jobs drained`);
      // Re-fetch tree
      const fresh = await fetch(`/api/actiontypes/chains/${selectedRootId}`).then(r => r.json()).catch(() => null);
      if (fresh) setTree(fresh);
    } catch (err: any) {
      setKillResult(`Kill failed: ${err?.message ?? 'unknown error'}`);
    } finally {
      setKilling(false);
    }
  };

  // ── KPIs across all chains ────────────────────────────────────
  const kpis = useMemo(() => {
    const totalChains = roots.length;
    let deepest      = 0;
    let totalNodes   = 0;
    for (const r of roots) {
      if (r.depth > deepest) deepest = r.depth;
      totalNodes += 1;
    }
    return { totalChains, deepest };
  }, [roots]);

  const selectedNode = useMemo(() => {
    if (!tree || !selectedNodeId) return null;
    return tree.nodes.find(n => n.id === selectedNodeId) ?? null;
  }, [tree, selectedNodeId]);

  // Fase 6.11 — compute search matches (case-insensitive, sobre operation/service/id).
  const highlightedNodeIds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !tree) return new Set<string>();
    const matches = new Set<string>();
    for (const n of tree.nodes) {
      if (
        (n.operation ?? '').toLowerCase().includes(q) ||
        (n.service   ?? '').toLowerCase().includes(q) ||
        (n.resource  ?? '').toLowerCase().includes(q) ||
        (n.id        ?? '').toLowerCase().startsWith(q)
      ) matches.add(n.id);
    }
    return matches;
  }, [tree, searchQuery]);

  // Al primer match, auto-seleccionamos si el usuario no tiene ya un node activo.
  useEffect(() => {
    if (highlightedNodeIds.size > 0 && !selectedNodeId) {
      const first = highlightedNodeIds.values().next().value as string;
      if (first) setSelectedNodeId(first);
    }
  }, [highlightedNodeIds, selectedNodeId]);

  const hasInflight = useMemo(() => {
    return tree?.nodes.some(n => n.durationMs === 0) ?? false;
  }, [tree]);

  // ────────────────────────────────────────────────────────────────
  // RENDER
  // ────────────────────────────────────────────────────────────────

  if (loading) {
    return <div style={styles.empty}>Loading chains…</div>;
  }
  if (error) {
    return <div style={styles.empty}>Failed to load: {error}</div>;
  }
  if (roots.length === 0) {
    return (
      <div style={styles.empty}>
        {renderIconByName('diagram-tree', 36, 'var(--ws-text-quaternary)')}
        <span style={{ marginTop: 10 }}>No executions yet.</span>
      </div>
    );
  }

  return (
    <div style={styles.wrap}>
      {/* KPI strip */}
      <div style={styles.kpiSection}>
        <div style={styles.kpi}>
          <div style={styles.kpiLabel}>
            {renderIconByName('diagram-tree', 11, '#5c7080')}
            <span>Chains</span>
          </div>
          <div style={styles.kpiValue}>{kpis.totalChains.toLocaleString()}</div>
        </div>
        <div style={styles.kpi}>
          <div style={styles.kpiLabel}>
            {renderIconByName('layers', 11, '#5c7080')}
            <span>Deepest root</span>
          </div>
          <div style={styles.kpiValue}>{kpis.deepest}</div>
        </div>
        <div style={{ ...styles.kpi, borderRight: 'none' }}>
          <div style={styles.kpiLabel}>
            {renderIconByName('cube-add', 11, '#5c7080')}
            <span>Selected tree</span>
          </div>
          <div style={styles.kpiValue}>
            {tree ? `${tree.totalNodes} nodes · depth ${tree.maxDepth}` : '—'}
          </div>
        </div>
      </div>

      {/* Chain list (horizontal scroll) */}
      <div style={styles.section}>
        <div style={styles.sectionHeader}>
          <span style={styles.sectionTitle}>
            {renderIconByName('history', 14, '#5c7080')}
            Recent chains
            <span style={styles.sectionCount}>{roots.length}</span>
          </span>
        </div>
        <div style={styles.rootList}>
          {roots.map(r => {
            const isSelected = r.id === selectedRootId;
            return (
              <button
                key={r.id}
                style={{
                  ...styles.rootCard,
                  ...(isSelected ? styles.rootCardSelected : null),
                }}
                onClick={() => setSelectedRootId(r.id)}
              >
                <div style={styles.rootCardHead}>
                  {r.error_code === 'PERMISSION_DENIED' ? (
                    <DenialBadge reason="PERMISSION_DENIED" size="sm" />
                  ) : r.succeeded ? (
                    <span style={{ ...styles.statusDot, background: '#1A7F37' }} />
                  ) : (
                    <span style={{ ...styles.statusDot, background: '#CD4246' }} />
                  )}
                  <span style={styles.rootCardOp}>
                    {r.operation} <span style={{ color: '#8b949e' }}>on</span> {r.service}
                  </span>
                </div>
                <div style={styles.rootCardMeta}>
                  <span>{formatRelativeTime(r.created_at)}</span>
                  <span style={styles.metaDot}>·</span>
                  <span>{formatDuration(r.duration_ms)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* DAG viewer + side panel */}
      <div style={styles.dagRow}>
        <div style={{ ...styles.section, flex: 1, minWidth: 0 }}>
          <div style={styles.sectionHeader}>
            <span style={styles.sectionTitle}>
              {renderIconByName('diagram-tree', 14, '#2d72d2')}
              Causality graph
              {hasInflight && (
                <span style={styles.livePill} title="Auto-refreshing every 5s while nodes are inflight">
                  <span style={styles.liveDot} />
                  <span>live</span>
                </span>
              )}
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {tree && (
                <span style={styles.chainSummary}>
                  <span style={{ color: '#166a2d' }}>{tree.summary.succeeded} ok</span>
                  {tree.summary.failed > 0 && <><span style={styles.metaDot}>·</span><span style={{ color: '#a3282b' }}>{tree.summary.failed} failed</span></>}
                  {tree.summary.denied > 0 && <><span style={styles.metaDot}>·</span><span style={{ color: '#a3282b' }}>{tree.summary.denied} denied</span></>}
                </span>
              )}
              {/* Fase 6.11 — search bar "jump to node". */}
              {tree && tree.nodes.length > 1 && (
                <div style={styles.searchWrap}>
                  {renderIconByName('search', 11, 'var(--ws-text-tertiary, #8b949e)')}
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Jump to node…"
                    style={styles.searchInput}
                  />
                  {searchQuery && (
                    <span style={styles.searchCount}>
                      {highlightedNodeIds.size}
                    </span>
                  )}
                </div>
              )}
              {/* Fase 6.11 — kill-switch admin-only. */}
              {tree && isAdmin && hasInflight && (
                <button
                  style={{ ...styles.killBtn, opacity: killing ? 0.5 : 1 }}
                  onClick={handleKill}
                  disabled={killing}
                  title="Kill all inflight executions and drain pending dispatch jobs"
                >
                  {renderIconByName('disable', 11, '#a3282b')}
                  <span>{killing ? 'Killing…' : 'Kill chain'}</span>
                </button>
              )}
            </div>
          </div>

          {killResult && (
            <div style={styles.killToast}>
              {renderIconByName('info-sign', 11, '#2563a8')}
              <span>{killResult}</span>
            </div>
          )}

          <div style={styles.graphViewport}>
            {treeLoading ? (
              <div style={styles.empty}>Loading tree…</div>
            ) : tree ? (
              <ExecutionChainGraph
                nodes={tree.nodes}
                edges={tree.edges}
                rootId={tree.root.id}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                highlightedNodeIds={highlightedNodeIds}
              />
            ) : (
              <div style={styles.empty}>Select a chain to view its graph.</div>
            )}
          </div>
        </div>

        {selectedNode && (
          <div style={styles.detailPanel}>
            <div style={styles.detailHead}>
              {renderIconByName('info-sign', 13, '#2d72d2')}
              <span>Execution detail</span>
            </div>
            <div style={styles.detailBody}>
              <DetailRow label="Operation" value={`${selectedNode.operation} on ${selectedNode.service}`} />
              <DetailRow label="Depth"     value={String(selectedNode.depth)} />
              <DetailRow label="Status"    value={
                selectedNode.errorCode === 'PERMISSION_DENIED' ? 'denied'
                : selectedNode.succeeded ? 'succeeded'
                : 'failed'
              } valueColor={
                selectedNode.errorCode === 'PERMISSION_DENIED' ? '#a3282b'
                : selectedNode.succeeded ? '#166a2d'
                : '#a3282b'
              } />
              <DetailRow label="Duration"  value={formatDuration(selectedNode.durationMs)} />
              <DetailRow label="Items"     value={String(selectedNode.itemsProduced ?? 0)} />
              <DetailRow label="Upstream"  value={selectedNode.upstreamExecutionId ? short(selectedNode.upstreamExecutionId) : '(root)'}
                valueMono />
              <DetailRow label="Execution" value={short(selectedNode.id)} valueMono />
              <DetailRow label="Trace"     value={selectedNode.traceId ? short(selectedNode.traceId) : '—'} valueMono />
              {selectedNode.error && (
                <DetailRow label="Error" value={selectedNode.error} valueColor="#a3282b" />
              )}
              <DetailRow label="Created" value={new Date(selectedNode.createdAt).toLocaleString()} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// ATOMS
// ────────────────────────────────────────────────────────────────────

function DetailRow({
  label, value, valueColor, valueMono,
}: { label: string; value: string; valueColor?: string; valueMono?: boolean }) {
  return (
    <div style={styles.detailRow}>
      <span style={styles.detailLabel}>{label}</span>
      <span style={{
        ...styles.detailValue,
        color: valueColor ?? 'var(--ws-text, #24292f)',
        fontFamily: valueMono ? "'SF Mono','Cascadia Code','Menlo',monospace" : undefined,
        fontSize:   valueMono ? 11 : 12,
      }}>{value}</span>
    </div>
  );
}

function short(s: string): string {
  if (!s) return '';
  if (s.length <= 13) return s;
  return `${s.slice(0, 8)}…${s.slice(-4)}`;
}

function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  const diff = Date.now() - then;
  if (diff < 60_000) return 'just now';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function formatDuration(ms: number | null | undefined): string {
  if (!ms && ms !== 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.floor((ms % 60_000) / 1000)}s`;
}

// ────────────────────────────────────────────────────────────────────
// STYLES
// ────────────────────────────────────────────────────────────────────

const styles: Record<string, React.CSSProperties> = {
  wrap: {
    padding: '24px 32px 48px', maxWidth: 1280, width: '100%', margin: '0 auto',
    boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 18,
  },
  empty: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    padding: '48px 20px', fontSize: 12.5, color: 'var(--ws-text-tertiary, #8b949e)', gap: 8,
  },

  kpiSection: {
    display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)',
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))', borderRadius: 8,
    background: 'var(--ws-bg-elevated, #fff)', overflow: 'hidden',
  },
  kpi: {
    padding: '14px 16px', borderRight: '1px solid var(--ws-border, rgba(0,0,0,0.04))',
    display: 'flex', flexDirection: 'column', gap: 6,
  },
  kpiLabel: {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em',
    color: 'var(--ws-text-tertiary, #8b949e)',
  },
  kpiValue: {
    fontSize: 20, fontWeight: 600, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums',
    color: 'var(--ws-text, #24292f)',
  },

  section: {
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))', borderRadius: 8,
    overflow: 'hidden', background: 'var(--ws-bg-elevated, #fff)',
  },
  sectionHeader: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '12px 16px', background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
  },
  sectionTitle: {
    display: 'flex', alignItems: 'center', gap: 8,
    fontSize: 13, fontWeight: 600, color: 'var(--ws-text, #24292f)',
  },
  sectionCount: {
    background: 'var(--ws-bg-hover, rgba(0,0,0,0.06))',
    color: 'var(--ws-text-secondary, #57606a)', fontSize: 11, fontWeight: 600,
    padding: '1px 6px', borderRadius: 10, marginLeft: 4,
  },
  chainSummary: {
    display: 'inline-flex', alignItems: 'center', gap: 4,
    fontSize: 11.5, fontWeight: 500, fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  metaDot: { color: 'var(--ws-text-quaternary, #b0b8c4)', margin: '0 2px' },

  rootList: {
    display: 'flex', gap: 10, padding: 12, overflowX: 'auto',
  },
  rootCard: {
    display: 'flex', flexDirection: 'column', gap: 4,
    padding: '10px 12px', minWidth: 200,
    border: '1px solid var(--ws-border, rgba(0,0,0,0.08))', borderRadius: 6,
    background: 'var(--ws-bg-elevated, #fff)', cursor: 'pointer',
    textAlign: 'left', transition: 'border-color 0.1s, background 0.1s',
  },
  rootCardSelected: {
    borderColor: '#2d72d2',
    background: 'rgba(45,114,210,0.04)',
  },
  rootCardHead: {
    display: 'flex', alignItems: 'center', gap: 6,
    fontSize: 12, fontWeight: 500, color: 'var(--ws-text, #24292f)',
    whiteSpace: 'nowrap', overflow: 'hidden',
  },
  rootCardOp: { overflow: 'hidden', textOverflow: 'ellipsis' },
  rootCardMeta: {
    fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)',
    display: 'inline-flex', alignItems: 'center', gap: 3,
  },
  statusDot: {
    display: 'inline-block', width: 7, height: 7, borderRadius: '50%',
    flexShrink: 0,
  },

  dagRow: {
    display: 'flex', gap: 16, alignItems: 'stretch',
  },
  graphViewport: {
    minHeight: 320, background: 'var(--ws-bg-elevated, #fff)',
  },
  detailPanel: {
    width: 280, flexShrink: 0,
    border: '1px solid var(--ws-border, rgba(0,0,0,0.06))', borderRadius: 8,
    background: 'var(--ws-bg-elevated, #fff)', overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  detailHead: {
    display: 'flex', alignItems: 'center', gap: 6,
    padding: '10px 14px', background: 'var(--ws-bg, #fafbfc)',
    borderBottom: '1px solid var(--ws-border, rgba(0,0,0,0.06))',
    fontSize: 12, fontWeight: 600, color: 'var(--ws-text, #24292f)',
  },
  detailBody: { padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 2 },
  detailRow: {
    display: 'flex', alignItems: 'baseline', gap: 10, padding: '4px 0',
    borderBottom: '1px solid var(--ws-border-subtle, rgba(0,0,0,0.03))',
  },
  detailLabel: {
    width: 76, flexShrink: 0, fontSize: 10.5, fontWeight: 600, textTransform: 'uppercase',
    letterSpacing: '0.04em', color: 'var(--ws-text-tertiary, #8b949e)',
  },
  detailValue: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },

  // Fase 6.11 — search bar in DAG header.
  searchWrap: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          5,
    padding:      '3px 8px',
    border:       '1px solid var(--ws-border, rgba(0,0,0,0.10))',
    borderRadius: 5,
    background:   'var(--ws-bg-elevated, #fff)',
  },
  searchInput: {
    border:     'none',
    outline:    'none',
    fontSize:   11.5,
    width:      130,
    background: 'transparent',
    color:      'var(--ws-text, #24292f)',
    padding:    0,
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  searchCount: {
    fontSize:      10,
    fontWeight:    700,
    padding:       '1px 5px',
    borderRadius:  8,
    background:    'rgba(245,158,11,0.12)',
    color:         '#7a5200',
    letterSpacing: '0.04em',
    fontFamily:    "'SF Mono','Cascadia Code','Menlo',monospace",
  },

  // Fase 6.11 — kill button + live pill.
  killBtn: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          5,
    padding:      '4px 9px',
    fontSize:     11.5,
    fontWeight:   600,
    color:        '#a3282b',
    background:   'rgba(205,66,70,0.08)',
    border:       '1px solid rgba(205,66,70,0.22)',
    borderRadius: 5,
    cursor:       'pointer',
    fontFamily:   "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  livePill: {
    display:       'inline-flex',
    alignItems:    'center',
    gap:           4,
    padding:       '1px 7px',
    marginLeft:    8,
    fontSize:      10,
    fontWeight:    700,
    color:         '#166a2d',
    background:    'rgba(26,127,55,0.10)',
    border:        '1px solid rgba(26,127,55,0.24)',
    borderRadius:  10,
    letterSpacing: '0.04em',
    textTransform: 'uppercase',
    fontFamily:    "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  liveDot: {
    display:      'inline-block',
    width:        6,
    height:       6,
    borderRadius: '50%',
    background:   '#166a2d',
    animation:    'storelyPulse 1.5s ease-in-out infinite',
  },
  killToast: {
    display:      'inline-flex',
    alignItems:   'center',
    gap:          6,
    padding:      '6px 12px',
    margin:       '8px 12px 0',
    fontSize:     11.5,
    color:        '#2563a8',
    background:   'rgba(45,114,210,0.06)',
    border:       '1px solid rgba(45,114,210,0.18)',
    borderRadius: 5,
  },
};
