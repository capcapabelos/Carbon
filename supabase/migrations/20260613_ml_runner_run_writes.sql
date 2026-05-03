-- ═══════════════════════════════════════════════════════════════════
-- 20260613_ml_runner_run_writes.sql
--
-- Run lifecycle + tracking writes for ml_runner_reader.
--
-- Why: PR4.0 created the role with SELECT on the data plane and
-- column-level UPDATE on ml_dataset_snapshots only. PR4.3 adds the
-- /train endpoint, which must transition runs through the state
-- machine and append to the tracking tables. We grant the smallest
-- set of writes the runner needs and nothing else.
--
-- Prerequisites:
--   - 20260606_ml_runs_and_tracking.sql (ml_training_runs, ml_run_metrics,
--     ml_run_artifacts, ml_run_params)
--   - 20260610_ml_snapshot_lifecycle.sql (ml_runner_reader role)
--
-- Rollback:
--   REVOKE UPDATE (status, error, error_code, started_at, finished_at,
--                  duration_ms) ON public.ml_training_runs FROM ml_runner_reader;
--   REVOKE INSERT ON public.ml_run_metrics   FROM ml_runner_reader;
--   REVOKE INSERT ON public.ml_run_artifacts FROM ml_runner_reader;
--   REVOKE INSERT ON public.ml_run_params    FROM ml_runner_reader;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_training_runs — column-level UPDATE
-- ──────────────────────────────────────────────────────────────────
-- The runner can only flip lifecycle + timing fields. It MUST NOT
-- alter workspace_id, dataset_snapshot_id, config, name, description,
-- bullmq_job_id, idempotency_key, initiated_by, created_at — those
-- are owned by the Node submission flow.
GRANT UPDATE (status, error, error_code, started_at, finished_at, duration_ms)
  ON public.ml_training_runs TO ml_runner_reader;


-- ──────────────────────────────────────────────────────────────────
-- 2. Tracking tables — INSERT
-- ──────────────────────────────────────────────────────────────────
-- Append-only by design (no UPDATE / DELETE policies in the schema).
-- Granting plain INSERT is safe; the runner cannot mutate or remove
-- existing tracking rows.
GRANT INSERT ON public.ml_run_metrics    TO ml_runner_reader;
GRANT INSERT ON public.ml_run_artifacts  TO ml_runner_reader;
GRANT INSERT ON public.ml_run_params     TO ml_runner_reader;


-- ──────────────────────────────────────────────────────────────────
-- 3. PostgREST cache nudge
-- ──────────────────────────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + UPDATE on 6 lifecycle/timing columns of ml_training_runs.
-- + INSERT on ml_run_metrics, ml_run_artifacts, ml_run_params.
-- Idempotent: GRANTs are no-ops when already present.
-- ═══════════════════════════════════════════════════════════════════
