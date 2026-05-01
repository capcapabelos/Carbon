-- ═══════════════════════════════════════════════════════════════════
-- 20260607_ml_model_registry.sql
--
-- ML infrastructure — Model Registry: a versioned catalog of trained
-- models with stage promotion (None → Staging → Production → Archived),
-- alias resolution (`@production`, `@staging`, `@champion`) and an
-- append-only audit trail of stage transitions.
--
-- Modelled after MLflow Model Registry + Vertex AI Model Registry.
-- The serving layer reads from `ml_model_aliases` by alias name so
-- promotion is a config swap, not a redeploy.
--
-- Tables in this file:
--   ml_registered_models       — model namespace (one row per model name)
--   ml_model_versions          — versioned model artifacts
--   ml_model_aliases           — alias → version pointer (e.g. @production)
--   ml_model_stage_transitions — audit log of stage changes
--
-- Prerequisites:
--   - 20260418_workspaces.sql (workspaces, user_workspace_ids,
--     set_updated_at)
--   - 20260606_ml_runs_and_tracking.sql (ml_training_runs)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:    DROP TABLE ml_model_stage_transitions, ml_model_aliases,
--                         ml_model_versions, ml_registered_models CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_registered_models — model namespace
-- ──────────────────────────────────────────────────────────────────
-- One row per logical model (e.g. "churn-classifier"). Versions roll
-- under this row. name is unique per workspace so alias resolution
-- ("workspace X's @production churn-classifier") is unambiguous.
--
CREATE TABLE IF NOT EXISTS public.ml_registered_models (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name          text        NOT NULL,
  description   text,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mlrm_workspace_name
  ON public.ml_registered_models(workspace_id, name);

CREATE INDEX IF NOT EXISTS idx_mlrm_workspace
  ON public.ml_registered_models(workspace_id);

DROP TRIGGER IF EXISTS ml_registered_models_set_updated_at ON public.ml_registered_models;
CREATE TRIGGER ml_registered_models_set_updated_at
  BEFORE UPDATE ON public.ml_registered_models
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_registered_models ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_registered_models_select ON public.ml_registered_models;
CREATE POLICY ml_registered_models_select
  ON public.ml_registered_models FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_registered_models_insert ON public.ml_registered_models;
CREATE POLICY ml_registered_models_insert
  ON public.ml_registered_models FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_registered_models_update ON public.ml_registered_models;
CREATE POLICY ml_registered_models_update
  ON public.ml_registered_models FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_registered_models_delete ON public.ml_registered_models;
CREATE POLICY ml_registered_models_delete
  ON public.ml_registered_models FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_model_versions — versioned model artifacts
-- ──────────────────────────────────────────────────────────────────
-- Each version is an immutable artifact pointer + frozen metrics +
-- input/output signature + a mutable stage. Application assigns
-- monotonically increasing version per model_id; UNIQUE constraint
-- catches races.
--
-- stage transitions are governance events: they update this row
-- AND insert into ml_model_stage_transitions (audit trail below).
--
CREATE TABLE IF NOT EXISTS public.ml_model_versions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id        uuid        NOT NULL REFERENCES public.ml_registered_models(id) ON DELETE CASCADE,

  version         integer     NOT NULL,
  run_id          uuid        REFERENCES public.ml_training_runs(id) ON DELETE SET NULL,

  -- Immutable artifact reference
  artifact_uri    text        NOT NULL,                 -- object storage URI for model bytes
  artifact_hash   text,                                 -- sha256 for integrity
  size_bytes      bigint,

  -- Frozen at registration time
  signature       jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- { inputs: [...], outputs: [...] }
  metrics         jsonb       NOT NULL DEFAULT '{}'::jsonb,  -- { accuracy, f1, rmse, ... }

  -- Mutable governance
  stage           text        NOT NULL DEFAULT 'none'
                  CHECK (stage IN ('none','staging','production','archived')),
  description     text,

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mlmv_model_version
  ON public.ml_model_versions(model_id, version);

CREATE INDEX IF NOT EXISTS idx_mlmv_model_recent
  ON public.ml_model_versions(model_id, version DESC);

CREATE INDEX IF NOT EXISTS idx_mlmv_model_stage
  ON public.ml_model_versions(model_id, stage);

CREATE INDEX IF NOT EXISTS idx_mlmv_run
  ON public.ml_model_versions(run_id) WHERE run_id IS NOT NULL;

DROP TRIGGER IF EXISTS ml_model_versions_set_updated_at ON public.ml_model_versions;
CREATE TRIGGER ml_model_versions_set_updated_at
  BEFORE UPDATE ON public.ml_model_versions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_model_versions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_model_versions_select ON public.ml_model_versions;
CREATE POLICY ml_model_versions_select
  ON public.ml_model_versions FOR SELECT
  USING (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_model_versions_insert ON public.ml_model_versions;
CREATE POLICY ml_model_versions_insert
  ON public.ml_model_versions FOR INSERT
  WITH CHECK (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_model_versions_update ON public.ml_model_versions;
CREATE POLICY ml_model_versions_update
  ON public.ml_model_versions FOR UPDATE
  USING (model_id IN (SELECT id FROM public.ml_registered_models))
  WITH CHECK (model_id IN (SELECT id FROM public.ml_registered_models));

-- No DELETE: versions stay around as audit; use stage='archived' instead.


-- ──────────────────────────────────────────────────────────────────
-- 3. ml_model_aliases — alias → version pointer
-- ──────────────────────────────────────────────────────────────────
-- A serving address. The serving layer resolves `@production` (alias)
-- → version_id at request time. Promotion is INSERT or UPDATE here,
-- not a model redeploy. UNIQUE (model_id, alias) ensures one alias
-- only points to one version.
--
CREATE TABLE IF NOT EXISTS public.ml_model_aliases (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id    uuid        NOT NULL REFERENCES public.ml_registered_models(id) ON DELETE CASCADE,

  alias       text        NOT NULL,                                    -- '@production', '@staging', '@champion', ...
  version_id  uuid        NOT NULL REFERENCES public.ml_model_versions(id) ON DELETE RESTRICT,

  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mlma_model_alias
  ON public.ml_model_aliases(model_id, alias);

CREATE INDEX IF NOT EXISTS idx_mlma_version
  ON public.ml_model_aliases(version_id);

DROP TRIGGER IF EXISTS ml_model_aliases_set_updated_at ON public.ml_model_aliases;
CREATE TRIGGER ml_model_aliases_set_updated_at
  BEFORE UPDATE ON public.ml_model_aliases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_model_aliases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_model_aliases_select ON public.ml_model_aliases;
CREATE POLICY ml_model_aliases_select
  ON public.ml_model_aliases FOR SELECT
  USING (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_model_aliases_insert ON public.ml_model_aliases;
CREATE POLICY ml_model_aliases_insert
  ON public.ml_model_aliases FOR INSERT
  WITH CHECK (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_model_aliases_update ON public.ml_model_aliases;
CREATE POLICY ml_model_aliases_update
  ON public.ml_model_aliases FOR UPDATE
  USING (model_id IN (SELECT id FROM public.ml_registered_models))
  WITH CHECK (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_model_aliases_delete ON public.ml_model_aliases;
CREATE POLICY ml_model_aliases_delete
  ON public.ml_model_aliases FOR DELETE
  USING (model_id IN (SELECT id FROM public.ml_registered_models));


-- ──────────────────────────────────────────────────────────────────
-- 4. ml_model_stage_transitions — audit trail of stage changes
-- ──────────────────────────────────────────────────────────────────
-- Append-only. Every stage change on ml_model_versions inserts here
-- so the registry can answer "who promoted this to production, when,
-- with what comment, from what previous stage".
--
CREATE TABLE IF NOT EXISTS public.ml_model_stage_transitions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id      uuid        NOT NULL REFERENCES public.ml_model_versions(id) ON DELETE CASCADE,

  from_stage      text        NOT NULL
                  CHECK (from_stage IN ('none','staging','production','archived')),
  to_stage        text        NOT NULL
                  CHECK (to_stage   IN ('none','staging','production','archived')),
  comment         text,

  performed_by    text,                                  -- Clerk user_id
  performed_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mlmst_version_recent
  ON public.ml_model_stage_transitions(version_id, performed_at DESC);

ALTER TABLE public.ml_model_stage_transitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_model_stage_transitions_select ON public.ml_model_stage_transitions;
CREATE POLICY ml_model_stage_transitions_select
  ON public.ml_model_stage_transitions FOR SELECT
  USING (
    version_id IN (
      SELECT v.id FROM public.ml_model_versions v
    )
  );

DROP POLICY IF EXISTS ml_model_stage_transitions_insert ON public.ml_model_stage_transitions;
CREATE POLICY ml_model_stage_transitions_insert
  ON public.ml_model_stage_transitions FOR INSERT
  WITH CHECK (
    version_id IN (
      SELECT v.id FROM public.ml_model_versions v
    )
  );

-- No UPDATE / DELETE: append-only audit log.


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 4 tables created in this migration:
--   ml_registered_models, ml_model_versions, ml_model_aliases,
--   ml_model_stage_transitions
-- Workspace scoping flows: workspaces → ml_registered_models →
-- ml_model_versions → ml_model_aliases / ml_model_stage_transitions.
-- Versions never DELETE (use stage='archived'); transitions never UPDATE.
-- The serving layer resolves models by alias, decoupling promotion
-- from deployment.
-- Idempotency: every statement uses IF [NOT] EXISTS — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
