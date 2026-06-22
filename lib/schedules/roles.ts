// lib/schedules/roles.ts
// ═══════════════════════════════════════════════════════════════════
// Schedule role resolution — pure functions over the assignment map + DAG.
//
//   computeWillAttemptBuild  — derive the blue "dependency build" set.
//   resolveScheduleColor     — node id → role/derived color (or null).
//   computeScheduleCounts    — legend counts per role + unbuilt.
//
// Kept dependency-free (no React) so they can be unit-tested and reused by
// the eventual backend build planner.
// ═══════════════════════════════════════════════════════════════════

import type { ScheduleAssignment, ScheduleColorKey, ScheduleEdge } from './types';
import { SCHEDULE_ROLE_COLORS } from './types';

/**
 * The set of nodes the system "will attempt to build": the transitive
 * UPSTREAM dependencies of every target (what must be rebuilt to refresh the
 * targets), restricted to buildable nodes, stopping at — and never crossing —
 * excluded nodes. Targets and triggers are shown with their own role color, so
 * they are not included here. v1 heuristic for a "Selected build".
 */
export function computeWillAttemptBuild(
  roles: Map<string, ScheduleAssignment>,
  edges: ScheduleEdge[],
  isNodeBuildable: (id: string) => boolean,
): Set<string> {
  const targets: string[] = [];
  const excluded = new Set<string>();
  for (const a of roles.values()) {
    if (a.role === 'target') targets.push(a.id);
    else if (a.role === 'excluded') excluded.add(a.id);
  }

  // child id → parent ids (upstream adjacency)
  const parents = new Map<string, string[]>();
  for (const e of edges) {
    if (!parents.has(e.targetId)) parents.set(e.targetId, []);
    parents.get(e.targetId)!.push(e.sourceId);
  }

  const willBuild = new Set<string>();
  const visited = new Set<string>(targets);
  const queue = [...targets];
  while (queue.length) {
    const id = queue.shift()!;
    for (const p of parents.get(id) || []) {
      if (visited.has(p) || excluded.has(p)) continue;
      visited.add(p);
      queue.push(p);
      const role = roles.get(p)?.role;
      // A buildable upstream dependency that isn't itself a target/trigger.
      if (isNodeBuildable(p) && role !== 'target' && role !== 'trigger') willBuild.add(p);
    }
  }
  return willBuild;
}

/** Node id → its schedule color, or null for unbuilt/native. */
export function resolveScheduleColor(
  nodeId: string,
  roles: Map<string, ScheduleAssignment>,
  willBuild: Set<string>,
): string | null {
  const role = roles.get(nodeId)?.role;
  if (role) return SCHEDULE_ROLE_COLORS[role];
  if (willBuild.has(nodeId)) return SCHEDULE_ROLE_COLORS.will_attempt_build;
  return null;
}

/** Live legend counts. `unbuilt` = buildable nodes with no role and not in the build. */
export function computeScheduleCounts(
  roles: Map<string, ScheduleAssignment>,
  willBuild: Set<string>,
  buildableNodeIds: string[],
): Record<ScheduleColorKey, number> {
  let target = 0, trigger = 0, excluded = 0, input = 0;
  for (const a of roles.values()) {
    if (a.role === 'target') target++;
    else if (a.role === 'trigger') trigger++;
    else if (a.role === 'excluded') excluded++;
    else if (a.role === 'input') input++;
  }
  const unbuilt = buildableNodeIds.filter(id => !roles.has(id) && !willBuild.has(id)).length;
  return { target, trigger, excluded, input, will_attempt_build: willBuild.size, unbuilt };
}
