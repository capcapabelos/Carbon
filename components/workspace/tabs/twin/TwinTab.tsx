// components/workspace/tabs/twin/TwinTab.tsx — v9.0
// v9.0: SQL console — embedded query panel with Monaco editor.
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
import type { Node as NvlNode, Relationship as NvlRelationship, HitTargets } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import { useAuth } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

import { useTwinGraph, getDefaultLabelColor, getRelColor } from './hooks/useTwinGraph';
import type { TwinGraphNode, TwinGraphEdge, NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import { useTwinViewConfig, type TwinViewConfig } from './hooks/useTwinViewConfig';
import TwinNodeMenu, { type TwinMenuPosition } from './TwinNodeMenu';
import { NodeStyleEditor, RelStyleEditor } from './TwinStyleEditor';
import { getCamoOverlaySvg } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import TwinOnboarding from './project/TwinOnboarding';
import TwinKnowledgeView from './folders/TwinKnowledgeView';
import TwinQueryPanel from './query/TwinQueryPanel';
import TwinFloatingToolbar from './TwinFloatingToolbar';
import TwinNodeBrowser from './TwinNodeBrowser';
import TwinDetailPanel from './TwinDetailPanel';
import TwinEdgeMenu from './TwinEdgeMenu';
import QueryGuideModal, { shouldShowQueryGuide } from './QueryGuideModal';
import TemplateLibrary from './query/templates/TemplateLibrary';
import type { QueryTemplate } from './query/templates/TemplateLibrary';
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
  const { navigateTo } = useWorkspace();
  const { config, loaded, save, saveNow } = useTwinViewConfig(userId ?? null);

  // NB: legacy Twin tab is deprecated. The self-recents-tracking call
  // that used to live here was removed in 2026-04 along with the
  // `'twin'` RecentIconType — the file is unreachable from
  // WorkspaceShell now (the legacy `'twin'` TabType key is reused by
  // the new Graphs feature). Kept around only for any external
  // imports that may still reference its sub-components.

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
  const { navigateTo } = useWorkspace();
  const nvlRef = useRef<NVLClass>(null);
  const minimapRef = useRef<HTMLDivElement>(null);

  const graph = useTwinGraph({ userId: userId ?? null, isDark: darkMode, initialConfig });
  const {
    visibleNodes, visibleRels, allRels, dataMap, edgeDataMap, meta, dataVersion,
    isLoading, error, refetch, silentRefresh,
    filters, toggleFilter, clearFilters,
    expanded, expandNode, collapseNode, expandAll, collapseAll,
    expandedForConfig, isCollapsedForConfig, isShowAll,  // v8.1: + isCollapsedForConfig
    neighborCount, isExpandable, isCollapsible, showCaptions, setShowCaptions,
    labelStyles, setLabelStyle, relStyles, setRelStyle,
    typeColorMap, typeCamoMap,
    hiddenNodes, hideNode, unhideNode, unhideAll,
    workspaceTypeIds, setWorkspaceTypeIds,
  } = graph;

  const [selected, setSelected] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [edgeInspect, setEdgeInspect] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => initialConfig?.sidebarOpen ?? true);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [ctx, setCtx] = useState<{ nodeId: string; position: TwinMenuPosition } | null>(null);
  const [edgeCtx, setEdgeCtx] = useState<{ edgeId: string; position: TwinMenuPosition } | null>(null);
  const [nodeEditor, setNodeEditor] = useState<{ label: string; rect: DOMRect } | null>(null);
  const [relEditor, setRelEditor] = useState<{ relType: string; rect: DOMRect } | null>(null);
  const [warmStatus, setWarmStatus] = useState<'idle' | 'enriching' | 'done'>('idle');

  // v7.0: Knowledge view toggle
  const [showKnowledge, setShowKnowledge] = useState(false);

  // v9.0: SQL console
  const [showQuery, setShowQuery] = useState(false);
  const [queryHeight, setQueryHeight] = useState(280);
  // Query graph result nodes — merged into detail panel's dataMap
  const [queryGraphData, setQueryGraphData] = useState<{ nodes: any[]; edges: any[] } | null>(null);
  const [showNodeBrowser, setShowNodeBrowser] = useState(false);
  // Query guide modal — auto-shows once when query panel first opens
  const [showQueryGuide, setShowQueryGuide] = useState(false);
  const queryGuideShownRef = useRef(false);
  // Template library — rendered at Twin level
  const [showTemplates, setShowTemplates] = useState(false);
  const insertTemplateRef = useRef<((tmpl: QueryTemplate) => void) | null>(null);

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
      isCollapsed: isCollapsedForConfig,
      layout: 'forceDirected',
      sidebarOpen,
      workspaceTypeIds,
      hiddenNodeIds: [...hiddenNodes],
    });
  }, [labelStyles, relStyles, expandedForConfig, isCollapsedForConfig, sidebarOpen, hiddenNodes, workspaceTypeIds, saveConfig]);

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
    onNodeClick: (n: NvlNode) => { setSelected(n.id); setSelectedEdge(null); setEdgeInspect(false); nvlRef.current?.deselectAll(); setCtx(null); setEdgeCtx(null); },
    onRelationshipClick: (r: NvlRelationship) => { nvlRef.current?.deselectAll(); setSelectedEdge(r.id); setEdgeInspect(false); setSelected(null); setCtx(null); setEdgeCtx(null); },
    onCanvasClick: () => { setSelected(null); setSelectedEdge(null); setEdgeInspect(false); nvlRef.current?.deselectAll(); setCtx(null); setEdgeCtx(null); },
    onNodeDoubleClick: (n: NvlNode) => {
      if (isExpandable(n.id)) expandNode(n.id);
      else {
        const nb = allRels.filter((r: any) => r.from === n.id || r.to === n.id).map((r: any) => r.from === n.id ? r.to : r.from);
        nvlRef.current?.fit([n.id, ...nb]);
      }
    },
    onNodeRightClick: (n: NvlNode, _: HitTargets, e: MouseEvent) => {
      e.preventDefault(); setCtx({ nodeId: n.id, position: { x: e.clientX, y: e.clientY } }); setEdgeCtx(null);
    },
    onRelationshipRightClick: (r: NvlRelationship, _: HitTargets, e: MouseEvent) => {
      e.preventDefault(); nvlRef.current?.deselectAll(); setSelectedEdge(r.id); setEdgeCtx({ edgeId: r.id, position: { x: e.clientX, y: e.clientY } }); setCtx(null); setSelected(null);
    },
    onCanvasRightClick: () => { setCtx(null); setEdgeCtx(null); },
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

  // Pending fit-in-twin target — waits for the node to appear in visibleNodes after expand
  const pendingFitRef = useRef<string | null>(null);

  /** Fit in Twin — resolve a query-output node to the twin canvas with smooth zoom. */
  const handleFitInTwin = useCallback((queryNodeId: string) => {
    const rawId = queryNodeId.replace(/^obj:/, '');
    let twinNodeId: string | null = null;

    if (dataMap.has(queryNodeId)) twinNodeId = queryNodeId;
    else if (dataMap.has(`obj:${rawId}`)) twinNodeId = `obj:${rawId}`;
    else if (dataMap.has(rawId)) twinNodeId = rawId;
    else {
      for (const [key, node] of dataMap) {
        if (node.properties?.id === rawId || key.includes(rawId)) { twinNodeId = key; break; }
      }
    }
    if (!twinNodeId) return;

    const node = dataMap.get(twinNodeId);
    if (!node) return;

    // Check if the node is already visible — if so, just smooth-zoom directly
    const alreadyVisible = visibleNodes.some(n => n.id === twinNodeId);
    if (alreadyVisible) {
      pendingFitRef.current = null;
      setTimeout(() => nvlRef.current?.fit([twinNodeId!], { animated: true, maxZoom: 2.5 }), 50);
      return;
    }

    // Node not visible — expand its parent and queue the fit for when it appears
    if (node.label === 'Object' && node.properties?.objectTypeId) {
      expandNode(node.properties.objectTypeId);
    }
    pendingFitRef.current = twinNodeId;
  }, [dataMap, expandNode, visibleNodes]);

  // When visibleNodes changes, check if our pending fit target is now visible
  useEffect(() => {
    const target = pendingFitRef.current;
    if (!target) return;
    const found = visibleNodes.some(n => n.id === target);
    if (!found) return;
    pendingFitRef.current = null;
    // Let NVL finish laying out the new nodes, then smooth-zoom
    setTimeout(() => nvlRef.current?.fit([target], { animated: true, maxZoom: 2.5 }), 600);
  }, [visibleNodes]);

  // Decorate rels with selected state — subtle highlight instead of NVL's bright cyan
  const decoratedRels = useMemo(() => {
    if (!selectedEdge) return visibleRels;
    return visibleRels.map(r => r.id === selectedEdge
      ? { ...r, color: darkMode ? 'rgba(140,180,255,0.7)' : '#2d72d2', width: 3 }
      : r
    );
  }, [visibleRels, selectedEdge, darkMode]);

  const isEmpty = visibleNodes.length === 0 && !isLoading && !error;

  // Combined dataMap: twin graph + query result nodes (for detail panel)
  // Builds a unified map that resolves raw UUIDs to Twin's rich nodes
  const combinedDataMap = useMemo(() => {
    const m = new Map(dataMap);

    // Create reverse lookup: raw UUID → Twin node (Twin uses obj:uuid for Objects, raw uuid for ObjectTypes)
    for (const [key, node] of dataMap) {
      if (key.startsWith('obj:')) {
        const rawId = key.slice(4);
        if (!m.has(rawId)) m.set(rawId, node);
      }
    }

    // Add query result nodes — resolve synthetic IDs (row:0) to Twin's rich nodes via properties
    if (queryGraphData?.nodes?.length) {
      for (const n of queryGraphData.nodes) {
        if (m.has(n.id)) continue;
        // Try to find the rich Twin node using real UUIDs from the row's properties
        const realId = n.properties?.id || n.properties?.object_type_id;
        const twinNode = realId ? (m.get(realId) || m.get(`obj:${realId}`)) : null;
        if (twinNode) {
          m.set(n.id, twinNode);
        } else {
          m.set(n.id, { nodeId: n.id, label: n.label, labels: [n.label], displayName: n.displayName || n.properties?.name || n.label, properties: n.properties || {} });
        }
      }
    }
    return m;
  }, [dataMap, queryGraphData]);

  const combinedEdgeDataMap = useMemo(() => {
    if (!queryGraphData?.edges?.length) return edgeDataMap;
    const m = new Map(edgeDataMap);
    for (const e of queryGraphData.edges) {
      if (!m.has(e.id)) {
        m.set(e.id, { edgeId: e.id, sourceId: e.from, targetId: e.to, relType: e.caption || 'LINKED_TO', properties: { displayName: e.caption } });
      }
    }
    return m;
  }, [edgeDataMap, queryGraphData]);

  // Auto-fit after expand/collapse changes the visible node count.
  const prevCountRef = useRef(visibleNodes.length);
  useEffect(() => {
    if (visibleNodes.length !== prevCountRef.current && visibleNodes.length > 0) {
      const wasEmpty = prevCountRef.current === 0;
      prevCountRef.current = visibleNodes.length;
      // Longer delay for first load to let force-directed layout settle
      const t = setTimeout(() => {
        nvlRef.current?.fit(visibleNodes.map(n => n.id));
      }, wasEmpty ? 600 : 300);
      return () => clearTimeout(t);
    }
    prevCountRef.current = visibleNodes.length;
  }, [visibleNodes]);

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
      {/* Top bar — minimal identity only */}
      <div className={styles.toolbar}>
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          {renderIconByName('graph', 20, '#2d72d2')}
        </span>
        <span style={{ fontSize: 14, fontWeight: 600, letterSpacing: '-0.01em', color: 'var(--ws-text)', userSelect: 'none' }}>
          Twin
        </span>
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
              <div className={styles.emptyStateIcon}>
                <svg width="80" height="80" viewBox="-1 -1 18 18" fill="none" stroke="#bcc3cb" strokeWidth="0.5">
                  <path d="M14 3c-1.06 0-1.92.83-1.99 1.88l-1.93.97A2.95 2.95 0 008 5c-.56 0-1.08.16-1.52.43L3.97 3.34C3.98 3.23 4 3.12 4 3c0-1.1-.9-2-2-2s-2 .9-2 2 .9 2 2 2c.24 0 .47-.05.68-.13l2.51 2.09C5.08 7.29 5 7.63 5 8c0 .96.46 1.81 1.16 2.35l-.56 1.69c-.91.19-1.6.99-1.6 1.96 0 1.1.9 2 2 2s2-.9 2-2c0-.51-.2-.97-.51-1.32l.56-1.69A2.99 2.99 0 0011 8c0-.12-.02-.24-.04-.36l1.94-.97c.32.21.69.33 1.1.33 1.1 0 2-.9 2-2s-.9-2-2-2" />
                </svg>
              </div>
              <div className={styles.emptyStateText}>
                Twin is empty.{' '}
                <span
                  style={{ color: '#2d72d2', cursor: 'pointer', fontWeight: 500 }}
                  onClick={() => setShowNodeBrowser(true)}
                >Add resources</span>
                {' '}or push from the Model Manager.
              </div>
            </div>
          )}

          {/* Floating canvas toolbar — always visible, even on empty state */}
          {!isLoading && (
            <TwinFloatingToolbar
              isShowAll={isShowAll}
              onExpandAll={expandAll}
              onCollapseAll={collapseAll}
              onRefresh={handleRefresh}
              onFit={handleFit}
              onToggleQuery={() => {
                setShowQuery(p => {
                  const next = !p;
                  if (next && !queryGuideShownRef.current && shouldShowQueryGuide()) {
                    queryGuideShownRef.current = true;
                    setShowQueryGuide(true);
                  }
                  return next;
                });
              }}
              showQuery={showQuery}
              onToggleKnowledge={() => setShowKnowledge(true)}
              onToggleSidebar={() => setSidebarOpen(v => !v)}
              onAddNodes={() => setShowNodeBrowser(true)}
              sidebarOpen={sidebarOpen}
              hasSelection={!!selected}
              onUnpinAll={handleUnpinAll}
              pinnedCount={pinned.size}
            />
          )}

          {/* NVL — ALWAYS mounted if we have data */}
          {/* key={dataVersion} forces NVL to re-mount on refetch so stale html
              overlays (e.g. camo patterns from a previous color) are cleaned up. */}
          <InteractiveNvlWrapper
            key={dataVersion}
            ref={nvlRef}
            nodes={visibleNodes}
            rels={decoratedRels}
            layout="forceDirected"
            nvlOptions={nvlOptions}
            nvlCallbacks={nvlCallbacks}
            mouseEventCallbacks={mouseCallbacks}
          />

          <div ref={minimapRef} className={styles.minimapContainer} />

          <TwinDetailPanel nodeId={selected} dataMap={combinedDataMap} edgeDataMap={combinedEdgeDataMap} labelStyles={labelStyles} onClose={() => setSelected(null)} />

          {/* Edge detail panel — only shown via Inspect from context menu */}
          {selectedEdge && edgeInspect && (() => {
            const edge = edgeDataMap.get(selectedEdge);
            if (!edge) return null;
            const srcNode = dataMap.get(edge.sourceId);
            const tgtNode = dataMap.get(edge.targetId);
            const edgeColor = getRelColor(edge.relType);
            const displayName = edge.properties?.displayName || edge.properties?.linkTypeName || edge.properties?.name || edge.relType;
            const SYSTEM_KEYS = new Set(['id', 'syncGen', 'lastSyncAt', 'userId', 'linkTypeId']);
            const props = Object.entries(edge.properties || {}).filter(([k, v]) => !SYSTEM_KEYS.has(k) && v !== null && v !== undefined && v !== '');
            return (
              <div className={styles.detailPanel}>
                <div className={styles.detailHeader}>
                  <div className={styles.detailDot} style={{ backgroundColor: edgeColor }} />
                  <div className={styles.detailTitle}>{displayName}</div>
                  <span className={styles.detailLabel} style={{ backgroundColor: `${edgeColor}20`, color: edgeColor, border: `1px solid ${edgeColor}40` }}>{edge.relType}</span>
                  <button className={styles.detailClose} onClick={() => setSelectedEdge(null)}>&times;</button>
                </div>
                <div className={styles.detailBody}>
                  <div className={styles.detailSection}>
                    <div className={styles.detailSectionTitle}>Connection</div>
                    <div className={styles.detailPropRow}>
                      <span className={styles.detailPropKey}>From</span>
                      <span className={styles.detailPropValue}>{srcNode?.displayName || edge.sourceId}</span>
                    </div>
                    <div className={styles.detailPropRow}>
                      <span className={styles.detailPropKey}>To</span>
                      <span className={styles.detailPropValue}>{tgtNode?.displayName || edge.targetId}</span>
                    </div>
                  </div>
                  {props.length > 0 && (
                    <div className={styles.detailSection}>
                      <div className={styles.detailSectionTitle}>Properties ({props.length})</div>
                      {props.map(([k, v]) => (
                        <div className={styles.detailPropRow} key={k}>
                          <span className={styles.detailPropKey}>{k}</span>
                          <span className={styles.detailPropValue}>{String(v)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {ctx && (
            <TwinNodeMenu
              nodeId={ctx.nodeId} position={ctx.position} dataMap={dataMap} allRelationships={allRels}
              onClose={() => setCtx(null)} onInspect={setSelected}
              onExpand={expandNode} onCollapse={collapseNode}
              onSelectRelated={handleSelectRelated} onDismissNodes={handleDismiss}
              onFitToNodes={handleFitTo} onPinNode={handlePin} onUnpinNode={handleUnpin}
              isPinned={pinned.has(ctx.nodeId)} isExpanded={expanded.has(ctx.nodeId)}
              isExpandable={isExpandable(ctx.nodeId)} isCollapsible={isCollapsible(ctx.nodeId)}
              neighborCount={neighborCount(ctx.nodeId)}
              onHideNode={hideNode}
            />
          )}

          {edgeCtx && (
            <TwinEdgeMenu
              edgeId={edgeCtx.edgeId}
              position={edgeCtx.position}
              edgeDataMap={edgeDataMap}
              dataMap={dataMap}
              onClose={() => setEdgeCtx(null)}
              onInspect={(id) => { setSelectedEdge(id); setEdgeInspect(true); setSelected(null); }}
              onDismiss={(id) => { nvlRef.current?.removeRelationshipsWithIds([id]); setSelectedEdge(null); }}
              onViewInModelManager={(linkTypeId) => {
                navigateTo({ type: 'model', label: 'Model Manager', deepState: { linkTypeId } });
              }}
            />
          )}
        </div>

        {sidebarOpen && !isEmpty && (
          <StyledSidebar
            visibleNodes={visibleNodes} relTypeCounts={meta.relTypeCounts}
            filters={filters} onToggleFilter={toggleFilter} onClearFilters={clearFilters}
            relStyles={relStyles} labelStyles={labelStyles} typeColorMap={typeColorMap} typeCamoMap={typeCamoMap} dataMap={dataMap}
            onOpenNodeEditor={(l, r) => { setRelEditor(null); setNodeEditor({ label: l, rect: r }); }}
            onOpenRelEditor={(rt, r) => { setNodeEditor(null); setRelEditor({ relType: rt, rect: r }); }}
          />
        )}

        {/* v9.0: SQL console — slides up from bottom, overlays canvas */}
        <div className={`${styles.queryOverlay} ${showQuery ? styles.queryOverlayOpen : ''}`}
          style={{ height: showQuery ? queryHeight : 0 }}>
          {showQuery && (
            <TwinQueryPanel
              height={queryHeight}
              onResize={(delta) => setQueryHeight(h => Math.max(160, Math.min(600, h + delta)))}
              onClose={() => setShowQuery(false)}
              onGraphResult={(gd) => setQueryGraphData(gd || null)}
              onNodeSelect={(id) => {
                if (!id) { setSelected(null); return; }
                // Resolve query node ID → Twin dataMap key
                if (dataMap.has(id)) { setSelected(id); return; }
                if (dataMap.has(`obj:${id}`)) { setSelected(`obj:${id}`); return; }

                // Synthetic IDs (row:0) — resolve via properties or displayName
                const qn = queryGraphData?.nodes?.find(n => n.id === id);
                if (qn) {
                  // Try every string property as potential UUID
                  for (const val of Object.values(qn.properties || {})) {
                    if (typeof val === 'string' && /^[0-9a-f]{8}-/.test(val)) {
                      if (dataMap.has(val)) { setSelected(val); return; }
                      if (dataMap.has(`obj:${val}`)) { setSelected(`obj:${val}`); return; }
                    }
                  }
                  // Match by displayName
                  for (const [key, node] of dataMap) {
                    if (node.displayName === qn.displayName) { setSelected(key); return; }
                  }
                }
                setSelected(id);
              }}
              selectedNodeId={selected}
              selectedNodeName={selected ? dataMap.get(selected)?.displayName ?? null : null}
              isDark={darkMode}
              typeColorMap={typeColorMap}
              typeCamoMap={typeCamoMap}
              showTemplates={showTemplates}
              onToggleTemplates={() => setShowTemplates(p => !p)}
              onCloseTemplates={() => setShowTemplates(false)}
              insertTemplateRef={insertTemplateRef}
              onFitInTwin={handleFitInTwin}
            />
          )}
        </div>
      </div>

      {nodeEditor && (() => {
        const key = nodeEditor.label;
        const fallbackColor = key.startsWith('ot:')
          ? (typeColorMap.get(key.slice(3)) || getDefaultLabelColor('ObjectType'))
          : getDefaultLabelColor(key);
        return (
          <NodeStyleEditor label={key}
            currentStyle={labelStyles.get(key) || { color: fallbackColor, size: 30 }}
            onApply={s => setLabelStyle(key, s)}
            onClose={() => setNodeEditor(null)} anchorRect={nodeEditor.rect} />
        );
      })()}
      {relEditor && (
        <RelStyleEditor relType={relEditor.relType}
          currentStyle={relStyles.get(relEditor.relType) || { color: 'rgba(160,170,185,0.5)', width: 1 }}
          onApply={s => setRelStyle(relEditor.relType, s)}
          onClose={() => setRelEditor(null)} anchorRect={relEditor.rect} />
      )}

      <div className={styles.statsBar}>
        <span className={styles.statsBarItem}>All (<span className={styles.statsBarValue}>{meta.nodeCount}</span>)</span>
        <span className={styles.statsBarItem}>Visible (<span className={styles.statsBarValue}>{visibleNodes.length}</span>)</span>
        {!isShowAll && expanded.size > 0 && <span className={styles.statsBarItem}>Expanded (<span className={styles.statsBarValue}>{expanded.size}</span>)</span>}
        {pinned.size > 0 && <span className={styles.statsBarItem}>Pinned (<span className={styles.statsBarValue}>{pinned.size}</span>)</span>}
        <span className={styles.statsBarSpacer} />
        {meta.downloadedAt && <span className={styles.statsBarItem}>Fetched <span className={styles.statsBarValue}>{new Date(meta.downloadedAt).toLocaleTimeString()}</span></span>}
      </div>

      {showNodeBrowser && (
        <TwinNodeBrowser userId={userId!} onClose={() => setShowNodeBrowser(false)} onAdd={(selection) => {
          if (selection.typeIds.length === 0) return;
          const merged = new Set<string>(workspaceTypeIds);
          for (const id of selection.typeIds) merged.add(id);
          unhideAll();
          setWorkspaceTypeIds([...merged]);
          setShowNodeBrowser(false);
        }} />
      )}

      {showQueryGuide && (
        <QueryGuideModal onClose={() => setShowQueryGuide(false)} />
      )}

      {showTemplates && (
        <TemplateLibrary
          onSelect={(tmpl) => {
            insertTemplateRef.current?.(tmpl);
            setShowTemplates(false);
          }}
          onClose={() => setShowTemplates(false)}
        />
      )}
    </div>
  );
}


// ════════════════════════════════════════════════════════════════
// SIDEBAR (unchanged)
// ════════════════════════════════════════════════════════════════

function StyledSidebar({ visibleNodes, relTypeCounts, filters, onToggleFilter, onClearFilters, relStyles, labelStyles, typeColorMap, typeCamoMap, dataMap, onOpenNodeEditor, onOpenRelEditor }: {
  visibleNodes: NvlNode[]; relTypeCounts: Record<string, number>;
  filters: Set<string>; onToggleFilter: (l: string) => void; onClearFilters: () => void;
  relStyles: Map<string, RelTypeStyle>;
  labelStyles: Map<string, NodeLabelStyle>;
  typeColorMap: Map<string, string>;
  typeCamoMap: Map<string, string>;
  dataMap: Map<string, TwinGraphNode>;
  onOpenNodeEditor: (l: string, r: DOMRect) => void; onOpenRelEditor: (rt: string, r: DOMRect) => void;
}) {
  const [tab, setTab] = useState<'nodes' | 'rels'>('nodes');
  const sortedR = useMemo(() => Object.entries(relTypeCounts).sort(([, a], [, b]) => b - a), [relTypeCounts]);

  // Build dot style: same priority as node rendering.
  // If user set a per-type style → their choice wins. Otherwise DB wins.
  const dotStyle = useCallback((key: string, fallbackColor: string): React.CSSProperties => {
    const s = labelStyles.get(key);
    // Per-type style exists → user made an explicit choice in the twin editor
    if (s) {
      if (s.pattern && s.icon) {
        return { backgroundImage: `url("${s.icon}")`, backgroundSize: 'cover', backgroundColor: s.color || fallbackColor };
      }
      return { backgroundColor: s.color || fallbackColor };
    }
    // No user override → DB camo applies if present
    if (key.startsWith('ot:')) {
      const camoKey = typeCamoMap.get(key.slice(3));
      if (camoKey) {
        const svg = getCamoOverlaySvg(camoKey);
        if (svg) return { backgroundImage: `url("${svg}")`, backgroundSize: 'cover', backgroundColor: fallbackColor };
      }
    }
    return { backgroundColor: fallbackColor };
  }, [labelStyles, typeCamoMap]);

  // v9.3: Count from VISIBLE nodes only — sidebar reflects exactly what's on canvas.
  // Color is read directly from the NvlNode (already resolved by useTwinGraph),
  // so the sidebar can never diverge from the canvas.
  const { objectTypeItems, otherLabels } = useMemo(() => {
    // Index ObjectType nodes by their properties.id for O(1) lookup
    const otIndex = new Map<string, { name: string; color: string }>();
    for (const nvlNode of visibleNodes) {
      const data = dataMap.get(nvlNode.id);
      if (data?.label === 'ObjectType' && data.properties?.id) {
        otIndex.set(data.properties.id, {
          name: data.displayName || data.properties.name || data.properties.id,
          color: nvlNode.color as string, // Resolved by canvas — single source of truth
        });
      }
    }

    const otCounts = new Map<string, { id: string; name: string; color: string; count: number }>();
    const labelCounts = new Map<string, { count: number; color: string }>();

    for (const nvlNode of visibleNodes) {
      const data = dataMap.get(nvlNode.id);
      if (!data) continue;

      if (data.label === 'ObjectType' && data.properties?.id) {
        const tid = data.properties.id;
        if (!otCounts.has(tid)) {
          otCounts.set(tid, { id: tid, name: otIndex.get(tid)!.name, color: nvlNode.color as string, count: 1 });
        }
      } else if (data.label === 'Object' && data.properties?.objectTypeId) {
        const tid = data.properties.objectTypeId;
        const existing = otCounts.get(tid);
        if (existing) {
          existing.count += 1;
        } else {
          // Object visible but its ObjectType node isn't on canvas
          const ot = otIndex.get(tid);
          otCounts.set(tid, { id: tid, name: ot?.name || tid, color: nvlNode.color as string, count: 1 });
        }
      } else {
        const prev = labelCounts.get(data.label);
        if (prev) {
          prev.count += 1;
        } else {
          labelCounts.set(data.label, { count: 1, color: nvlNode.color as string });
        }
      }
    }

    const items = [...otCounts.values()].sort((a, b) => a.name.localeCompare(b.name));
    const others = [...labelCounts.entries()]
      .map(([label, { count, color }]) => ({ label, count, color }))
      .sort((a, b) => b.count - a.count);

    return { objectTypeItems: items, otherLabels: others };
  }, [visibleNodes, dataMap]);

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
        {tab === 'nodes' && <>
          {/* Per-ObjectType — real color + count of visible nodes (type + instances) */}
          {objectTypeItems.map(ot => {
            const on = filters.size === 0 || filters.has('ObjectType');
            const otKey = `ot:${ot.id}`;
            return (
              <div key={`ot-${ot.id}`} className={styles.categoryItemLarge}>
                <button className={`${styles.categoryDotLarge} ${!on ? styles.categoryDotInactive : ''}`} style={dotStyle(otKey, ot.color)}
                  onClick={e => onOpenNodeEditor(otKey, e.currentTarget.getBoundingClientRect())} title="Edit style" />
                <span className={`${styles.categoryLabelLarge} ${!on ? styles.categoryLabelInactive : ''}`} onClick={() => onToggleFilter('ObjectType')}>
                  {ot.name}
                </span>
                <span className={styles.categoryCountLarge}>{ot.count}</span>
              </div>
            );
          })}
          {/* Other labels — color read from canvas NvlNode, not re-resolved */}
          {otherLabels.map(({ label, count, color }) => {
            const on = filters.size === 0 || filters.has(label);
            return (
              <div key={label} className={styles.categoryItemLarge}>
                <button className={`${styles.categoryDotLarge} ${!on ? styles.categoryDotInactive : ''}`} style={dotStyle(label, color)}
                  onClick={e => onOpenNodeEditor(label, e.currentTarget.getBoundingClientRect())} title="Edit style" />
                <span className={`${styles.categoryLabelLarge} ${!on ? styles.categoryLabelInactive : ''}`} onClick={() => onToggleFilter(label)}>{label}</span>
                {count > 0 && <span className={styles.categoryCountLarge}>{count}</span>}
              </div>
            );
          })}
        </>}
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