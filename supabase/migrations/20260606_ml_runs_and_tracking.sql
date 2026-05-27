-- ═══════════════════════════════════════════════════════════════════
-- 20260606_ml_runs_and_tracking.sql
--
-- ML infrastructure — Foundation: dataset snapshots, training runs,
-- experiment tracking (params, metrics time-series, tags, artifacts).
--
-- Modelled after MLflow Tracking + Vertex AI Experiments. Every run
-- pins an immutable dataset_snapshot + a config blob so any past
-- training is reproducible from this audit trail alone.
--
-- Tables in this file:
--   ml_dataset_snapshots   — immutable point-in-time dataset versions
--   ml_training_runs       — one row per training execution (mutable status)
--   ml_run_params          — input params (text key/value, write-once)
--   ml_run_metrics         — numeric metrics time-series (append-only)
--   ml_run_tags            — mutable free-form tags
--   ml_run_artifacts       — non-model artifacts (logs, plots, eval reports)
--
-- Model registry (registered_models, model_versions, aliases, stage
-- transitions) lives in 20260607_ml_model_registry.sql.
--
-- Prerequisites:
--   - public.workspaces, user_workspace_ids() (20260418_workspaces.sql)
--   - public.datasets (existing)
--   - set_updated_at() trigger function (20260418_workspaces.sql)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:    DROP TABLE ml_run_artifacts, ml_run_tags, ml_run_metrics,
--                         ml_run_params, ml_training_runs,
--                         ml_dataset_snapshots CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_dataset_snapshots — immutable point-in-time dataset versions
-- ──────────────────────────────────────────────────────────────────
-- A snapshot freezes a dataset at a moment so a training run is
-- reproducible. Rows are dumped to object storage (storage_uri) and
-- the schema is captured by hash + jsonb. Snapshots are NEVER updated;
-- promotions or new versions create new rows.
--
CREATE TABLE IF NOT EXISTS public.ml_dataset_snapshots (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  dataset_id      uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE RESTRICT,

  -- Version: integer auto-assigned per dataset_id by the application
  version         integer     NOT NULL,

  -- Snapshot manifest
  row_count       integer     NOT NULL DEFAULT 0,
  schema_hash     text        NOT NULL,           -- sha256 of normalized column list
  columns         jsonb       NOT NULL DEFAULT '[]'::jsonb,  -- [{name, type, nullable}]
  storage_uri     text        NOT NULL,           -- where the snapshot rows live (parquet/jsonl URI)
  storage_format  text        NOT NULL DEFAULT 'parquet'
                  CHECK (storage_format IN ('parquet', 'jsonl', 'csv')),

  size_bytes      bigint,

  created_by      text,                           -- Clerk user_id
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Each (dataset_id, version) tuple is unique; application increments per dataset.
CREATE UNIQUE INDEX IF NOT EXISTS idx_mlds_dataset_version
  ON public.ml_dataset_snapshots(dataset_id, version);

CREATE INDEX IF NOT EXISTS idx_mlds_workspace
  ON public.ml_dataset_snapshots(workspace_id);

CREATE INDEX IF NOT EXISTS idx_mlds_dataset_recent
  ON public.ml_dataset_snapshots(dataset_id, created_at DESC);

ALTER TABLE public.ml_dataset_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_dataset_snapshots_select ON public.ml_dataset_snapshots;
CREATE POLICY ml_dataset_snapshots_select
  ON public.ml_dataset_snapshots FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_dataset_snapshots_insert ON public.ml_dataset_snapshots;
CREATE POLICY ml_dataset_snapshots_insert
  ON public.ml_dataset_snapshots FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- No UPDATE / DELETE: snapshots are immutable by design.


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_training_runs — one row per training execution
-- ──────────────────────────────────────────────────────────────────
-- State machine: pending → running → (succeeded | failed | cancelled).
-- Append metadata (params, metrics, tags, artifacts) flows into the
-- four child tables below.
--
-- idempotency_key prevents BullMQ retries from creating duplicate runs
-- for the same logical submission. bullmq_job_id is the cross-system
-- handle for live status / cancellation.
--
CREATE TABLE IF NOT EXISTS public.ml_training_runs (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id          uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Identity
  name                  text        NOT NULL,
  description           text,

  -- Inputs (immutable references, captured at submission)
  dataset_snapshot_id   uuid        NOT NULL REFERENCES public.ml_dataset_snapshots(id) ON DELETE RESTRICT,
  config                jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- config = { algorithm, ml_task, target_column, hyperparams, ... }

  -- Lifecycle
  status                text        NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','running','succeeded','failed','cancelled')),
  error                 text,
  error_code            text,

  -- Cross-system handles
  bullmq_job_id         text,
  idempotency_key       text,

  -- Timing (denormalized for cheap reporting)
  started_at            timestamptz,
  finished_at           timestamptz,
  duration_ms           integer,

  -- Provenance
  initiated_by          text,                              -- Clerk user_id who submitted
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mltr_workspace_recent
  ON public.ml_training_runs(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mltr_status
  ON public.ml_training_runs(workspace_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mltr_dataset_snapshot
  ON public.ml_training_runs(dataset_snapshot_id);

CREATE INDEX IF NOT EXISTS idx_mltr_bullmq_job
  ON public.ml_training_runs(bullmq_job_id) WHERE bullmq_job_id IS NOT NULL;

-- Idempotency: same workspace + same logical submission key cannot create two runs
CREATE UNIQUE INDEX IF NOT EXISTS idx_mltr_idempotency
  ON public.ml_training_runs(workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

DROP TRIGGER IF EXISTS ml_training_runs_set_updated_at ON public.ml_training_runs;
CREATE TRIGGER ml_training_runs_set_updated_at
  BEFORE UPDATE ON public.ml_training_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_training_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_training_runs_select ON public.ml_training_runs;
CREATE POLICY ml_training_runs_select
  ON public.ml_training_runs FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_training_runs_insert ON public.ml_training_runs;
CREATE POLICY ml_training_runs_insert
  ON public.ml_training_runs FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_training_runs_update ON public.ml_training_runs;
CREATE POLICY ml_training_runs_update
  ON public.ml_training_runs FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- No DELETE policy: runs are append-only audit; cancellation is a status change.


-- ──────────────────────────────────────────────────────────────────
-- 3. ml_run_params — input params (text key/value)
-- ──────────────────────────────────────────────────────────────────
-- MLflow-compatible: text values only. Numeric values stored as text
-- and parsed by the SDK. Composite PK on (run_id, key); write-once
-- in practice (no UPDATE policy).
--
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
-- 4. ml_run_metrics — numeric metrics time-series (append-only)
-- ──────────────────────────────────────────────────────────────────
-- MLflow-compatible: numeric only. step is an ordinal (epoch/iter);
-- timestamp_ms is the wall-clock ms when the metric was logged. Composite
-- PK on (run_id, key, step) prevents accidental duplicates per step.
--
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
-- 5. ml_run_tags — mutable free-form tags
-- ──────────────────────────────────────────────────────────────────
-- MLflow-compatible: text only, mutable (allow re-tagging).
--
CREATE TABLE IF NOT EXISTS public.ml_run_tags (
  run_id      uuid        NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,
  key         text        NOT NULL,
  value       text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, key)
);

DROP TRIGGER IF EXISTS ml_run_tags_set_updated_at ON public.ml_run_tags;
CREATE TRIGGER ml_run_tags_set_updated_at
  BEFORE UPDATE ON public.ml_run_tags
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_run_tags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_run_tags_select ON public.ml_run_tags;
CREATE POLICY ml_run_tags_select
  ON public.ml_run_tags FOR SELECT
  USING (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_tags_insert ON public.ml_run_tags;
CREATE POLICY ml_run_tags_insert
  ON public.ml_run_tags FOR INSERT
  WITH CHECK (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_tags_update ON public.ml_run_tags;
CREATE POLICY ml_run_tags_update
  ON public.ml_run_tags FOR UPDATE
  USING (run_id IN (SELECT id FROM public.ml_training_runs))
  WITH CHECK (run_id IN (SELECT id FROM public.ml_training_runs));

DROP POLICY IF EXISTS ml_run_tags_delete ON public.ml_run_tags;
CREATE POLICY ml_run_tags_delete
  ON public.ml_run_tags FOR DELETE
  USING (run_id IN (SELECT id FROM public.ml_training_runs));


-- ──────────────────────────────────────────────────────────────────
-- 6. ml_run_artifacts — non-model artifacts (logs, plots, eval reports)
-- ──────────────────────────────────────────────────────────────────
-- Append-only pointers to object storage. The bytes live elsewhere
-- (Supabase Storage / S3); this table is the index. Model binaries live
-- in ml_model_versions.artifact_uri (a different table) — these are
-- supporting artifacts: training logs, eval plots, confusion matrices.
--
CREATE TABLE IF NOT EXISTS public.ml_run_artifacts (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        uuid        NOT NULL REFERENCES public.ml_training_runs(id) ON DELETE CASCADE,

  name          text        NOT NULL,             -- display name (e.g. "training.log")
  uri           text        NOT NULL,             -- full URI to object storage
  hash          text,                             -- sha256 of bytes (optional, for integrity)
  size_bytes    bigint,
  content_type  text,                             -- MIME type
  artifact_kind text        NOT NULL DEFAULT 'other'
                CHECK (artifact_kind IN ('log','plot','metric','metrics','report','eval','other',
                       'model','leaderboard','shap','feature_importance','predictions')),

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

-- No UPDATE / DELETE: append-only.


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 6 tables created in this migration:
--   ml_dataset_snapshots, ml_training_runs, ml_run_params,
--   ml_run_metrics, ml_run_tags, ml_run_artifacts
-- All scoped to workspace via ml_training_runs.workspace_id.
-- Snapshots, params, metrics, artifacts are append-only;
-- training_runs and tags are mutable.
-- Idempotency: every statement uses IF [NOT] EXISTS — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
