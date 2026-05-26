-- ═══════════════════════════════════════════════════════════════════
-- 20261103_ml_training_runs_model_id.sql
--
-- Phase 7.4 — associate each training run with its source model.
--
-- ── Context ──
-- The Experiments tab's "Comparing experiments" sidebar today lists
-- every run in the workspace because there's no native edge in the
-- schema linking a run to the model that spawned it. The wizard
-- knows the model (`MLClassicTab.currentModel.id`) but never wrote
-- it down. This migration adds the edge.
--
-- ── First-attempt failure mode (read before re-running) ──
-- The first version referenced `public.ml_models` (the table defined
-- in 20260800_ml_models.sql). On environments that applied the older
-- 20260607_ml_model_registry.sql instead, the registry table is named
-- `public.ml_registered_models` — same conceptual entity, different
-- name. The first attempt raised `42P01: relation "public.ml_models"
-- does not exist`. The production code in `lib/ml/registry/models.ts`
-- ALWAYS queries `ml_registered_models`, so this rewrite points the
-- FK at the actual production table.
--
-- ── Decision: model_id on the run row (not training_run_id on the version) ──
-- Why this direction:
--   • The wizard creates a run BEFORE any version is published; the
--     run-to-model link must exist from `status='pending'`, not only
--     after a publish.
--   • A model can have many runs (the loop trains, fails, retrains).
--     One-to-many fits the run row naturally.
--   • The version flow is independent: a version may or may not have
--     come from a tracked run (notebook imports + container pushes
--     skip the run entirely). Putting the FK on the version would
--     mean most versions carry NULL anyway.
--
-- ── ON DELETE SET NULL ──
-- Archiving / deleting a model must not cascade-wipe its training
-- history. Runs carry their own config + artifacts + metrics and are
-- valuable forensic data even if the model row goes away. The
-- nullable FK preserves the run; the Experiments sidebar can still
-- show it under "orphaned runs" or hide it (caller decision).
--
-- ── Backfill ──
-- Existing rows get `model_id = NULL`. Phase 7.4d's UI filter is
-- additive: when `model_id` is passed, hide NULL rows; when omitted
-- (legacy callers), keep the workspace-global behaviour.
--
-- Idempotency: ALTER ADD COLUMN IF NOT EXISTS + CREATE INDEX IF NOT
-- EXISTS. Safe to re-run.
-- Rollback:
--   DROP INDEX IF EXISTS idx_mltr_model_recent;
--   ALTER TABLE public.ml_training_runs DROP COLUMN IF EXISTS model_id;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Add the column
-- ──────────────────────────────────────────────────────────────────
-- We reference public.ml_registered_models (the registry table
-- created in 20260607_ml_model_registry.sql — the production target
-- queried by lib/ml/registry/models.ts). DO block guards against
-- environments where it isn't present yet — same defensive pattern
-- Phase 4.5 (20261102) used for ml_run_params.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'ml_registered_models'
  ) THEN
    RAISE EXCEPTION
      'ml_registered_models is missing. Apply 20260607_ml_model_registry.sql first.';
  END IF;
END
$$;

ALTER TABLE public.ml_training_runs
  ADD COLUMN IF NOT EXISTS model_id uuid
    REFERENCES public.ml_registered_models(id) ON DELETE SET NULL;


-- ──────────────────────────────────────────────────────────────────
-- 2. Filter index — "runs for this model, latest first"
-- ──────────────────────────────────────────────────────────────────
-- Partial index so unattached runs (model_id IS NULL) stay out of
-- this index, keeping it small. Matches the Experiments sidebar's
-- hot query path:
--   SELECT … FROM ml_training_runs
--    WHERE workspace_id = $1 AND model_id = $2
--    ORDER BY created_at DESC LIMIT 50
CREATE INDEX IF NOT EXISTS idx_mltr_model_recent
  ON public.ml_training_runs(workspace_id, model_id, created_at DESC)
  WHERE model_id IS NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 3. PostgREST cache nudge
-- ──────────────────────────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';
