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

import { useTwinGraph, getDefaultLabelColor, getRelColor } from './hooks/useTwinGraph';
import type { TwinGraphNode, TwinGraphEdge, NodeLabelStyle, RelTypeStyle } from './hooks/useTwinGraph';
import { useTwinViewConfig, type TwinViewConfig } from './hooks/useTwinViewConfig';
import TwinNodeMenu, { type TwinMenuPosition } from './TwinNodeMenu';
import { NodeStyleEditor, RelStyleEditor } from './TwinStyleEditor';
import TwinOnboarding from './project/TwinOnboarding';
import TwinKnowledgeView from './folders/TwinKnowledgeView';
import TwinQueryPanel from './query/TwinQueryPanel';
import TwinFloatingToolbar from './TwinFloatingToolbar';
import TwinNodeBrowser from './TwinNodeBrowser';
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
      key: 'twin', iconType: 'twin', label: 'Twin',
      path: 'Twin', color: '#2d72d2',
      nav: { viewType: 'twin', viewLabel: 'Twin' },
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
    isLoading, error, refetch, silentRefresh, injectNodes,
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
  // v10.0: Node browser modal + workspace persistence
  const [showNodeBrowser, setShowNodeBrowser] = useState(false);
  const [workspaceTypeIds, setWorkspaceTypeIds] = useState<string[]>(initialConfig?.workspaceTypeIds || []);
  const [queryHeight, setQueryHeight] = useState(280);

  // v10.0: Restore workspace from persisted config on mount
  const restoredRef = useRef(false);
  const handleAddToWorkspace = useCallback(async (selection: import('./TwinNodeBrowser').WorkspaceSelection) => {
    if (!userId || selection.typeIds.length === 0) return;
    try {
      const typeIdsParam = selection.typeIds;

      // Fetch ObjectTypes + User + all their Objects + all edges
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cypher-query',
          query: `
            // Fetch selected ObjectTypes
            MATCH (ot:ObjectType {userId: $userId}) WHERE ot.id IN $typeIds
            WITH collect(ot) AS types
            // Fetch User
            OPTIONAL MATCH (u:User {id: $userId})
            WITH types, collect(u) AS users
            // Fetch Objects belonging to selected types
            UNWIND types AS ot
            OPTIONAL MATCH (o:Object {userId: $userId, objectTypeId: ot.id})
            WITH types, users, collect(o) AS objects
            // Combine all nodes
            WITH types + users + objects AS allNodes
            UNWIND allNodes AS n
            WITH collect(DISTINCT n) AS nodes
            // Fetch all edges between these nodes
            UNWIND nodes AS a
            UNWIND nodes AS b
            WITH nodes, a, b WHERE a <> b
            OPTIONAL MATCH (a)-[r]->(b)
            WITH nodes, collect(DISTINCT r) AS rels
            // Return
            UNWIND nodes AS n
            RETURN 'node' AS type, elementId(n) AS eid, n.id AS id, n.name AS name,
                   labels(n)[0] AS label, n.icon AS icon, n.color AS color,
                   n.objectTypeId AS objectTypeId, n.propertiesJson AS propertiesJson,
                   null AS relType, null AS fromEid, null AS toEid
            UNION ALL
            // OWNS: User → ObjectType
            MATCH (u:User {id: $userId})-[r:OWNS]->(ot:ObjectType {userId: $userId})
            WHERE ot.id IN $typeIds
            RETURN 'edge' AS type, elementId(r) AS eid, null AS id, null AS name,
                   null AS label, null AS icon, null AS color,
                   null AS objectTypeId, null AS propertiesJson,
                   type(r) AS relType, elementId(u) AS fromEid, elementId(ot) AS toEid
            UNION ALL
            // RELATES_TO: ObjectType → ObjectType
            MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
            WHERE a.id IN $typeIds AND b.id IN $typeIds
            RETURN 'edge' AS type, elementId(r) AS eid, null AS id, null AS name,
                   null AS label, null AS icon, null AS color,
                   null AS objectTypeId, null AS propertiesJson,
                   type(r) AS relType, elementId(a) AS fromEid, elementId(b) AS toEid
            UNION ALL
            // INSTANCE_OF: Object → ObjectType
            MATCH (o:Object {userId: $userId})-[r:INSTANCE_OF]->(ot:ObjectType {userId: $userId})
            WHERE ot.id IN $typeIds
            RETURN 'edge' AS type, elementId(r) AS eid, null AS id, null AS name,
                   null AS label, null AS icon, null AS color,
                   null AS objectTypeId, null AS propertiesJson,
                   type(r) AS relType, elementId(o) AS fromEid, elementId(ot) AS toEid
            UNION ALL
            // LINKED_TO: Object → Object (between selected types)
            MATCH (o1:Object {userId: $userId})-[r:LINKED_TO]->(o2:Object {userId: $userId})
            WHERE o1.objectTypeId IN $typeIds AND o2.objectTypeId IN $typeIds
            RETURN 'edge' AS type, elementId(r) AS eid, null AS id, null AS name,
                   null AS label, null AS icon, null AS color,
                   null AS objectTypeId, null AS propertiesJson,
                   type(r) AS relType, elementId(o1) AS fromEid, elementId(o2) AS toEid
          `,
          params: { typeIds: typeIdsParam },
        }),
      });

      if (!res.ok) return;
      const data = await res.json();
      const rows = data.rows || [];

      const nodes: import('./hooks/useTwinGraph').TwinGraphNode[] = [];
      const edges: import('./hooks/useTwinGraph').TwinGraphEdge[] = [];

      for (const row of rows) {
        if (row.type === 'node' && row.eid) {
          nodes.push({
            nodeId: row.eid,
            label: row.label || 'Unknown',
            labels: [row.label || 'Unknown'],
            displayName: row.name || row.label || row.id || 'Unknown',
            properties: { id: row.id, icon: row.icon, color: row.color, objectTypeId: row.objectTypeId },
          });
        } else if (row.type === 'edge' && row.eid && row.fromEid && row.toEid) {
          edges.push({
            edgeId: row.eid,
            sourceId: row.fromEid,
            targetId: row.toEid,
            relType: row.relType || 'UNKNOWN',
            properties: {},
          });
        }
      }

      if (nodes.length > 0) {
        injectNodes(nodes, edges);
        // Persist workspace type IDs — update state + immediate save
        const merged = [...new Set([...workspaceTypeIds, ...selection.typeIds])];
        setWorkspaceTypeIds(merged);
        // Force immediate config save so it persists across refreshes
        saveConfig({
          twinProjectId: initialConfig?.twinProjectId,
          twinProjectName: initialConfig?.twinProjectName,
          labelStyles: Object.fromEntries(labelStyles),
          relTypeStyles: Object.fromEntries(relStyles),
          expandedNodes: expandedForConfig,
          isCollapsed: isCollapsedForConfig,
          layout: 'forceDirected',
          sidebarOpen,
          workspaceTypeIds: merged,
        });
      }
    } catch (err) {
      console.error('[TwinTab] Add to workspace failed:', err);
    }
  }, [userId, injectNodes]);

  // Restore workspace on mount — uses initialConfig directly to avoid dependency cycles
  useEffect(() => {
    if (restoredRef.current) return;
    const savedIds = initialConfig?.workspaceTypeIds;
    if (!userId || !savedIds || savedIds.length === 0) return;
    restoredRef.current = true;
    // Fire restore asynchronously
    handleAddToWorkspace({ typeIds: savedIds, relationshipIds: [] });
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
      isCollapsed: isCollapsedForConfig,
      layout: 'forceDirected',
      sidebarOpen,
      workspaceTypeIds,
    });
  }, [labelStyles, relStyles, expandedForConfig, isCollapsedForConfig, sidebarOpen, workspaceTypeIds, saveConfig]);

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
                Your twin is empty.{' '}
                <button className={styles.emptyStateLink} onClick={() => setShowNodeBrowser(true)}>
                  Add resources
                </button>
                {' '}to start building.
              </div>
            </div>
          )}

          {/* Floating canvas toolbar */}
          {!isLoading && meta.nodeCount > 0 && (
            <TwinFloatingToolbar
              isShowAll={isShowAll}
              onExpandAll={expandAll}
              onCollapseAll={collapseAll}
              onRefresh={handleRefresh}
              onFit={handleFit}
              onToggleQuery={() => setShowQuery(p => !p)}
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

        {sidebarOpen && !isEmpty && (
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
        {!isShowAll && expanded.size > 0 && <span className={styles.statsBarItem}>Expanded (<span className={styles.statsBarValue}>{expanded.size}</span>)</span>}
        {pinned.size > 0 && <span className={styles.statsBarItem}>Pinned (<span className={styles.statsBarValue}>{pinned.size}</span>)</span>}
        <span className={styles.statsBarSpacer} />
        {meta.downloadedAt && <span className={styles.statsBarItem}>Fetched <span className={styles.statsBarValue}>{new Date(meta.downloadedAt).toLocaleTimeString()}</span></span>}
      </div>

      {/* Node browser modal */}
      {showNodeBrowser && (
        <TwinNodeBrowser userId={userId!} onClose={() => setShowNodeBrowser(false)} onAdd={handleAddToWorkspace} />
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════
// DETAIL PANEL — v10.0: Fetches full properties from Neo4j
// Sections: Identity, Properties (prop_*), Link Types (link_*),
//           Relationships (live), System (collapsed)
// ════════════════════════════════════════════════════════════════

function DetailPanel({ nodeId, dataMap, edgeDataMap, allRels, labelStyles, relStyles, onClose }: {
  nodeId: string | null; dataMap: Map<string, TwinGraphNode>; edgeDataMap: Map<string, TwinGraphEdge>;
  allRels: any[]; labelStyles: Map<string, NodeLabelStyle>; relStyles: Map<string, RelTypeStyle>;
  onClose: () => void;
}) {
  const [neoProps, setNeoProps] = useState<Record<string, any> | null>(null);
  const [neoRels, setNeoRels] = useState<{ direction: string; type: string; targetName: string; color: string }[]>([]);
  const [systemOpen, setSystemOpen] = useState(false);
  const [relsOpen, setRelsOpen] = useState(false);

  useEffect(() => {
    if (!nodeId) { setNeoProps(null); setNeoRels([]); return; }
    let cancelled = false;
    (async () => {
      try {
        // Fetch node as entity
        const propRes = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'cypher-query', query: `MATCH (n) WHERE elementId(n) = $eid AND (n.userId = $userId OR n.id = $userId) RETURN n`, params: { eid: nodeId } }),
        });
        if (cancelled) return;
        if (propRes.ok) {
          const propData = await propRes.json();
          const graphNodes = propData.graphData?.nodes || [];
          if (graphNodes.length > 0) {
            const props = { ...graphNodes[0].properties };
            delete props.userId;
            if (props.propertiesJson && typeof props.propertiesJson === 'string') {
              try { Object.assign(props, JSON.parse(props.propertiesJson)); } catch {}
              delete props.propertiesJson;
            }
            setNeoProps(props);
          }
        }
        // Fetch relationships
        const relRes = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'cypher-query',
            query: `MATCH (n)-[r]-(other) WHERE elementId(n) = $eid AND (n.userId = $userId OR n.id = $userId)
                    RETURN type(r) AS relType,
                           CASE WHEN startNode(r) = n THEN '→' ELSE '←' END AS direction,
                           coalesce(other.name, labels(other)[0]) AS targetName`,
            params: { eid: nodeId },
          }),
        });
        if (cancelled) return;
        if (relRes.ok) {
          const relData = await relRes.json();
          setNeoRels((relData.rows || []).map((r: any) => ({
            direction: r.direction || '→',
            type: r.relType || 'UNKNOWN',
            targetName: r.targetName || '?',
            color: getRelColor(r.relType || ''),
          })));
        }
      } catch {
        if (!cancelled) { setNeoProps(null); setNeoRels([]); }
      }
    })();
    return () => { cancelled = true; };
  }, [nodeId]);

  if (!nodeId) return null;
  const raw = dataMap.get(nodeId); if (!raw) return null;
  const { displayName, label, labels } = raw;
  const color = labelStyles.get(label)?.color || getDefaultLabelColor(label);
  const properties = neoProps || raw.properties;

  // Classify
  const IDENTITY_KEYS = new Set(['name', 'pluralName', 'description', 'icon', 'color', 'primaryKeyColumn', 'titleColumn', 'status']);
  const SYSTEM_KEYS = new Set(['id', 'syncGen', 'lastSyncAt', 'createdAt', 'sourceService', 'propertyCount', 'totalObjects']);
  const identity: [string, any][] = [];
  const schema: [string, any][] = [];
  const linkDefs: [string, any][] = [];
  const system: [string, any][] = [];

  for (const [k, v] of Object.entries(properties || {})) {
    if (k.startsWith('_') || k === 'userId' || v === null || v === undefined) continue;
    if (k.startsWith('prop_')) schema.push([k.slice(5), v]);
    else if (k.startsWith('link_')) linkDefs.push([k.slice(5), v]);
    else if (IDENTITY_KEYS.has(k)) identity.push([k, v]);
    else system.push([k, v]);
  }

  const fmt = (v: any) => {
    if (typeof v === 'boolean') return String(v);
    if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString() : v.toFixed(4);
    if (typeof v === 'object') try { return JSON.stringify(v, null, 2); } catch { return String(v); }
    return String(v);
  };

  return (
    <div className={styles.detailPanel}>
      <div className={styles.detailHeader}>
        <div className={styles.detailDot} style={{ backgroundColor: color }} />
        <div className={styles.detailTitle}>{displayName}</div>
        <span className={styles.detailLabel} style={{ backgroundColor: `${color}20`, color, border: `1px solid ${color}40` }}>:{label}</span>
        <button className={styles.detailClose} onClick={onClose}>×</button>
      </div>
      <div className={styles.detailBody}>
        {identity.length > 0 && (
          <div className={styles.detailSection}>
            <div className={styles.detailSectionTitle}>Identity</div>
            {identity.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey}>{k}</span>
                <span className={styles.detailPropValue}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
        {schema.length > 0 && (
          <div className={styles.detailSection}>
            <div className={styles.detailSectionTitle}>Properties ({schema.length})</div>
            {schema.map(([k, v]) => {
              const str = String(v);
              const isPK = str.includes('(PK)');
              const isTitle = str.includes('(Title)');
              const cleanValue = str.replace(' (PK)', '').replace(' (Title)', '');
              return (
                <div className={styles.detailPropRow} key={k}>
                  <span className={styles.detailPropKey} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {k}
                    {isPK && renderIconByName('key', 12, '#d4a017')}
                    {isTitle && renderIconByName('tag', 12, '#2d72d2')}
                  </span>
                  <span className={styles.detailPropValue}>{cleanValue}</span>
                </div>
              );
            })}
          </div>
        )}
        {linkDefs.length > 0 && (
          <div className={styles.detailSection}>
            <div className={styles.detailSectionTitle}>Link Types ({linkDefs.length})</div>
            {linkDefs.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey}>{k}</span>
                <span className={styles.detailPropValue}>{fmt(v)}</span>
              </div>
            ))}
          </div>
        )}
        {neoRels.length > 0 && (
          <div className={styles.detailSection}>
            <button
              onClick={() => setRelsOpen(v => !v)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit' }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: relsOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle}>Relationships ({neoRels.length})</span>
            </button>
            {relsOpen && neoRels.map((r, i) => (
              <div className={styles.detailEdge} key={i}>
                <span className={styles.detailEdgeDirection}>{r.direction}</span>
                <span className={styles.detailEdgeType} style={{ backgroundColor: `${r.color}18`, color: r.color, border: `1px solid ${r.color}30` }}>{r.type}</span>
                <span className={styles.detailEdgeTarget}>{r.targetName}</span>
              </div>
            ))}
          </div>
        )}
        {system.length > 0 && (
          <div className={styles.detailSection}>
            <button
              onClick={() => setSystemOpen(v => !v)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontFamily: 'inherit', opacity: 0.5 }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ transform: systemOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s' }}><path d="M3 1l4 4-4 4" /></svg>
              <span className={styles.detailSectionTitle} style={{ opacity: 1 }}>System ({system.length})</span>
            </button>
            {systemOpen && system.map(([k, v]) => (
              <div className={styles.detailPropRow} key={k}>
                <span className={styles.detailPropKey} style={{ opacity: 0.5 }}>{k}</span>
                <span className={styles.detailPropValue} style={{ opacity: 0.5, fontSize: 11 }}>{fmt(v)}</span>
              </div>
            ))}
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