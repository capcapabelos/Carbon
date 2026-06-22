// lib/schedules/buildSet.ts
// ═══════════════════════════════════════════════════════════════════
// Build-set resolver — turns a saved schedule + the lineage edge/node graph
// into the ORDERED set of buildable artifacts the engine must dispatch.
//
// React-/IO-free (mirrors roles.ts) so it's unit-testable and reusable by the
// schedule worker. The edge/node graph is the `relation_index` (same source the
// canvas walks): edges are {sourceId(upstream) → targetId(downstream)}; the node
// table carries type (+ model_type) so buildability can be decided server-side.
//
// IT DOES NOT WALK PIPELINE TRANSFORMS. relation_index is the data-connection
// lineage (credential/sync/dataset/object_type/export/model); a dataset's
// intra-pipeline upstream is materialised by PIPELINE_DEPLOY per dataset, not
// expanded here. A "Full build" here is the artifact-level upstream closure.
//
//   selected  (Full)       — targets + every buildable upstream, minus excluded.
//   connecting             — inputs are injected as synthetic excluded stops, so
//                            the walk halts at the input boundary (between inputs
//                            exclusive and targets inclusive). See [[roles.ts]].
//
// Reuses computeWillAttemptBuild for the upstream walk; adds the buildable-only
// DAG contraction + Kahn topological sort the worker dispatches in (gating each
// node on its in-set parents reaching success).
// ═══════════════════════════════════════════════════════════════════

import { computeWillAttemptBuild } from './roles';
import { canBeTarget } from './buildable';
import type { ScheduleAssignment, ScheduleEdge } from './types';

/** A node from the lineage node table (relation_index, G3 extension). */
export interface LineageNodeRef {
  id: string;
  type: string;
  /** From metadata.model_type — only `'classical'` models are buildable. */
  modelType?: string | null;
}

/** A persisted role ref ({ id, type, name }) — the canonical artifact id. */
export interface ResourceRef { id: string; type: string; name?: string }

export interface BuildPlanNode {
  id: string;
  type: string;
  modelType?: string | null;
  /** Buildable ancestors within the plan — the worker gates dispatch on their success. */
  parents: string[];
  isTarget: boolean;
}

export interface BuildPlan {
  /** Buildable-by-nature nodes in topological (dependency-first) order. */
  ordered: BuildPlanNode[];
  /** Target ids absent from the lineage node table (deleted/moved since save). */
  missingTargets: string[];
  /** Target ids whose TYPE cannot be built (e.g. object_type / fine-tune model). */
  nonBuildableTargets: string[];
}

export interface ResolveBuildSetArgs {
  buildType: 'selected' | 'connecting';
  targets: ResourceRef[];
  excluded?: ResourceRef[];
  /** Connecting-build source boundary — treated as upstream stops. */
  inputs?: ResourceRef[];
  /** relation_index edges: sourceId = upstream parent, targetId = downstream child. */
  edges: ScheduleEdge[];
  /** relation_index node table — id → type (+ model_type). */
  nodes: LineageNodeRef[];
}

function nodeIsBuildable(n: LineageNodeRef | undefined): boolean {
  if (!n) return false;
  return canBeTarget({ type: n.type, metadata: n.modelType ? { model_type: n.modelType } : null });
}

export function resolveBuildSet(args: ResolveBuildSetArgs): BuildPlan {
  const { buildType, targets, excluded = [], inputs = [], edges, nodes } = args;

  const nodeMap = new Map<string, LineageNodeRef>();
  for (const n of nodes) nodeMap.set(n.id, n);
  const isBuildable = (id: string) => nodeIsBuildable(nodeMap.get(id));

  // Roles for the upstream walk. Connecting build: inputs act as synthetic
  // excluded so the walk stops at the input boundary (computeWillAttemptBuild
  // has no input branch). A target/excluded id always wins over an input.
  const roles = new Map<string, ScheduleAssignment>();
  for (const t of targets) roles.set(t.id, { id: t.id, name: t.name ?? '', type: t.type, role: 'target' });
  for (const e of excluded) if (!roles.has(e.id)) roles.set(e.id, { id: e.id, name: e.name ?? '', type: e.type, role: 'excluded' });
  if (buildType === 'connecting') {
    for (const i of inputs) if (!roles.has(i.id)) roles.set(i.id, { id: i.id, name: i.name ?? '', type: i.type, role: 'excluded' });
  }

  // Classify targets against the live graph.
  const missingTargets: string[] = [];
  const nonBuildableTargets: string[] = [];
  for (const t of targets) {
    if (!nodeMap.has(t.id)) missingTargets.push(t.id);
    else if (!isBuildable(t.id)) nonBuildableTargets.push(t.id);
  }

  const willBuild = computeWillAttemptBuild(roles, edges, isBuildable);
  const buildableTargetIds = targets.filter(t => nodeMap.has(t.id) && isBuildable(t.id)).map(t => t.id);
  const setIds = new Set<string>([...buildableTargetIds, ...willBuild]);

  // Direct upstream adjacency (childId → parent ids) from the edges.
  const parentAdj = new Map<string, string[]>();
  for (const e of edges) {
    if (!parentAdj.has(e.targetId)) parentAdj.set(e.targetId, []);
    parentAdj.get(e.targetId)!.push(e.sourceId);
  }

  // Contract non-buildable intermediaries: the nearest in-set ancestors of `id`,
  // traversing THROUGH nodes that aren't in the build set (e.g. credential).
  const contractedParents = (id: string): string[] => {
    const found = new Set<string>();
    const seen = new Set<string>([id]);
    const stack = [...(parentAdj.get(id) || [])];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen.has(p)) continue;
      seen.add(p);
      if (setIds.has(p)) { found.add(p); continue; } // in-set ancestor — stop here
      for (const pp of parentAdj.get(p) || []) stack.push(pp);
    }
    return [...found];
  };

  const parentsInSet = new Map<string, string[]>();
  for (const id of setIds) parentsInSet.set(id, contractedParents(id));

  // Kahn topological sort over the contracted, buildable-only DAG.
  const childrenInSet = new Map<string, string[]>();
  const indeg = new Map<string, number>();
  for (const id of setIds) { indeg.set(id, 0); childrenInSet.set(id, []); }
  for (const id of setIds) {
    for (const p of parentsInSet.get(id) || []) {
      indeg.set(id, (indeg.get(id) || 0) + 1);
      childrenInSet.get(p)!.push(id);
    }
  }
  const queue = [...setIds].filter(id => (indeg.get(id) || 0) === 0).sort();
  const orderedIds: string[] = [];
  const emitted = new Set<string>();
  while (queue.length) {
    const id = queue.shift()!;
    if (emitted.has(id)) continue;
    emitted.add(id);
    orderedIds.push(id);
    for (const c of [...(childrenInSet.get(id) || [])].sort()) {
      indeg.set(c, (indeg.get(c) || 0) - 1);
      if ((indeg.get(c) || 0) <= 0 && !emitted.has(c)) queue.push(c);
    }
  }
  // Cycle guard (relation_index is a DAG, but never loop forever): append leftovers.
  for (const id of setIds) if (!emitted.has(id)) orderedIds.push(id);

  const targetIdSet = new Set(targets.map(t => t.id));
  const ordered: BuildPlanNode[] = orderedIds.map(id => {
    const n = nodeMap.get(id);
    return {
      id,
      type: n?.type ?? 'unknown',
      modelType: n?.modelType ?? null,
      parents: parentsInSet.get(id) || [],
      isTarget: targetIdSet.has(id),
    };
  });

  return { ordered, missingTargets, nonBuildableTargets };
}
