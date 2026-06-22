// lib/schedules/types.ts
// ═══════════════════════════════════════════════════════════════════
// Schedule domain — single source of truth for the role model.
//
// A schedule automates/orchestrates BUILDS of data resources in a pipeline:
// it defines WHEN (event/time/manual/multi-condition) and HOW (build type,
// scope, advanced options) datasets and their dependencies are rebuilt to
// keep data fresh, consistent and correct.
//
// Each node on the lineage graph plays a ROLE in a schedule. Roles are
// user-assigned (target, trigger; input for a connecting build) with
// excluded as an override; the other two states are DERIVED, never stored:
//   • will_attempt_build — the upstream dependencies the system will build
//     to bring the targets up to date (computed from the DAG).
//   • unbuilt            — buildable nodes with no role and not in the build.
//
// Build types (Foundry parity):
//   • full       — build the targets and ALL their upstream deps (minus excluded).
//   • connecting — build everything between the INPUT boundary (excluded from
//     the build) and the targets (included).
// ═══════════════════════════════════════════════════════════════════

/** Roles a user explicitly assigns to a node. `input` is the source boundary of
 *  a connecting build (the build runs between it and the targets). */
export type ScheduleRole = 'target' | 'trigger' | 'excluded' | 'input';

/** Every visual state a node can be in within a schedule (assigned + derived). */
export type ScheduleColorKey = ScheduleRole | 'will_attempt_build' | 'unbuilt';

/** A canvas node captured as a schedule resource. `id` is the canvas node id
 *  (e.g. `la-<artifactId>` for lineage artifacts, the graph node id otherwise). */
export interface ScheduleResource {
  id: string;
  name: string;
  type: string; // LineageNode['type']
  metadata?: Record<string, any> | null;
}

export interface ScheduleAssignment extends ScheduleResource {
  role: ScheduleRole;
}

/** Role → swatch color. `unbuilt` is null so the node keeps its native color. */
export const SCHEDULE_ROLE_COLORS: Record<ScheduleColorKey, string | null> = {
  trigger: '#f59e0b',            // amber — fires the build
  target: '#16a34a',             // green — must be fresh at the end
  will_attempt_build: '#2563eb', // blue — built as a dependency
  excluded: '#374151',           // dark grey — explicitly removed from the build
  input: '#7c3aed',              // violet — connecting-build source boundary (not rebuilt)
  unbuilt: null,                 // native color
};

export const SCHEDULE_ROLE_LABELS: Record<ScheduleColorKey, string> = {
  will_attempt_build: 'Will attempt build',
  target: 'Target',
  input: 'Input',
  excluded: 'Excluded',
  trigger: 'Trigger',
  unbuilt: 'Unbuilt',
};

/** Legend row order — matches the Foundry reference (row-major, 2 columns). */
export const SCHEDULE_LEGEND_ORDER: ScheduleColorKey[] = [
  'will_attempt_build', 'target', 'input', 'excluded', 'trigger', 'unbuilt',
];

/** A directed dependency edge: `sourceId` is the upstream parent, `targetId`
 *  the downstream child — same convention as LineageEdge. */
export interface ScheduleEdge { sourceId: string; targetId: string; }

// ── Schedule config (form) shape — the persisted schedule definition. ──
// This is the SSOT for what a schedule IS. `'selected'` is the Full-build value
// (the persisted token predates the "Full build" label; kept for DB parity).
export type ScheduleBuildType = 'selected' | 'connecting';
export type ScheduleTrigger = 'update' | 'time' | 'manual';
export type ScheduleScope = 'user' | 'project';

export interface ScheduleConfig {
  description: string;
  buildType: ScheduleBuildType;
  trigger: ScheduleTrigger;
  scope: ScheduleScope;
  targets: ScheduleResource[];
  triggers: ScheduleResource[];
  excluded: ScheduleResource[];
  /** Source boundary — connecting build only. */
  inputs: ScheduleResource[];
}
