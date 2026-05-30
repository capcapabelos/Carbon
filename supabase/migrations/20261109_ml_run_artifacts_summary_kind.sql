-- ═══════════════════════════════════════════════════════════════════
-- 20261109_ml_run_artifacts_summary_kind.sql
--
-- Widen ml_run_artifacts so it can hold inline AI summaries.
--
-- Two changes, intentionally bundled because they only make sense
-- together:
--
--   1. Add 'summary' to the artifact_kind CHECK enum.
--   2. Add `inline_content text NULL` so artifacts whose bytes are too
--      small to justify a storage round-trip can live entirely in the
--      DB row. Existing artifact kinds (log/plot/predictions/…) keep
--      using `uri` to point at Supabase Storage; the summary kind uses
--      `inline_content` and parks `uri='inline:<artifact_id>'` as a
--      non-null sentinel so the NOT NULL constraint on `uri` stays
--      intact.
--
-- Why not a dedicated ml_run_summaries table:
--   · The UI already lists artifacts per run; reusing that surface
--     lets the "View summary" button flip via the same artifacts
--     payload the Experiments tab already loads.
--   · One row per kind matches the desired "overwrite on regenerate"
--     semantics — handled by an idempotent INSERT … ON CONFLICT in
--     the route.
--
-- Idempotent: each statement is guarded.
-- ═══════════════════════════════════════════════════════════════════


-- ── 1. Widen artifact_kind enum ───────────────────────────────────
ALTER TABLE public.ml_run_artifacts
  DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check;

ALTER TABLE public.ml_run_artifacts
  DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check1;

ALTER TABLE public.ml_run_artifacts
  ADD CONSTRAINT ml_run_artifacts_artifact_kind_check
  CHECK (artifact_kind IN (
    'log','plot','metric','metrics','report','eval','other',
    'model','leaderboard','shap','feature_importance','predictions',
    'summary'
  ));


-- ── 2. Add inline_content column ──────────────────────────────────
ALTER TABLE public.ml_run_artifacts
  ADD COLUMN IF NOT EXISTS inline_content text NULL;


-- ── 3. Uniqueness for "one summary per run" overwrite semantics ───
-- A run can have multiple artifacts of most kinds (logs, plots), but
-- summary is singleton — regenerate replaces in place. Partial unique
-- index keeps the constraint surgical to the summary kind so existing
-- multi-row kinds aren't impacted.
CREATE UNIQUE INDEX IF NOT EXISTS ml_run_artifacts_one_summary_per_run
  ON public.ml_run_artifacts(run_id)
  WHERE artifact_kind = 'summary';


NOTIFY pgrst, 'reload schema';
