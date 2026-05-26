-- ═══════════════════════════════════════════════════════════════════
-- 20261102_ml_runner_grant_run_params.sql
--
-- Node Trainer — Phase 4.5: persist run-level identity metadata
-- (best_model, engine, engine_version, sample counts) so the
-- Overview / Experiments tabs can read them without parsing the
-- metrics.json artifact.
--
-- ── First-attempt failure mode (read before re-running) ──
-- The first version of this migration only ran `GRANT INSERT ON
-- public.ml_run_params TO ml_runner_reader`. On environments where
-- the table didn't exist yet (e.g. dev DBs that applied only the
-- Phase 0 migrations or only a subset of the ML bundle), the GRANT
-- raised `42P01: relation "public.ml_run_params" does not exist`.
-- This rewrite is fully defensive: it creates the tables if they're
-- missing (matching the shape from 20260606_ml_runs_and_tracking.sql)
-- and only then grants. Re-running on a healthy environment is a no-op.
--
-- ── Shape notes ──
-- Two prior migrations declared `ml_run_params` with incompatible
-- shapes:
--   - 20260606 — FK to ml_training_runs, 3 NOT NULL cols + created_at
--   - 20260802 — FK to ml_runs (different table), adds workspace_id
-- pipeline_v2.bulk_log_params writes `(run_id, key, value)` — the
-- 20260606 shape. CREATE TABLE IF NOT EXISTS below recreates that
-- shape only when the table is genuinely absent; on environments
-- where the 20260802 shape is already in place, this is a no-op and
-- the runtime INSERT may fail later with a workspace_id violation —
-- we surface that explicitly in the runner logs rather than masking
-- it here.
--
-- Idempotency: every statement uses IF [NOT] EXISTS + GRANT (which
-- is naturally idempotent). Safe to re-run.
-- Rollback:
--   REVOKE INSERT ON public.ml_run_params, public.ml_run_tags
--     FROM ml_runner_reader;
--   -- Tables themselves are NOT dropped on rollback: they pre-date
--   -- this migration logically. If you need to drop them, do it
--   -- explicitly with the 20260606 rollback block.
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 0. Prerequisite — ml_training_runs must exist
-- ──────────────────────────────────────────────────────────────────
-- Surfaced as an explicit DO block so the error message points at the
-- right migration to apply, instead of a generic FK failure below.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'ml_training_runs'
  ) THEN
    RAISE EXCEPTION
      'ml_training_runs is missing. Apply 20260606_ml_runs_and_tracking.sql first.';
  END IF;
END
$$;


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_run_params — MLflow-style param key/value bag per run
-- ──────────────────────────────────────────────────────────────────
-- Mirror of the 20260606 declaration. CREATE TABLE IF NOT EXISTS is
-- a no-op when the table is already present (regardless of shape).
CREATE TABLE IF NOT EXISTS public.ml_run_params (
  run_id      uuid        NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,
  key         text        NOT NULL,
  value       text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, key)
);

CREATE INDEX IF NOT EXISTS idx_mlrp_run
  ON public.ml_run_params(run_id);

ALTER TABLE public.ml_run_params ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_run_params_select ON public.ml_run_params;
CREATE POLICY ml_run_params_select
  ON public.ml_run_params FOR SELECT
  USING (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_params_insert ON public.ml_run_params;
CREATE POLICY ml_run_params_insert
  ON public.ml_run_params FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM public.ml_training_runs));


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_run_tags — free-form string tagging per run
-- ──────────────────────────────────────────────────────────────────
-- Same defensive create-then-grant. Phase 4.6 may emit a tag for
-- the engine + dataset_version pair.
CREATE TABLE IF NOT EXISTS public.ml_run_tags (
  run_id      uuid        NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,
  key         text        NOT NULL,
  value       text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, key)
);

-- Reuse the project-wide set_updated_at trigger if present.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'set_updated_at') THEN
    DROP TRIGGER IF EXISTS ml_run_tags_set_updated_at ON public.ml_run_tags;
    CREATE TRIGGER ml_run_tags_set_updated_at
      BEFORE UPDATE ON public.ml_run_tags
      FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END
$$;

ALTER TABLE public.ml_run_tags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_run_tags_select ON public.ml_run_tags;
CREATE POLICY ml_run_tags_select
  ON public.ml_run_tags FOR SELECT
  USING (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_tags_insert ON public.ml_run_tags;
CREATE POLICY ml_run_tags_insert
  ON public.ml_run_tags FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM public.ml_training_runs));


-- ──────────────────────────────────────────────────────────────────
-- 3. Grant ml_runner_reader INSERT — the actual Phase 4.5 contract
-- ──────────────────────────────────────────────────────────────────
-- This is the only statement the first iteration of the migration
-- carried. It must come AFTER the defensive CREATE TABLE blocks so
-- the GRANT target exists in every possible base state.
GRANT INSERT ON public.ml_run_params TO ml_runner_reader;
GRANT INSERT ON public.ml_run_tags   TO ml_runner_reader;


NOTIFY pgrst, 'reload schema';
