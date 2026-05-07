// lib/notebooks/environments/types.ts
//
// Shared types for the per-notebook environment subsystem.
//
// The DB row shape (snake_case) is mirrored by the API response
// shape (camelCase) so the frontend can consume it without a
// translation layer per call site. lib/notebooks/environments/queries.ts
// owns the transformation.

/**
 * Build state machine — must match the CHECK constraint in
 * supabase/migrations/20260630_notebook_environments.sql.
 *
 * `idle` and `failed` are terminal in the sense that nothing is
 * happening server-side; the user-facing surface offers a Build /
 * Retry button. `ready` is the steady "good" state. Everything else
 * is in flight and the UI shows a spinner + log stream.
 */
export type EnvBuildStatus =
  | 'idle'
  | 'queued'
  | 'solving'
  | 'building'
  | 'ready'
  | 'failed';

/** Status values for which the per-notebook env exists on disk and
 *  the spawner can target it. */
export const READY_STATUSES: ReadonlySet<EnvBuildStatus> = new Set(['ready']);

/** Status values that mean a build is currently running. The Phase 5
 *  UI uses this to drive the spinner; the env-builder service uses
 *  it to decide concurrency limits. */
export const IN_FLIGHT_STATUSES: ReadonlySet<EnvBuildStatus> = new Set([
  'queued',
  'solving',
  'building',
]);

/** Canonical environment record as stored, exposed via the API in
 *  camelCase. */
export interface NotebookEnvironment {
  id: string;
  notebookId: string;
  workspaceId: string;

  manifestYaml: string;
  lockYaml: string | null;

  buildStatus: EnvBuildStatus;
  buildLog: string | null;
  buildError: string | null;
  lastBuildAt: string | null;
  lastBuildMs: number | null;
  lastBuiltBy: string | null;

  createdAt: string;
  updatedAt: string;
}

/** Phase 6 — append-only history record. One per successful build.
 *  Used by the rollback / export / import flows. */
export interface NotebookEnvironmentVersion {
  id: string;
  environmentId: string;
  notebookId: string;
  workspaceId: string;
  manifestYaml: string;
  lockYaml: string;
  manifestHash: string;
  lockHash: string;
  lockedBy: string | null;
  lockedAt: string;
}

/** Phase 7.1 — operational telemetry. One row per state transition
 *  emitted by the env-builder; correlated by job_id. The phase set
 *  matches EnvBuildStatus minus 'idle' (idle is the resting state,
 *  never a transition target from the env-builder). */
export type BuildEventPhase =
  | 'queued'
  | 'solving'
  | 'building'
  | 'ready'
  | 'failed';

export interface NotebookEnvironmentBuildEvent {
  id: string;
  notebookId: string;
  workspaceId: string;
  jobId: string;
  phase: BuildEventPhase;
  /** Total ms from job submission. Populated only on terminal events
   *  (ready/failed); null on intermediate. */
  durationMs: number | null;
  /** Short tag, populated only on phase='failed'. Mirrors
   *  solver._classify_error: 'solver_conflict', 'timeout', etc. */
  errorCode: string | null;
  /** Forward-compat dimensions: queue_depth, mode, lock_hash, etc. */
  extra: Record<string, unknown> | null;
  emittedAt: string;
}

/** Phase 7.1 — workspace-level aggregate computed from the events
 *  table. Drives the "how is the build pipeline doing?" surface in
 *  workspace settings / admin tooling. */
export interface EnvironmentBuildStats {
  /** Window the stats cover, in ISO timestamps. */
  windowStart: string;
  windowEnd: string;
  /** Count of jobs that emitted a terminal event in the window. */
  totalBuilds: number;
  successfulBuilds: number;
  failedBuilds: number;
  /** successfulBuilds / totalBuilds. NULL when totalBuilds === 0. */
  successRate: number | null;
  /** Build duration percentiles in ms. NULL when no terminal events
   *  in the window. */
  p50DurationMs: number | null;
  p95DurationMs: number | null;
  /** Max queue depth observed at submit time in the window. */
  maxQueueDepth: number;
  /** Counts of failures keyed by error_code. */
  failuresByCode: Record<string, number>;
}

/** Parsed manifest after structural validation. The exact YAML may
 *  carry comments + ordering; this is the semantic projection. */
export interface ParsedManifest {
  channels: string[];
  /** Conda + pip dependencies, mixed. The pip group is materialized
   *  as a `{ pip: [...] }` element to mirror the YAML shape. */
  dependencies: Array<string | { pip: string[] }>;
  /** Convenience: the python version pin extracted from
   *  `dependencies` if present (e.g. `python=3.13`). Not separately
   *  serialized — it lives inside dependencies on round-trip. */
  pythonVersion: string | null;
}

export interface ManifestValidationIssue {
  severity: 'error' | 'warning';
  message: string;
  /** Optional pointer to the offending dep; for the UI to highlight
   *  a line in the editor. */
  near?: string;
}

export interface ManifestValidationResult {
  ok: boolean;
  parsed: ParsedManifest | null;
  issues: ManifestValidationIssue[];
  /** The normalized YAML — what we actually persist. Will differ
   *  from input when normalization adds defaults (ipykernel,
   *  node-sdk pip dep, channels). NULL on validation errors. */
  normalizedYaml: string | null;
}
