-- ═══════════════════════════════════════════════════════════════════
-- 20261101_ml_node_trainer_phase0.sql
--
-- Node Trainer — Phase 0: contract + schema foundation.
--
-- Purely additive migration. No existing columns are dropped, no
-- existing constraints are tightened, no row data is modified. Builds
-- on the ML schema introduced in 20260606_ml_runs_and_tracking.sql.
--
-- Adds:
--   1. ml_training_runs.purpose            (forecast | regression | classification)
--   2. ml_training_runs.config_version     (int, defaults to 1 for legacy rows)
--   3. ml_run_events                       (append-only SSE timeline, new table)
--   4. ml_run_artifacts.artifact_kind enum extended with five Node Trainer
--      kinds (model, leaderboard, shap, feature_importance, predictions)
--   5. Concurrency cap = 1 active run per workspace, enforced via a
--      partial UNIQUE index over (workspace_id) WHERE status IN
--      ('pending','running'). Second INSERT raises unique_violation.
--
-- Why a partial UNIQUE index for the cap (instead of a trigger or RPC):
--   - One round trip, no procedural code, no race condition window.
--   - Postgres enforces it at the row level, transactionally.
--   - The API layer translates the unique_violation into a 409 with
--     error_code = WORKSPACE_TRAINING_BUSY.
--
-- Prerequisites:
--   - 20260606_ml_runs_and_tracking.sql (ml_training_runs, ml_run_artifacts)
--   - 20260418_workspaces.sql           (user_workspace_ids, workspaces)
--
-- Idempotency: every statement uses IF [NOT] EXISTS or DROP-then-CREATE
-- so the migration is safe to re-run against a partially applied state.
--
-- Rollback:
--   DROP INDEX IF EXISTS uniq_mltr_workspace_active;
--   DROP TABLE IF EXISTS public.ml_run_events;
--   ALTER TABLE public.ml_run_artifacts
--     DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check,
--     ADD  CONSTRAINT ml_run_artifacts_artifact_kind_check
--       CHECK (artifact_kind IN ('log','plot','metric','report','eval','other'));
--   ALTER TABLE public.ml_training_runs
--     DROP COLUMN IF EXISTS purpose,
--     DROP COLUMN IF EXISTS config_version;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_training_runs — denormalized purpose + config_version
-- ──────────────────────────────────────────────────────────────────
-- purpose is nullable for retrocompatibility with v1 rows. New rows
-- (config_version >= 2) MUST set it; that invariant is enforced at
-- the API/Pydantic layer rather than in SQL because the legacy rows
-- pre-date the column.
--
-- config_version starts at 1 so existing rows are interpreted as the
-- legacy "12 algorithms" contract; v2 rows (Node Trainer / AutoGluon)
-- carry config_version = 2.
ALTER TABLE public.ml_training_runs
  ADD COLUMN IF NOT EXISTS purpose text
    CHECK (purpose IS NULL OR purpose IN ('forecast', 'regression', 'classification')),
  ADD COLUMN IF NOT EXISTS config_version integer NOT NULL DEFAULT 1;

-- Filter by (workspace, purpose, recency) for the model overview lists.
CREATE INDEX IF NOT EXISTS idx_mltr_workspace_purpose_recent
  ON public.ml_training_runs(workspace_id, purpose, created_at DESC)
  WHERE purpose IS NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 2. Concurrency cap = 1 per workspace (partial UNIQUE)
-- ──────────────────────────────────────────────────────────────────
-- This is the entire concurrency control surface for Phase 0. The
-- partial UNIQUE index guarantees that at most one row per workspace
-- can be in ('pending','running') at any time. INSERT racing against
-- an in-flight run hits a unique_violation; the API translates it
-- into HTTP 409 with error_code = WORKSPACE_TRAINING_BUSY.
--
-- When status flips to ('succeeded','failed','cancelled') the row
-- leaves the partial set, freeing the slot atomically.
--
-- To raise the cap later, drop this index and replace it with a
-- workspace-level row-count check in a BEFORE INSERT trigger.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_mltr_workspace_active
  ON public.ml_training_runs(workspace_id)
  WHERE status IN ('pending', 'running');


-- ──────────────────────────────────────────────────────────────────
-- 3. ml_run_events — append-only SSE timeline
-- ──────────────────────────────────────────────────────────────────
-- Source of truth for run progress. Every SSE event the ml-runner
-- emits is persisted here by the BullMQ worker as it consumes the
-- stream. The frontend tails this table (LISTEN / poll) for live UI;
-- once the run is terminal the rows are the audit trail.
--
-- workspace_id is denormalized for RLS (avoids a subquery to
-- ml_training_runs on every read). phase mirrors the SSE phase
-- literal ('claim' | 'download' | 'load' | 'split' | 'hpo' | 'fit'
-- | 'eval' | 'persist' | 'upload' | 'done' | 'error' | ...).
-- payload is the raw event body verbatim.
--
-- id is bigserial so ORDER BY id gives a consistent global append
-- order; per-run ordering uses idx_mlre_run_id_id.
CREATE TABLE IF NOT EXISTS public.ml_run_events (
  id            bigserial   PRIMARY KEY,
  run_id        uuid        NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id)       ON DELETE CASCADE,
  phase         text        NOT NULL CHECK (char_length(phase) BETWEEN 1 AND 64),
  ts            timestamptz NOT NULL DEFAULT now(),
  payload       jsonb       NOT NULL DEFAULT '{}'::jsonb
);

-- Tail-the-run query: SELECT … WHERE run_id = $1 ORDER BY id ASC LIMIT $2 OFFSET $3
CREATE INDEX IF NOT EXISTS idx_mlre_run_id_id
  ON public.ml_run_events(run_id, id);

-- Workspace-level recent activity (for an "ML activity" feed if we add one).
CREATE INDEX IF NOT EXISTS idx_mlre_workspace_recent
  ON public.ml_run_events(workspace_id, id DESC);

ALTER TABLE public.ml_run_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_run_events_select ON public.ml_run_events;
CREATE POLICY ml_run_events_select
  ON public.ml_run_events FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- No INSERT policy for authenticated clients — writes come exclusively
-- from the worker via the service-role key (bypasses RLS). UPDATE /
-- DELETE are not granted: events are append-only by contract.


-- ──────────────────────────────────────────────────────────────────
-- 4. Extend ml_run_artifacts.artifact_kind for Node Trainer kinds
-- ──────────────────────────────────────────────────────────────────
-- The original CHECK constraint listed six kinds for v1 supporting
-- artifacts. Node Trainer ships five more: the model binary itself
-- (joblib / pkl / pt), the AutoGluon leaderboard, SHAP attributions,
-- feature importance, and hold-out predictions for diagnostics.
--
-- DROP + ADD is the only way to widen a CHECK constraint; the
-- existing rows all satisfy the new set so the rewrite is a no-op
-- on user data.
ALTER TABLE public.ml_run_artifacts
  DROP CONSTRAINT IF EXISTS ml_run_artifacts_artifact_kind_check;

ALTER TABLE public.ml_run_artifacts
  ADD CONSTRAINT ml_run_artifacts_artifact_kind_check
  CHECK (artifact_kind IN (
    'log','plot','metric','report','eval','other',         -- legacy v1
    'model','leaderboard','shap','feature_importance','predictions'  -- Node Trainer v2
  ));


-- ──────────────────────────────────────────────────────────────────
-- 5. PostgREST cache nudge
-- ──────────────────────────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 2 columns on ml_training_runs (purpose, config_version)
-- + 1 partial UNIQUE index enforcing concurrency cap = 1 per workspace
-- + 1 supporting B-tree index on (workspace_id, purpose, created_at)
-- + 1 new table (ml_run_events) with 2 indexes + workspace RLS SELECT
-- + ml_run_artifacts.artifact_kind widened with 5 Node Trainer kinds
-- Idempotent: every statement is guarded; safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
