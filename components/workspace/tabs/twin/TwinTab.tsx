// components/workspace/tabs/twin/TwinTab.tsx — v9.0
// v9.0: Cypher console — embedded query panel with Monaco editor.
//        Toggle via toolbar button or ⌘⇧C. Results render as table
//        or graph (nodes added to canvas). Templates pre-fill from
//        selected node context.
// v8.0: Real Twin integration — all nodes visible by default.
//        Uses useTwinGraph v5.0 (isShowAll, expandedForConfig).
//        "Collapse All" reduces to backbone, "Expand All" shows everything.
//        Twin is now a true mirror of Neo4j on first render.
// v7.1: Branding refresh — twin.png logo, red accent, "Twin" label,
//        Foundry-style toolbar title badge.
// v7.0: Knowledge Filesystem integration.
//        New "Knowledge" button in toolbar opens DeepWiki-style view.
//        Foundry-style navigation: Graph ↔ Knowledge with persistent toolbar.
//        All v6.1 warm-path logic preserved.

'use client';

import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, HitTargets } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { useAuth } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

import { useTwinGraph, getDefaultLabelColor } from './hooks/useTwinGraph';
import type { TwinGraphNode, TwinGraphEdge, NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import { useTwinViewConfig, type TwinViewConfig } from './hooks/useTwinViewConfig';
import TwinNodeMenu, { type TwinMenuPosition } from './TwinNodeMenu';
import { NodeStyleEditor, RelStyleEditor } from './TwinStyleEditor';
import TwinOnboarding from './project/TwinOnboarding';
import TwinKnowledgeView from './folders/TwinKnowledgeView';
import TwinQueryPanel from './query/TwinQueryPanel';
import styles from './twin.module.css';
import ks from './folders/twinKnowledge.module.css';

const WEBGL_THRESHOLD = 300;

/* ═══════════════════════════════════════════════════════════════
   Foundry-style toolbar title — icon in a red-tinted box,
   "Twin" label sits outside as plain toolbar text.
   Mirrors Palantir's Data Connection / Vertex toolbar pattern.
   ═══════════════════════════════════════════════════════════════ */

/** Wrapper: icon-box + label side by side */
const twinTitleWrapStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 9,
  userSelect: 'none',
};

/** The icon box — red tinted, rounded, with presence */
const twinIconBoxStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 30,
  height: 30,
  borderRadius: 7,
  border: '1px solid rgba(200, 45, 45, 0.22)',
  background: 'linear-gradient(135deg, rgba(200, 45, 45, 0.10) 0%, rgba(200, 45, 45, 0.05) 100%)',
  boxShadow: '0 1px 4px rgba(200, 45, 45, 0.10)',
  flexShrink: 0,
};

/** The logo image inside the box */
const twinLogoStyle: React.CSSProperties = {
  width: 20,
  height: 20,
  objectFit: 'contain',
  flexShrink: 0,
  filter: 'drop-shadow(0 0 2px rgba(200, 45, 45, 0.25))',
};

/** "Twin" label — outside the box, clean toolbar text */
const twinLabelStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 700,
  letterSpacing: '-0.3px',
  color: 'inherit',
};

// ════════════════════════════════════════════════════════════════
// OUTER: loads config, gates render
// ════════════════════════════════════════════════════════════════

export default function TwinTab() {
  const { userId } = useAuth();
  const { trackRecent } = useWorkspace();
  const { config, loaded, save, saveNow } = useTwinViewConfig(userId ?? null);

  // Track as recent on mount
  useEffect(() => {
    trackRecent({
      key: 'twin', iconType: 'twin', label: 'Digital Twin',
      path: 'Twin', color: '#EF4444',
      nav: { viewType: 'twin', viewLabel: 'Digital Twin' },
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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

  if (!config?.twinProjectId) {
    return (
      <TwinOnboarding
        userId={userId!}
        onComplete={async (projectId, projectName) => {
          const newConfig: TwinViewConfig = {
            twinProjectId: projectId,
            twinProjectName: projectName,
            labelStyles: config?.labelStyles ?? {},
            relTypeStyles: config?.relTypeStyles ?? {},
            expandedNodes: config?.expandedNodes ?? [],
            layout: config?.layout ?? 'forceDirected',
            sidebarOpen: config?.sidebarOpen ?? true,
          };
          await saveNow(newConfig);
        }}
      />
    );
  }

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
    isLoading, error, refetch, silentRefresh,
    filters, toggleFilter, clearFilters,
    expanded, expandNode, collapseNode, expandAll, collapseAll,
    expandedForConfig, isCollapsedForConfig, isShowAll,  // v8.1: + isCollapsedForConfig
    neighborCount, isExpandable, showCaptions, setShowCaptions,
    labelStyles, setLabelStyle, relStyles, setRelStyle,
  } = graph;

  const [selected, setSelected] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => initialConfig?.sidebarOpen ?? true);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [ctx, setCtx] = useState<{ nodeId: string; position: TwinMenuPosition } | null>(null);
  const [nodeEditor, setNodeEditor] = useState<{ label: string; rect: DOMRect } | null>(null);
  const [relEditor, setRelEditor] = useState<{ relType: string; rect: DOMRect } | null>(null);
  const [warmStatus, setWarmStatus] = useState<'idle' | 'enriching' | 'done'>('idle');

  // v7.0: Knowledge view toggle
  const [showKnowledge, setShowKnowledge] = useState(false);

  // v9.0: Cypher console
  const [showQuery, setShowQuery] = useState(false);
  const [queryHeight, setQueryHeight] = useState(280);

  // ══════════════════════════════════════════════════════════════
  // v6.1: WARM PATH TRIGGER ON MOUNT
  // ══════════════════════════════════════════════════════════════
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;

    const trigger = async () => {
      try {
        const res = await fetch('/api/model/net/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId }),
        });
        if (!res.ok || cancelled) return;

        const data = await res.json();
        const didFire = typeof data.fired === 'number' ? data.fired > 0 : data.fired === true;

        if (!didFire || cancelled) return;

        setWarmStatus('enriching');

        const pollInterval = 8_000;
        const maxAttempts = 5;
        let attempt = 0;

        const poll = async () => {
          if (cancelled) return;
          attempt++;

          const result = await silentRefresh();

          if (result.updated) {
            setWarmStatus('done');
            setTimeout(() => { if (!cancelled) setWarmStatus('idle'); }, 3000);
            return;
          }

          if (attempt < maxAttempts) {
            setTimeout(poll, pollInterval);
          } else {
            setWarmStatus('idle');
          }
        };

        setTimeout(poll, 15_000);

      } catch {
        // Non-fatal: twin already works with hot-path data
      }
    };

    trigger();
    return () => { cancelled = true; };
  }, [userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Auto-save (v8.1: uses expandedForConfig + isCollapsedForConfig) ──
  const readyRef = useRef(false);
  useEffect(() => {
    if (!readyRef.current) { readyRef.current = true; return; }
    saveConfig({
      twinProjectId: initialConfig?.twinProjectId,
      twinProjectName: initialConfig?.twinProjectName,
      labelStyles: Object.fromEntries(labelStyles),
      relTypeStyles: Object.fromEntries(relStyles),
      expandedNodes: expandedForConfig,
      isCollapsed: isCollapsedForConfig,  // v8.1: persists collapsed vs show-all distinction
      layout: 'forceDirected',
      sidebarOpen,
    });
  }, [labelStyles, relStyles, expandedForConfig, isCollapsedForConfig, sidebarOpen, saveConfig]);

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

  const isEmpty = visibleNodes.length === 0 && !isLoading && !error;

  // ══════════════════════════════════════════════════════════════
  // v7.0: KNOWLEDGE VIEW — Foundry-style navigation
  // ══════════════════════════════════════════════════════════════

  if (showKnowledge) {
    return (
      <div className={styles.container}>
        {/* Knowledge toolbar */}
        <div className={styles.toolbar}>
          <button
            className={styles.toolbarBtn}
            onClick={() => setShowKnowledge(false)}
            style={{ display: 'flex', alignItems: 'center', gap: 5 }}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M10 3L5 8l5 5" />
            </svg>
            Graph
          </button>
          <div className={styles.toolbarDivider} />
          <div className={styles.toolbarTitle}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
              <path d="M2 3h5l1.5 1.5H14v9.5H2z" />
              <path d="M5 8h6M5 10.5h4" />
            </svg>
            Knowledge
          </div>
          <span className={styles.toolbarSpacer} />

          {/* Warm status persists across views */}
          {warmStatus === 'enriching' && (
            <span className={styles.rendererBadge} style={{ color: '#f59e0b', borderColor: '#f59e0b40', background: 'rgba(245,158,11,0.08)' }}>
              <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', backgroundColor: '#f59e0b', marginRight: 5, animation: 'twinSpin 1s linear infinite' }} />
              Enriching…
            </span>
          )}
          {warmStatus === 'done' && (
            <span className={styles.rendererBadge} style={{ color: '#10b981', borderColor: '#10b98140', background: 'rgba(16,185,129,0.08)' }}>
              ✓ Updated
            </span>
          )}
        </div>

        {/* Knowledge view fills the body */}
        <div style={{ flex: 1, overflow: 'hidden' }}>
         <TwinKnowledgeView 
  onBack={() => setShowKnowledge(false)} 
  projectId={initialConfig!.twinProjectId!}
  warmStatus={warmStatus}
/>
        </div>

        {/* Stats bar — knowledge context */}
        <div className={styles.statsBar}>
          <span className={styles.statsBarItem}>Knowledge View</span>
          <span className={styles.statsBarSpacer} />
          <span
            className={styles.statsBarItem}
            style={{ cursor: 'pointer' }}
            onClick={() => setShowKnowledge(false)}
          >
            <span className={styles.statsBarValue}>← Back to graph</span>
          </span>
        </div>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════
  // GRAPH VIEW — Original NVL visualization
  // v8.0: Expand/Collapse button uses isShowAll (not hasExpanded)
  // ══════════════════════════════════════════════════════════════

  return (
    <div className={styles.container}>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        {/* v7.1: Foundry-style — icon in red box, "Twin" label outside */}
        <div style={twinTitleWrapStyle}>
          <div style={twinIconBoxStyle}>
{renderIconByName('graph', 20, '#B91C1C')}
          </div>
          <span style={twinLabelStyle}>Twin Graph</span>
        </div>
        <div className={styles.toolbarDivider} />

        {/* v6.1: Warm path status */}
        {warmStatus === 'enriching' && (
          <span className={styles.rendererBadge} style={{ color: '#f59e0b', borderColor: '#f59e0b40', background: 'rgba(245,158,11,0.08)' }}>
            <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', backgroundColor: '#f59e0b', marginRight: 5, animation: 'twinSpin 1s linear infinite' }} />
            Enriching…
          </span>
        )}
        {warmStatus === 'done' && (
          <span className={styles.rendererBadge} style={{ color: '#10b981', borderColor: '#10b98140', background: 'rgba(16,185,129,0.08)' }}>
            ✓ Updated
          </span>
        )}

        {meta.nodeCount > 0 && (
          <div className={styles.toolbarStats}>
            <span><span className={styles.toolbarStatValue}>{visibleNodes.length}</span>/<span style={{ opacity: 0.5 }}>{meta.nodeCount}</span> nodes</span>
            <span><span className={styles.toolbarStatValue}>{visibleRels.length}</span> rels</span>
          </div>
        )}
        <span className={styles.toolbarSpacer} />
        {renderer === 'webgl' && <span className={styles.rendererBadge}>WebGL</span>}

        {/* v8.0: isShowAll drives the button — Expand All = show everything, Collapse All = backbone only */}
        {isShowAll
          ? <button className={styles.toolbarBtn} onClick={collapseAll}>Collapse All</button>
          : <button className={styles.toolbarBtn} onClick={expandAll}>Expand All</button>}

        <button className={styles.toolbarBtn} onClick={handleRefresh}>Refresh</button>
        <button className={styles.toolbarBtn} onClick={handleFit}>Fit</button>
        {pinned.size > 0 && <button className={styles.toolbarBtn} onClick={handleUnpinAll}>Unpin ({pinned.size})</button>}

        {/* v9.0: Cypher console toggle */}
        <button
          className={`${styles.toolbarBtn} ${showQuery ? styles.toolbarBtnActive : ''}`}
          onClick={() => setShowQuery(p => !p)}
          title="Cypher console"
          style={showQuery ? { background: 'rgba(249, 226, 175, 0.1)', borderColor: 'rgba(249, 226, 175, 0.3)', color: '#f9e2af' } : undefined}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="4 17 10 11 4 5" />
            <line x1="12" y1="19" x2="20" y2="19" />
          </svg>
          Query
        </button>

        {/* v7.0: Knowledge button */}
        <button
          className={ks.knowledgeBtn}
          onClick={() => setShowKnowledge(true)}
          title="Open Knowledge view"
        >
          <span className={ks.knowledgeBtnIcon}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
              <path d="M2 3h5l1.5 1.5H14v9.5H2z" />
              <path d="M5 8h6M5 10.5h4" />
            </svg>
          </span>
          Knowledge
        </button>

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
              <span className={styles.loadingText}>Loading twin…</span>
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
              <div className={styles.emptyStateTitle}>Twin</div>
              <div className={styles.emptyStateDesc}>No graph data. Run a weave to populate.</div>
            </div>
          )}

          {/* NVL — ALWAYS mounted if we have data */}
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

          <DetailPanel nodeId={selected} dataMap={dataMap} edgeDataMap={edgeDataMap} allRels={allRels} labelStyles={labelStyles} relStyles={relStyles} onClose={() => setSelected(null)} />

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

      {/* v9.0: Cypher console — Chrome DevTools-style bottom panel */}
      {showQuery && (
        <TwinQueryPanel
          height={queryHeight}
          onResize={(delta) => setQueryHeight(h => Math.max(160, Math.min(600, h + delta)))}
          onClose={() => setShowQuery(false)}
          onGraphResult={(graphData) => {
            // v9.1: Notify user about graph results and trigger silent refresh
            // to pick up any new data that may have been affected
            if (graphData && (graphData.nodes.length > 0 || graphData.edges.length > 0)) {
              silentRefresh();
            }
          }}
          onNodeSelect={setSelected}
          selectedNodeId={selected}
          selectedNodeName={selected ? dataMap.get(selected)?.displayName ?? null : null}
          isDark={darkMode}
        />
      )}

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

      <div className={styles.statsBar}>
        <span className={styles.statsBarItem}>All (<span className={styles.statsBarValue}>{meta.nodeCount}</span>)</span>
        <span className={styles.statsBarItem}>Visible (<span className={styles.statsBarValue}>{visibleNodes.length}</span>)</span>
        {/* v8.0: Only show "Expanded" count in selective mode */}
        {!isShowAll && expanded.size > 0 && <span className={styles.statsBarItem}>Expanded (<span className={styles.statsBarValue}>{expanded.size}</span>)</span>}
        {pinned.size > 0 && <span className={styles.statsBarItem}>Pinned (<span className={styles.statsBarValue}>{pinned.size}</span>)</span>}
        <span className={styles.statsBarSpacer} />
        {meta.downloadedAt && <span className={styles.statsBarItem}>Fetched <span className={styles.statsBarValue}>{new Date(meta.downloadedAt).toLocaleTimeString()}</span></span>}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// DETAIL PANEL (unchanged)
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
// SIDEBAR (unchanged)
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