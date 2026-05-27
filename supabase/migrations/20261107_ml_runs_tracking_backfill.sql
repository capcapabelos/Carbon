-- ═══════════════════════════════════════════════════════════════════
-- 20261107_ml_runs_tracking_backfill.sql
--
-- Defensive backfill for ml_run_metrics + ml_run_artifacts.
--
-- 20260606 declared these tables and 20261101 widened the
-- artifact_kind enum. On dev/prod databases that only applied a
-- subset of the early ML migrations (the same situation that bit us
-- in 20261102 with ml_run_params / ml_run_tags), the worker fails at
-- runtime with:
--
--   relation "public.ml_run_metrics" does not exist
--
-- and the training run is marked succeeded but no metrics, no
-- artifacts, no leaderboard show up in the overview.
--
-- This migration mirrors the 20261102 pattern: CREATE TABLE IF NOT
-- EXISTS for both tables in the 20260606 shape, then re-apply the
-- 20261101 artifact_kind CHECK widening so brand-new tables also
-- accept Node Trainer kinds.
--
-- Idempotent: every statement uses IF [NOT] EXISTS / DROP-then-CREATE.
-- Re-running on a healthy DB is a no-op.
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 0. Prerequisite — ml_training_runs must exist
-- ──────────────────────────────────────────────────────────────────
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
-- 1. ml_run_metrics — MLflow-style numeric metric key/value bag
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ml_run_metrics (
  run_id        uuid              NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,
  key           text              NOT NULL,
  step          integer           NOT NULL DEFAULT 0,
  value         double precision  NOT NULL,
  timestamp_ms  bigint            NOT NULL,
  created_at    timestamptz       NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, key, step)
);

CREATE INDEX IF NOT EXISTS idx_mlrm_run_key
  ON public.ml_run_metrics(run_id, key);

ALTER TABLE public.ml_run_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_run_metrics_select ON public.ml_run_metrics;
CREATE POLICY ml_run_metrics_select
  ON public.ml_run_metrics FOR SELECT
  USING (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_metrics_insert ON public.ml_run_metrics;
CREATE POLICY ml_run_metrics_insert
  ON public.ml_run_metrics FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM public.ml_training_runs));


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_run_artifacts — supporting artifact pointers (logs / plots / model bytes)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ml_run_artifacts (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        uuid        NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,

  name          text        NOT NULL,
  uri           text        NOT NULL,
  hash          text,
  size_bytes    bigint,
  content_type  text,
  artifact_kind text        NOT NULL DEFAULT 'other',

  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mlra_run
  ON public.ml_run_artifacts(run_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mlra_run_kind
  ON public.ml_run_artifacts(run_id, artifact_kind);

ALTER TABLE public.ml_run_artifacts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_run_artifacts_select ON public.ml_run_artifacts;
CREATE POLICY ml_run_artifacts_select
  ON public.ml_run_artifacts FOR SELECT
  USING (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_artifacts_insert ON public.ml_run_artifacts;
CREATE POLICY ml_run_artifacts_insert
  ON public.ml_run_artifacts FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM public.ml_training_runs));

-- 20261101 widened artifact_kind to include Node Trainer kinds. Re-apply
-- so freshly-created tables above also accept them.
ALTER TABLE public.ml_run_artifacts
  DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check;

ALTER TABLE public.ml_run_artifacts
  ADD CONSTRAINT ml_run_artifacts_artifact_kind_check
  CHECK (artifact_kind IN (
    'log','plot','metric','metrics','report','eval','other',
    'model','leaderboard','shap','feature_importance','predictions'
  ));


-- ──────────────────────────────────────────────────────────────────
-- 3. Grants — ml_runner_reader needs INSERT on both
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ml_runner_reader') THEN
    EXECUTE 'GRANT INSERT ON public.ml_run_metrics   TO ml_runner_reader';
    EXECUTE 'GRANT INSERT ON public.ml_run_artifacts TO ml_runner_reader';
  END IF;
END
$$;


NOTIFY pgrst, 'reload schema';
