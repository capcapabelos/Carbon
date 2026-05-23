-- ═══════════════════════════════════════════════════════════════════
-- 20260823_ml_versions_algorithm.sql
--
-- Adds `algorithm` to ml_model_versions so versions created via the
-- user-driven upload flow (run_id IS NULL) can declare which adapter
-- the runner should use to serve them.
--
-- Until now the serving layer derived algorithm exclusively from the
-- linked training run:
--
--   SELECT r.config ->> 'algorithm'
--   FROM ml_model_versions v LEFT JOIN ml_training_runs r ON r.id = v.run_id
--
-- which returns NULL for uploaded versions and blocks /predict/alias
-- from dispatching to any adapter. Phase 5.5 fixes this by:
--
--   1. Adding a nullable `algorithm` column on the version row.
--   2. Having the validate-artifact worker detect the joblib class
--      (catboost.core.CatBoostClassifier, xgboost.sklearn.XGBClassifier,
--      etc.) and stamp the matching adapter name.
--   3. Updating AliasResolver to COALESCE(v.algorithm, r.config...).
--
-- Backfill: rows from registerVersionFromRun keep their NULL — serving
-- continues to derive from the run config via COALESCE, no change for
-- existing data. Only the upload flow stamps the column directly.
--
-- Rollback: ALTER TABLE public.ml_model_versions DROP COLUMN IF EXISTS algorithm;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.ml_model_versions
  ADD COLUMN IF NOT EXISTS algorithm text;

-- Partial index for the rare future query "all versions using catboost".
-- Cheap to maintain because most uploaded models concentrate in 2-3
-- algorithm families.
CREATE INDEX IF NOT EXISTS idx_mlmv_algorithm
  ON public.ml_model_versions(algorithm)
  WHERE algorithm IS NOT NULL;
