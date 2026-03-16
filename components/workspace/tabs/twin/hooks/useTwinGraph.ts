// components/workspace/tabs/twin/hooks/useTwinGraph.ts — v5.0
//
// v5.0 CHANGES (from v4.1):
// ─────────────────────────────────────────────────────────────────
// FIXED:
//   - BACKBONE filter was hiding ALL extracted nodes (Segments,
//     Anomalies, Properties, etc.) by default. User had to manually
//     expand each ObjectType to see its children. This is why the
//     twin showed 3 nodes when Neo4j had 12+.
//
//   - NEW DEFAULT: ALL nodes are visible. The sidebar filters let
//     users HIDE labels they don't want — not the other way around.
//     This matches the mental model: "twin = mirror of Neo4j."
//
// ADDED:
//   - Object label in PASTEL colors (salmon pink)
//   - LINKED_TO and INSTANCE_OF in relationship colors
//   - Collapse mode: users can still collapse to backbone-only via
//     the "Collapse All" button, and expand back with "Expand All"
//   - collapseToBackbone(): shows only User + ObjectType (old behavior)
//   - expandAll(): shows everything (new default)
//
// v4.1 (retained): silentRefresh(), structural comparison
//
// VISIBILITY MODEL (v5.0):
//   Default state:  ALL nodes visible (expanded = null sentinel)
//   "Collapse All":  Only BACKBONE visible (expanded = empty Set)
//   "Expand All":   ALL nodes visible again (expanded = null)
//   Sidebar filter: Hides/shows specific labels across all states
//
// ─────────────────────────────────────────────────────────────────

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import type { Node as NvlNode, Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { TwinViewConfig } from './useTwinViewConfig';

// ── Types ──

export interface TwinGraphNode {
  nodeId: string; label: string; labels: string[];
  displayName: string; properties: Record<string, any>;
}
export interface TwinGraphEdge {
  edgeId: string; sourceId: string; targetId: string;
  relType: string; properties: Record<string, any>;
}
export interface NodeLabelStyle { color: string; size: number; icon?: string; }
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

// ── Constants ──

/** Labels that form the "backbone" — shown when user collapses the view */
const BACKBONE = new Set(['User', 'ObjectType']);

const NODE_SIZE = 30;
const EDGE_DARK = 'rgba(160,170,185,0.35)';
const EDGE_LIGHT = 'rgba(100,110,125,0.3)';

/**
 * Sentinel: when `expanded` is null, ALL nodes are visible (default).
 * When `expanded` is a Set, only BACKBONE + expanded neighbors are visible.
 * This inverts the v4.1 model where the default was "collapsed."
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
  // v5.0: EXPAND STATE — null = show everything (default)
  //
  // v4.1 had: expanded = Set<string> starting empty → only BACKBONE visible
  // v5.0 has: expanded = null → everything visible (twin = Neo4j mirror)
  //           expanded = Set<string> → selective (after user collapses)
  //
  // If initialConfig has expandedNodes, we honor it for backward compat.
  // But if it's empty (no prior config), default to null (show all).
  // ══════════════════════════════════════════════════════════════
  const [expanded, setExpanded] = useState<ExpandState>(() => {
    const saved = initialConfig?.expandedNodes;
    if (saved && saved.length > 0) return new Set(saved);
    // v5.0: Default to null = show everything
    return null;
  });

  const [labelStyles, setLS] = useState<Map<string, NodeLabelStyle>>(
    () => new Map(Object.entries(initialConfig?.labelStyles ?? {}))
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

    // Step 1: backbone + 1-hop neighbors of expanded nodes
    const s = new Set<string>();
    for (const n of rawN) {
      if (BACKBONE.has(n.label)) s.add(n.nodeId);
    }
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

  const visibleNodes = useMemo(() =>
    rawN.filter(n => filtIds.has(n.nodeId)).map(n => {
      const s = labelStyles.get(n.label);
      return {
        id: n.nodeId,
        caption: n.displayName,
        color: s?.color || getDefaultLabelColor(n.label),
        size: s?.size || NODE_SIZE,
        pinned: false,
        ...(s?.icon ? { icon: s.icon } : {}),
      } as NvlNode;
    }), [rawN, filtIds, labelStyles]);

  const allRels = useMemo(() =>
    rawE.map(e => ({
      id: e.edgeId,
      from: e.sourceId,
      to: e.targetId,
      color: relStyles.get(e.relType)?.color || defEdge,
      width: relStyles.get(e.relType)?.width || 1,
    } as NvlRelationship)),
  [rawE, relStyles, defEdge]);

  const visibleRels = useMemo(() =>
    rawE.filter(e => filtIds.has(e.sourceId) && filtIds.has(e.targetId)).map(e => {
      const s = relStyles.get(e.relType); const c = s?.color || defEdge;
      // Use real link name for LINKED_TO (e.g. "Works at" instead of "LINKED_TO")
      const captionText = (e.relType === 'LINKED_TO' && e.properties?.linkTypeName)
        ? e.properties.linkTypeName
        : e.relType;
      return {
        id: e.edgeId,
        from: e.sourceId,
        to: e.targetId,
        caption: showCaptions ? captionText : undefined,
        captionColor: showCaptions ? c : undefined,
        color: c,
        width: s?.width || 1,
      } as NvlRelationship;
    }), [rawE, filtIds, showCaptions, relStyles, defEdge]);

  // ══════════════════════════════════════════════════════════════
  // v5.0: EXPAND/COLLAPSE — revised semantics
  //
  // expandAll:  set expanded = null (show everything)
  // collapseAll: set expanded = empty Set (backbone only)
  // expandNode: if in selective mode, add to expanded set
  //             if in show-all mode, no-op (already visible)
  // collapseNode: switch to selective mode, expand all EXCEPT this
  // ══════════════════════════════════════════════════════════════

  const expandNode = useCallback((id: string) => {
    setExpanded(prev => {
      if (prev === null) return null; // Already showing everything
      return new Set(prev).add(id);
    });
  }, []);

  const collapseNode = useCallback((id: string) => {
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
      const n = new Set(prev);
      n.delete(id);
      return n;
    });
  }, [rawN]);

  /** Show everything — twin = Neo4j mirror */
  const expandAll = useCallback(() => setExpanded(null), []);

  /** Collapse to backbone only */
  const collapseAll = useCallback(() => setExpanded(new Set()), []);

  const neighborCount = useCallback((id: string) => adj.current.get(id)?.size || 0, []);

  const isExpandable = useCallback((id: string) => {
    // In show-all mode, nothing needs expanding (everything visible)
    if (expanded === null) return false;
    const nb = adj.current.get(id);
    if (!nb?.size) return false;
    for (const x of nb) if (!visIds.has(x)) return true;
    return false;
  }, [expanded, visIds]);

  const toggleFilter = useCallback((l: string) => setFilters(p => { const n = new Set(p); n.has(l) ? n.delete(l) : n.add(l); return n; }), []);
  const clearFilters = useCallback(() => setFilters(new Set()), []);

  // v5.0: For config persistence, convert null → empty array
  const expandedForConfig = expanded === null ? [] : [...expanded];
  // v5.0: Expose whether we're in "show all" mode for the toolbar button logic
  const isShowAll = expanded === null;

  return {
    visibleNodes, visibleRels, allRels, dataMap: dMap, edgeDataMap: eMap, rawEdges: rawE, meta,
    isLoading: loading, error, refetch, silentRefresh,
    filters, toggleFilter, clearFilters,
    expanded: expanded ?? new Set<string>(), expandNode, collapseNode, expandAll, collapseAll,
    expandedForConfig,
    isShowAll,
    neighborCount, isExpandable, showCaptions, setShowCaptions,
    labelStyles, setLabelStyle, relStyles, setRelStyle,
  };
}