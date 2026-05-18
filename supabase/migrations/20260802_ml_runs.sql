-- ═══════════════════════════════════════════════════════════════════
-- 20260802_ml_runs.sql
--
-- Phase ML.2 — Experiment + run tracking (MLflow Tracking parity)
--
-- Five tables that capture the training-side history:
--
--   ml_experiments  — logical grouping of related runs
--   ml_runs         — one row per training run (every model.fit())
--   ml_run_params   — hyperparameters (text key-value)
--   ml_run_metrics  — numeric metrics with optional step (time-series
--                     for loss curves, etc.)
--   ml_run_tags     — flexible string tagging
--
-- Every run is persisted, regardless of whether it ends in a
-- registered model version. The decoupling matters: data scientists
-- explore 50 runs and publish only the best — losing that history
-- breaks reproducibility. Unpublished runs are reaped after 30d
-- (see 20260807).
--
-- Branch awareness: ml_runs.branch_id (nullable) is populated from
-- the JWT claim `br` when the SDK starts a run on a non-default
-- branch. ON DELETE SET NULL preserves run history past branch
-- archival.
--
-- Notebook awareness: ml_runs.notebook_id (nullable) is populated
-- from JWT claim `nb`. Useful for "show me all the models I've
-- trained from this notebook" UX.
--
-- Tables:
--   ml_experiments, ml_runs, ml_run_params, ml_run_metrics, ml_run_tags
--
-- Prerequisites:
--   - 20260418_workspaces.sql            (workspaces, user_workspace_ids)
--   - 20260650_workspace_branches.sql    (workspace_branches)
--   - 20260653_notebooks_current_branch.sql (notebooks)
--   - 20260800_ml_models.sql             (ml_model_versions, for FK)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.ml_run_tags     CASCADE;
--   DROP TABLE IF EXISTS public.ml_run_metrics  CASCADE;
--   DROP TABLE IF EXISTS public.ml_run_params   CASCADE;
--   DROP TABLE IF EXISTS public.ml_runs         CASCADE;
--   DROP TABLE IF EXISTS public.ml_experiments  CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_experiments — logical grouping
-- ──────────────────────────────────────────────────────────────────
-- Optional grouping. A run can exist without an experiment
-- (experiment_id nullable on ml_runs). Useful for organising
-- "all the runs of project X" or "Q4 churn experiments".
CREATE TABLE IF NOT EXISTS public.ml_experiments (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 128),
  description  text,
  status       text        NOT NULL DEFAULT 'active'
                           CHECK (status IN ('active', 'archived')),
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  archived_at  timestamptz,

  CHECK ((status = 'archived' AND archived_at IS NOT NULL) OR status = 'active'),
  UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_ml_experiments_workspace_status
  ON public.ml_experiments(workspace_id, status, created_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_runs — one row per training run
-- ──────────────────────────────────────────────────────────────────
-- Status state machine: running → finished | failed | killed.
-- ended_at is mandatory when status is terminal; the CHECK below
-- enforces this invariant.
--
-- published_version_id links the run to the model version it
-- produced. NULL until the user publishes; nullable forever for
-- exploratory runs.
CREATE TABLE IF NOT EXISTS public.ml_runs (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  experiment_id         uuid        REFERENCES public.ml_experiments(id) ON DELETE SET NULL,
  workspace_id          uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Provenance: where the run came from (both nullable; populated
  -- from JWT claims `nb` and `br` if present).
  notebook_id           uuid        REFERENCES public.notebooks(id)            ON DELETE SET NULL,
  branch_id             uuid        REFERENCES public.workspace_branches(id)   ON DELETE SET NULL,

  -- Lifecycle
  status                text        NOT NULL DEFAULT 'running'
                                    CHECK (status IN ('running', 'finished', 'failed', 'killed')),
  started_at            timestamptz NOT NULL DEFAULT now(),
  ended_at              timestamptz,

  -- Outcome: NULL if the run wasn't published. SET NULL on cascade
  -- so archiving the version doesn't lose the run record.
  published_version_id  uuid        REFERENCES public.ml_model_versions(id)    ON DELETE SET NULL,

  -- Optional human-readable metadata
  name                  text,
  description           text,

  created_by            text,

  CHECK (ended_at IS NULL OR ended_at >= started_at),
  CHECK (
    (status = 'running'  AND ended_at IS NULL) OR
    (status <> 'running' AND ended_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_ml_runs_experiment_recent
  ON public.ml_runs(experiment_id, started_at DESC) WHERE experiment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ml_runs_workspace_status
  ON public.ml_runs(workspace_id, status, started_at DESC);

-- Partial: "what runs originated from this notebook?" — common UX.
CREATE INDEX IF NOT EXISTS idx_ml_runs_notebook
  ON public.ml_runs(notebook_id, started_at DESC) WHERE notebook_id IS NOT NULL;

-- Partial: "what runs came from this branch?" — for governance.
CREATE INDEX IF NOT EXISTS idx_ml_runs_branch
  ON public.ml_runs(branch_id, started_at DESC) WHERE branch_id IS NOT NULL;

-- Partial: published runs only — small subset, frequently joined.
CREATE INDEX IF NOT EXISTS idx_ml_runs_published
  ON public.ml_runs(published_version_id) WHERE published_version_id IS NOT NULL;

-- Reaper support: stale unpublished terminal runs.
CREATE INDEX IF NOT EXISTS idx_ml_runs_reaper
  ON public.ml_runs(ended_at)
  WHERE published_version_id IS NULL AND status <> 'running';


-- ──────────────────────────────────────────────────────────────────
-- 3. ml_run_params — hyperparameters as text key-value
-- ──────────────────────────────────────────────────────────────────
-- text values, not jsonb. Hyperparams are typically scalars; complex
-- structured config goes in metadata JSONB on ml_runs (or as a
-- single JSON-serialized param). Matches MLflow Tracking semantics.
CREATE TABLE IF NOT EXISTS public.ml_run_params (
  run_id       uuid NOT NULL REFERENCES public.ml_runs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,                              -- denormalized for RLS
  key          text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
  value        text NOT NULL CHECK (char_length(value) <= 4000),
  PRIMARY KEY (run_id, key)
);


-- ──────────────────────────────────────────────────────────────────
-- 4. ml_run_metrics — numeric metrics with optional step
-- ──────────────────────────────────────────────────────────────────
-- step is nullable. A simple final metric (auc=0.91) has step=NULL;
-- a per-epoch loss curve has step=0..N. UNIQUE (run_id, key, step)
-- holds when step is NOT NULL — partial unique index below.
--
-- For step=NULL, multiple rows are allowed (rare, but legal: e.g.
-- the same metric recorded at multiple wall-clock moments). The
-- aggregator keeps the latest by recorded_at.
CREATE TABLE IF NOT EXISTS public.ml_run_metrics (
  id           uuid             PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid             NOT NULL REFERENCES public.ml_runs(id) ON DELETE CASCADE,
  workspace_id uuid             NOT NULL,                              -- denormalized for RLS
  key          text             NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
  value        double precision NOT NULL,
  step         integer,
  recorded_at  timestamptz      NOT NULL DEFAULT now()
);

-- Idempotent step-based metric: same (run, key, step) → upsert.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_ml_run_metrics_run_key_step
  ON public.ml_run_metrics(run_id, key, step)
  WHERE step IS NOT NULL;

-- Time-series fetch: load the curve for one metric.
CREATE INDEX IF NOT EXISTS idx_ml_run_metrics_run_key_step
  ON public.ml_run_metrics(run_id, key, step) WHERE step IS NOT NULL;

-- Latest non-step metric: ORDER BY recorded_at DESC fetch.
CREATE INDEX IF NOT EXISTS idx_ml_run_metrics_run_key_recent
  ON public.ml_run_metrics(run_id, key, recorded_at DESC) WHERE step IS NULL;


-- ──────────────────────────────────────────────────────────────────
-- 5. ml_run_tags — free-form string tagging
-- ──────────────────────────────────────────────────────────────────
-- Looser than params: nullable value, less length restriction. Use
-- for SDK version, git sha, framework version, custom labels.
CREATE TABLE IF NOT EXISTS public.ml_run_tags (
  run_id       uuid NOT NULL REFERENCES public.ml_runs(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,                              -- denormalized for RLS
  key          text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
  value        text CHECK (value IS NULL OR char_length(value) <= 4000),
  PRIMARY KEY (run_id, key)
);


-- ──────────────────────────────────────────────────────────────────
-- 6. updated_at trigger on ml_experiments
-- ──────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS ml_experiments_set_updated_at ON public.ml_experiments;
CREATE TRIGGER ml_experiments_set_updated_at
  BEFORE UPDATE ON public.ml_experiments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 7. RLS — workspace tenancy (deny-all writes; mutations via RPCs)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.ml_experiments  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_runs         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_run_params   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_run_metrics  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ml_run_tags     ENABLE ROW LEVEL SECURITY;

-- ml_experiments
DROP POLICY IF EXISTS ml_experiments_select ON public.ml_experiments;
CREATE POLICY ml_experiments_select
  ON public.ml_experiments FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_experiments_deny_writes ON public.ml_experiments;
CREATE POLICY ml_experiments_deny_writes
  ON public.ml_experiments FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);

-- ml_runs
DROP POLICY IF EXISTS ml_runs_select ON public.ml_runs;
CREATE POLICY ml_runs_select
  ON public.ml_runs FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_runs_deny_writes ON public.ml_runs;
CREATE POLICY ml_runs_deny_writes
  ON public.ml_runs FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);

-- ml_run_params
DROP POLICY IF EXISTS ml_run_params_select ON public.ml_run_params;
CREATE POLICY ml_run_params_select
  ON public.ml_run_params FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_run_params_deny_writes ON public.ml_run_params;
CREATE POLICY ml_run_params_deny_writes
  ON public.ml_run_params FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);

-- ml_run_metrics
DROP POLICY IF EXISTS ml_run_metrics_select ON public.ml_run_metrics;
CREATE POLICY ml_run_metrics_select
  ON public.ml_run_metrics FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_run_metrics_deny_writes ON public.ml_run_metrics;
CREATE POLICY ml_run_metrics_deny_writes
  ON public.ml_run_metrics FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);

-- ml_run_tags
DROP POLICY IF EXISTS ml_run_tags_select ON public.ml_run_tags;
CREATE POLICY ml_run_tags_select
  ON public.ml_run_tags FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_run_tags_deny_writes ON public.ml_run_tags;
CREATE POLICY ml_run_tags_deny_writes
  ON public.ml_run_tags FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 5 tables: ml_experiments, ml_runs, ml_run_params, ml_run_metrics, ml_run_tags
-- 9 indexes: workspace_status (x2), experiment_recent, notebook,
--            branch, published, reaper, run_key_step, run_key_recent
-- 1 trigger: ml_experiments_set_updated_at
-- RLS: SELECT workspace-scoped on all 5; writes denied (mutations via RPCs)
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
