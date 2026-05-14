-- ═══════════════════════════════════════════════════════════════════
-- 20260804_ml_evaluations.sql
--
-- Phase ML.4 — Evaluation results per version
--
-- Single table that records evaluation metrics computed against
-- a model version. Decoupled from ml_run_metrics: training metrics
-- live with the run; evaluation metrics live with the version.
--
-- The distinction matters:
--   · ml_run_metrics  = "loss curve while training v3 was running"
--   · ml_evaluations  = "v3 scored AUC=0.91 on the holdout set"
--
-- A version can accumulate evaluations over time (the same model
-- evaluated on new datasets, or with new metrics). The UI's
-- "compare v3 vs v4" reads from this table.
--
-- Why not on ml_model_versions JSONB:
--   · Multiple evaluations per version (different datasets, dates).
--   · Filtering: "show me all production-promoted versions with
--     AUC > 0.9 on Q4 data" — needs WHERE clauses.
--   · Time series: re-evaluating a model on rolling data tracks
--     drift over time without rewriting the version row.
--
-- Tables:
--   ml_evaluations — one row per (version, dataset?, metric)
--
-- Prerequisites:
--   - 20260800_ml_models.sql                  (ml_model_versions)
--   - 20260418_workspaces.sql                 (workspaces)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.ml_evaluations CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_evaluations — eval results
-- ──────────────────────────────────────────────────────────────────
-- eval_dataset_id is nullable because evaluation can be ad-hoc
-- (synthetic data, online metrics, manual eval). When it's set,
-- the row pins the exact dataset+txn used.
--
-- metric_name is free-form text (auc, accuracy, f1, mae, rmse,
-- precision_at_k, custom). The 2026 standard does not enumerate;
-- the UI groups by name client-side.
--
-- Multiple rows per (version, dataset, metric) are legal — re-runs
-- of the same eval show as a time series (recorded_at).
CREATE TABLE IF NOT EXISTS public.ml_evaluations (
  id                uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  model_version_id  uuid             NOT NULL REFERENCES public.ml_model_versions(id) ON DELETE CASCADE,
  workspace_id      uuid             NOT NULL,                                       -- denormalized for RLS

  eval_dataset_id   uuid             REFERENCES public.datasets(id)                  ON DELETE SET NULL,
  eval_dataset_txn_id uuid           REFERENCES public.sdk_dataset_transactions(id)  ON DELETE SET NULL,

  metric_name       text             NOT NULL CHECK (
    char_length(metric_name) BETWEEN 1 AND 128
    AND metric_name ~ '^[a-zA-Z][a-zA-Z0-9_.-]*$'
  ),
  metric_value      double precision NOT NULL,

  -- Free-form context: confusion matrix, per-class breakdowns,
  -- bootstrap CIs, etc. Adapter-specific.
  metadata          jsonb            NOT NULL DEFAULT '{}'::jsonb,

  recorded_at       timestamptz      NOT NULL DEFAULT now(),
  recorded_by       text
);

-- Compare versions: "give me all metrics for these N versions"
CREATE INDEX IF NOT EXISTS idx_ml_evaluations_version
  ON public.ml_evaluations(model_version_id, metric_name, recorded_at DESC);

-- Time series of one metric on one version (drift detection seed).
CREATE INDEX IF NOT EXISTS idx_ml_evaluations_version_metric_recent
  ON public.ml_evaluations(model_version_id, metric_name, recorded_at DESC);

-- Workspace-wide eval listing (admin / compliance).
CREATE INDEX IF NOT EXISTS idx_ml_evaluations_workspace_recent
  ON public.ml_evaluations(workspace_id, recorded_at DESC);

-- Reverse lookup: "what did we eval on this dataset?"
CREATE INDEX IF NOT EXISTS idx_ml_evaluations_eval_dataset
  ON public.ml_evaluations(eval_dataset_id, recorded_at DESC)
  WHERE eval_dataset_id IS NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy (deny-all writes; mutations via RPC)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.ml_evaluations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_evaluations_select ON public.ml_evaluations;
CREATE POLICY ml_evaluations_select
  ON public.ml_evaluations FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_evaluations_deny_writes ON public.ml_evaluations;
CREATE POLICY ml_evaluations_deny_writes
  ON public.ml_evaluations FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: ml_evaluations
-- 4 indexes: version, version_metric_recent, workspace_recent,
--            eval_dataset (partial)
-- RLS: SELECT workspace-scoped, writes denied (mutations via RPC
--   ml_record_evaluation in 20260805)
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
