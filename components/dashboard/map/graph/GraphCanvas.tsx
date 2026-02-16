// GraphCanvas.tsx — con console.logs de debug

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import ReactFlow, {
  Background, MiniMap, useNodesState, useEdgesState, useReactFlow,
  ReactFlowProvider, BackgroundVariant, SelectionMode,
  type Node, type Edge, type Viewport,
} from 'reactflow';
import 'reactflow/dist/style.css';

import EntityNodeRenderer, { ClusterNode, type EntityNodeData, type ClusterNodeData } from './EntityNodeRenderer';
import { entityEdgeTypes, type EntityEdgeData } from './Entityedge';
import ParticleOverlay from './ParticleOverlay';
import { useGraphLayout, type LayoutStrategy, type GroupBound } from './useGraphLayout';
import { useGraphInteractions, type ContextMenuState, type ClusterSummary } from './useGraphInteractions';
import { useLayoutPersistence, generateGraphKey } from './useLayoutPersistence';
import { useEntityStore } from '@/hooks/useEntityStore';
import { useGraphRenderer, type RendererMode } from '@/hooks/useGraphRenderer';
import { useGraphScales } from '@/hooks/useGraphScales';
import { useGraphInteraction } from '@/hooks/useGraphInteraction';
import { EntityStore } from '@/lib/operations/EntityStore';

import styles from './Graph.module.css';

interface GraphObject {
  id: string; type_id: string; name: string; description: string | null;
  category: string | null; confidence: number; source_count: number;
  created_at: string; updated_at: string; properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}
interface GraphLink {
  id: string; source_object_id: string; target_object_id: string;
  relationship: string; strength: number;
  source_name: string | null; target_name: string | null;
}
interface OntologyType {
  id: string; display_name: string; description: string | null;
  icon: string | null; color: string | null; expected_properties: any[];
  instance_count: number; discovery_confidence: number;
  parent_type_id: string | null; implements_interfaces: string[]; is_system: boolean;
}
interface GraphCanvasProps {
  objects: GraphObject[];
  links: GraphLink[];
  ontologyTypes: OntologyType[];
  darkMode: boolean;
  selectedObjectId: string | null;
  searchQuery: string;
  typeFilter: string | null;
  onSelectObject: (obj: GraphObject) => void;
  onDeselectObject: () => void;
  onDoubleClickObject?: (obj: GraphObject) => void;
  highlightObjectIds?: string[];
  rendererMode?: RendererMode;
}

const nodeTypes = { entity: EntityNodeRenderer, cluster: ClusterNode };
const edgeTypes = { ...entityEdgeTypes };
const defaultEdgeOptions = { type: 'entity', animated: false };

function objectsToNodes(
  objects: GraphObject[], store: EntityStore,
  positions: Map<string, { x: number; y: number }>,
  selectedId: string | null, search: string, typeFilter: string | null,
  pathNodes: Set<string> | null, neighborhoodSet: Set<string> | null,
  highlightIds: Set<string> | null,
): Node<EntityNodeData>[] {
  const q = search.toLowerCase(), hasQ = q.length > 0;
  return objects.map(o => {
    const pos = positions.get(o.id) || { x: 0, y: 0 };
    const matchQ = !hasQ || o.name.toLowerCase().includes(q) || o.type_id?.toLowerCase().includes(q) || o.description?.toLowerCase().includes(q);
    const matchF = !typeFilter || o.type_id === typeFilter;
    const onPath = pathNodes?.has(o.id) ?? false;
    const inN = neighborhoodSet ? neighborhoodSet.has(o.id) : true;
    const isHighlighted = highlightIds?.has(o.id) ?? false;
    const dim = (hasQ && !matchQ) || (!!typeFilter && !matchF) || (neighborhoodSet !== null && !inN) || (pathNodes && pathNodes.size > 0 && !onPath);
    const props = Object.entries(o.properties || {}).slice(0, 3).map(([k, v]) => ({ key: k, value: String(v).slice(0, 50) }));
    return {
      id: o.id, type: 'entity', position: pos,
      data: {
        entityId: o.id, label: o.name, typeId: o.type_id || '',
        typeName: store.typeName(o.type_id), description: o.description,
        confidence: o.confidence, sourceCount: o.source_count,
        typeColor: store.typeColor(o.type_id), typeIcon: store.typeIcon(o.type_id),
        category: o.category, tags: o.tags || [],
        connectionCount: store.getConnectionCount(o.id),
        isUntyped: !o.type_id, propertiesPreview: props,
        interfaces: store.typeInterfaces(o.type_id),
        isSelected: o.id === selectedId,
        isHighlighted: (hasQ && matchQ) || onPath || isHighlighted,
        isDimmed: !!dim,
        isNew: (Date.now() - new Date(o.created_at).getTime()) < 3600_000,
        isExternalHighlight: isHighlighted,
      },
      selected: o.id === selectedId,
    };
  });
}

function clusterSummariesToNodes(
  s: ClusterSummary[], pos: Map<string, { x: number; y: number }>, toggle: (t: string) => void,
): Node<ClusterNodeData>[] {
  return s.map((c, i) => ({
    id: `cluster_${c.typeId}`, type: 'cluster',
    position: pos.get(`cluster_${c.typeId}`) || { x: 200 + i * 200, y: 400 },
    data: {
      clusterId: c.typeId, typeId: c.typeId, typeName: c.typeName,
      typeColor: c.typeColor, typeIcon: c.typeIcon, entityCount: c.entityCount,
      totalConnections: c.totalConnections, isExpanded: false,
      entityIds: c.entityIds, onToggle: toggle,
    },
  }));
}

function linksToEdges(
  links: GraphLink[], visibleIds: Set<string>, store: EntityStore,
  selId: string | null, tf: string | null,
  pathEdges: Set<string> | null, highlightIds: Set<string> | null,
): Edge<EntityEdgeData>[] {
  const results: Edge<EntityEdgeData>[] = [];
  for (const l of links) {
    if (!visibleIds.has(l.source_object_id) || !visibleIds.has(l.target_object_id)) continue;
    const hi = l.source_object_id === selId || l.target_object_id === selId || (pathEdges?.has(l.id) ?? false);
    const bothHi = highlightIds ? (highlightIds.has(l.source_object_id) && highlightIds.has(l.target_object_id)) : false;
    const so = store.getEntity(l.source_object_id);
    const to = store.getEntity(l.target_object_id);
    results.push({
      id: l.id, source: l.source_object_id, target: l.target_object_id,
      sourceHandle: 'right', targetHandle: 'left', type: 'entity',
      data: {
        relationship: l.relationship, strength: l.strength,
        sourceTypeName: so ? store.typeName(so.type_id) : undefined,
        targetTypeName: to ? store.typeName(to.type_id) : undefined,
        sourceColor: so ? store.typeColor(so.type_id) : undefined,
        targetColor: to ? store.typeColor(to.type_id) : undefined,
        isHighlighted: hi || bothHi,
        isDimmed: !!tf && so?.type_id !== tf && to?.type_id !== tf,
      },
    });
  }
  return results;
}

function SwimLaneOverlays({ groupBounds }: { groupBounds: Map<string, GroupBound> }) {
  if (groupBounds.size === 0) return null;
  return <>{Array.from(groupBounds.entries()).map(([gid, b]) => (
    <div key={gid} className={styles.swimLane} style={{
      position: 'absolute', left: b.x - 20, top: b.y - 40,
      width: b.width + 40, height: b.height + 60, borderRadius: 16,
      border: `1.5px solid ${b.color}22`, background: `${b.color}06`,
      pointerEvents: 'none', zIndex: -1, transition: 'all 0.4s ease-out',
    }}>
      <div className={styles.swimLaneHeader}>
        <span className={styles.swimLaneDot} style={{ background: b.color }} />
        <span className={styles.swimLaneIcon}>{b.icon}</span>
        <span className={styles.swimLaneLabel} style={{ color: b.color }}>{b.label}</span>
        <span className={styles.swimLaneCount}>{b.entityCount}</span>
      </div>
    </div>
  ))}</>;
}

function InternalContextMenu({ menu, onClose, onExpandNeighbors, onCollapseType, onStartPath, onFindPath, pathSource }: {
  menu: ContextMenuState; onClose: () => void; onExpandNeighbors: (id: string) => void;
  onCollapseType: (t: string) => void; onStartPath: (id: string) => void;
  onFindPath: (a: string, b: string) => void; pathSource: string | null;
}) {
  if (!menu.visible || !menu.nodeId) return null;
  const items = [
    { label: 'Expand neighbors', icon: '⊕', action: () => { onExpandNeighbors(menu.nodeId!); onClose(); } },
    { label: `Collapse all ${menu.nodeType}`, icon: '⊟', action: () => { if (menu.nodeType) onCollapseType(menu.nodeType); onClose(); } },
    { label: 'divider' },
    ...(pathSource && pathSource !== menu.nodeId
      ? [{ label: 'Find path from selection', icon: '⟿', action: () => { onFindPath(pathSource!, menu.nodeId!); onClose(); } }]
      : [{ label: 'Set as path start', icon: '⊙', action: () => { onStartPath(menu.nodeId!); onClose(); } }]),
  ];
  return (
    <div className={styles.contextMenu} style={{ left: menu.x, top: menu.y }} onClick={e => e.stopPropagation()}>
      <div className={styles.contextMenuHeader}>
        <span className={styles.contextMenuName}>{menu.nodeName}</span>
        <span className={styles.contextMenuType}>{menu.nodeType}</span>
      </div>
      {items.map((it, i) => it.label === 'divider'
        ? <div key={i} className={styles.contextMenuDivider} />
        : <button key={i} className={styles.contextMenuItem} onClick={it.action}>
            <span className={styles.contextMenuItemIcon}>{it.icon}</span>{it.label}
          </button>
      )}
    </div>
  );
}

function GraphCanvasInner({
  objects, links, ontologyTypes, darkMode, selectedObjectId, searchQuery,
  typeFilter, onSelectObject, onDeselectObject, onDoubleClickObject,
  highlightObjectIds = [], rendererMode = 'auto',
}: GraphCanvasProps) {
  const reactFlow = useReactFlow();
  const containerRef = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const prevKeyRef = useRef('');

  const highlightSet = useMemo(() => new Set(highlightObjectIds), [highlightObjectIds]);
  const highlightCount = highlightObjectIds.length;

  const store = useEntityStore(objects, links, ontologyTypes);
  const storeRef = useRef(store); storeRef.current = store;

  const {
    collapsedTypes, toggleCluster,
    visibleObjects, visibleLinks,
    clusterSummaries, contextMenu, openContextMenu, closeContextMenu,
    pathHighlight, findShortestPath, clearPathHighlight, pathSource, setPathSource,
    expandNeighborhood, focusedNeighborhood, clearFocusedNeighborhood,
  } = useGraphInteractions(store);

  const visibleIdSet = useMemo(() => new Set(visibleObjects.map(o => o.id)), [visibleObjects]);

  const graphKey = useMemo(() => generateGraphKey(objects.map(o => o.id)), [objects]);
  const persistence = useLayoutPersistence(graphKey);
  const persistRef = useRef(persistence); persistRef.current = persistence;
  const initStratRef = useRef<LayoutStrategy | null>(null);
  if (initStratRef.current === null) initStratRef.current = persistRef.current.getSavedStrategy() || 'auto';

  const collapsedSize = collapsedTypes.size;
  const visObjIds = useMemo(() => visibleObjects.map(o => o.id).join(','), [visibleObjects]);
  const pathCount = pathHighlight?.nodeIds.size ?? 0;

  const { positions: elkPos, groupBounds, resolvedStrategy } = useGraphLayout(
    visibleObjects, visibleLinks, ontologyTypes,
    { strategy: initStratRef.current!, rootNodeId: selectedObjectId },
  );

  const positions = useMemo(() => {
    const saved = persistRef.current.getSavedPositions();
    if (saved.size === 0) return elkPos;
    const m = new Map(elkPos);
    for (const [id, p] of saved) { if (m.has(id)) m.set(id, p); }
    return m;
  }, [elkPos]);

  useEffect(() => { if (positions.size > 0) store.updatePositions(positions); }, [store, positions]);

  const selectedIdRef = useRef(selectedObjectId); selectedIdRef.current = selectedObjectId;
  const selRef = useRef(onSelectObject); selRef.current = onSelectObject;
  const dblRef = useRef(onDoubleClickObject); dblRef.current = onDoubleClickObject;

  const neighborhoodSet = useMemo(() => {
    if (!focusedNeighborhood) return null;
    return store.getNeighborhood(focusedNeighborhood);
  }, [store, focusedNeighborhood]);

  const scales = useGraphScales(visibleObjects, visibleLinks, ontologyTypes, store);

  const renderer = useGraphRenderer({
    store, objects: visibleObjects, links: visibleLinks, darkMode,
    selectedObjectId, searchQuery, typeFilter, highlightObjectIds,
    pathNodeIds: pathHighlight?.nodeIds ?? null,
    pathEdgeIds: pathHighlight?.edgeIds ?? null,
    neighborhoodSet, positions, forcedMode: rendererMode, scales,
  });
  const isCanvasMode = renderer.isCanvasMode;

  // ══════════════════════════════════════════════════════════════════════════
  // SYSTEM 5: INTERACTION — CON DEBUG LOGS
  // ══════════════════════════════════════════════════════════════════════════
  const interaction = useGraphInteraction({
    containerRef, store, proxy: renderer.proxy, mode: renderer.mode, viewport,

    onSelectNode: useCallback((id: string) => {
      console.log('[GraphCanvas] onSelectNode FIRED, id:', id);
      const o = storeRef.current.getEntity(id);
      console.log('[GraphCanvas] store.getEntity result:', o ? { id: o.id, name: o.name } : 'NULL/UNDEFINED');
      if (o) {
        console.log('[GraphCanvas] → calling selRef.current (onSelectObject)');
        selRef.current(o);
      } else {
        console.warn('[GraphCanvas] ⚠️ Entity NOT found in store for id:', id);
      }
      closeContextMenu(); clearPathHighlight(); clearFocusedNeighborhood();
    }, [closeContextMenu, clearPathHighlight, clearFocusedNeighborhood]),

    onDeselectNode: useCallback(() => {
      console.log('[GraphCanvas] onDeselectNode FIRED');
      onDeselectObject();
      closeContextMenu(); clearPathHighlight(); clearFocusedNeighborhood();
    }, [onDeselectObject, closeContextMenu, clearPathHighlight, clearFocusedNeighborhood]),

    onDoubleClickNode: useCallback((id: string) => {
      console.log('[GraphCanvas] onDoubleClickNode FIRED, id:', id);
      const o = storeRef.current.getEntity(id);
      if (o && dblRef.current) dblRef.current(o);
    }, []),

    onDragNodeEnd: useCallback((id: string, gx: number, gy: number) => {
      persistRef.current.saveNodePosition(id, gx, gy);
    }, []),

    onNodeContextMenu: useCallback((sx: number, sy: number, nodeId: string, nodeName: string) => {
      const entity = storeRef.current.getEntity(nodeId);
      openContextMenu(sx, sy, nodeId, nodeName, entity ? store.typeName(entity.type_id) : '');
    }, [openContextMenu, store]),
  });

  // Log what interaction handlers look like
  useEffect(() => {
    console.log('[GraphCanvas] interaction.reactFlowHandlers available:', Object.keys(interaction.reactFlowHandlers || {}));
    console.log('[GraphCanvas] isCanvasMode:', isCanvasMode);
    console.log('[GraphCanvas] renderer.mode:', renderer.mode);
  }, [interaction, isCanvasMode, renderer.mode]);

  const handleFitView = useCallback(() => {
    if (isCanvasMode) { renderer.fitView(0.15); renderer.render(); }
    else reactFlow.fitView({ padding: 0.15, duration: 300 });
  }, [isCanvasMode, renderer, reactFlow]);

  const handleExpandAll = useCallback(() => {
    for (const t of collapsedTypes) toggleCluster(t);
  }, [collapsedTypes, toggleCluster]);

  const handleCollapseAll = useCallback(() => {
    const types = new Set(visibleObjects.map(o => o.type_id).filter(Boolean));
    for (const t of types) { if (!collapsedTypes.has(t)) toggleCluster(t); }
  }, [visibleObjects, collapsedTypes, toggleCluster]);

  const handleResetLayout = useCallback(() => {
    persistRef.current.clearAll(); window.location.reload();
  }, []);

  const handleScreenshot = useCallback(() => {
    const canvas = containerRef.current?.querySelector('canvas');
    if (canvas) { const a = document.createElement('a'); a.download = `graph-${Date.now()}.png`; a.href = canvas.toDataURL('image/png'); a.click(); }
  }, []);

  useEffect(() => {
    const h = { 'graph:fit-view': handleFitView, 'graph:expand-all': handleExpandAll, 'graph:collapse-all': handleCollapseAll, 'graph:reset-layout': handleResetLayout, 'graph:screenshot': handleScreenshot };
    Object.entries(h).forEach(([e, fn]) => window.addEventListener(e, fn as any));
    return () => { Object.entries(h).forEach(([e, fn]) => window.removeEventListener(e, fn as any)); };
  }, [handleFitView, handleExpandAll, handleCollapseAll, handleResetLayout, handleScreenshot]);

  useEffect(() => {
    if (isCanvasMode) return;
    if (positions.size === 0 && visibleObjects.length > 0) return;
    const en = objectsToNodes(visibleObjects, store, positions, selectedIdRef.current, searchQuery, typeFilter, pathHighlight?.nodeIds ?? null, neighborhoodSet, highlightSet.size > 0 ? highlightSet : null);
    const cn = clusterSummariesToNodes(clusterSummaries, positions, toggleCluster);
    const ae = linksToEdges(visibleLinks, visibleIdSet, store, selectedIdRef.current, typeFilter, pathHighlight?.edgeIds ?? null, highlightSet.size > 0 ? highlightSet : null);
    setNodes([...en, ...cn] as any); setEdges(ae);
    const key = `${visObjIds}_${resolvedStrategy}_${collapsedSize}`;
    if (key !== prevKeyRef.current) { prevKeyRef.current = key; setTimeout(() => reactFlow.fitView({ padding: 0.15, duration: 500 }), 80); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCanvasMode, visObjIds, elkPos, searchQuery, typeFilter, resolvedStrategy, pathCount, neighborhoodSet, collapsedSize, highlightCount]);

  useEffect(() => {
    if (isCanvasMode) return;
    setNodes(prev => prev.map(n => { if (n.type === 'cluster') return n; const d = n.data as EntityNodeData; const was = d.isSelected; const now = n.id === selectedObjectId; if (was === now) return n; return { ...n, selected: now, data: { ...d, isSelected: now } }; }));
    setEdges(prev => prev.map(e => { const d = e.data as EntityEdgeData; const was = d.isHighlighted; const now = e.source === selectedObjectId || e.target === selectedObjectId; if (was === now) return e; return { ...e, data: { ...d, isHighlighted: now } }; }));
  }, [isCanvasMode, selectedObjectId, setNodes, setEdges]);

  useEffect(() => {
    if (!selectedObjectId) return;
    const pos = store.getPosition(selectedObjectId);
    if (!pos) return;
    if (isCanvasMode) renderer.centerOn(pos.x + 40, pos.y + 40, Math.max(viewport.zoom, 0.8));
    else reactFlow.setCenter(pos.x + 40, pos.y + 40, { zoom: Math.max(viewport.zoom, 0.8), duration: 300 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedObjectId]);

  const handleZoomIn = useCallback(() => reactFlow.zoomIn({ duration: 200 }), [reactFlow]);
  const handleZoomOut = useCallback(() => reactFlow.zoomOut({ duration: 200 }), [reactFlow]);
  const handleMoveEnd = useCallback((_: any, vp: Viewport) => { setViewport(vp); persistRef.current.saveViewport(vp.x, vp.y, vp.zoom); }, []);
  const minimapColor = useCallback((n: Node) => (n.data as any)?.typeColor || '#607D8B', []);
  const proOpts = useMemo(() => ({ hideAttribution: true }), []);

  return (
    <div ref={containerRef} className={styles.graphCanvas} onClick={closeContextMenu}>

      {!isCanvasMode && (
        <ReactFlow
          nodes={nodes} edges={edges}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          nodeTypes={nodeTypes} edgeTypes={edgeTypes} defaultEdgeOptions={defaultEdgeOptions}
          onNodeClick={interaction.reactFlowHandlers.onNodeClick}
          onNodeDoubleClick={interaction.reactFlowHandlers.onNodeDoubleClick}
          onNodeContextMenu={interaction.reactFlowHandlers.onNodeContextMenu}
          onEdgeContextMenu={interaction.reactFlowHandlers.onEdgeContextMenu}
          onNodeDragStop={interaction.reactFlowHandlers.onNodeDragStop}
          onPaneClick={interaction.reactFlowHandlers.onPaneClick}
          onMoveEnd={handleMoveEnd}
          fitView minZoom={0.05} maxZoom={4}
          selectionMode={SelectionMode.Partial}
          nodesDraggable nodesConnectable={false} elementsSelectable panOnDrag zoomOnScroll zoomOnPinch
          className={darkMode ? 'dark-flow' : 'light-flow'}
          proOptions={proOpts}
        >
          <Background variant={BackgroundVariant.Dots} gap={32} size={1} color={darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'} />
          <MiniMap nodeStrokeWidth={2} nodeColor={minimapColor} zoomable pannable style={{ backgroundColor: darkMode ? '#0f1117' : '#fff', border: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`, borderRadius: '8px' }} />
        </ReactFlow>
      )}

      {isCanvasMode && (
        <canvas ref={renderer.canvasRef} className={styles.canvasRenderer} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
      )}

      {resolvedStrategy === 'clustered' && !isCanvasMode && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 0 }}>
          <SwimLaneOverlays groupBounds={groupBounds} />
        </div>
      )}

      <ParticleOverlay darkMode={darkMode} selectedObjectId={selectedObjectId} particleDensity={3} enabled={!isCanvasMode && objects.length > 0 && objects.length < 500} />

      <InternalContextMenu menu={contextMenu} onClose={closeContextMenu} onExpandNeighbors={expandNeighborhood} onCollapseType={toggleCluster} onStartPath={setPathSource} onFindPath={findShortestPath} pathSource={pathSource} />

      {pathHighlight && (
        <div className={styles.pathIndicator}>
          <span>Path: {pathHighlight.nodeIds.size} nodes · {pathHighlight.edgeIds.size} edges</span>
          <button className={styles.pathClearBtn} onClick={clearPathHighlight}>✕</button>
        </div>
      )}
      {focusedNeighborhood && (
        <div className={styles.neighborhoodIndicator}>
          <span>Neighborhood focus</span>
          <button className={styles.pathClearBtn} onClick={clearFocusedNeighborhood}>✕</button>
        </div>
      )}
      {highlightCount > 0 && (
        <div className={styles.highlightIndicator}>
          <span className={styles.highlightDot} /><span>{highlightCount} highlighted</span>
        </div>
      )}

      <div className={styles.zoomControls}>
        <button className={styles.zoomBtn} onClick={handleZoomIn} title="Zoom in"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
        <span className={styles.zoomLevel}>{Math.round(viewport.zoom * 100)}%</span>
        <button className={styles.zoomBtn} onClick={handleZoomOut} title="Zoom out"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
        <div className={styles.zoomDivider} />
        <button className={styles.zoomBtn} onClick={handleFitView} title="Fit view"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg></button>
        <div className={styles.zoomDivider} />
        <span className={styles.rendererModeBadge} title={isCanvasMode ? `Canvas (${visibleObjects.length})` : `SVG (${visibleObjects.length})`}>
          {isCanvasMode ? '◈' : '◇'}
        </span>
      </div>
    </div>
  );
}

export default function GraphCanvas(props: GraphCanvasProps) {
  return <ReactFlowProvider><GraphCanvasInner {...props} /></ReactFlowProvider>;
}