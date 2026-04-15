// app/api/graphs/explorer/pattern/route.ts
/**
 * POST /api/graphs/explorer/pattern
 *
 * Pattern-based graph search — Neo4j Bloom-style traversal.
 * Accepts a structured pattern and returns matching nodes + edges.
 *
 * Body:
 *   {
 *     userId: string,
 *     steps: [
 *       { kind: 'node', label: string, filter?: { column: string, value: string } },
 *       { kind: 'rel',  label: string | null },   // null = (any)
 *       { kind: 'node', label: string, filter?: { column: string, value: string } },
 *     ],
 *     limit?: number
 *   }
 *
 * Returns: { nodes: DataNode[], edges: DataEdge[] }
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const NO_CACHE = { 'Cache-Control': 'no-store' };
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

// ── Types ───────────────────────────────────────────────────────

interface DataNode {
  id: string;
  label: string;
  datasetId: string;
  properties: Record<string, unknown>;
  display: string;
}

interface DataEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

interface NodeLabelDef {
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{ name: string; column: string; dataType: string; isId: boolean }>;
}

interface EdgeLabelDef {
  label: string;
  sourceLabel: string;
  targetLabel: string;
  cardinality: string;
  datasetId: string | null;
  fromColumn: string | null;
  toColumn: string | null;
}

interface PatternFilter {
  column: string;
  value: string;
}

interface PatternNodeStep {
  kind: 'node';
  label: string;
  filter?: PatternFilter;
}

interface PatternRelStep {
  kind: 'rel';
  label: string | null; // null = any relationship
}

interface PatternPathStep {
  kind: 'path';
  fromLabel: string;
  toLabel: string;
  fromFilter?: PatternFilter;
  toFilter?: PatternFilter;
  minDepth: number;
  maxDepth: number;
}

type PatternStep = PatternNodeStep | PatternRelStep | PatternPathStep;

// ── Helpers ─────────────────────────────────────────────────────

function buildNodeId(
  label: string,
  data: Record<string, unknown>,
  idColumns: string[],
): string {
  if (idColumns.length === 0) return `${label}:${JSON.stringify(data).slice(0, 64)}`;
  const parts = idColumns.map((col) => String(data[col] ?? ''));
  return `${label}:${parts.join(':')}`;
}

function pickDisplay(props: Record<string, unknown>, fallback: string): string {
  return String(
    props.name ?? props.nombre ?? props.title ??
    props.display_name ?? Object.values(props)[0] ?? fallback,
  );
}

/** Load merged node/edge label definitions from graph_explorer. */
async function loadSchema(userId: string) {
  const { data: entries, error } = await supabaseRLS
    .from('graph_explorer')
    .select('node_labels, edge_labels')
    ;

  if (error || !entries) return { nodeLabelMap: new Map<string, NodeLabelDef>(), edgeLabelList: [] as EdgeLabelDef[] };

  const nodeLabelMap = new Map<string, NodeLabelDef>();
  const edgeLabelList: EdgeLabelDef[] = [];
  const edgeSeen = new Set<string>();

  for (const entry of entries) {
    for (const nl of (entry.node_labels ?? []) as any[]) {
      if (!nodeLabelMap.has(nl.label)) {
        nodeLabelMap.set(nl.label, {
          label: nl.label,
          datasetId: nl.dataset_id,
          idColumns: nl.id_columns ?? [],
          properties: nl.properties ?? [],
        });
      }
    }
    for (const el of (entry.edge_labels ?? []) as any[]) {
      const key = `${el.label}::${el.source_label}::${el.target_label}`;
      if (!edgeSeen.has(key)) {
        edgeSeen.add(key);
        edgeLabelList.push({
          label: el.label,
          sourceLabel: el.source_label,
          targetLabel: el.target_label,
          cardinality: el.cardinality ?? 'N:M',
          datasetId: el.dataset_id ?? null,
          fromColumn: el.from_column ?? null,
          toColumn: el.to_column ?? null,
        });
      }
    }
  }

  return { nodeLabelMap, edgeLabelList };
}

/** Load rows for a node label, optionally filtered. */
async function loadNodes(
  def: NodeLabelDef,
  limit: number,
  filter?: PatternFilter,
): Promise<{ nodes: DataNode[]; pkIndex: Map<string, string>; rowData: Map<string, Record<string, unknown>> }> {
  let query = supabaseRLS
    .from('dataset_rows')
    .select('row_index, data')
    .eq('dataset_id', def.datasetId)
    .order('row_index', { ascending: true })
    .limit(limit);

  if (filter) {
    query = query.ilike(`data->>${filter.column}`, `%${filter.value}%`);
  }

  const { data: rows } = await query;
  const nodes: DataNode[] = [];
  const pkIndex = new Map<string, string>();
  const rowData = new Map<string, Record<string, unknown>>();

  for (const row of rows ?? []) {
    const data = (row.data ?? {}) as Record<string, unknown>;
    const nodeId = buildNodeId(def.label, data, def.idColumns);

    const props: Record<string, unknown> = {};
    for (const p of def.properties) {
      const col = p.column ?? p.name;
      if (col in data) props[p.name] = data[col];
    }

    nodes.push({
      id: nodeId,
      label: def.label,
      datasetId: def.datasetId,
      properties: props,
      display: pickDisplay(props, nodeId),
    });

    rowData.set(nodeId, data);

    for (const col of def.idColumns) {
      const v = String(data[col] ?? '');
      if (v) pkIndex.set(v, nodeId);
    }
  }

  return { nodes, pkIndex, rowData };
}

/** Resolve edges between two loaded node sets via FK / join-table.
 *  Handles bidirectional FK: if the edge is defined A→B but the pattern
 *  traverses B→A, we flip source/target and scan the other rowData set. */
async function resolveEdges(
  edgeDef: EdgeLabelDef,
  sourcePk: Map<string, string>,
  targetPk: Map<string, string>,
  sourceRowData: Map<string, Record<string, unknown>>,
  targetRowData: Map<string, Record<string, unknown>>,
  isForward: boolean,
  limit: number,
): Promise<DataEdge[]> {
  const edges: DataEdge[] = [];
  const seen = new Set<string>();

  const addEdge = (srcId: string, tgtId: string) => {
    const key = `${edgeDef.label}|${srcId}|${tgtId}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.push({ id: key, label: edgeDef.label, sourceId: srcId, targetId: tgtId });
    }
  };

  if (edgeDef.datasetId && edgeDef.fromColumn && edgeDef.toColumn) {
    // ── Join table — works in both directions ──
    const { data: edgeRows } = await supabaseRLS
      .from('dataset_rows')
      .select('data')
      .eq('dataset_id', edgeDef.datasetId)
      .limit(limit * 3);

    for (const er of edgeRows ?? []) {
      const data = (er.data ?? {}) as Record<string, unknown>;
      const fromVal = String(data[edgeDef.fromColumn!] ?? '');
      const toVal = String(data[edgeDef.toColumn!] ?? '');

      if (isForward) {
        const srcId = sourcePk.get(fromVal);
        const tgtId = targetPk.get(toVal);
        if (srcId && tgtId) addEdge(srcId, tgtId);
      } else {
        // Reverse: pattern goes target→source
        const srcId = sourcePk.get(toVal);
        const tgtId = targetPk.get(fromVal);
        if (srcId && tgtId) addEdge(srcId, tgtId);
      }
    }
  } else if (edgeDef.fromColumn) {
    // ── FK on source table ──
    // fromColumn lives on the edge's defined SOURCE side.
    // Forward: scan source rows, look up FK in target PKs
    // Reverse: scan target rows (which are the edge's source), look up FK in source PKs
    if (isForward) {
      for (const [nodeId, data] of sourceRowData) {
        const fkVal = String(data[edgeDef.fromColumn!] ?? '');
        if (!fkVal) continue;
        const tgtId = targetPk.get(fkVal);
        if (tgtId) addEdge(nodeId, tgtId);
      }
    } else {
      // Reverse traversal: the pattern's "source" is the edge's target.
      // The FK column is on the edge's source table = pattern's target.
      for (const [nodeId, data] of targetRowData) {
        const fkVal = String(data[edgeDef.fromColumn!] ?? '');
        if (!fkVal) continue;
        const srcId = sourcePk.get(fkVal);
        if (srcId) addEdge(srcId, nodeId);
      }
    }
  }

  return edges;
}

// ── BFS variable-length path traversal ──────────────────────────

const MAX_DEPTH = 5;
const MAX_FRONTIER = 50;

async function traversePath(
  pathStep: PatternPathStep,
  nodeLabelMap: Map<string, NodeLabelDef>,
  edgeLabelList: EdgeLabelDef[],
  limit: number,
): Promise<{ nodes: DataNode[]; edges: DataEdge[] }> {
  const minD = Math.max(1, pathStep.minDepth);
  const maxD = Math.min(pathStep.maxDepth, MAX_DEPTH);
  const targetLabel = pathStep.toLabel;

  const allNodes = new Map<string, DataNode>();
  const allEdges = new Map<string, DataEdge>();

  // Load source nodes
  const srcDef = nodeLabelMap.get(pathStep.fromLabel);
  if (!srcDef) return { nodes: [], edges: [] };
  const srcSet = await loadNodes(srcDef, limit, pathStep.fromFilter);
  for (const n of srcSet.nodes) allNodes.set(n.id, n);

  // Load target nodes (for matching at the end)
  const tgtDef = nodeLabelMap.get(targetLabel);
  const tgtNodeIds = new Set<string>();
  if (tgtDef) {
    const tgtSet = await loadNodes(tgtDef, limit, pathStep.toFilter);
    for (const n of tgtSet.nodes) { allNodes.set(n.id, n); tgtNodeIds.add(n.id); }
  }

  // BFS — frontier is the set of node IDs at the current depth level
  // Each frontier entry carries: nodeId, label, pkIndex, rowData
  interface FrontierNode {
    nodeId: string;
    label: string;
    pkIndex: Map<string, string>;
    rowData: Map<string, Record<string, unknown>>;
  }

  // Build initial frontier from source nodes
  let frontier: FrontierNode[] = srcSet.nodes.slice(0, MAX_FRONTIER).map((n) => {
    const pk = new Map<string, string>();
    for (const [k, v] of srcSet.pkIndex) { if (v === n.id) pk.set(k, v); }
    return {
      nodeId: n.id,
      label: n.label,
      pkIndex: pk,
      rowData: new Map<string, Record<string, unknown>>([[n.id, srcSet.rowData.get(n.id) ?? {}]]),
    };
  });

  const visited = new Set<string>(frontier.map((f) => f.nodeId));
  // Track which edges we've already found connecting to target
  const reachedTarget = new Set<string>();

  for (let depth = 1; depth <= maxD; depth++) {
    const nextFrontier: FrontierNode[] = [];

    for (const current of frontier) {
      // Find all edges from current node's label
      const edgesFromLabel = edgeLabelList.filter(
        (el) => el.sourceLabel === current.label || el.targetLabel === current.label,
      );

      for (const edgeDef of edgesFromLabel) {
        const isFwd = edgeDef.sourceLabel === current.label;
        const otherLabel = isFwd ? edgeDef.targetLabel : edgeDef.sourceLabel;
        const otherDef = nodeLabelMap.get(otherLabel);
        if (!otherDef) continue;

        // Load the other side's nodes
        const cacheKey = `${otherLabel}::all`;
        const otherSet = await loadNodes(otherDef, MAX_FRONTIER);

        // Resolve edges between current and other
        const resolved = await resolveEdges(
          edgeDef,
          isFwd ? current.pkIndex : otherSet.pkIndex,
          isFwd ? otherSet.pkIndex : current.pkIndex,
          isFwd ? current.rowData : otherSet.rowData,
          isFwd ? otherSet.rowData : current.rowData,
          isFwd,
          MAX_FRONTIER,
        );

        for (const edge of resolved) {
          // Determine the "other" node in this edge
          const otherNodeId = edge.sourceId === current.nodeId ? edge.targetId : edge.sourceId;
          if (visited.has(otherNodeId) && otherLabel !== targetLabel) continue;

          const otherNode = otherSet.nodes.find((n) => n.id === otherNodeId);
          if (!otherNode) continue;

          // If we're within [minDepth..maxDepth] and reached the target label, collect
          if (depth >= minD && otherLabel === targetLabel && tgtNodeIds.has(otherNodeId)) {
            allEdges.set(edge.id, edge);
            allNodes.set(otherNodeId, otherNode);
            reachedTarget.add(otherNodeId);
            // Also ensure the current node is in results
            allNodes.set(current.nodeId, allNodes.get(current.nodeId)!);
          }

          // Always collect intermediate nodes + edges for path visualization
          if (depth < maxD && otherLabel !== targetLabel) {
            allEdges.set(edge.id, edge);
            allNodes.set(otherNodeId, otherNode);
            visited.add(otherNodeId);

            // Build frontier entry for next level
            const otherPk = new Map<string, string>();
            for (const [k, v] of otherSet.pkIndex) { if (v === otherNodeId) otherPk.set(k, v); }
            nextFrontier.push({
              nodeId: otherNodeId,
              label: otherLabel,
              pkIndex: otherPk,
              rowData: new Map<string, Record<string, unknown>>([[otherNodeId, otherSet.rowData.get(otherNodeId) ?? {}]]),
            });
          }
        }
      }
    }

    frontier = nextFrontier.slice(0, MAX_FRONTIER);
    if (frontier.length === 0) break;
  }

  // Prune: only keep nodes/edges that are on paths that actually reached the target.
  // If no target was reached, return everything we found (let the user see the partial graph).
  if (reachedTarget.size === 0) {
    return { nodes: [], edges: [] };
  }

  return { nodes: [...allNodes.values()], edges: [...allEdges.values()] };
}

// ── Handler ─────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const body = await req.json();
  const { steps, limit: limitParam } = body as {
    steps?: PatternStep[];
    limit?: number;
  };

  if (!steps || steps.length === 0) {
    return NextResponse.json(
      { error: 'bad_request', message: 'steps required' },
      { status: 400 },
    );
  }

  const limit = Math.min(
    Number.isFinite(limitParam) && limitParam! > 0 ? limitParam! : DEFAULT_LIMIT,
    MAX_LIMIT,
  );

  // ── 1. Load schema ───────────────────────────────────────────
  const { nodeLabelMap, edgeLabelList } = await loadSchema(userId);

  if (nodeLabelMap.size === 0) {
    return NextResponse.json({ nodes: [], edges: [] }, { headers: NO_CACHE });
  }

  // ── 2. Check for path steps first ────────────────────────────
  const pathStep = steps.find((s) => s.kind === 'path') as PatternPathStep | undefined;
  if (pathStep) {
    const result = await traversePath(pathStep, nodeLabelMap, edgeLabelList, limit);
    return NextResponse.json(result, { headers: NO_CACHE });
  }

  // ── 3. Parse pattern: node — rel — node ─────────────────────
  const allNodes = new Map<string, DataNode>();
  const allEdges = new Map<string, DataEdge>();

  const nodeSteps: { step: PatternNodeStep; index: number }[] = [];
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].kind === 'node') nodeSteps.push({ step: steps[i] as PatternNodeStep, index: i });
  }

  if (nodeSteps.length < 2) {
    return NextResponse.json({ nodes: [], edges: [] }, { headers: NO_CACHE });
  }

  // Cache loaded node sets per label to avoid re-fetching
  const loadedNodes = new Map<string, {
    nodes: DataNode[];
    pkIndex: Map<string, string>;
    rowData: Map<string, Record<string, unknown>>;
  }>();

  // ── 3. Walk each hop ─────────────────────────────────────────

  for (let hop = 0; hop < nodeSteps.length - 1; hop++) {
    const stepA = nodeSteps[hop].step;
    const stepB = nodeSteps[hop + 1].step;
    const relIndex = nodeSteps[hop].index + 1;
    const relStep = (relIndex < steps.length && steps[relIndex].kind === 'rel')
      ? steps[relIndex] as PatternRelStep
      : null;

    const defA = nodeLabelMap.get(stepA.label);
    const defB = nodeLabelMap.get(stepB.label);
    if (!defA || !defB) continue;

    // Load source nodes (use cache if already loaded)
    const cacheKeyA = `${stepA.label}:${stepA.filter?.column ?? ''}:${stepA.filter?.value ?? ''}`;
    if (!loadedNodes.has(cacheKeyA)) {
      loadedNodes.set(cacheKeyA, await loadNodes(defA, limit, stepA.filter));
    }
    const setA = loadedNodes.get(cacheKeyA)!;

    // Load target nodes
    const cacheKeyB = `${stepB.label}:${stepB.filter?.column ?? ''}:${stepB.filter?.value ?? ''}`;
    if (!loadedNodes.has(cacheKeyB)) {
      loadedNodes.set(cacheKeyB, await loadNodes(defB, limit, stepB.filter));
    }
    const setB = loadedNodes.get(cacheKeyB)!;

    // Find matching edge definitions
    const matchingEdges = edgeLabelList.filter((el) => {
      // Direction: A→B or B→A
      const fwd = el.sourceLabel === stepA.label && el.targetLabel === stepB.label;
      const rev = el.sourceLabel === stepB.label && el.targetLabel === stepA.label;
      if (!fwd && !rev) return false;
      // Filter by relationship type if specified
      if (relStep?.label) return el.label === relStep.label;
      return true; // (any)
    });

    // Resolve edges for each matching definition
    for (const edgeDef of matchingEdges) {
      const isFwd = edgeDef.sourceLabel === stepA.label;

      const resolved = await resolveEdges(
        edgeDef,
        setA.pkIndex,
        setB.pkIndex,
        setA.rowData,
        setB.rowData,
        isFwd,
        limit,
      );

      for (const e of resolved) {
        allEdges.set(e.id, e);
      }
    }

    // Add nodes that participate in resolved edges
    const connectedIds = new Set<string>();
    for (const e of allEdges.values()) {
      connectedIds.add(e.sourceId);
      connectedIds.add(e.targetId);
    }

    for (const n of setA.nodes) {
      if (connectedIds.has(n.id)) allNodes.set(n.id, n);
    }
    for (const n of setB.nodes) {
      if (connectedIds.has(n.id)) allNodes.set(n.id, n);
    }
  }

  return NextResponse.json(
    {
      nodes: [...allNodes.values()],
      edges: [...allEdges.values()],
    },
    { headers: NO_CACHE },
  );
}
