// components/dashboard/map/graph/useGraphLayout.ts
// Phase 2 v2.0 — FLICKER FIX
//
// v2.0 CHANGES:
//   ✅ FIX: rootNodeId REMOVED from computeLayout deps (uses ref instead)
//   ✅ FIX: rootNodeId REMOVED from useEffect key (except for radial strategy)
//   ✅ FIX: computeLayout identity is now STABLE across selection changes
//   ✅ Result: clicking a node NO LONGER triggers full ELK recomputation
//
// ROOT CAUSE:
//   rootNodeId = selectedObjectId was in computeLayout deps + useEffect key.
//   Every click → new computeLayout ref → useEffect fires → full ELK layout
//   → new positions → main layout effect rebuilds ALL nodes → FLICKER.
//   rootNodeId is ONLY used by the radial strategy, so for layered/force/clustered
//   it was triggering expensive recomputation for absolutely nothing.
//
// INSTALL: npm install elkjs

import { useCallback, useEffect, useRef, useState } from 'react';
import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode, ElkExtendedEdge } from 'elkjs';

// ============================================================================
// TYPES
// ============================================================================

export type LayoutStrategy = 'auto' | 'force' | 'layered' | 'clustered' | 'radial';

interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  category: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  source_name: string | null;
  target_name: string | null;
}

interface OntologyType {
  id: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  expected_properties: any[];
  instance_count: number;
  discovery_confidence: number;
  parent_type_id: string | null;
  implements_interfaces: string[];
  is_system: boolean;
}

export interface GroupBound {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  label: string;
  icon: string;
  entityCount: number;
}

export interface UseGraphLayoutOptions {
  strategy?: LayoutStrategy;
  rootNodeId?: string | null;
  nodeWidth?: number;
  nodeHeight?: number;
}

export interface UseGraphLayoutResult {
  positions: Map<string, { x: number; y: number }>;
  groupBounds: Map<string, GroupBound>;
  activeStrategy: LayoutStrategy;
  resolvedStrategy: Exclude<LayoutStrategy, 'auto'>;
  setStrategy: (s: LayoutStrategy) => void;
  isComputing: boolean;
  recompute: () => void;
}

// ============================================================================
// SINGLETON ELK
// ============================================================================

let elkInstance: InstanceType<typeof ELK> | null = null;
function getElk(): InstanceType<typeof ELK> {
  if (!elkInstance) elkInstance = new ELK();
  return elkInstance;
}

// ============================================================================
// TOPOLOGY ANALYSIS
// ============================================================================

const HIERARCHICAL_RELATIONSHIPS = new Set([
  'reports_to', 'managed_by', 'manages', 'parent_of', 'child_of',
  'owns', 'owned_by', 'belongs_to', 'part_of', 'contains',
  'supervises', 'supervised_by', 'subsidiary_of', 'division_of',
]);

function analyzeTopology(objects: GraphObject[], links: GraphLink[]) {
  const n = objects.length;
  const objectSet = new Set(objects.map(o => o.id));
  const validLinks = links.filter(l => objectSet.has(l.source_object_id) && objectSet.has(l.target_object_id));
  const m = validLinks.length;

  const degree = new Map<string, number>();
  for (const obj of objects) degree.set(obj.id, 0);
  for (const link of validLinks) {
    degree.set(link.source_object_id, (degree.get(link.source_object_id) || 0) + 1);
    degree.set(link.target_object_id, (degree.get(link.target_object_id) || 0) + 1);
  }

  const degrees = [...degree.values()];
  const maxDegree = degrees.length > 0 ? Math.max(...degrees) : 0;
  const avgDegree = degrees.length > 0 ? degrees.reduce((a, b) => a + b, 0) / degrees.length : 0;
  const typeCount = new Set(objects.map(o => o.type_id).filter(Boolean)).size;

  const hasHierarchy = validLinks.some(l => HIERARCHICAL_RELATIONSHIPS.has(l.relationship?.toLowerCase() || ''));
  const edgeSet = new Set(validLinks.map(l => `${l.source_object_id}→${l.target_object_id}`));
  const isDAG = !validLinks.some(l => edgeSet.has(`${l.target_object_id}→${l.source_object_id}`)) && m > 0;

  return { nodeCount: n, edgeCount: m, avgDegree, maxDegree, typeCount, isDAG, hasHierarchy };
}

function detectBestStrategy(metrics: ReturnType<typeof analyzeTopology>): Exclude<LayoutStrategy, 'auto'> {
  if (metrics.hasHierarchy || metrics.isDAG) return 'layered';
  if (metrics.nodeCount >= 6 && metrics.avgDegree >= 1) return 'layered';
  if (metrics.typeCount >= 3 && metrics.nodeCount >= 20) return 'clustered';
  if (metrics.maxDegree > metrics.avgDegree * 3 && metrics.nodeCount <= 30) return 'radial';
  return 'layered';
}

// ============================================================================
// ELK GRAPH BUILDERS
// ============================================================================

const BASE = {
  'elk.spacing.nodeNode': '40',
  'elk.spacing.edgeNode': '20',
  'elk.spacing.edgeEdge': '12',
  'elk.padding': '[top=30,left=30,bottom=30,right=30]',
};

function validEdges(links: GraphLink[], s: Set<string>) {
  return links.filter(l => s.has(l.source_object_id) && s.has(l.target_object_id))
    .map(l => ({ id: l.id, sources: [l.source_object_id], targets: [l.target_object_id] }));
}

function buildForceGraph(objects: GraphObject[], links: GraphLink[], nw: number, nh: number): ElkNode {
  const s = new Set(objects.map(o => o.id));
  return {
    id: 'root',
    layoutOptions: {
      ...BASE,
      'elk.algorithm': 'org.eclipse.elk.force',
      'elk.force.temperature': '0.001',
      'elk.force.iterations': '600',
      'elk.force.repulsion': '8.0',
      'elk.spacing.nodeNode': '45',
      'elk.separateConnectedComponents': 'true',
      'elk.force.model': 'EADES',
    },
    children: objects.map(o => ({ id: o.id, width: nw, height: nh })),
    edges: validEdges(links, s),
  };
}

function buildLayeredGraph(objects: GraphObject[], links: GraphLink[], nw: number, nh: number): ElkNode {
  const s = new Set(objects.map(o => o.id));
  return {
    id: 'root',
    layoutOptions: {
      ...BASE,
      'elk.algorithm': 'org.eclipse.elk.layered',
      'elk.direction': 'RIGHT',
      'elk.layered.spacing.nodeNodeBetweenLayers': '100',
      'elk.spacing.nodeNode': '20',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED',
      'elk.edgeRouting': 'SPLINES',
      'elk.layered.compaction.postCompaction.strategy': 'EDGE_LENGTH',
      'elk.layered.considerModelOrder.strategy': 'PREFER_EDGES',
      'elk.layered.mergeEdges': 'true',
      'elk.layered.feedbackEdges': 'true',
      'elk.separateConnectedComponents': 'true',
      'elk.layered.spacing.edgeNodeBetweenLayers': '40',
    },
    children: objects.map(o => ({ id: o.id, width: nw, height: nh })),
    edges: validEdges(links, s),
  };
}

function buildClusteredGraph(objects: GraphObject[], links: GraphLink[], nw: number, nh: number): ElkNode {
  const objectSet = new Set(objects.map(o => o.id));
  const typeGroups = new Map<string, GraphObject[]>();
  for (const obj of objects) {
    const k = obj.type_id || '_untyped';
    (typeGroups.get(k) || (typeGroups.set(k, []), typeGroups.get(k)!)).push(obj);
  }

  const children: ElkNode[] = [];
  const nodeToGroup = new Map<string, string>();

  for (const [typeId, group] of typeGroups) {
    const gid = `group_${typeId}`;
    for (const o of group) nodeToGroup.set(o.id, gid);

    children.push({
      id: gid,
      layoutOptions: { 'elk.algorithm': 'org.eclipse.elk.force', 'elk.force.iterations': '200', 'elk.spacing.nodeNode': '30', 'elk.padding': '[top=40,left=20,bottom=20,right=20]' },
      children: group.map(o => ({ id: o.id, width: nw, height: nh })),
      edges: links
        .filter(l => objectSet.has(l.source_object_id) && objectSet.has(l.target_object_id) && group.some(o => o.id === l.source_object_id) && group.some(o => o.id === l.target_object_id))
        .map(l => ({ id: `intra_${l.id}`, sources: [l.source_object_id], targets: [l.target_object_id] })),
    });
  }

  const interEdges: ElkExtendedEdge[] = links
    .filter(l => objectSet.has(l.source_object_id) && objectSet.has(l.target_object_id) && nodeToGroup.get(l.source_object_id) !== nodeToGroup.get(l.target_object_id))
    .map(l => ({ id: l.id, sources: [l.source_object_id], targets: [l.target_object_id] }));

  return {
    id: 'root',
    layoutOptions: { ...BASE, 'elk.algorithm': 'org.eclipse.elk.stress', 'elk.stress.desiredEdgeLength': '160', 'elk.spacing.nodeNode': '60' },
    children,
    edges: interEdges,
  };
}

function buildRadialGraph(objects: GraphObject[], links: GraphLink[], nw: number, nh: number, rootId?: string | null): ElkNode {
  const s = new Set(objects.map(o => o.id));
  let root = rootId;
  if (!root || !s.has(root)) {
    const deg = new Map<string, number>();
    for (const o of objects) deg.set(o.id, 0);
    for (const l of links) {
      if (s.has(l.source_object_id)) deg.set(l.source_object_id, (deg.get(l.source_object_id) || 0) + 1);
      if (s.has(l.target_object_id)) deg.set(l.target_object_id, (deg.get(l.target_object_id) || 0) + 1);
    }
    let mx = 0; for (const [id, d] of deg) { if (d > mx) { mx = d; root = id; } }
  }

  return {
    id: 'root',
    layoutOptions: { ...BASE, 'elk.algorithm': 'org.eclipse.elk.radial', 'elk.radial.centerOnRoot': 'true', 'elk.spacing.nodeNode': '80' },
    children: objects.map(o => ({ id: o.id, width: nw, height: nh, ...(o.id === root ? { layoutOptions: { 'elk.radial.orderId': '0' } } : {}) })),
    edges: validEdges(links, s),
  };
}

// ============================================================================
// POSITION EXTRACTION + ANIMATION
// ============================================================================

function extractPositions(elkResult: ElkNode, isClustered: boolean) {
  const positions = new Map<string, { x: number; y: number }>();
  const groupBounds = new Map<string, { x: number; y: number; width: number; height: number }>();

  if (isClustered) {
    for (const group of elkResult.children || []) {
      const gx = group.x || 0, gy = group.y || 0;
      if (group.id?.startsWith('group_')) groupBounds.set(group.id, { x: gx, y: gy, width: group.width || 200, height: group.height || 200 });
      for (const child of group.children || []) positions.set(child.id, { x: gx + (child.x || 0), y: gy + (child.y || 0) });
    }
  } else {
    for (const child of elkResult.children || []) positions.set(child.id, { x: child.x || 0, y: child.y || 0 });
  }
  return { positions, groupBounds };
}

function interpolatePositions(from: Map<string, { x: number; y: number }>, to: Map<string, { x: number; y: number }>, t: number) {
  const result = new Map<string, { x: number; y: number }>();
  const ease = 1 - Math.pow(1 - t, 3);
  for (const [id, target] of to) {
    const src = from.get(id);
    result.set(id, src ? { x: src.x + (target.x - src.x) * ease, y: src.y + (target.y - src.y) * ease } : target);
  }
  return result;
}

// ============================================================================
// MAIN HOOK — v2.0 FLICKER FIX
// ============================================================================

export function useGraphLayout(objects: GraphObject[], links: GraphLink[], ontologyTypes: OntologyType[], options: UseGraphLayoutOptions = {}): UseGraphLayoutResult {
  const { strategy: requestedStrategy = 'auto', rootNodeId = null, nodeWidth = 120, nodeHeight = 32 } = options;

  const [activeStrategy, setActiveStrategy] = useState<LayoutStrategy>(requestedStrategy);
  const [resolvedStrategy, setResolvedStrategy] = useState<Exclude<LayoutStrategy, 'auto'>>('layered');
  const [positions, setPositions] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [groupBounds, setGroupBounds] = useState<Map<string, GroupBound>>(new Map());
  const [isComputing, setIsComputing] = useState(false);

  const objectIdsRef = useRef('');
  const computeIdRef = useRef(0);
  const prevPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const animFrameRef = useRef<number | null>(null);

  // ═══════════════════════════════════════════════════════════════════════════
  // v2.0 FIX: rootNodeId stored in ref, NOT in deps
  // This prevents computeLayout from changing identity on every click
  // ═══════════════════════════════════════════════════════════════════════════
  const rootNodeIdRef = useRef(rootNodeId);
  rootNodeIdRef.current = rootNodeId;

  // ═══════════════════════════════════════════════════════════════════════════
  // computeLayout — STABLE identity (rootNodeId removed from deps)
  // Only changes when objects/links/ontologyTypes/strategy/dimensions change
  // ═══════════════════════════════════════════════════════════════════════════
  const computeLayout = useCallback(async () => {
    if (objects.length === 0) { setPositions(new Map()); setGroupBounds(new Map()); return; }
    if (objects.length === 1) { setPositions(new Map([[objects[0].id, { x: 400, y: 300 }]])); setGroupBounds(new Map()); return; }

    const computeId = ++computeIdRef.current;
    setIsComputing(true);

    try {
      let resolved: Exclude<LayoutStrategy, 'auto'>;
      if (activeStrategy === 'auto') resolved = detectBestStrategy(analyzeTopology(objects, links));
      else resolved = activeStrategy as Exclude<LayoutStrategy, 'auto'>;

      if (computeId !== computeIdRef.current) return;
      setResolvedStrategy(resolved);

      let elkGraph: ElkNode;
      switch (resolved) {
        case 'layered':   elkGraph = buildLayeredGraph(objects, links, nodeWidth, nodeHeight); break;
        case 'clustered': elkGraph = buildClusteredGraph(objects, links, nodeWidth, nodeHeight); break;
        // v2.0: radial reads rootNodeId from ref (current value at compute time)
        case 'radial':    elkGraph = buildRadialGraph(objects, links, nodeWidth, nodeHeight, rootNodeIdRef.current); break;
        default:          elkGraph = buildForceGraph(objects, links, nodeWidth, nodeHeight); break;
      }

      const result = await getElk().layout(elkGraph);
      if (computeId !== computeIdRef.current) return;

      const isClustered = resolved === 'clustered';
      const { positions: newPos, groupBounds: rawBounds } = extractPositions(result, isClustered);

      const enriched = new Map<string, GroupBound>();
      for (const [gid, b] of rawBounds) {
        const tid = gid.replace('group_', '');
        const t = ontologyTypes.find(t => t.id === tid);
        enriched.set(gid, { ...b, color: t?.color || '#607D8B', label: t?.display_name || tid, icon: t?.icon || '◇', entityCount: objects.filter(o => o.type_id === tid).length });
      }

      // Animated transition
      const oldPos = prevPositionsRef.current;
      if (oldPos.size > 0 && newPos.size > 0) {
        if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
        const start = performance.now();
        const dur = 500;
        const anim = (now: number) => {
          const t = Math.min((now - start) / dur, 1);
          setPositions(interpolatePositions(oldPos, newPos, t));
          if (t < 1) animFrameRef.current = requestAnimationFrame(anim);
          else prevPositionsRef.current = newPos;
        };
        setGroupBounds(enriched);
        animFrameRef.current = requestAnimationFrame(anim);
      } else {
        prevPositionsRef.current = newPos;
        setPositions(newPos);
        setGroupBounds(enriched);
      }
    } catch (err) {
      console.error('[useGraphLayout] ELK failed:', err);
      const fb = new Map<string, { x: number; y: number }>();
      const cols = Math.ceil(Math.sqrt(objects.length));
      objects.forEach((o, i) => fb.set(o.id, { x: (i % cols) * 150 + 100, y: Math.floor(i / cols) * 150 + 100 }));
      setPositions(fb); setGroupBounds(new Map());
    } finally { if (computeId === computeIdRef.current) setIsComputing(false); }
  // ═══════════════════════════════════════════════════════════════════════════
  // v2.0: rootNodeId REMOVED from deps — uses rootNodeIdRef.current instead
  // This makes computeLayout identity STABLE across selection changes
  // ═══════════════════════════════════════════════════════════════════════════
  }, [objects, links, ontologyTypes, activeStrategy, nodeWidth, nodeHeight]);

  // ═══════════════════════════════════════════════════════════════════════════
  // v2.0 FIX: rootNodeId REMOVED from key
  // The key only changes when actual data or strategy changes, NOT on selection
  // For radial strategy, rootNodeId changes are handled separately below
  // ═══════════════════════════════════════════════════════════════════════════
  useEffect(() => {
    const key = objects.map(o => o.id).sort().join(',') + `|${activeStrategy}`;
    if (key !== objectIdsRef.current) { objectIdsRef.current = key; computeLayout(); }
  }, [objects, links, activeStrategy, computeLayout]);

  // ═══════════════════════════════════════════════════════════════════════════
  // v2.0: Radial-only recompute when rootNodeId changes
  // Only triggers ELK if we're actually in radial mode AND root changed
  // ═══════════════════════════════════════════════════════════════════════════
  const prevRootRef = useRef(rootNodeId);
  useEffect(() => {
    if (activeStrategy !== 'radial' && resolvedStrategy !== 'radial') return;
    if (rootNodeId === prevRootRef.current) return;
    prevRootRef.current = rootNodeId;
    // Force recompute for radial with new root
    objectIdsRef.current = '';
    computeLayout();
  }, [rootNodeId, activeStrategy, resolvedStrategy, computeLayout]);

  useEffect(() => () => { if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current); }, []);

  const setStrategy = useCallback((s: LayoutStrategy) => { setActiveStrategy(s); objectIdsRef.current = ''; }, []);

  return { positions, groupBounds, activeStrategy, resolvedStrategy, setStrategy, isComputing, recompute: computeLayout };
}