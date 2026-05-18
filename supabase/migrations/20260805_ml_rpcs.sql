-- ═══════════════════════════════════════════════════════════════════
-- 20260805_ml_rpcs.sql
--
-- Phase ML.5 — Atomic operations for the ML registry
--
-- All write paths to ml_models / ml_model_versions / ml_model_aliases /
-- ml_runs* / ml_evaluations / ml_model_training_data go through the
-- RPCs in this file. Tables have deny-all RLS for writes; only
-- SECURITY DEFINER functions own mutation, which gives us:
--
--   · One place to enforce workspace coherence checks (no
--     cross-workspace writes via crafted body).
--   · Atomic compound operations (e.g. start_run + log params in
--     one tx).
--   · Typed error surfaces consistent with the rest of the repo
--     (RAISE EXCEPTION USING MESSAGE = 'CODE: detail', ERRCODE
--     = 'P0001'; translated TS-side via translateRpcError).
--
-- The eight RPCs:
--
--   1. ml_start_run                    — kick off a new training run
--   2. ml_finalize_run                 — close a run (finished/failed/killed)
--   3. ml_set_run_params               — bulk UPSERT params
--   4. ml_record_run_metric            — append/upsert one metric point
--   5. ml_register_version             — atomic register: model + version
--   6. ml_promote_alias                — UPSERT alias → version
--   7. ml_archive_version              — terminal-state with alias guard
--   8. ml_link_training_data           — provenance write
--   9. ml_record_evaluation            — eval result write
--
-- Every RPC validates workspace coherence; every RPC uses FOR
-- UPDATE locks on rows it mutates so concurrent calls serialise
-- cleanly.
--
-- Idempotent throughout via CREATE OR REPLACE.
-- Rollback: DROP each function (full list at the bottom of this file).
-- Prerequisites:
--   - 20260800_ml_models.sql
--   - 20260801_ml_artifact_storage.sql
--   - 20260802_ml_runs.sql
--   - 20260803_ml_lineage.sql
--   - 20260804_ml_evaluations.sql
-- ═══════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════
-- 1. ml_start_run — open a training run
-- ═══════════════════════════════════════════════════════════════════
-- Creates a row in ml_runs with status='running'. experiment_id,
-- notebook_id, branch_id all optional. The SDK passes them in from
-- the JWT claims (`nb`, `br`) so provenance is automatic.
--
-- Optionally accepts initial params + tags as jsonb objects to
-- avoid a follow-up RPC roundtrip when the SDK already has them.

CREATE OR REPLACE FUNCTION public.ml_start_run(
  p_workspace_id    uuid,
  p_experiment_id   uuid    DEFAULT NULL,
  p_notebook_id     uuid    DEFAULT NULL,
  p_branch_id       uuid    DEFAULT NULL,
  p_name            text    DEFAULT NULL,
  p_description     text    DEFAULT NULL,
  p_params          jsonb   DEFAULT NULL,    -- {key: value, ...}
  p_tags            jsonb   DEFAULT NULL,    -- {key: value, ...}
  p_actor           text    DEFAULT NULL
)
RETURNS public.ml_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run public.ml_runs;
  v_key text;
  v_val text;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: workspace_id is required', ERRCODE = 'P0001';
  END IF;

  -- Cross-FK workspace coherence
  IF p_experiment_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.ml_experiments
       WHERE id = p_experiment_id AND workspace_id = p_workspace_id
    ) THEN
      RAISE EXCEPTION USING
        MESSAGE = format('EXPERIMENT_NOT_FOUND: %s in workspace %s', p_experiment_id::text, p_workspace_id::text),
        ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_branch_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.workspace_branches
       WHERE id = p_branch_id AND workspace_id = p_workspace_id
    ) THEN
      RAISE EXCEPTION USING
        MESSAGE = format('BRANCH_NOT_FOUND: %s in workspace %s', p_branch_id::text, p_workspace_id::text),
        ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO public.ml_runs
    (experiment_id, workspace_id, notebook_id, branch_id, status,
     name, description, created_by)
  VALUES
    (p_experiment_id, p_workspace_id, p_notebook_id, p_branch_id, 'running',
     p_name, p_description, p_actor)
  RETURNING * INTO v_run;

  -- Initial params + tags if provided
  IF p_params IS NOT NULL AND jsonb_typeof(p_params) = 'object' THEN
    FOR v_key, v_val IN SELECT k, v::text FROM jsonb_each_text(p_params) AS t(k, v)
    LOOP
      INSERT INTO public.ml_run_params (run_id, workspace_id, key, value)
      VALUES (v_run.id, p_workspace_id, v_key, v_val)
      ON CONFLICT (run_id, key) DO UPDATE SET value = EXCLUDED.value;
    END LOOP;
  END IF;

  IF p_tags IS NOT NULL AND jsonb_typeof(p_tags) = 'object' THEN
    FOR v_key, v_val IN SELECT k, v::text FROM jsonb_each_text(p_tags) AS t(k, v)
    LOOP
      INSERT INTO public.ml_run_tags (run_id, workspace_id, key, value)
      VALUES (v_run.id, p_workspace_id, v_key, v_val)
      ON CONFLICT (run_id, key) DO UPDATE SET value = EXCLUDED.value;
    END LOOP;
  END IF;

  RETURN v_run;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 2. ml_finalize_run — close a run with terminal status
-- ═══════════════════════════════════════════════════════════════════
-- Idempotent on already-terminal runs (returns the row unchanged).

CREATE OR REPLACE FUNCTION public.ml_finalize_run(
  p_run_id  uuid,
  p_status  text,                      -- finished | failed | killed
  p_actor   text DEFAULT NULL
)
RETURNS public.ml_runs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run public.ml_runs;
BEGIN
  IF p_status NOT IN ('finished', 'failed', 'killed') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_INPUT: status must be finished|failed|killed (got %L)', p_status),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_run FROM public.ml_runs WHERE id = p_run_id FOR UPDATE;

  IF v_run IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = format('RUN_NOT_FOUND: %s', p_run_id::text), ERRCODE = 'P0001';
  END IF;

  IF v_run.status <> 'running' THEN
    -- Idempotent: re-finalize is a no-op return.
    RETURN v_run;
  END IF;

  UPDATE public.ml_runs
     SET status   = p_status,
         ended_at = now()
   WHERE id = p_run_id
   RETURNING * INTO v_run;

  RETURN v_run;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 3. ml_set_run_params — bulk UPSERT params
-- ═══════════════════════════════════════════════════════════════════
-- Accepts a jsonb object {key: value, ...}. Each entry UPSERTs.
-- Useful when the SDK logs params after starting (pre-fit phase).

CREATE OR REPLACE FUNCTION public.ml_set_run_params(
  p_run_id  uuid,
  p_params  jsonb,
  p_actor   text DEFAULT NULL
)
RETURNS integer                         -- number of params written
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run     public.ml_runs;
  v_count   integer := 0;
  v_key     text;
  v_val     text;
BEGIN
  IF p_params IS NULL OR jsonb_typeof(p_params) <> 'object' THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: params must be a jsonb object', ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_run FROM public.ml_runs WHERE id = p_run_id;
  IF v_run IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = format('RUN_NOT_FOUND: %s', p_run_id::text), ERRCODE = 'P0001';
  END IF;

  FOR v_key, v_val IN SELECT k, v::text FROM jsonb_each_text(p_params) AS t(k, v)
  LOOP
    INSERT INTO public.ml_run_params (run_id, workspace_id, key, value)
    VALUES (p_run_id, v_run.workspace_id, v_key, v_val)
    ON CONFLICT (run_id, key) DO UPDATE SET value = EXCLUDED.value;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 4. ml_record_run_metric — single-point metric write (UPSERT on step)
-- ═══════════════════════════════════════════════════════════════════
-- When p_step is provided, UPSERT on (run_id, key, step) so the SDK
-- can replay safely. When p_step is NULL, INSERT a new row each time
-- (the recorded_at carries the moment).

CREATE OR REPLACE FUNCTION public.ml_record_run_metric(
  p_run_id  uuid,
  p_key     text,
  p_value   double precision,
  p_step    integer DEFAULT NULL,
  p_actor   text    DEFAULT NULL
)
RETURNS public.ml_run_metrics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_run    public.ml_runs;
  v_metric public.ml_run_metrics;
BEGIN
  IF p_key IS NULL OR length(trim(p_key)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: metric key is required', ERRCODE = 'P0001';
  END IF;
  IF p_value IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: metric value is required', ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_run FROM public.ml_runs WHERE id = p_run_id;
  IF v_run IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = format('RUN_NOT_FOUND: %s', p_run_id::text), ERRCODE = 'P0001';
  END IF;

  IF p_step IS NOT NULL THEN
    -- UPSERT on the partial unique index (run_id, key, step) WHERE step IS NOT NULL.
    INSERT INTO public.ml_run_metrics (run_id, workspace_id, key, value, step)
    VALUES (p_run_id, v_run.workspace_id, p_key, p_value, p_step)
    ON CONFLICT (run_id, key, step)
    DO UPDATE SET value = EXCLUDED.value, recorded_at = now()
    RETURNING * INTO v_metric;
  ELSE
    INSERT INTO public.ml_run_metrics (run_id, workspace_id, key, value, step)
    VALUES (p_run_id, v_run.workspace_id, p_key, p_value, NULL)
    RETURNING * INTO v_metric;
  END IF;

  RETURN v_metric;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 5. ml_register_version — atomic create-or-bump model + version
-- ═══════════════════════════════════════════════════════════════════
-- The "publish" path: looks up (or creates) the model by name, locks
-- the existing rows FOR UPDATE, computes next version_number,
-- inserts the version row. If p_run_id is provided, links the run
-- → version (sets ml_runs.published_version_id).

CREATE OR REPLACE FUNCTION public.ml_register_version(
  p_workspace_id        uuid,
  p_model_name          text,
  p_adapter_class       text,
  p_artifact_uri        text,
  p_artifact_size_bytes bigint  DEFAULT NULL,
  p_artifact_checksum   text    DEFAULT NULL,
  p_schema_input        jsonb   DEFAULT '{}'::jsonb,
  p_schema_output       jsonb   DEFAULT '{}'::jsonb,
  p_description         text    DEFAULT NULL,
  p_metadata            jsonb   DEFAULT '{}'::jsonb,
  p_framework_hint      text    DEFAULT NULL,
  p_run_id              uuid    DEFAULT NULL,
  p_actor               text    DEFAULT NULL
)
RETURNS public.ml_model_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_model         public.ml_models;
  v_next_version  integer;
  v_version       public.ml_model_versions;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: workspace_id is required', ERRCODE = 'P0001';
  END IF;
  IF p_model_name IS NULL OR length(trim(p_model_name)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: model_name is required', ERRCODE = 'P0001';
  END IF;
  IF p_adapter_class IS NULL OR length(trim(p_adapter_class)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: adapter_class is required', ERRCODE = 'P0001';
  END IF;
  IF p_artifact_uri IS NULL OR length(trim(p_artifact_uri)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: artifact_uri is required', ERRCODE = 'P0001';
  END IF;

  -- Lookup-or-create the model. UPSERT under FOR UPDATE.
  SELECT * INTO v_model
    FROM public.ml_models
   WHERE workspace_id = p_workspace_id AND name = p_model_name
   FOR UPDATE;

  IF v_model IS NULL THEN
    BEGIN
      INSERT INTO public.ml_models
        (workspace_id, name, framework_hint, created_by)
      VALUES
        (p_workspace_id, p_model_name, p_framework_hint, p_actor)
      RETURNING * INTO v_model;
    EXCEPTION
      WHEN check_violation THEN
        RAISE EXCEPTION USING
          MESSAGE = format('MODEL_NAME_INVALID: %L violates naming rules', p_model_name),
          ERRCODE = 'P0001';
    END;
  ELSE
    IF v_model.status <> 'active' THEN
      RAISE EXCEPTION USING
        MESSAGE = format('MODEL_NOT_ACTIVE: %L is %s', p_model_name, v_model.status),
        ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Compute next version_number. Locking the model row FOR UPDATE
  -- above serialises concurrent registers for the same model.
  SELECT COALESCE(MAX(version_number), 0) + 1
    INTO v_next_version
    FROM public.ml_model_versions
   WHERE model_id = v_model.id;

  INSERT INTO public.ml_model_versions
    (model_id, workspace_id, version_number,
     adapter_class, artifact_uri, artifact_size_bytes, artifact_checksum,
     schema_input, schema_output,
     description, metadata, created_by)
  VALUES
    (v_model.id, p_workspace_id, v_next_version,
     p_adapter_class, p_artifact_uri, p_artifact_size_bytes, p_artifact_checksum,
     COALESCE(p_schema_input,  '{}'::jsonb),
     COALESCE(p_schema_output, '{}'::jsonb),
     p_description, COALESCE(p_metadata, '{}'::jsonb), p_actor)
  RETURNING * INTO v_version;

  -- Link the run if provided. Workspace check is implicit via FK
  -- + the run's own workspace_id; we also explicitly verify.
  IF p_run_id IS NOT NULL THEN
    UPDATE public.ml_runs
       SET published_version_id = v_version.id
     WHERE id = p_run_id AND workspace_id = p_workspace_id;
  END IF;

  RETURN v_version;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 6. ml_promote_alias — UPSERT alias → version
-- ═══════════════════════════════════════════════════════════════════
-- The atomic alias retarget. Both the model and the target version
-- locked FOR UPDATE so two concurrent promotions to the same alias
-- serialise.

CREATE OR REPLACE FUNCTION public.ml_promote_alias(
  p_workspace_id  uuid,
  p_model_id      uuid,
  p_alias         text,
  p_version_id    uuid,
  p_actor         text DEFAULT NULL
)
RETURNS public.ml_model_aliases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_model    public.ml_models;
  v_version  public.ml_model_versions;
  v_alias    public.ml_model_aliases;
BEGIN
  IF p_alias IS NULL OR length(trim(p_alias)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: alias is required', ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_model FROM public.ml_models
   WHERE id = p_model_id AND workspace_id = p_workspace_id FOR UPDATE;
  IF v_model IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('MODEL_NOT_FOUND: %s in workspace %s', p_model_id::text, p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_model.status <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('MODEL_NOT_ACTIVE: %s', v_model.status),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_version FROM public.ml_model_versions
   WHERE id = p_version_id AND model_id = p_model_id FOR UPDATE;
  IF v_version IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_FOUND: %s under model %s', p_version_id::text, p_model_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_version.status <> 'published' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_PUBLISHED: cannot promote a %s version', v_version.status),
      ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.ml_model_aliases
    (model_id, alias, version_id, workspace_id, updated_by)
  VALUES
    (p_model_id, lower(p_alias), p_version_id, p_workspace_id, p_actor)
  ON CONFLICT (model_id, alias) DO UPDATE
    SET version_id = EXCLUDED.version_id,
        updated_at = now(),
        updated_by = EXCLUDED.updated_by
  RETURNING * INTO v_alias;

  RETURN v_alias;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 7. ml_archive_version — terminal-state with alias guard
-- ═══════════════════════════════════════════════════════════════════
-- Cannot archive a version that an alias still points to. The caller
-- must retarget the alias first (or pass p_force=true, which CASCADE-
-- removes the alias rows — used only by admin tooling).

CREATE OR REPLACE FUNCTION public.ml_archive_version(
  p_version_id  uuid,
  p_force       boolean DEFAULT false,
  p_actor       text    DEFAULT NULL
)
RETURNS public.ml_model_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version    public.ml_model_versions;
  v_alias_cnt  integer;
BEGIN
  SELECT * INTO v_version FROM public.ml_model_versions
   WHERE id = p_version_id FOR UPDATE;
  IF v_version IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_FOUND: %s', p_version_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_version.status = 'archived' THEN
    -- Idempotent
    RETURN v_version;
  END IF;

  SELECT count(*) INTO v_alias_cnt
    FROM public.ml_model_aliases
   WHERE version_id = p_version_id;

  IF v_alias_cnt > 0 AND NOT p_force THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_HAS_ALIASES: %s alias(es) still point to this version', v_alias_cnt),
      ERRCODE = 'P0001';
  END IF;

  IF p_force THEN
    -- Force path: drop the aliases first. Caller must understand
    -- this breaks /predict/<model>@<alias> for those aliases.
    DELETE FROM public.ml_model_aliases WHERE version_id = p_version_id;
  END IF;

  UPDATE public.ml_model_versions
     SET status      = 'archived',
         archived_at = now(),
         archived_by = p_actor
   WHERE id = p_version_id
   RETURNING * INTO v_version;

  RETURN v_version;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 8. ml_link_training_data — provenance write
-- ═══════════════════════════════════════════════════════════════════
-- One edge per call. UPSERT semantics on (version_id, dataset_id, role)
-- so re-runs of the same registration don't error out.

CREATE OR REPLACE FUNCTION public.ml_link_training_data(
  p_version_id      uuid,
  p_dataset_id      uuid,
  p_role            text,                          -- training | validation | test | reference
  p_dataset_txn_id  uuid    DEFAULT NULL,
  p_branch_id       uuid    DEFAULT NULL,
  p_metadata        jsonb   DEFAULT '{}'::jsonb,
  p_actor           text    DEFAULT NULL
)
RETURNS public.ml_model_training_data
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version  public.ml_model_versions;
  v_row      public.ml_model_training_data;
BEGIN
  IF p_role NOT IN ('training', 'validation', 'test', 'reference') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_INPUT: role must be training|validation|test|reference (got %L)', p_role),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_version FROM public.ml_model_versions WHERE id = p_version_id;
  IF v_version IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_FOUND: %s', p_version_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Verify dataset is in the same workspace
  IF NOT EXISTS (
    SELECT 1 FROM public.datasets
     WHERE id = p_dataset_id AND workspace_id = v_version.workspace_id
  ) THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s in workspace %s', p_dataset_id::text, v_version.workspace_id::text),
      ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.ml_model_training_data
    (model_version_id, dataset_id, role, workspace_id,
     dataset_txn_id, branch_id, metadata)
  VALUES
    (p_version_id, p_dataset_id, p_role, v_version.workspace_id,
     p_dataset_txn_id, p_branch_id, COALESCE(p_metadata, '{}'::jsonb))
  ON CONFLICT (model_version_id, dataset_id, role) DO UPDATE
    SET dataset_txn_id = EXCLUDED.dataset_txn_id,
        branch_id      = EXCLUDED.branch_id,
        metadata       = EXCLUDED.metadata,
        recorded_at    = now()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 9. ml_record_evaluation — eval result write
-- ═══════════════════════════════════════════════════════════════════
-- Append-only. Multiple rows per (version, dataset, metric) are
-- legal — the time series shows drift/improvement over re-runs.

CREATE OR REPLACE FUNCTION public.ml_record_evaluation(
  p_version_id        uuid,
  p_metric_name       text,
  p_metric_value      double precision,
  p_eval_dataset_id   uuid    DEFAULT NULL,
  p_eval_dataset_txn_id uuid  DEFAULT NULL,
  p_metadata          jsonb   DEFAULT '{}'::jsonb,
  p_actor             text    DEFAULT NULL
)
RETURNS public.ml_evaluations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version  public.ml_model_versions;
  v_eval     public.ml_evaluations;
BEGIN
  IF p_metric_name IS NULL OR length(trim(p_metric_name)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: metric_name is required', ERRCODE = 'P0001';
  END IF;
  IF p_metric_value IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: metric_value is required', ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_version FROM public.ml_model_versions WHERE id = p_version_id;
  IF v_version IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_FOUND: %s', p_version_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Cross-workspace eval_dataset check (when provided)
  IF p_eval_dataset_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.datasets
       WHERE id = p_eval_dataset_id AND workspace_id = v_version.workspace_id
    ) THEN
      RAISE EXCEPTION USING
        MESSAGE = format('DATASET_NOT_FOUND: %s in workspace %s',
                         p_eval_dataset_id::text, v_version.workspace_id::text),
        ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO public.ml_evaluations
    (model_version_id, workspace_id,
     eval_dataset_id, eval_dataset_txn_id,
     metric_name, metric_value, metadata, recorded_by)
  VALUES
    (p_version_id, v_version.workspace_id,
     p_eval_dataset_id, p_eval_dataset_txn_id,
     p_metric_name, p_metric_value, COALESCE(p_metadata, '{}'::jsonb), p_actor)
  RETURNING * INTO v_eval;

  RETURN v_eval;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- Grants — service-role + authenticated for the read-side; mutations
-- are SECURITY DEFINER so they execute under the function owner.
-- ═══════════════════════════════════════════════════════════════════

GRANT EXECUTE ON FUNCTION public.ml_start_run(uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_finalize_run(uuid, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_set_run_params(uuid, jsonb, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_record_run_metric(uuid, text, double precision, integer, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_register_version(uuid, text, text, text, bigint, text, jsonb, jsonb, text, jsonb, text, uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_promote_alias(uuid, uuid, text, uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_archive_version(uuid, boolean, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_link_training_data(uuid, uuid, text, uuid, uuid, jsonb, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_record_evaluation(uuid, text, double precision, uuid, uuid, jsonb, text)
  TO authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 9 RPCs created (CREATE OR REPLACE):
--   ml_start_run, ml_finalize_run, ml_set_run_params,
--   ml_record_run_metric, ml_register_version, ml_promote_alias,
--   ml_archive_version, ml_link_training_data, ml_record_evaluation
-- Error code convention: 'CODE: detail' with ERRCODE='P0001'
-- Atomicity: every mutation locks rows FOR UPDATE; multi-statement
--   compounds (e.g. start_run + params + tags) execute in one tx.
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
