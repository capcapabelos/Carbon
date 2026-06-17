// lib/pipelines/buildPlan.ts
// Pure checkpoint build planner (P1 of the checkpoint roadmap). Given the
// canvas DAG (spec nodes + edges) and the declared checkpoints, it computes
// which checkpoint CUTS sit upstream of the selected outputs and which
// outputs SHARE each cut — the "materialise once, read many" win — ordered
// topologically so an upstream cut precedes a downstream one.
//
// P1 is LOG-ONLY: the deploy worker calls planBuild() and logs the plan to
// validate grouping against real specs before P2 wires the actual
// materialise-once pre-pass (step 2e). No DB, no worker imports — a pure lib
// module so it stays unit-testable and reusable by the future CheckpointStore
// + BuildPlanner. The topo sort mirrors model-downstream-reapply.topoOrder
// (same fixpoint), inlined here to avoid dragging worker-only deps into a
// pure module.

import { resolveCheckpointStrategy, type CheckpointStrategy } from './checkpointStrategy';

export interface PlanNode { id: string; type?: string; data?: Record<string, unknown> | null; }
export interface PlanEdge { source: string; target: string; }

const CHECKPOINTABLE_KINDS = new Set(['transform_path', 'pipeline_join', 'pipeline_split', 'model']);

export interface CheckpointJob {
  nodeId: string;
  kind: string;
  label: string;
  strategy: CheckpointStrategy;
  /** Produced dataset id when resolvable (model.producedDatasetId or the
   *  optional datasetByNodeId lookup); null otherwise. */
  datasetId: string | null;
  /** outputIds whose upstream closure contains this checkpoint. */
  sharedBy: string[];
}

export interface BuildPlan {
  /** Checkpoint cuts in topological order (upstream before downstream). */
  checkpointJobs: CheckpointJob[];
  /** outputId → checkpoint node ids in its upstream closure. */
  grouping: Record<string, string[]>;
  /** Cuts shared by ≥2 selected outputs — the materialise-once win. */
  shared: CheckpointJob[];
  /** A residual cycle was hit while ordering (shouldn't happen in a DAG
   *  canvas) — the caller may log it. */
  cyclic: boolean;
}

export interface PlanBuildArgs {
  nodes: PlanNode[];
  edges: PlanEdge[];
  selectedOutputIds: string[];
  checkpointNodeIds: string[];
  strategies: Record<string, CheckpointStrategy>;
  /** Optional node id → produced dataset id, for richer logging. */
  datasetByNodeId?: Map<string, string | null>;
}

function nodeLabel(node: PlanNode): string {
  const d = (node.data ?? {}) as Record<string, string>;
  switch (node.type) {
    case 'model':          return d.modelName || 'Model';
    case 'pipeline_join':  return d.name || 'Join';
    case 'pipeline_split': return d.name || 'Split';
    case 'transform_path': return d.name || 'Transform path';
    default:               return d.name || node.type || 'Node';
  }
}

export function planBuild(args: PlanBuildArgs): BuildPlan {
  const nodeById = new Map(args.nodes.map((n) => [n.id, n]));

  // Reverse adjacency: node id → its upstream (source) node ids.
  const upstream = new Map<string, string[]>();
  for (const e of args.edges) {
    const list = upstream.get(e.target);
    if (list) list.push(e.source);
    else upstream.set(e.target, [e.source]);
  }

  // Declared checkpoints, restricted to checkpointable kinds that still
  // exist in the spec (a stale id for a deleted artifact is ignored).
  const checkpointSet = new Set(
    args.checkpointNodeIds.filter((id) => {
      const n = nodeById.get(id);
      return !!n && CHECKPOINTABLE_KINDS.has(n.type ?? '');
    }),
  );
  if (checkpointSet.size === 0) {
    return { checkpointJobs: [], grouping: {}, shared: [], cyclic: false };
  }

  // BFS upstream from a node, collecting checkpoint node ids in its closure.
  // Continues PAST checkpoints to capture the full dependency set (the
  // nearest-cut optimisation is a P2 execution concern; P1 logs the whole
  // upstream checkpoint set).
  const upstreamCheckpoints = (startId: string): Set<string> => {
    const found = new Set<string>();
    const seen = new Set<string>([startId]);
    const queue = [...(upstream.get(startId) ?? [])];
    while (queue.length) {
      const cur = queue.shift() as string;
      if (seen.has(cur)) continue;
      seen.add(cur);
      if (checkpointSet.has(cur)) found.add(cur);
      for (const up of upstream.get(cur) ?? []) if (!seen.has(up)) queue.push(up);
    }
    return found;
  };

  // outputId → output node.
  const outputNodeByOutputId = new Map<string, PlanNode>();
  for (const n of args.nodes) {
    if (n.type !== 'pipeline_output') continue;
    const oid = (n.data as { outputId?: string } | null | undefined)?.outputId;
    if (oid) outputNodeByOutputId.set(oid, n);
  }

  // Grouping: which checkpoints each selected output reads.
  const grouping: Record<string, string[]> = {};
  const sharedBy = new Map<string, Set<string>>();
  for (const oid of args.selectedOutputIds) {
    const node = outputNodeByOutputId.get(oid);
    if (!node) continue;
    const cps = upstreamCheckpoints(node.id);
    grouping[oid] = Array.from(cps);
    for (const c of cps) {
      const set = sharedBy.get(c) ?? new Set<string>();
      set.add(oid);
      sharedBy.set(c, set);
    }
  }

  // Relevant = checkpoints upstream of at least one selected output.
  const relevant = Array.from(sharedBy.keys());
  if (relevant.length === 0) {
    return { checkpointJobs: [], grouping, shared: [], cyclic: false };
  }

  // Topo order among relevant checkpoints (mirrors topoOrder's fixpoint):
  // a checkpoint is blocked until every relevant checkpoint upstream of it
  // is done.
  const upstreamOf = new Map<string, Set<string>>();
  for (const c of relevant) {
    const ups = upstreamCheckpoints(c);
    upstreamOf.set(c, new Set(Array.from(ups).filter((u) => sharedBy.has(u))));
  }
  const done = new Set<string>();
  const ordered: string[] = [];
  let progress = true;
  while (ordered.length < relevant.length && progress) {
    progress = false;
    for (const c of relevant) {
      if (done.has(c)) continue;
      const blocked = Array.from(upstreamOf.get(c) ?? []).some((u) => !done.has(u));
      if (!blocked) { ordered.push(c); done.add(c); progress = true; }
    }
  }
  const cyclic = ordered.length < relevant.length;
  for (const c of relevant) if (!done.has(c)) ordered.push(c); // append residual cycle

  const jobFor = (nodeId: string): CheckpointJob => {
    const n = nodeById.get(nodeId);
    const modelDataset = (n?.data as { producedDatasetId?: string | null } | undefined)?.producedDatasetId ?? null;
    return {
      nodeId,
      kind: n?.type ?? 'unknown',
      label: n ? nodeLabel(n) : nodeId,
      strategy: resolveCheckpointStrategy(args.strategies[nodeId]),
      datasetId: modelDataset ?? args.datasetByNodeId?.get(nodeId) ?? null,
      sharedBy: Array.from(sharedBy.get(nodeId) ?? []),
    };
  };

  const checkpointJobs = ordered.map(jobFor);
  const shared = checkpointJobs.filter((j) => j.sharedBy.length >= 2);
  return { checkpointJobs, grouping, shared, cyclic };
}
