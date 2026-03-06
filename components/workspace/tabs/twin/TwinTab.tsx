// components/workspace/tabs/twin/TwinTab.tsx — v6.0
// Two-phase render: TwinTab loads config → TwinTabReady has it from first render
// No useEffect-based restore. No flash. No race conditions.

'use client';

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, HitTargets } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { useAuth } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';

import { useTwinGraph, getDefaultLabelColor } from './hooks/useTwinGraph';
import type { TwinGraphNode, TwinGraphEdge, NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import { useTwinViewConfig, type TwinViewConfig } from './hooks/useTwinViewConfig';
import TwinNodeMenu, { type TwinMenuPosition } from './TwinNodeMenu';
import { NodeStyleEditor, RelStyleEditor } from './TwinStyleEditor';
import styles from './twin.module.css';

const WEBGL_THRESHOLD = 300;

// ════════════════════════════════════════════════════════════════
// OUTER: loads config, gates render
// ════════════════════════════════════════════════════════════════

export default function TwinTab() {
  const { userId } = useAuth();
  const { config, loaded, save } = useTwinViewConfig(userId ?? null);

  if (!loaded) {
    return (
      <div className={styles.container}>
        <div className={styles.loadingOverlay}>
          <div className={styles.loadingSpinner} />
          <span className={styles.loadingText}>Loading twin config…</span>
        </div>
      </div>
    );
  }

  // Config is now available synchronously for TwinTabReady
  return <TwinTabReady initialConfig={config} saveConfig={save} />;
}

// ════════════════════════════════════════════════════════════════
// INNER: all state initialized from config, NVL safe
// ════════════════════════════════════════════════════════════════

function TwinTabReady({ initialConfig, saveConfig }: {
  initialConfig: TwinViewConfig | null;
  saveConfig: (c: TwinViewConfig) => void;
}) {
  const { darkMode } = useDarkMode();
  const { userId } = useAuth();
  const nvlRef = useRef<NVLClass>(null);
  const minimapRef = useRef<HTMLDivElement>(null);

  const graph = useTwinGraph({ userId: userId ?? null, isDark: darkMode, initialConfig });
  const {
    visibleNodes, visibleRels, allRels, dataMap, edgeDataMap, meta,
    isLoading, error, refetch,
    filters, toggleFilter, clearFilters,
    expanded, expandNode, collapseNode, expandAll, collapseAll,
    neighborCount, isExpandable, showCaptions, setShowCaptions,
    labelStyles, setLabelStyle, relStyles, setRelStyle,
  } = graph;

  const [selected, setSelected] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => initialConfig?.sidebarOpen ?? true);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [ctx, setCtx] = useState<{ nodeId: string; position: TwinMenuPosition } | null>(null);
  const [nodeEditor, setNodeEditor] = useState<{ label: string; rect: DOMRect } | null>(null);
  const [relEditor, setRelEditor] = useState<{ relType: string; rect: DOMRect } | null>(null);

  // ── Auto-save: fires on every state change (debounced in the hook) ──
  const readyRef = useRef(false);
  useEffect(() => {
    // Skip the very first render (mount) to avoid saving the initial state right back
    if (!readyRef.current) { readyRef.current = true; return; }
    saveConfig({
      labelStyles: Object.fromEntries(labelStyles),
      relTypeStyles: Object.fromEntries(relStyles),
      expandedNodes: [...expanded],
      layout: 'forceDirected',
      sidebarOpen,
    });
  }, [labelStyles, relStyles, expanded, sidebarOpen, saveConfig]);

  // ── NVL config ──
  const renderer = visibleNodes.length > WEBGL_THRESHOLD ? 'webgl' : 'canvas';
  const nvlOptions = useMemo(() => ({
    initialZoom: 0.8, minZoom: 0.05, maxZoom: 4,
    renderer: renderer as 'canvas' | 'webgl',
    allowDynamicMinZoom: true, disableTelemetry: true,
    minimapContainer: minimapRef.current ?? undefined,
  }), [renderer]);

  const nvlCallbacks = useMemo(() => ({
    onLayoutDone: () => {},
    onError: (e: any) => console.error('[NVL]', e),
  }), []);

  const mouseCallbacks = useMemo<MouseEventCallbacks>(() => ({
    onNodeClick: (n: NvlNode) => { setSelected(n.id); setCtx(null); },
    onCanvasClick: () => { setSelected(null); setCtx(null); },
    onNodeDoubleClick: (n: NvlNode) => {
      if (isExpandable(n.id)) expandNode(n.id);
      else {
        const nb = allRels.filter((r: any) => r.from === n.id || r.to === n.id).map((r: any) => r.from === n.id ? r.to : r.from);
        nvlRef.current?.fit([n.id, ...nb]);
      }
    },
    onNodeRightClick: (n: NvlNode, _: HitTargets, e: MouseEvent) => {
      e.preventDefault(); setCtx({ nodeId: n.id, position: { x: e.clientX, y: e.clientY } });
    },
    onCanvasRightClick: () => setCtx(null),
    onDrag: (ns: NvlNode[]) => setPinned(p => { const x = new Set(p); for (const n of ns) x.add(n.id); return x; }),
    onZoom: (z: number) => setShowCaptions(z >= 0.9),
    onMultiSelect: true, onPan: true,
  }), [allRels, expandNode, isExpandable, setShowCaptions]);

  // ── Actions ──
  const handleFit = useCallback(() => { const ids = visibleNodes.map(n => n.id); if (ids.length) nvlRef.current?.fit(ids); }, [visibleNodes]);
  const handleRefresh = useCallback(() => { setPinned(new Set()); setSelected(null); refetch(); }, [refetch]);
  const handleUnpinAll = useCallback(() => { pinned.forEach(id => nvlRef.current?.unPinNode([id])); setPinned(new Set()); }, [pinned]);
  const handlePin = useCallback((id: string) => { nvlRef.current?.pinNode(id); setPinned(p => new Set(p).add(id)); }, []);
  const handleUnpin = useCallback((id: string) => { nvlRef.current?.unPinNode([id]); setPinned(p => { const n = new Set(p); n.delete(id); return n; }); }, []);
  const handleDismiss = useCallback((ids: string[]) => nvlRef.current?.removeNodesWithIds(ids), []);
  const handleFitTo = useCallback((ids: string[]) => nvlRef.current?.fit(ids), []);
  const handleSelectRelated = useCallback((ids: string[]) => nvlRef.current?.addAndUpdateElementsInGraph(ids.map(id => ({ id, selected: true })), []), []);

  const hasExpanded = expanded.size > 0;
  const isEmpty = visibleNodes.length === 0 && !isLoading && !error;

  return (
    <div className={styles.container}>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarTitle}>
          <svg className={styles.toolbarIcon} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4"><circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="3" /><circle cx="10" cy="10" r="1" fill="currentColor" /></svg>
          Digital Twin
        </div>
        <div className={styles.toolbarDivider} />
        {meta.nodeCount > 0 && (
          <div className={styles.toolbarStats}>
            <span><span className={styles.toolbarStatValue}>{visibleNodes.length}</span>/<span style={{ opacity: 0.5 }}>{meta.nodeCount}</span> nodes</span>
            <span><span className={styles.toolbarStatValue}>{visibleRels.length}</span> rels</span>
          </div>
        )}
        <span className={styles.toolbarSpacer} />
        {renderer === 'webgl' && <span className={styles.rendererBadge}>WebGL</span>}
        {!hasExpanded
          ? <button className={styles.toolbarBtn} onClick={expandAll}>Expand All</button>
          : <button className={styles.toolbarBtn} onClick={collapseAll}>Collapse All</button>}
        <button className={styles.toolbarBtn} onClick={handleRefresh}>Refresh</button>
        <button className={styles.toolbarBtn} onClick={handleFit}>Fit</button>
        {pinned.size > 0 && <button className={styles.toolbarBtn} onClick={handleUnpinAll}>Unpin ({pinned.size})</button>}
        <div className={styles.toolbarDivider} />
        <button className={styles.sidebarToggle} onClick={() => setSidebarOpen(v => !v)}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
            {sidebarOpen ? <path d="M10 2v12M2 2h12v12H2z" /> : <path d="M6 2v12M2 2h12v12H2z" />}
          </svg>
        </button>
      </div>

      {/* Body */}
      <div className={styles.body}>
        <div className={styles.canvasWrapper}>
          {isLoading && (
            <div className={styles.loadingOverlay}>
              <div className={styles.loadingSpinner} />
              <span className={styles.loadingText}>Loading digital twin…</span>
            </div>
          )}
          {error && !isLoading && (
            <div className={styles.errorState}>
              <span className={styles.errorText}>{error}</span>
              <button className={styles.retryBtn} onClick={handleRefresh}>Retry</button>
            </div>
          )}
          {isEmpty && (
            <div className={styles.emptyState}>
              <div className={styles.emptyStateTitle}>Digital Twin</div>
              <div className={styles.emptyStateDesc}>No graph data. Run a weave to populate.</div>
            </div>
          )}

          {/* NVL — ALWAYS mounted if we have data (never conditional on visibleNodes.length) */}
          <InteractiveNvlWrapper
            ref={nvlRef}
            nodes={visibleNodes}
            rels={visibleRels}
            layout="forceDirected"
            nvlOptions={nvlOptions}
            nvlCallbacks={nvlCallbacks}
            mouseEventCallbacks={mouseCallbacks}
          />

          <div ref={minimapRef} className={styles.minimapContainer} />

          {/* Detail panel */}
          <DetailPanel nodeId={selected} dataMap={dataMap} edgeDataMap={edgeDataMap} allRels={allRels} labelStyles={labelStyles} relStyles={relStyles} onClose={() => setSelected(null)} />

          {/* Context menu */}
          {ctx && (
            <TwinNodeMenu
              nodeId={ctx.nodeId} position={ctx.position} dataMap={dataMap} allRelationships={allRels}
              onClose={() => setCtx(null)} onInspect={setSelected}
              onExpand={expandNode} onCollapse={collapseNode}
              onSelectRelated={handleSelectRelated} onDismissNodes={handleDismiss}
              onFitToNodes={handleFitTo} onPinNode={handlePin} onUnpinNode={handleUnpin}
              isPinned={pinned.has(ctx.nodeId)} isExpanded={expanded.has(ctx.nodeId)}
              isExpandable={isExpandable(ctx.nodeId)} neighborCount={neighborCount(ctx.nodeId)}
            />
          )}
        </div>

        {/* Sidebar */}
        {sidebarOpen && (
          <StyledSidebar
            labelCounts={meta.labelCounts} relTypeCounts={meta.relTypeCounts}
            filters={filters} onToggleFilter={toggleFilter} onClearFilters={clearFilters}
            labelStyles={labelStyles} relStyles={relStyles}
            onOpenNodeEditor={(l, r) => { setRelEditor(null); setNodeEditor({ label: l, rect: r }); }}
            onOpenRelEditor={(rt, r) => { setNodeEditor(null); setRelEditor({ relType: rt, rect: r }); }}
          />
        )}
      </div>

      {/* Style editor popups */}
      {nodeEditor && (
        <NodeStyleEditor label={nodeEditor.label}
          currentStyle={labelStyles.get(nodeEditor.label) || { color: getDefaultLabelColor(nodeEditor.label), size: 30 }}
          onApply={s => setLabelStyle(nodeEditor.label, s)}
          onClose={() => setNodeEditor(null)} anchorRect={nodeEditor.rect} />
      )}
      {relEditor && (
        <RelStyleEditor relType={relEditor.relType}
          currentStyle={relStyles.get(relEditor.relType) || { color: 'rgba(160,170,185,0.5)', width: 1 }}
          onApply={s => setRelStyle(relEditor.relType, s)}
          onClose={() => setRelEditor(null)} anchorRect={relEditor.rect} />
      )}

      {/* Stats bar */}
      <div className={styles.statsBar}>
        <span className={styles.statsBarItem}>All (<span className={styles.statsBarValue}>{meta.nodeCount}</span>)</span>
        <span className={styles.statsBarItem}>Visible (<span className={styles.statsBarValue}>{visibleNodes.length}</span>)</span>
        {expanded.size > 0 && <span className={styles.statsBarItem}>Expanded (<span className={styles.statsBarValue}>{expanded.size}</span>)</span>}
        {pinned.size > 0 && <span className={styles.statsBarItem}>Pinned (<span className={styles.statsBarValue}>{pinned.size}</span>)</span>}
        <span className={styles.statsBarSpacer} />
        {meta.downloadedAt && <span className={styles.statsBarItem}>Fetched <span className={styles.statsBarValue}>{new Date(meta.downloadedAt).toLocaleTimeString()}</span></span>}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// DETAIL PANEL (expandable properties)
// ════════════════════════════════════════════════════════════════

function DetailPanel({ nodeId, dataMap, edgeDataMap, allRels, labelStyles, relStyles, onClose }: {
  nodeId: string | null; dataMap: Map<string, TwinGraphNode>; edgeDataMap: Map<string, TwinGraphEdge>;
  allRels: any[]; labelStyles: Map<string, NodeLabelStyle>; relStyles: Map<string, RelTypeStyle>;
  onClose: () => void;
}) {
  const [openProps, setOpenProps] = useState<Set<string>>(new Set());
  if (!nodeId) return null;
  const raw = dataMap.get(nodeId); if (!raw) return null;
  const { displayName, label, labels, properties } = raw;
  const color = labelStyles.get(label)?.color || getDefaultLabelColor(label);
  const edges = allRels.filter((r: any) => r.from === nodeId || r.to === nodeId);
  const allP = Object.entries(properties || {}).filter(([k, v]) => !k.startsWith('_') && k !== 'userId' && v !== null && v !== undefined);
  const simple: [string, any][] = []; const complex: [string, any][] = [];
  for (const [k, v] of allP) {
    (typeof v === 'object' || (typeof v === 'string' && (v.length > 120 || v.startsWith('{'))) ? complex : simple).push([k, v]);
  }
  const fmt = (v: any) => {
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(4);
    if (typeof v === 'object') try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    return String(v);
  };
  const preview = (v: any) => { const s = typeof v === 'object' ? JSON.stringify(v) : String(v); return s.length > 60 ? s.slice(0, 57) + '…' : s; };
  const toggle = (k: string) => setOpenProps(p => { const n = new Set(p); n.has(k) ? n.delete(k) : n.add(k); return n; });

  return (
    <div className={styles.detailPanel}>
      <div className={styles.detailHeader}>
        <div className={styles.detailDot} style={{ backgroundColor: color }} />
        <div className={styles.detailTitle}>{displayName}</div>
        <span className={styles.detailLabel} style={{ backgroundColor: `${color}20`, color, border: `1px solid ${color}40` }}>:{label}</span>
        <button className={styles.detailClose} onClick={onClose}>×</button>
      </div>
      <div className={styles.detailBody}>
        {labels?.length > 1 && (
          <div className={styles.detailSection}>
            <div className={styles.detailSectionTitle}>Labels</div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {labels.map(l => <span key={l} className={styles.detailLabel} style={{ backgroundColor: `${getDefaultLabelColor(l)}18`, color: getDefaultLabelColor(l), border: `1px solid ${getDefaultLabelColor(l)}30` }}>:{l}</span>)}
            </div>
          </div>
        )}
        {simple.length > 0 && (
          <div className={styles.detailSection}>
            <div className={styles.detailSectionTitle}>Properties ({allP.length})</div>
            {simple.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey}>{k}</span>
                <span className={typeof v === 'number' ? styles.detailPropValueNum : styles.detailPropValue}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
        {complex.length > 0 && (
          <div className={styles.detailSection}>
            <div className={styles.detailSectionTitle}>Data ({complex.length})</div>
            {complex.map(([k, v]) => {
              const isOpen = openProps.has(k);
              return (
                <div key={k} className={styles.detailComplexProp}>
                  <button className={styles.detailComplexHeader} onClick={() => toggle(k)}>
                    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: isOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s', flexShrink: 0 }}><path d="M3 1l4 4-4 4" /></svg>
                    <span className={styles.detailPropKey}>{k}</span>
                    {!isOpen && <span className={styles.detailComplexPreview}>{preview(v)}</span>}
                  </button>
                  {isOpen && <pre className={styles.detailComplexBody}>{fmt(v)}</pre>}
                </div>
              );
            })}
          </div>
        )}
        {edges.length > 0 && (
          <div className={styles.detailSection}>
            <div className={styles.detailEdgesTitle}>Relationships ({edges.length})</div>
            {edges.map((e: any) => {
              const out = e.from === nodeId; const other = out ? e.to : e.from;
              const name = dataMap.get(other)?.displayName || other;
              const re = edgeDataMap.get(e.id); const rt = re?.relType || 'UNKNOWN';
              const ec = relStyles.get(rt)?.color || '#64748b';
              return (
                <div className={styles.detailEdge} key={e.id}>
                  <span className={styles.detailEdgeDirection}>{out ? '→' : '←'}</span>
                  <span className={styles.detailEdgeType} style={{ backgroundColor: `${ec}18`, color: ec, border: `1px solid ${ec}30` }}>{rt}</span>
                  <span className={styles.detailEdgeTarget}>{name}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// SIDEBAR
// ════════════════════════════════════════════════════════════════

function StyledSidebar({ labelCounts, relTypeCounts, filters, onToggleFilter, onClearFilters, labelStyles, relStyles, onOpenNodeEditor, onOpenRelEditor }: {
  labelCounts: Record<string, number>; relTypeCounts: Record<string, number>;
  filters: Set<string>; onToggleFilter: (l: string) => void; onClearFilters: () => void;
  labelStyles: Map<string, NodeLabelStyle>; relStyles: Map<string, RelTypeStyle>;
  onOpenNodeEditor: (l: string, r: DOMRect) => void; onOpenRelEditor: (rt: string, r: DOMRect) => void;
}) {
  const [tab, setTab] = useState<'nodes' | 'rels'>('nodes');
  const sortedL = useMemo(() => Object.entries(labelCounts).sort(([, a], [, b]) => b - a), [labelCounts]);
  const sortedR = useMemo(() => Object.entries(relTypeCounts).sort(([, a], [, b]) => b - a), [relTypeCounts]);

  return (
    <div className={styles.sidebar}>
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarTabs}>
          <button className={tab === 'nodes' ? styles.sidebarTabActive : styles.sidebarTab} onClick={() => setTab('nodes')}>Nodes</button>
          <button className={tab === 'rels' ? styles.sidebarTabActive : styles.sidebarTab} onClick={() => setTab('rels')}>Relationships</button>
        </div>
        {filters.size > 0 && <button className={styles.toolbarBtn} onClick={onClearFilters} style={{ fontSize: 10, padding: '2px 8px' }}>Clear</button>}
      </div>
      <div className={styles.sidebarContent}>
        {tab === 'nodes' && sortedL.map(([label, count]) => {
          const s = labelStyles.get(label);
          const c = s?.color || getDefaultLabelColor(label);
          const on = filters.size === 0 || filters.has(label);
          return (
            <div key={label} className={styles.categoryItemLarge}>
              <button className={`${styles.categoryDotLarge} ${!on ? styles.categoryDotInactive : ''}`} style={{ backgroundColor: c }}
                onClick={e => onOpenNodeEditor(label, e.currentTarget.getBoundingClientRect())} title="Edit style" />
              <span className={`${styles.categoryLabelLarge} ${!on ? styles.categoryLabelInactive : ''}`} onClick={() => onToggleFilter(label)}>{label}</span>
              {count > 0 && <span className={styles.categoryCountLarge}>{count}</span>}
            </div>
          );
        })}
        {tab === 'rels' && sortedR.map(([rt, count]) => {
          const s = relStyles.get(rt); const c = s?.color || 'rgba(160,170,185,0.5)'; const w = s?.width || 1;
          return (
            <div key={rt} className={styles.relItemLarge}>
              <button className={styles.relLineLarge} style={{ backgroundColor: c, height: Math.max(w, 2) }}
                onClick={e => onOpenRelEditor(rt, e.currentTarget.getBoundingClientRect())} title="Edit style" />
              <span className={styles.relLabelLarge}>{rt}</span>
              {count > 0 && <span className={styles.relCountLarge}>{count}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}