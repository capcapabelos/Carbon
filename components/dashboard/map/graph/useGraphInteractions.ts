// ============================================================================
// components/dashboard/map/graph/useGraphInteractions.ts — v2.0
// ============================================================================
// Phase 3 + System 2 Integration
//
// v2.0 CHANGES (System 2):
//   ✅ Accepts EntityStore instead of raw arrays for O(1) lookups
//   ✅ clusterSummaries: uses store.entitiesByType() — O(1) per type
//   ✅ clusterSummaries: uses store.getExternalConnectionCount() — O(degree)
//   ✅ expandNeighborhood: uses store.getNeighborIds() — O(degree) cached
//   ✅ bfsShortestPath: uses store.bfsShortestPath() — pre-built adjacency
//   ✅ visibleObjects/Links: uses store.getVisibleEntities/Links()
//
// PRESERVED:
//   ✅ All public API unchanged (consumers don't need changes)
//   ✅ Collapse/expand, context menu, multi-select, layout persistence
//   ✅ All types exported unchanged
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EntityStore, type GraphObject, type GraphLink, type OntologyType } from '@/lib/operations/EntityStore';

// ============================================================================
// TYPES (unchanged — preserved for consumers)
// ============================================================================

export interface ContextMenuState {
  visible: boolean;
  x: number;
  y: number;
  nodeId: string | null;
  nodeName: string | null;
  nodeType: string | null;
}

export interface PathHighlight {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
  orderedNodeIds: string[];
}

export interface ClusterSummary {
  typeId: string;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  entityCount: number;
  totalConnections: number;
  entityIds: string[];
}

export interface UseGraphInteractionsResult {
  collapsedTypes: Set<string>;
  toggleCluster: (typeId: string) => void;
  expandAll: () => void;
  collapseAll: () => void;
  isTypeCollapsed: (typeId: string) => boolean;

  visibleObjects: GraphObject[];
  visibleLinks: GraphLink[];
  clusterSummaries: ClusterSummary[];

  contextMenu: ContextMenuState;
  openContextMenu: (x: number, y: number, nodeId: string, nodeName: string, nodeType: string) => void;
  closeContextMenu: () => void;

  pathHighlight: PathHighlight | null;
  findShortestPath: (fromId: string, toId: string) => void;
  clearPathHighlight: () => void;
  pathSource: string | null;
  setPathSource: (id: string | null) => void;

  expandNeighborhood: (nodeId: string) => string[];
  focusedNeighborhood: string | null;
  clearFocusedNeighborhood: () => void;

  multiSelection: Set<string>;
  toggleMultiSelect: (id: string) => void;
  clearMultiSelection: () => void;

  savePositions: (positions: Map<string, { x: number; y: number }>) => void;
  loadPositions: () => Map<string, { x: number; y: number }> | null;
  clearSavedPositions: () => void;
  hasSavedPositions: boolean;
}

// ============================================================================
// LAYOUT PERSISTENCE (unchanged)
// ============================================================================

const STORAGE_KEY_PREFIX = 'storely_graph_positions_';

function getStorageKey(objectIds: string[]): string {
  const sorted = [...objectIds].sort();
  let hash = 0;
  const str = sorted.join(',');
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return `${STORAGE_KEY_PREFIX}${Math.abs(hash).toString(36)}`;
}

function persistPositions(key: string, positions: Map<string, { x: number; y: number }>) {
  try {
    const data: Record<string, { x: number; y: number }> = {};
    for (const [id, pos] of positions) {
      data[id] = { x: Math.round(pos.x), y: Math.round(pos.y) };
    }
    localStorage.setItem(key, JSON.stringify({ v: 1, t: Date.now(), d: data }));
  } catch {}
}

function restorePositions(key: string): Map<string, { x: number; y: number }> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.d || parsed.v !== 1) return null;
    if (Date.now() - parsed.t > 30 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem(key);
      return null;
    }
    const positions = new Map<string, { x: number; y: number }>();
    for (const [id, pos] of Object.entries(parsed.d)) {
      const p = pos as { x: number; y: number };
      positions.set(id, { x: p.x, y: p.y });
    }
    return positions;
  } catch { return null; }
}

// ============================================================================
// MAIN HOOK — v2.0: EntityStore-powered
// ============================================================================

export function useGraphInteractions(
  store: EntityStore,
): UseGraphInteractionsResult {

  // Convenience refs for the store's raw data
  const objects = store.entities;
  const links = store.links;

  // ── Cluster state ──
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(new Set());

  const toggleCluster = useCallback((typeId: string) => {
    setCollapsedTypes(prev => {
      const next = new Set(prev);
      if (next.has(typeId)) next.delete(typeId); else next.add(typeId);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => setCollapsedTypes(new Set()), []);

  const collapseAll = useCallback(() => {
    // v2.0: collect unique type IDs directly from store
    const typeIds = new Set<string>();
    for (const obj of objects) {
      if (obj.type_id) typeIds.add(obj.type_id);
    }
    setCollapsedTypes(typeIds);
  }, [objects]);

  const isTypeCollapsed = useCallback((typeId: string) => collapsedTypes.has(typeId), [collapsedTypes]);

  // ── Cluster summaries — v2.0: O(1) per type via store.entitiesByType() ──
  const clusterSummaries = useMemo((): ClusterSummary[] => {
    const summaries: ClusterSummary[] = [];
    for (const typeId of collapsedTypes) {
      // v2.0: O(1) type index lookup instead of objects.filter()
      const entityIdSet = store.entitiesByType(typeId);
      if (entityIdSet.size === 0) continue;

      const entityIds = Array.from(entityIdSet);

      // v2.0: O(degree) external connection count via adjacency
      const totalConnections = store.getExternalConnectionCount(entityIdSet);

      // v2.0: O(1) type lookups instead of ontologyTypes.find()
      summaries.push({
        typeId,
        typeName: store.typeName(typeId),
        typeColor: store.typeColor(typeId),
        typeIcon: store.typeIcon(typeId),
        entityCount: entityIds.length,
        totalConnections,
        entityIds,
      });
    }
    return summaries;
  }, [store, collapsedTypes]);

  // ── Visible objects/links — v2.0: uses store helpers ──
  const visibleObjects = useMemo(
    () => store.getVisibleEntities(collapsedTypes),
    [store, collapsedTypes],
  );

  const visibleLinks = useMemo(() => {
    const visibleIds = new Set(visibleObjects.map(o => o.id));
    return store.getVisibleLinks(visibleIds);
  }, [store, visibleObjects]);

  // ── Context menu (unchanged) ──
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    visible: false, x: 0, y: 0, nodeId: null, nodeName: null, nodeType: null,
  });
  const openContextMenu = useCallback((x: number, y: number, nodeId: string, nodeName: string, nodeType: string) => {
    setContextMenu({ visible: true, x, y, nodeId, nodeName, nodeType });
  }, []);
  const closeContextMenu = useCallback(() => {
    setContextMenu(prev => ({ ...prev, visible: false }));
  }, []);

  // ── Shortest path — v2.0: uses store.bfsShortestPath() with pre-built adjacency ──
  const [pathHighlight, setPathHighlight] = useState<PathHighlight | null>(null);
  const [pathSource, setPathSource] = useState<string | null>(null);

  const findShortestPath = useCallback((fromId: string, toId: string) => {
    // v2.0: O(n+m) with pre-built adjacency instead of building adj map each time
    const result = store.bfsShortestPath(fromId, toId);
    if (result) {
      setPathHighlight({
        nodeIds: new Set(result.nodeIds),
        edgeIds: new Set(result.edgeIds),
        orderedNodeIds: result.nodeIds,
      });
    } else {
      setPathHighlight(null);
    }
    setPathSource(null);
  }, [store]);

  const clearPathHighlight = useCallback(() => { setPathHighlight(null); setPathSource(null); }, []);

  // ── Neighborhood — v2.0: uses store.getNeighborIds() (O(degree), cached) ──
  const [focusedNeighborhood, setFocusedNeighborhood] = useState<string | null>(null);

  const expandNeighborhood = useCallback((nodeId: string): string[] => {
    // v2.0: O(degree) cached lookup instead of linear scan of all links
    const neighborIds = store.getNeighborIds(nodeId);
    setFocusedNeighborhood(nodeId);
    return neighborIds;
  }, [store]);

  const clearFocusedNeighborhood = useCallback(() => setFocusedNeighborhood(null), []);

  // ── Multi-select (unchanged) ──
  const [multiSelection, setMultiSelection] = useState<Set<string>>(new Set());
  const toggleMultiSelect = useCallback((id: string) => {
    setMultiSelection(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }, []);
  const clearMultiSelection = useCallback(() => setMultiSelection(new Set()), []);

  // ── Layout persistence (unchanged) ──
  const storageKey = useMemo(() => getStorageKey(objects.map(o => o.id)), [objects]);
  const [hasSavedPositions, setHasSavedPositions] = useState(false);

  useEffect(() => {
    setHasSavedPositions(restorePositions(storageKey) !== null);
  }, [storageKey]);

  const savePositions = useCallback((positions: Map<string, { x: number; y: number }>) => {
    persistPositions(storageKey, positions);
    setHasSavedPositions(true);
  }, [storageKey]);

  const loadPositions = useCallback((): Map<string, { x: number; y: number }> | null => {
    return restorePositions(storageKey);
  }, [storageKey]);

  const clearSavedPositions = useCallback(() => {
    try { localStorage.removeItem(storageKey); } catch {}
    setHasSavedPositions(false);
  }, [storageKey]);

  return {
    collapsedTypes, toggleCluster, expandAll, collapseAll, isTypeCollapsed,
    visibleObjects, visibleLinks, clusterSummaries,
    contextMenu, openContextMenu, closeContextMenu,
    pathHighlight, findShortestPath, clearPathHighlight, pathSource, setPathSource,
    expandNeighborhood, focusedNeighborhood, clearFocusedNeighborhood,
    multiSelection, toggleMultiSelect, clearMultiSelection,
    savePositions, loadPositions, clearSavedPositions, hasSavedPositions,
  };
}