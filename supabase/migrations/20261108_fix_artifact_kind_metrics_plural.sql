-- ═══════════════════════════════════════════════════════════════════
-- 20261108_fix_artifact_kind_metrics_plural.sql
--
-- HOTFIX: The Python pipeline (pipeline_v2.py) stores artifacts with
-- artifact_kind='metrics' (plural), but the CHECK constraint only
-- allowed 'metric' (singular). This caused bulk_log_artifacts to fail
-- with a CHECK violation, which in turn prevented ALL tracking data
-- (metrics, artifacts, params) from being persisted — even though the
-- training run itself completed successfully in Python.
--
-- Symptom: Experiments → Metrics shows "No metrics persisted yet"
-- for every v2 run.
--
-- Fix: Widen the CHECK constraint to accept 'metrics' (plural).
-- Idempotent: DROP IF EXISTS + ADD.
--
-- RUN THIS IN SUPABASE SQL EDITOR IMMEDIATELY.
-- ═══════════════════════════════════════════════════════════════════

-- Drop any existing named constraint
ALTER TABLE public.ml_run_artifacts
  DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check;

-- Also drop the unnamed inline constraint from 20260606 (Postgres
-- auto-names inline CHECK as <table>_<column>_check).
ALTER TABLE public.ml_run_artifacts
  DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check1;

-- Re-add with 'metrics' (plural) included
ALTER TABLE public.ml_run_artifacts
  ADD CONSTRAINT ml_run_artifacts_artifact_kind_check
  CHECK (artifact_kind IN (
    'log','plot','metric','metrics','report','eval','other',
    'model','leaderboard','shap','feature_importance','predictions'
  ));

NOTIFY pgrst, 'reload schema';
