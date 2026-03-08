// components/workspace/tabs/twin/hooks/useTwinGraph.ts — v4.1
// v4.1: Added silentRefresh() — updates node/edge properties and meta
//        without triggering NVL layout recalculation. Falls back to full
//        refetch only if structural changes (new/removed nodes) detected.
//
// This enables the warm path to enrich the twin in background while the
// user is already navigating — no jumps, no flashes, no lost positions.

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

// ── Colors ──

const PASTEL: Record<string, string> = {
  User: '#8b9dc3', ObjectType: '#8ecda2', Net: '#f0c987',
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
  };
  return M[rt] || '#475569';
}

// ── Constants ──

const BACKBONE = new Set(['User', 'ObjectType']);
const NODE_SIZE = 30;
const EDGE_DARK = 'rgba(160,170,185,0.35)';
const EDGE_LIGHT = 'rgba(100,110,125,0.3)';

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

  // ══ Persisted state — lazy initializers read initialConfig ONCE ══
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(initialConfig?.expandedNodes ?? [])
  );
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
        body: JSON.stringify({ action: 'twin-graph' }),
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

      // Track IDs for structural comparison
      nodeIdsRef.current = new Set(d.nodes.map((n: TwinGraphNode) => n.nodeId));
      edgeIdsRef.current = new Set(d.edges.map((e: TwinGraphEdge) => e.edgeId));

      setMeta({ nodeCount: d.nodeCount, edgeCount: d.edgeCount, labelCounts: d.labelCounts, relTypeCounts: d.relTypeCounts, downloadedAt: d.downloadedAt });
    } catch (e: any) { if (id === fid.current) setError(e.message); }
    finally { if (id === fid.current) setLoading(false); }
  }, [userId]);

  useEffect(() => { if (userId) refetch(); }, [userId, refetch]);

  // ══════════════════════════════════════════════════════════════
  // v4.1: SILENT REFRESH
  //
  // Fetches fresh data from the API, then:
  //   - Same node/edge IDs → update dMap, eMap, meta ONLY
  //     (NVL layout untouched, no jumps, no flashes)
  //   - Different IDs → fall back to full refetch
  //     (structural change needs layout recalculation)
  //
  // Returns: { updated: boolean, structural: boolean }
  // ══════════════════════════════════════════════════════════════
  const silentRefresh = useCallback(async (): Promise<{
    updated: boolean;
    structural: boolean;
  }> => {
    if (!userId) return { updated: false, structural: false };

    try {
      const r = await fetch('/api/model/twin', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'twin-graph' }),
      });
      if (!r.ok) return { updated: false, structural: false };

      const d = await r.json();
      const newNodeIds = new Set<string>((d.nodes as TwinGraphNode[]).map(n => n.nodeId));
      const newEdgeIds = new Set<string>((d.edges as TwinGraphEdge[]).map(e => e.edgeId));

      // ── Structural comparison ──
      const sameStructure =
        newNodeIds.size === nodeIdsRef.current.size &&
        newEdgeIds.size === edgeIdsRef.current.size &&
        [...newNodeIds].every(id => nodeIdsRef.current.has(id)) &&
        [...newEdgeIds].every(id => edgeIdsRef.current.has(id));

      if (!sameStructure) {
        // Structural change detected — new/removed nodes or edges.
        // Fall back to full refetch (which will trigger layout).
        // This is rare: only when DigitalTwin creates new extracted nodes.
        await refetch();
        return { updated: true, structural: true };
      }

      // ── Same structure: silent property update ──
      // Update data maps (feeds DetailPanel, context menus, etc.)
      const dm = new Map<string, TwinGraphNode>();
      for (const n of d.nodes) dm.set(n.nodeId, n);
      setDMap(dm);

      const em = new Map<string, TwinGraphEdge>();
      for (const e of d.edges) em.set(e.edgeId, e);
      setEMap(em);

      // Update meta (feeds stats bar, sidebar counts)
      setMeta({
        nodeCount: d.nodeCount,
        edgeCount: d.edgeCount,
        labelCounts: d.labelCounts,
        relTypeCounts: d.relTypeCounts,
        downloadedAt: d.downloadedAt,
      });

      // rawN and rawE are NOT updated — NVL keeps its layout intact.
      // The user's pinned positions, expanded nodes, zoom level — all preserved.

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

  // ── Visible IDs ──
  const visIds = useMemo(() => {
    const s = new Set<string>();
    for (const n of rawN) if (BACKBONE.has(n.label)) s.add(n.nodeId);
    for (const eid of expanded) { s.add(eid); const nb = adj.current.get(eid); if (nb) for (const x of nb) s.add(x); }
    return s;
  }, [rawN, expanded]);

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
      return { id: n.nodeId, caption: n.displayName, color: s?.color || getDefaultLabelColor(n.label), size: s?.size || NODE_SIZE, pinned: false, ...(s?.icon ? { icon: s.icon } : {}) } as NvlNode;
    }), [rawN, filtIds, labelStyles]);

  const allRels = useMemo(() =>
    rawE.map(e => ({ id: e.edgeId, from: e.sourceId, to: e.targetId, color: relStyles.get(e.relType)?.color || defEdge, width: relStyles.get(e.relType)?.width || 1 } as NvlRelationship)),
  [rawE, relStyles, defEdge]);

  const visibleRels = useMemo(() =>
    rawE.filter(e => filtIds.has(e.sourceId) && filtIds.has(e.targetId)).map(e => {
      const s = relStyles.get(e.relType); const c = s?.color || defEdge;
      return { id: e.edgeId, from: e.sourceId, to: e.targetId, caption: showCaptions ? e.relType : undefined, captionColor: showCaptions ? c : undefined, color: c, width: s?.width || 1 } as NvlRelationship;
    }), [rawE, filtIds, showCaptions, relStyles, defEdge]);

  // ── Expand/collapse ──
  const expandNode = useCallback((id: string) => setExpanded(p => new Set(p).add(id)), []);
  const collapseNode = useCallback((id: string) => setExpanded(p => { const n = new Set(p); n.delete(id); return n; }), []);
  const expandAll = useCallback(() => { const a = new Set<string>(); for (const n of rawN) if (BACKBONE.has(n.label)) a.add(n.nodeId); setExpanded(a); }, [rawN]);
  const collapseAll = useCallback(() => setExpanded(new Set()), []);
  const neighborCount = useCallback((id: string) => adj.current.get(id)?.size || 0, []);
  const isExpandable = useCallback((id: string) => { const nb = adj.current.get(id); if (!nb?.size) return false; for (const x of nb) if (!visIds.has(x)) return true; return false; }, [visIds]);
  const toggleFilter = useCallback((l: string) => setFilters(p => { const n = new Set(p); n.has(l) ? n.delete(l) : n.add(l); return n; }), []);
  const clearFilters = useCallback(() => setFilters(new Set()), []);

  return {
    visibleNodes, visibleRels, allRels, dataMap: dMap, edgeDataMap: eMap, meta,
    isLoading: loading, error, refetch, silentRefresh,
    filters, toggleFilter, clearFilters,
    expanded, expandNode, collapseNode, expandAll, collapseAll,
    neighborCount, isExpandable, showCaptions, setShowCaptions,
    labelStyles, setLabelStyle, relStyles, setRelStyle,
  };
}