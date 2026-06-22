-- ═══════════════════════════════════════════════════════════════════
-- 20261216_schedule_runs.sql
--
-- Run tracking for schedules — the canonical state machine for a single
-- FIRE of a schedule (time tick / manual "Run now" / upstream update).
-- Mirrors the table_export_runs + deployed_pipelines pattern: the engine
-- inserts a row (status='queued') + enqueues a SCHEDULE_RUN job; the
-- schedule-run worker transitions queued → running → succeeded/failed
-- (or skipped/cancelled) and rolls up the child build jobs it dispatched.
--
-- One row per fire. Because the engine is an ORCHESTRATOR (it dispatches
-- to PIPELINE_DEPLOY / table-export / ML_TRAINING / polling), the row also
-- snapshots the resolved build_set and the child_jobs it launched, so the
-- audit answers "did the 9am refresh run, what did it build, why did it
-- fail" without re-walking the lineage DAG.
--
-- started_at doubles as the per-schedule "since-anchor" for the future
-- update-trigger waitForAll gate (MAX(started_at) per schedule).
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF EXISTS.
-- Rollback: DROP TABLE IF EXISTS public.schedule_runs CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.schedule_runs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id   uuid        NOT NULL REFERENCES public.schedules(id)   ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id)  ON DELETE CASCADE,

  -- Canonical state machine.
  status        text        NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','running','succeeded','failed','skipped','cancelled')),

  -- Who/what fired this run: 'time' | 'manual:<userId>' | 'update'. Free text
  -- (the manual case carries the user id), so no CHECK constraint.
  triggered_by  text,

  -- Snapshot of the schedule at fire time (so history survives config edits).
  build_type    text,                                  -- 'selected' (Full) | 'connecting'

  -- Resolved orchestration plan: [{ id, type, name, dispatch }] in topo order.
  build_set     jsonb,
  -- Child build jobs dispatched downstream: [{ nodeId, type, queue, jobId, status }].
  child_jobs    jsonb,

  -- Structured error (set on status='failed'/'skipped').
  error_code    text,                                  -- validation | unbuildable_type | target_not_in_lineage | upstream_failed | infra | workspace_busy | timeout
  error_message text,
  error_columns jsonb,                                 -- failed/skipped node ids, when applicable

  started_at    timestamptz,                           -- ALSO the waitForAll since-anchor source
  finished_at   timestamptz,

  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_schedule_runs_schedule_recent
  ON public.schedule_runs(schedule_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_schedule_runs_workspace_recent
  ON public.schedule_runs(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_schedule_runs_status
  ON public.schedule_runs(workspace_id, status);

DROP TRIGGER IF EXISTS schedule_runs_set_updated_at ON public.schedule_runs;
CREATE TRIGGER schedule_runs_set_updated_at
  BEFORE UPDATE ON public.schedule_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ── RLS — workspace tenancy ──
ALTER TABLE public.schedule_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS schedule_runs_select ON public.schedule_runs;
CREATE POLICY schedule_runs_select
  ON public.schedule_runs FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS schedule_runs_insert ON public.schedule_runs;
CREATE POLICY schedule_runs_insert
  ON public.schedule_runs FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS schedule_runs_update ON public.schedule_runs;
CREATE POLICY schedule_runs_update
  ON public.schedule_runs FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS schedule_runs_delete ON public.schedule_runs;
CREATE POLICY schedule_runs_delete
  ON public.schedule_runs FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ── Tenancy hardening ──
-- Enforce at the DB level that a run's schedule belongs to the run's workspace
-- (defence-in-depth beyond the API/RLS check). Requires a UNIQUE(id,
-- workspace_id) target on schedules for the composite FK.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedules_id_workspace_key') THEN
    ALTER TABLE public.schedules
      ADD CONSTRAINT schedules_id_workspace_key UNIQUE (id, workspace_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'schedule_runs_schedule_workspace_fk') THEN
    ALTER TABLE public.schedule_runs
      ADD CONSTRAINT schedule_runs_schedule_workspace_fk
      FOREIGN KEY (schedule_id, workspace_id)
      REFERENCES public.schedules(id, workspace_id) ON DELETE CASCADE;
  END IF;
END $$;


NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: schedule_runs (1 row per schedule fire). Workspace
-- scoping via user_workspace_ids() (4 RLS policies) + composite FK
-- (schedule_id, workspace_id) → schedules for DB-level tenancy.
-- ═══════════════════════════════════════════════════════════════════
