-- ═══════════════════════════════════════════════════════════════════
-- 20261104_ml_model_configurations.sql
--
-- Versioned ML model configurations. Foundry-parity: editing a model's
-- training config in the wizard creates a new immutable version row
-- here. Training runs reference a specific config version, so the
-- "CONFIGURATION VERSION" column in the runs table is meaningful and
-- reproducible.
--
-- Flow:
--   1. Wizard → Save changes  → POST a new ml_model_configurations row
--                               with monotonic version per model.
--   2. Overview blue button   → POST a new ml_training_runs row that
--                               points at the latest configuration via
--                               configuration_id.
--
-- ml_training_runs already has a `config jsonb` snapshot and a
-- `config_version integer` (used today for the contract schema number,
-- 1 = legacy, 2 = node trainer). We add a NEW column
-- `configuration_id uuid` that references THIS table — the contract
-- version stays where it is.
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_model_configurations — versioned configuration per model
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ml_model_configurations (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  model_id        uuid        NOT NULL REFERENCES public.ml_registered_models(id) ON DELETE CASCADE,

  version         integer     NOT NULL,
  name            text        NOT NULL,
  description     text,

  -- Frozen TrainV2Config blob — the same shape the wizard ships to the
  -- runs endpoint today. Denormalised `purpose` so the overview can
  -- filter/group without parsing the blob.
  config          jsonb       NOT NULL,
  purpose         text        NOT NULL
                  CHECK (purpose IN ('forecast','regression','classification')),

  -- Contract version (CONFIG_VERSION constant in train_v2.py — today
  -- 2). Lets us migrate forward without rewriting historic rows.
  config_schema_version integer NOT NULL DEFAULT 2,

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Monotonic version per model. Concurrent inserts race on this index;
-- the API path retries on 23505 (unique_violation) so the next caller
-- bumps the version cleanly.
CREATE UNIQUE INDEX IF NOT EXISTS idx_mlmc_model_version
  ON public.ml_model_configurations(model_id, version);

CREATE INDEX IF NOT EXISTS idx_mlmc_model_recent
  ON public.ml_model_configurations(model_id, version DESC);

CREATE INDEX IF NOT EXISTS idx_mlmc_workspace
  ON public.ml_model_configurations(workspace_id);

ALTER TABLE public.ml_model_configurations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_model_configurations_select ON public.ml_model_configurations;
CREATE POLICY ml_model_configurations_select
  ON public.ml_model_configurations FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_model_configurations_insert ON public.ml_model_configurations;
CREATE POLICY ml_model_configurations_insert
  ON public.ml_model_configurations FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- Configurations are immutable once written; no UPDATE/DELETE policies.
-- "Edit" means inserting a new version. Workspace deletion cascades.


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_training_runs.configuration_id — link runs to a config version
-- ──────────────────────────────────────────────────────────────────
-- The blue button POSTs a run referencing the latest configuration.
-- `config_version integer` (existing) still carries the CONTRACT
-- schema number (1 = legacy 12-algo, 2 = node trainer) — this new
-- column carries the per-model monotonic version.
--
-- Nullable for backwards compatibility with runs submitted before
-- this migration. ON DELETE SET NULL so dropping an old configuration
-- row never wipes its run history.

ALTER TABLE public.ml_training_runs
  ADD COLUMN IF NOT EXISTS configuration_id uuid
    REFERENCES public.ml_model_configurations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_mltr_configuration
  ON public.ml_training_runs(configuration_id)
  WHERE configuration_id IS NOT NULL;
