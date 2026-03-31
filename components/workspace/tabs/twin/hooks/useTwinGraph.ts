// components/workspace/tabs/twin/hooks/useTwinGraph.ts — v5.0
//
// v5.0 CHANGES (from v4.1):
// components/workspace/tabs/twin/hooks/useTwinGraph.ts — v5.2
//
// v5.2 CHANGES (from v5.1):
// ─────────────────────────────────────────────────────────────────
// CHANGED:
//   - DEFAULT IS NOW ALWAYS COLLAPSED (backbone only).
//     The Twin starts showing only ObjectType nodes + User node.
//     Users expand what they want to see — the graph is a database,
//     the visualization is a query result.
//
//   - Removed AUTO_COLLAPSE_THRESHOLD — no longer needed since
//     we always start collapsed regardless of twin size.
//
//   - This makes the Twin usable from 5 nodes to 5 million nodes.
//     Schema View (backbone) is the permanent landing state.
//     "Expand All" is still available but is now an explicit user choice.
//
// v5.1 (retained): isCollapsed persistence, isCollapsedForConfig export
// v5.0 (retained): visibility model, PASTEL colors, expand/collapse semantics
// ─────────────────────────────────────────────────────────────────

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import type { Node as NvlNode, Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { TwinViewConfig } from './useTwinViewConfig';
import { getCamoOverlaySvg } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

// ── Types ──

export interface TwinGraphNode {
  nodeId: string; label: string; labels: string[];
  displayName: string; properties: Record<string, any>;
}
export interface TwinGraphEdge {
  edgeId: string; sourceId: string; targetId: string;
  relType: string; properties: Record<string, any>;
}
export interface NodeLabelStyle { color: string; size: number; icon?: string; pattern?: boolean; }
export interface RelTypeStyle { color: string; width: number; }

// ── Colors (v5.0: +Object, +instance-level labels) ──

const PASTEL: Record<string, string> = {
  User: '#8b9dc3', ObjectType: '#8ecda2', Net: '#f0c987',
  Object: '#f0a888',  // v5.0: Instance nodes — warm salmon
  Segment: '#b8a9e8', Property: '#c4b5fd', LinkPattern: '#7ecce6',
  Anomaly: '#f0a0a8', CrossBridge: '#f0a0d0', DataSource: '#7ec8b8',
  Canvas: '#e8a8f0', CanvasPulse: '#c8b0f0', Lens: '#f0b888',
  CanvasIntent: '#f0d080', CiroMessage: '#c4b5fd',
  CapabilityDomain: '#b0bec5', ActionSignature: '#e0c878',
};
export function getDefaultLabelColor(l: string) { return PASTEL[l] || '#a8b8c8'; }
export function getAllDefaultColors() { return { ...PASTEL }; }
export function getRelColor(rt: string) {
  const M: Record<string, string> = {
    OWNS: '#6366f1', RELATES_TO: '#22c55e', LINKS: '#06b6d4',
    ANOMALY_IN: '#f43f5e', BRIDGES: '#ec4899', FEEDS: '#14b8a6',
    LINKED_TO: '#f59e0b',    // v5.0: Real instance links
    INSTANCE_OF: '#8b5cf6',  // v5.0: Instance → Type membership
    REAL_LINK: '#10b981',    // v5.0: Aggregated real link stats
    CO_PATH: '#06b6d4',      // v5.0: Co-path discovery
  };
  return M[rt] || '#475569';
}

// ── Cardinality color for RELATES_TO edges ──
function getCardinalityColor(cardinality: string | undefined): string | null {
  switch (cardinality) {
    case 'one_to_one':   return '#3b82f6'; // blue
    case 'one_to_many':
    case 'many_to_one':  return '#22c55e'; // green
    case 'many_to_many': return '#a855f7'; // purple
    default: return null;
  }
}

// ── Constants ──

/** Labels that form the "backbone" — shown when user collapses the view */
const BACKBONE = new Set(['User', 'ObjectType']);

const NODE_SIZE = 30;
const EDGE_DARK = 'rgba(160,170,185,0.35)';
const EDGE_LIGHT = 'rgba(100,110,125,0.3)';

/**
 * Sentinel: when `expanded` is null, ALL nodes are visible.
 * When `expanded` is a Set, only BACKBONE + expanded neighbors are visible.
 *
 * v5.2: Default is ALWAYS Set() (collapsed to backbone).
 * Users must explicitly expand. This keeps the Twin fast and
 * usable at any scale — 50 nodes or 5 million.
 */
type ExpandState = Set<string> | null;

// ── Hook ──

export function useTwinGraph(o: {
  userId: string | null; isDark: boolean;
  initialConfig: TwinViewConfig | null;
}) {
  const { userId, isDark, initialConfig } = o;

  // Raw data
  const [rawN, setRawN] = useState<TwinGraphNode[]>([]);
  const [rawE, setRawE] = useState<TwinGraphEdge[]>([]);
  const [dMap, setDMap] = useState<Map<string, TwinGraphNode>>(new Map());
  const [eMap, setEMap] = useState<Map<string, TwinGraphEdge>>(new Map());
  const [meta, setMeta] = useState({ nodeCount: 0, edgeCount: 0, labelCounts: {} as Record<string, number>, relTypeCounts: {} as Record<string, number>, downloadedAt: null as string | null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const adj = useRef<Map<string, Set<string>>>(new Map());

  // Track current node/edge IDs for structural comparison
  const nodeIdsRef = useRef<Set<string>>(new Set());
  const edgeIdsRef = useRef<Set<string>>(new Set());

  // ══════════════════════════════════════════════════════════════
  // v5.2: EXPAND STATE — always collapsed by default
  //
  // The Twin is designed for organizations with potentially millions
  // of nodes. Rendering everything kills the browser and produces
  // an unreadable hairball. The default is now ALWAYS backbone-only
  // (Schema View). Users explicitly expand what they want to see.
  //
  // Persistence via isCollapsed flag:
  //   - isCollapsed: true  + expandedNodes: []     → Set()  (backbone only)
  //   - isCollapsed: true  + expandedNodes: [a,b]  → Set([a,b]) (selective)
  //   - isCollapsed: false + expandedNodes: []     → null   (show all — user chose this)
  //   - isCollapsed: undefined (no saved config)   → Set()  (backbone — safe default)
  // ══════════════════════════════════════════════════════════════
  const [expanded, setExpanded] = useState<ExpandState>(() => {
    const saved = initialConfig?.expandedNodes;
    const isCollapsed = (initialConfig as any)?.isCollapsed;

    // User explicitly chose "show all" last time — honor it
    if (isCollapsed === false) {
      return null;
    }

    // Collapsed with specific expanded nodes
    if (saved && saved.length > 0) {
      return new Set(saved);
    }

    // Default: backbone only (collapsed). Always safe, always fast.
    return new Set();
  });

  // v5.2: Track whether user has explicitly chosen expand/collapse.
  // Starts false — first explicit action sets it true.
  const userChoseRef = useRef<boolean>(
    (initialConfig as any)?.isCollapsed !== undefined
  );

  const [labelStyles, setLS] = useState<Map<string, NodeLabelStyle>>(
    () => {
      const m = new Map<string, NodeLabelStyle>(Object.entries(initialConfig?.labelStyles ?? {}));
      // Strip stale per-ObjectType color/pattern overrides on load — DB is source of truth.
      // Size is preserved. User can re-override color/pattern during the session via the style editor.
      for (const [key, style] of m) {
        if (key.startsWith('ot:')) {
          if (style.size && style.size !== NODE_SIZE) {
            m.set(key, { color: '', size: style.size }); // keep custom size, clear color/pattern/icon
          } else {
            m.delete(key); // no custom size either — remove entirely
          }
        }
      }
      return m;
    }
  );
  const [relStyles, setRS] = useState<Map<string, RelTypeStyle>>(
    () => new Map(Object.entries(initialConfig?.relTypeStyles ?? {}))
  );
  const [filters, setFilters] = useState<Set<string>>(new Set());
  const [showCaptions, setShowCaptions] = useState(false);

  // ── Full fetch (triggers NVL layout) ──
  const fid = useRef(0);
  const refetch = useCallback(async () => {
    if (!userId) return;
    const id = ++fid.current;
    setLoading(true); setError(null);
    try {
      const r = await fetch('/api/model/twin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'twin-graph', includeInstances: true }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      if (id !== fid.current) return;
      setRawN(d.nodes); setRawE(d.edges);
      const dm = new Map<string, TwinGraphNode>(); for (const n of d.nodes) dm.set(n.nodeId, n); setDMap(dm);
      const em = new Map<string, TwinGraphEdge>(); for (const e of d.edges) em.set(e.edgeId, e); setEMap(em);
      const a = new Map<string, Set<string>>();
      for (const e of d.edges) {
        if (!a.has(e.sourceId)) a.set(e.sourceId, new Set());
        if (!a.has(e.targetId)) a.set(e.targetId, new Set());
        a.get(e.sourceId)!.add(e.targetId);
        a.get(e.targetId)!.add(e.sourceId);
      }
      adj.current = a;

      nodeIdsRef.current = new Set(d.nodes.map((n: TwinGraphNode) => n.nodeId));
      edgeIdsRef.current = new Set(d.edges.map((e: TwinGraphEdge) => e.edgeId));

      setMeta({ nodeCount: d.nodeCount, edgeCount: d.edgeCount, labelCounts: d.labelCounts, relTypeCounts: d.relTypeCounts, downloadedAt: d.downloadedAt });
    } catch (e: any) { if (id === fid.current) setError(e.message); }
    finally { if (id === fid.current) setLoading(false); }
  }, [userId]);

  // v7.0: Auto-fetch on mount — Twin mirrors the full Neo4j graph.
  useEffect(() => { if (userId) refetch(); }, [userId, refetch]);

  // ══════════════════════════════════════════════════════════════
  // v4.1: SILENT REFRESH (unchanged)
  // ══════════════════════════════════════════════════════════════
  const silentRefresh = useCallback(async (): Promise<{
    updated: boolean;
    structural: boolean;
  }> => {
    if (!userId) return { updated: false, structural: false };

    try {
      const r = await fetch('/api/model/twin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'twin-graph', includeInstances: true }),
      });
      if (!r.ok) return { updated: false, structural: false };

      const d = await r.json();
      const newNodeIds = new Set<string>((d.nodes as TwinGraphNode[]).map(n => n.nodeId));
      const newEdgeIds = new Set<string>((d.edges as TwinGraphEdge[]).map(e => e.edgeId));

      const sameStructure =
        newNodeIds.size === nodeIdsRef.current.size &&
        newEdgeIds.size === edgeIdsRef.current.size &&
        [...newNodeIds].every(id => nodeIdsRef.current.has(id)) &&
        [...newEdgeIds].every(id => edgeIdsRef.current.has(id));

      if (!sameStructure) {
        await refetch();
        return { updated: true, structural: true };
      }

      // Update raw arrays so visibleNodes/typeColorMap recompute with fresh properties
      setRawN(d.nodes);
      setRawE(d.edges);

      const dm = new Map<string, TwinGraphNode>();
      for (const n of d.nodes) dm.set(n.nodeId, n);
      setDMap(dm);

      const em = new Map<string, TwinGraphEdge>();
      for (const e of d.edges) em.set(e.edgeId, e);
      setEMap(em);

      setMeta({
        nodeCount: d.nodeCount,
        edgeCount: d.edgeCount,
        labelCounts: d.labelCounts,
        relTypeCounts: d.relTypeCounts,
        downloadedAt: d.downloadedAt,
      });

      return { updated: true, structural: false };
    } catch {
      return { updated: false, structural: false };
    }
  }, [userId, refetch]);

  // ── Setters ──
  const setLabelStyle = useCallback((label: string, p: Partial<NodeLabelStyle>) => {
    setLS(prev => { const m = new Map(prev); m.set(label, { ...(m.get(label) || { color: getDefaultLabelColor(label), size: NODE_SIZE }), ...p }); return m; });
  }, []);
  const setRelStyle = useCallback((rt: string, p: Partial<RelTypeStyle>) => {
    setRS(prev => { const m = new Map(prev); m.set(rt, { ...(m.get(rt) || { color: isDark ? EDGE_DARK : EDGE_LIGHT, width: 1 }), ...p }); return m; });
  }, [isDark]);

  // ══════════════════════════════════════════════════════════════
  // v5.0: VISIBILITY — null = all, Set = selective
  // ══════════════════════════════════════════════════════════════

  const visIds = useMemo(() => {
    // null = show everything (default, twin = mirror of Neo4j)
    if (expanded === null) {
      return new Set(rawN.map(n => n.nodeId));
    }

    // Step 1: User node always visible. ObjectTypes visible unless user-collapsed.
    const s = new Set<string>();
    const userNodeIds: string[] = [];
    for (const n of rawN) {
      if (n.label === 'User') { s.add(n.nodeId); userNodeIds.push(n.nodeId); }
    }
    // Show ObjectTypes unless user explicitly collapsed (sentinel marker)
    const userIsCollapsed = expanded.has('__user_collapsed__');
    if (!userIsCollapsed) {
      for (const n of rawN) {
        if (n.label === 'ObjectType') s.add(n.nodeId);
      }
    }
    // Expand neighbors for explicitly expanded nodes
    for (const eid of expanded) {
      s.add(eid);
      const nb = adj.current.get(eid);
      if (nb) for (const x of nb) s.add(x);
    }

    // Step 2: For visible Object instances, also show their LINKED_TO neighbors
    // This enables cross-type object relationships to be visible
    const objectIds = new Set<string>();
    for (const id of s) {
      const node = dMap.get(id);
      if (node && node.label === 'Object') objectIds.add(id);
    }
    for (const objId of objectIds) {
      const nb = adj.current.get(objId);
      if (nb) for (const x of nb) s.add(x);
    }

    return s;
  }, [rawN, expanded, dMap]);

  const filtIds = useMemo(() => {
    if (filters.size === 0) return visIds;
    const f = new Set<string>();
    for (const id of visIds) { const r = dMap.get(id); if (r && filters.has(r.label)) f.add(id); }
    return f;
  }, [visIds, filters, dMap]);

  // ── NVL output ──
  const defEdge = isDark ? EDGE_DARK : EDGE_LIGHT;

  // Build ObjectType color lookup: objectTypeId → resolved hex color (always valid CSS)
  const typeColorMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of rawN) {
      if (n.label === 'ObjectType' && n.properties?.color && n.properties?.id) {
        m.set(n.properties.id, n.properties.color);
      }
    }
    return m;
  }, [rawN]);

  // Build ObjectType camo pattern lookup: objectTypeId → "camo:Name" (only if camo)
  const typeCamoMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of rawN) {
      if (n.label === 'ObjectType' && n.properties?.colorPattern && n.properties?.id) {
        m.set(n.properties.id, n.properties.colorPattern);
      }
    }
    return m;
  }, [rawN]);

  const visibleNodes = useMemo(() => {
    return rawN.filter(n => filtIds.has(n.nodeId)).map(n => {
      const s = labelStyles.get(n.label);
      // Per-ObjectType style: ot:{id} key → applies to this type and its instances
      const otId = n.label === 'ObjectType' ? n.properties?.id
        : n.label === 'Object' ? n.properties?.objectTypeId
        : null;
      const perTypeStyle = otId ? labelStyles.get(`ot:${otId}`) : undefined;
      // DB color — already resolved to hex by downloadTwinGraph (camo:Navy → #0d2147)
      const nodeColor = n.label === 'ObjectType' && n.properties?.color
        ? n.properties.color
        : n.label === 'Object' && n.properties?.objectTypeId
          ? typeColorMap.get(n.properties.objectTypeId)
          : null;
      // Camo overlay — derived from colorPattern field (set by downloadTwinGraph for camo colors)
      const camoKey = n.properties?.colorPattern
        || (n.label === 'Object' && otId ? typeCamoMap.get(otId) : undefined);
      const propCamo = camoKey ? getCamoOverlaySvg(camoKey) : undefined;
      // Overlay: only let perTypeStyle control overlay if user explicitly set icon/pattern.
      // A style with just color/size (from init cleanup) should NOT suppress DB camo.
      const hasVisualOverride = perTypeStyle && (perTypeStyle.icon !== undefined || perTypeStyle.pattern !== undefined);
      const overlay = hasVisualOverride
        ? (perTypeStyle!.pattern && perTypeStyle!.icon
            ? { overlayIcon: { url: perTypeStyle!.icon, position: [0, 0], size: 1 }, icon: undefined }
            : perTypeStyle!.icon
              ? { icon: perTypeStyle!.icon, overlayIcon: undefined }
              : { icon: undefined, overlayIcon: undefined })
        : propCamo
          ? { overlayIcon: { url: propCamo, position: [0, 0], size: 1 }, icon: undefined }
          : s?.icon && s.pattern
            ? { overlayIcon: { url: s.icon, position: [0, 0], size: 1 }, icon: undefined }
            : s?.icon
              ? { icon: s.icon, overlayIcon: undefined }
              : { icon: undefined, overlayIcon: undefined };
      return {
        id: n.nodeId,
        caption: n.displayName,
        color: perTypeStyle?.color || nodeColor || s?.color || getDefaultLabelColor(n.label),
        size: perTypeStyle?.size || s?.size || NODE_SIZE,
        pinned: false,
        ...overlay,
      } as NvlNode;
    });
  }, [rawN, filtIds, labelStyles, typeColorMap, typeCamoMap]);

  const edgeColor = useCallback((e: TwinGraphEdge) => {
    const custom = relStyles.get(e.relType)?.color;
    if (custom) return custom;
    if (e.relType === 'RELATES_TO') {
      const cc = getCardinalityColor(e.properties?.cardinality);
      if (cc) return cc;
    }
    return defEdge;
  }, [relStyles, defEdge]);

  const allRels = useMemo(() =>
    rawE.map(e => ({
      id: e.edgeId,
      from: e.sourceId,
      to: e.targetId,
      color: edgeColor(e),
      width: relStyles.get(e.relType)?.width || 1,
    } as NvlRelationship)),
  [rawE, relStyles, edgeColor]);

  const visibleRels = useMemo(() =>
    rawE.filter(e => filtIds.has(e.sourceId) && filtIds.has(e.targetId)).map(e => {
      const c = edgeColor(e);
      // Use real display name from relationship properties when available
      const captionText = e.properties?.displayName || e.properties?.linkTypeName || e.properties?.name || e.relType;
      return {
        id: e.edgeId,
        from: e.sourceId,
        to: e.targetId,
        caption: showCaptions ? captionText : undefined,
        captionColor: showCaptions ? c : undefined,
        color: c,
        width: relStyles.get(e.relType)?.width || 1,
      } as NvlRelationship;
    }), [rawE, filtIds, showCaptions, relStyles, edgeColor]);

  // ══════════════════════════════════════════════════════════════
  // v5.2: EXPAND/COLLAPSE
  // Default: collapsed (backbone only). User actions set userChoseRef.
  // ══════════════════════════════════════════════════════════════

  const expandNode = useCallback((id: string) => {
    userChoseRef.current = true;
    const node = dMap.get(id);
    setExpanded(prev => {
      if (prev === null) return null; // Already showing everything
      // Expanding a User node → back to backbone mode (ObjectTypes visible, Objects hidden)
      if (node?.label === 'User') {
        return new Set<string>();
      }
      const n = new Set(prev);
      n.delete('__user_collapsed__');
      n.add(id);
      return n;
    });
  }, [dMap]);

  const collapseNode = useCallback((id: string) => {
    userChoseRef.current = true;
    const node = dMap.get(id);
    setExpanded(prev => {
      if (prev === null) {
        // Was showing everything — switch to selective mode with all backbone expanded EXCEPT this one
        const allBackbone = new Set<string>();
        for (const n of rawN) {
          if (BACKBONE.has(n.label)) allBackbone.add(n.nodeId);
        }
        allBackbone.delete(id);
        return allBackbone;
      }
      // Collapsing a User node → collapse everything, show only User
      if (node?.label === 'User') {
        return new Set<string>(['__user_collapsed__']);
      }
      const n = new Set(prev);
      n.delete(id);
      return n;
    });
  }, [rawN, dMap]);

  /** Show everything — twin = Neo4j mirror */
  const expandAll = useCallback(() => {
    userChoseRef.current = true;
    setExpanded(null);
  }, []);

  /** Collapse to backbone only */
  const collapseAll = useCallback(() => {
    userChoseRef.current = true;
    setExpanded(new Set());
  }, []);

  const neighborCount = useCallback((id: string) => adj.current.get(id)?.size || 0, []);

  const isExpandable = useCallback((id: string) => {
    // In show-all mode, nothing needs expanding (everything visible)
    if (expanded === null) return false;
    const nb = adj.current.get(id);
    if (!nb?.size) return false;
    for (const x of nb) if (!visIds.has(x)) return true;
    return false;
  }, [expanded, visIds]);

  // Can this node collapse? (hide its visible neighbors)
  const isCollapsible = useCallback((id: string) => {
    if (expanded === null) return false; // show-all mode — use global collapse
    const node = dMap.get(id);
    if (!node || !BACKBONE.has(node.label)) return false;
    const nb = adj.current.get(id);
    if (!nb?.size) return false;
    // User node: collapsible if ObjectTypes are visible (not user-collapsed)
    if (node.label === 'User') return !expanded.has('__user_collapsed__');
    // ObjectType: collapsible if has visible non-backbone neighbors
    for (const x of nb) {
      if (visIds.has(x)) {
        const n = dMap.get(x);
        if (n && !BACKBONE.has(n.label)) return true;
      }
    }
    return false;
  }, [dMap, visIds, expanded]);

  const toggleFilter = useCallback((l: string) => setFilters(p => { const n = new Set(p); n.has(l) ? n.delete(l) : n.add(l); return n; }), []);
  const clearFilters = useCallback(() => setFilters(new Set()), []);

  // ══════════════════════════════════════════════════════════════
  // v5.2: Config persistence — disambiguated serialization
  //
  // expandedForConfig:     string[] of expanded node IDs
  // isCollapsedForConfig:  true when in selective/backbone mode (expanded !== null)
  //                        false when in show-all mode (expanded === null)
  //
  // On reload:
  //   { isCollapsed: true,  expandedNodes: [] }  → Set() (backbone only) — DEFAULT
  //   { isCollapsed: true,  expandedNodes: [x] } → Set([x]) (selective)
  //   { isCollapsed: false, expandedNodes: [] }  → null (show all — user chose this)
  // ══════════════════════════════════════════════════════════════
  const expandedForConfig = useMemo(() => expanded === null ? [] : [...expanded], [expanded]);
  const isCollapsedForConfig = expanded !== null;
  const isShowAll = expanded === null;

  // v6.0: Inject nodes/edges from workspace selection (Add to Workspace)
  const injectNodes = useCallback((nodes: TwinGraphNode[], edges: TwinGraphEdge[]) => {
    setRawN(prev => {
      const existing = new Set(prev.map(n => n.nodeId));
      const fresh = nodes.filter(n => !existing.has(n.nodeId));
      return [...prev, ...fresh];
    });
    setRawE(prev => {
      const existing = new Set(prev.map(e => e.edgeId));
      const fresh = edges.filter(e => !existing.has(e.edgeId));
      return [...prev, ...fresh];
    });
    // Update maps
    setDMap(prev => {
      const next = new Map(prev);
      for (const n of nodes) next.set(n.nodeId, n);
      return next;
    });
    setEMap(prev => {
      const next = new Map(prev);
      for (const e of edges) next.set(e.edgeId, e);
      return next;
    });
    // Update adjacency
    for (const e of edges) {
      if (!adj.current.has(e.sourceId)) adj.current.set(e.sourceId, new Set());
      if (!adj.current.has(e.targetId)) adj.current.set(e.targetId, new Set());
      adj.current.get(e.sourceId)!.add(e.targetId);
      adj.current.get(e.targetId)!.add(e.sourceId);
    }
    // Update meta
    setMeta(prev => {
      const lc = { ...prev.labelCounts };
      const rc = { ...prev.relTypeCounts };
      for (const n of nodes) lc[n.label] = (lc[n.label] || 0) + 1;
      for (const e of edges) rc[e.relType] = (rc[e.relType] || 0) + 1;
      return { ...prev, nodeCount: prev.nodeCount + nodes.length, edgeCount: prev.edgeCount + edges.length, labelCounts: lc, relTypeCounts: rc };
    });
    // Show all injected nodes (expand to null = show all)
    if (expanded !== null) {
      setExpanded(null);
      userChoseRef.current = true;
    }
  }, [expanded]);

  return {
    visibleNodes, visibleRels, allRels, dataMap: dMap, edgeDataMap: eMap, rawEdges: rawE, meta,
    isLoading: loading, error, refetch, silentRefresh, injectNodes,
    filters, toggleFilter, clearFilters,
    expanded: expanded ?? new Set<string>(), expandNode, collapseNode, expandAll, collapseAll,
    expandedForConfig,
    isCollapsedForConfig,
    isShowAll,
    neighborCount, isExpandable, isCollapsible, showCaptions, setShowCaptions,
    labelStyles, setLabelStyle, relStyles, setRelStyle,
    typeColorMap, typeCamoMap,
  };
}