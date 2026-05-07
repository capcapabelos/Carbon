-- ═══════════════════════════════════════════════════════════════════
-- 20260636_notebook_environment_build_events.sql
--
-- Phase 7.1 — operational telemetry for the per-notebook env builds.
-- Append-only event log: one row per state transition emitted by the
-- env-builder service. Turns the build pipeline from a black box into
-- something we can answer questions about:
--
--   · "Why did this notebook take 4 minutes to build?" — read the
--     timeline for that job_id.
--   · "Is the queue backed up?" — aggregate `queue_depth` from
--     phase='queued' events over the last hour.
--   · "What's our build success rate this week?" — count(ready) /
--     count(ready+failed) over phase IN ('ready','failed').
--   · "p50/p95 build duration?" — percentile over `duration_ms` on
--     terminal events.
--
-- Design choices:
--
--   · No FK to notebook_environments. Telemetry tolerates orphans
--     (rare; only if a notebook is deleted mid-build) and the FK
--     would force the env-builder into an extra SELECT to resolve
--     environment_id on every event. workspace_id FK is enough for
--     RLS + cascade-on-workspace-delete.
--
--   · `job_id` is text (not uuid) because the env-builder generates
--     it client-side as a string. We don't constrain — duplicates
--     across job_id space are fine; the (job_id, phase) tuple is
--     not unique by design (a single job emits 3-4 events).
--
--   · `extra` jsonb for forward-compat: queue_depth, mode, retries,
--     dispatcher_attempted, etc. Keeps the schema stable while we
--     learn what dimensions matter.
--
--   · No row-level lifecycle: append-only by RLS. Cleanup is a
--     scheduled DELETE in Phase 7.4 (retention policy, e.g. drop
--     events older than 90 days). For now: keep everything.
--
-- Tenancy: workspace_id denormalized for cheap RLS, mirroring the
-- pattern from 20260631_notebook_environment_versions and
-- 20260621_dataset_schema_versions. Authenticated sessions read;
-- service-role writes (env-builder is the only writer).
--
-- Prerequisites:
--   - public.workspaces
--   - user_workspace_ids() (defined earlier in the chain)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.notebook_environment_build_events;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.notebook_environment_build_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Denormalized identifiers. notebook_id has no FK because we want
  -- to keep history even after a notebook is deleted (the workspace
  -- FK below cascade-deletes the whole tail when the workspace goes,
  -- which is the only scope where retention truly matters).
  notebook_id     uuid NOT NULL,
  workspace_id    uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- env-builder's internal job uuid as a string. Correlates the 3-4
  -- events emitted for a single build. NOT a FK; the env-builder
  -- doesn't write a jobs table.
  job_id          text NOT NULL,

  -- The destination state of the transition. Mirrors EnvBuildStatus
  -- from the Hub side, minus 'idle' (idle means "no build in flight"
  -- so it never appears as a transition target — the parent row
  -- starts there and re-enters there only when the manifest is
  -- edited, which doesn't go through the env-builder).
  phase           text NOT NULL CHECK (
    phase IN ('queued', 'solving', 'building', 'ready', 'failed')
  ),

  -- Total milliseconds from job submission to this event. Populated
  -- on terminal events (ready/failed) for end-to-end build time;
  -- left NULL on intermediate events (the timeline view computes
  -- per-phase deltas client-side from emitted_at).
  duration_ms     int,

  -- Short tag matching solver._classify_error: 'solver_conflict',
  -- 'channel_unreachable', 'disk_full', 'timeout', 'runtime_error',
  -- etc. Populated only on phase='failed'.
  error_code      text,

  -- Forward-compat dimensions. Examples:
  --   { "queue_depth": 3, "mode": "solve" }              -- phase=queued
  --   { "queue_depth": 0 }                               -- phase=solving
  --   { "lock_hash": "abc123…", "log_tail_bytes": 8421 } -- phase=ready
  -- The Hub's aggregation queries pull specific keys via ->.
  extra           jsonb,

  emitted_at      timestamptz NOT NULL DEFAULT now()
);


-- ──────────────────────────────────────────────────────────────────
-- 2. Indexes
-- ──────────────────────────────────────────────────────────────────
-- Drill-down: "show me the timeline for THIS notebook newest first".
CREATE INDEX IF NOT EXISTS idx_env_build_events_notebook
  ON public.notebook_environment_build_events(notebook_id, emitted_at DESC);

-- Workspace-scoped aggregates ("p95 build time across this workspace
-- in the last 7 days"). Also drives the RLS join.
CREATE INDEX IF NOT EXISTS idx_env_build_events_workspace
  ON public.notebook_environment_build_events(workspace_id, emitted_at DESC);

-- Per-job correlation: "give me all events for job X". Cheap and
-- often used by the timeline drilldown (which scopes to a notebook
-- AND a single job_id).
CREATE INDEX IF NOT EXISTS idx_env_build_events_job
  ON public.notebook_environment_build_events(job_id);

-- Phase + time index for fleet-wide success-rate queries
-- ("ready vs failed in the last 24h, all workspaces"). Service-role
-- diagnostics only, but cheap to maintain.
CREATE INDEX IF NOT EXISTS idx_env_build_events_phase_time
  ON public.notebook_environment_build_events(phase, emitted_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS
-- ──────────────────────────────────────────────────────────────────
-- Read: workspace members.
-- Write: deny-default — env-builder writes via service-role.

ALTER TABLE public.notebook_environment_build_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS env_build_events_select
  ON public.notebook_environment_build_events;
CREATE POLICY env_build_events_select
  ON public.notebook_environment_build_events
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS env_build_events_deny_insert
  ON public.notebook_environment_build_events;
CREATE POLICY env_build_events_deny_insert
  ON public.notebook_environment_build_events
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS env_build_events_deny_update
  ON public.notebook_environment_build_events;
CREATE POLICY env_build_events_deny_update
  ON public.notebook_environment_build_events
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS env_build_events_deny_delete
  ON public.notebook_environment_build_events;
CREATE POLICY env_build_events_deny_delete
  ON public.notebook_environment_build_events
  FOR DELETE TO authenticated
  USING (false);


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table: notebook_environment_build_events — append-only timeline.
-- + 4 indexes: notebook+time, workspace+time, job_id, phase+time.
-- + RLS: workspace members read; deny-default writes.
-- + No backfill: pre-Phase-7.1 builds never emitted events; their
--   start time / duration is recoverable from notebook_environments
--   (last_build_at, last_build_ms) but the per-phase breakdown is
--   genuinely lost. This is fine — telemetry starts from "now".
-- ═══════════════════════════════════════════════════════════════════
