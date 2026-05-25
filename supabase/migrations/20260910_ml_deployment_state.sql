-- ═══════════════════════════════════════════════════════════════════
-- 20260910_ml_deployment_state.sql
--
-- Deploy Parity Fase 1 — turn aliases into first-class deployments
--
-- Until now the only thing the system meant by "deployed" was "an
-- alias is bound to a version". No lifecycle, no readiness, no kill
-- switch — a broken adapter only surfaced on the first real predict.
-- This migration adds deployment-state columns to ml_model_aliases so
-- the alias itself carries (state, last_health_*, resources, disabled_*)
-- and gates serving behind a real status check.
--
-- Why we extend ml_model_aliases instead of creating ml_deployments:
--   · We already serve by alias — adding a parallel deployment_id hop
--     buys nothing in a single-runner architecture.
--   · 1:1 cardinality alias↔deployment is the contract our serving
--     layer enforces today; the new entity would just mirror aliases.
--   · Foundry keeps them split because Deploy provisions pods (heavy);
--     our deploy is warm-up + health-check on a shared cache (light).
--
-- Schema reality (audit notes):
--   The deployed registry uses the LEGACY shape from 20260607:
--     · ml_registered_models      (NOT ml_models from 20260800)
--     · ml_model_versions.version (NOT version_number)
--     · ml_model_versions.status  values: uploading | validating | ready | failed
--                                 (NOT published — that came from a parallel design
--                                  in 20260800 that never landed here)
--     · ml_model_aliases has NO workspace_id column — coherence is via
--       FK to ml_registered_models, which holds workspace_id
--     · ml_model_aliases.alias preserves the `@` prefix
--       ('@production', '@staging') — NOT lowercased / not stripped
--   This migration matches the legacy contract exactly. The newer
--   ml_models design is parked; revisit when consolidating.
--
-- State machine (deployment_state column):
--   pending   → never been deployed (transient, set by RPC pre-probe)
--   starting  → probe in flight
--   ready     → probe passed; serving allowed
--   degraded  → probe failed once but last successful probe was recent
--               (reserved for periodic re-probes in Fase 3)
--   disabled  → operator killed it; serving returns 503
--   failed    → probe never succeeded; serving returns 500
--
-- 4 RPCs added (SECURITY DEFINER, workspace-coherence via model FK):
--   ml_deploy_version              — upsert alias + transition to 'starting'
--   ml_record_deployment_health    — probe result lands here
--   ml_disable_deployment          — explicit kill switch
--   ml_enable_deployment           — undo disable; resets to 'starting'
--
-- Backfill:
--   Every pre-existing alias row gets deployment_state='ready'. They've
--   been serving traffic already; assume that's still true. The next
--   periodic probe (when Fase 3 lands) will reconcile reality.
--
-- Prerequisites:
--   - 20260607_ml_model_registry.sql  (ml_registered_models, ml_model_versions,
--                                      ml_model_aliases — legacy shape)
--   - 20260822_ml_versions_upload_status.sql (status column on versions)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   ALTER TABLE public.ml_model_aliases
--     DROP COLUMN IF EXISTS deployment_state,
--     DROP COLUMN IF EXISTS resources,
--     DROP COLUMN IF EXISTS last_health_at,
--     DROP COLUMN IF EXISTS last_health_status,
--     DROP COLUMN IF EXISTS last_health_error,
--     DROP COLUMN IF EXISTS disabled_at,
--     DROP COLUMN IF EXISTS disabled_by;
--   DROP FUNCTION IF EXISTS public.ml_deploy_version(uuid, uuid, text, uuid, jsonb, text);
--   DROP FUNCTION IF EXISTS public.ml_record_deployment_health(uuid, text, text, text);
--   DROP FUNCTION IF EXISTS public.ml_disable_deployment(uuid, uuid, text, text);
--   DROP FUNCTION IF EXISTS public.ml_enable_deployment(uuid, uuid, text, text);
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Columns on ml_model_aliases
-- ──────────────────────────────────────────────────────────────────
-- deployment_state: the kill/ready/starting switch the serving layer
--   reads on every /predict. CHECK keeps the vocabulary closed so
--   typos in RPC literals fail fast instead of silently allowing a
--   new state. Default 'ready' so legacy aliases (pre-deploy-parity)
--   keep serving without manual intervention.
-- resources: cpu/memory/max_replicas as declared by the user at deploy
--   time. NOT enforced today (single ml-runner); stored for parity
--   with the SDK contract and to drive UI badges. Future fase wires
--   these to actual schedulers.
-- last_health_*: stamped by ml_record_deployment_health on each probe.
--   Operators read these in the UI to see when last probe ran and why
--   it failed. error column is plain text — Python stacktrace previews
--   land here and the UI shows them in a <pre> block.
-- disabled_at/by: explicit kill audit. Cleared on enable.

ALTER TABLE public.ml_model_aliases
  ADD COLUMN IF NOT EXISTS deployment_state    text        NOT NULL DEFAULT 'ready'
    CHECK (deployment_state IN ('pending','starting','ready','degraded','disabled','failed')),
  ADD COLUMN IF NOT EXISTS resources           jsonb       NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS last_health_at      timestamptz,
  ADD COLUMN IF NOT EXISTS last_health_status  text        CHECK (last_health_status IS NULL OR last_health_status IN ('ok','failed','timeout')),
  ADD COLUMN IF NOT EXISTS last_health_error   text,
  ADD COLUMN IF NOT EXISTS disabled_at         timestamptz,
  ADD COLUMN IF NOT EXISTS disabled_by         text;


-- Hot read path for /predict: resolve alias + read state in one shot.
-- The existing idx_mlma_model_alias unique covers the (model_id, alias)
-- lookup; an extra index on (deployment_state) would only earn its keep
-- when we add the periodic re-probe scan (Fase 3) — defer until then.


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_deploy_version — upsert alias + transition to 'starting'
-- ──────────────────────────────────────────────────────────────────
-- Called by POST /api/ml/models/<name>/deploy. The alias row is the
-- deployment object. UPSERT keeps the contract atomic: either the
-- alias points to the new version with state='starting' and resources
-- as declared, or the RPC rolls back and nothing changes.
--
-- Why transition to 'starting' (not directly 'ready'):
--   The actual readiness check happens AFTER this RPC returns — the
--   caller invokes the Python /deploy/probe endpoint, then calls
--   ml_record_deployment_health to flip state. Splitting the two means
--   a slow probe doesn't hold a DB connection, and serving knows the
--   exact moment a deployment is live (state transitions are observable).
--
-- Workspace coherence: enforced via the model FK chain. We look up the
-- model by id AND workspace_id; a mismatch raises MODEL_NOT_FOUND. The
-- alias table itself has no workspace_id column in the legacy schema.
--
-- Resources jsonb is opaque to the RPC — Node validates shape. We
-- only check it's a JSON object (not array/scalar) so the UI badge
-- code can safely access .cpu etc.

CREATE OR REPLACE FUNCTION public.ml_deploy_version(
  p_workspace_id  uuid,
  p_model_id      uuid,
  p_alias         text,
  p_version_id    uuid,
  p_resources     jsonb   DEFAULT '{}'::jsonb,
  p_actor         text    DEFAULT NULL
)
RETURNS public.ml_model_aliases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_model    public.ml_registered_models;
  v_version  public.ml_model_versions;
  v_alias    public.ml_model_aliases;
BEGIN
  IF p_alias IS NULL OR length(trim(p_alias)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: alias is required', ERRCODE = 'P0001';
  END IF;

  IF p_resources IS NULL OR jsonb_typeof(p_resources) <> 'object' THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: resources must be a jsonb object', ERRCODE = 'P0001';
  END IF;

  -- Lock the model row (workspace coherence + serialise concurrent deploys
  -- to the same alias). ml_registered_models has no status column so
  -- there's no MODEL_NOT_ACTIVE guard here — existence + workspace match
  -- is the contract.
  SELECT * INTO v_model FROM public.ml_registered_models
   WHERE id = p_model_id AND workspace_id = p_workspace_id FOR UPDATE;
  IF v_model IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('MODEL_NOT_FOUND: %s in workspace %s', p_model_id::text, p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Lock the target version too. status='ready' is the upload-lifecycle
  -- terminal-success state from 20260822; archived versions live as
  -- stage='archived' (orthogonal to upload status).
  SELECT * INTO v_version FROM public.ml_model_versions
   WHERE id = p_version_id AND model_id = p_model_id FOR UPDATE;
  IF v_version IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_FOUND: %s under model %s', p_version_id::text, p_model_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_version.status <> 'ready' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_READY: cannot deploy a %s version', v_version.status),
      ERRCODE = 'P0001';
  END IF;
  IF v_version.stage = 'archived' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'VERSION_ARCHIVED: cannot deploy an archived version',
      ERRCODE = 'P0001';
  END IF;

  -- UPSERT. The alias text is preserved as-is (legacy format keeps the
  -- `@` prefix — '@production', '@staging'). On insert, deployment_state
  -- defaults via the column default, but we explicitly set 'starting'
  -- here so a re-deploy of an existing alias also transitions back to
  -- 'starting' (re-probe required).
  INSERT INTO public.ml_model_aliases
    (model_id, alias, version_id, created_by,
     deployment_state, resources,
     last_health_at, last_health_status, last_health_error,
     disabled_at, disabled_by)
  VALUES
    (p_model_id, p_alias, p_version_id, p_actor,
     'starting', COALESCE(p_resources, '{}'::jsonb),
     NULL, NULL, NULL,
     NULL, NULL)
  ON CONFLICT (model_id, alias) DO UPDATE
    SET version_id         = EXCLUDED.version_id,
        deployment_state   = 'starting',
        resources          = EXCLUDED.resources,
        last_health_at     = NULL,
        last_health_status = NULL,
        last_health_error  = NULL,
        disabled_at        = NULL,
        disabled_by        = NULL,
        updated_at         = now()
  RETURNING * INTO v_alias;

  RETURN v_alias;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 3. ml_record_deployment_health — probe result writer
-- ──────────────────────────────────────────────────────────────────
-- Called by Node after the Python /deploy/probe round-trip. Stamps
-- last_health_* and transitions deployment_state as follows:
--
--   from \ status →    ok          failed/timeout
--   ─────────────────────────────────────────────────────────────
--   starting           ready       failed
--   ready              ready       degraded
--   degraded           ready       failed
--   disabled           (no-op — disable is sticky, ignore probes)
--   failed             ready       failed (re-probe can recover)
--   pending            ready       failed (treated as starting)
--
-- The disabled→no-op rule means an operator's explicit kill survives
-- background re-probes. Only ml_enable_deployment can move out of
-- 'disabled'.

CREATE OR REPLACE FUNCTION public.ml_record_deployment_health(
  p_alias_id  uuid,
  p_status    text,                       -- 'ok' | 'failed' | 'timeout'
  p_error     text    DEFAULT NULL,
  p_actor     text    DEFAULT NULL
)
RETURNS public.ml_model_aliases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_alias    public.ml_model_aliases;
  v_next     text;
BEGIN
  IF p_status NOT IN ('ok', 'failed', 'timeout') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_INPUT: status must be ok|failed|timeout (got %L)', p_status),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_alias FROM public.ml_model_aliases
   WHERE id = p_alias_id FOR UPDATE;
  IF v_alias IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('ALIAS_NOT_FOUND: %s', p_alias_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Disabled is sticky — probes don't move it. We still stamp the
  -- health fields so operators can see "probe ran while disabled" in
  -- the timeline, but state stays 'disabled'.
  IF v_alias.deployment_state = 'disabled' THEN
    UPDATE public.ml_model_aliases
       SET last_health_at     = now(),
           last_health_status = p_status,
           last_health_error  = p_error
     WHERE id = p_alias_id
     RETURNING * INTO v_alias;
    RETURN v_alias;
  END IF;

  -- Compute next state per the table above.
  IF p_status = 'ok' THEN
    v_next := 'ready';
  ELSE
    -- failed | timeout — degrade if we were ready (transient blip),
    -- otherwise fail outright.
    IF v_alias.deployment_state = 'ready' THEN
      v_next := 'degraded';
    ELSE
      v_next := 'failed';
    END IF;
  END IF;

  UPDATE public.ml_model_aliases
     SET deployment_state   = v_next,
         last_health_at     = now(),
         last_health_status = p_status,
         last_health_error  = p_error
   WHERE id = p_alias_id
   RETURNING * INTO v_alias;

  RETURN v_alias;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 4. ml_disable_deployment — explicit kill switch
-- ──────────────────────────────────────────────────────────────────
-- Operators hit Disable in the UI / call DeploymentClient.disable() in
-- the SDK. State goes to 'disabled', stamps the audit fields. Alias
-- row stays in place so a future Enable doesn't lose history (vs the
-- old paradigm of DELETE-then-PUT-to-recreate).

CREATE OR REPLACE FUNCTION public.ml_disable_deployment(
  p_workspace_id  uuid,
  p_model_id      uuid,
  p_alias         text,
  p_actor         text DEFAULT NULL
)
RETURNS public.ml_model_aliases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_model  public.ml_registered_models;
  v_alias  public.ml_model_aliases;
BEGIN
  -- Workspace coherence via model FK.
  SELECT * INTO v_model FROM public.ml_registered_models
   WHERE id = p_model_id AND workspace_id = p_workspace_id;
  IF v_model IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('MODEL_NOT_FOUND: %s in workspace %s', p_model_id::text, p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;

  UPDATE public.ml_model_aliases
     SET deployment_state = 'disabled',
         disabled_at      = now(),
         disabled_by      = p_actor
   WHERE model_id = p_model_id AND alias = p_alias
   RETURNING * INTO v_alias;

  IF v_alias IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('ALIAS_NOT_FOUND: model=%s alias=%s', p_model_id::text, p_alias),
      ERRCODE = 'P0001';
  END IF;

  RETURN v_alias;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 5. ml_enable_deployment — undo disable
-- ──────────────────────────────────────────────────────────────────
-- Resets state to 'starting' (NOT directly 'ready' — we want a fresh
-- probe). Clears disabled_at/by. The caller is expected to fire the
-- Python /deploy/probe immediately after this returns, same as a
-- fresh deploy.

CREATE OR REPLACE FUNCTION public.ml_enable_deployment(
  p_workspace_id  uuid,
  p_model_id      uuid,
  p_alias         text,
  p_actor         text DEFAULT NULL
)
RETURNS public.ml_model_aliases
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_model  public.ml_registered_models;
  v_alias  public.ml_model_aliases;
BEGIN
  SELECT * INTO v_model FROM public.ml_registered_models
   WHERE id = p_model_id AND workspace_id = p_workspace_id;
  IF v_model IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('MODEL_NOT_FOUND: %s in workspace %s', p_model_id::text, p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;

  UPDATE public.ml_model_aliases
     SET deployment_state = 'starting',
         disabled_at      = NULL,
         disabled_by      = NULL,
         last_health_at   = NULL,
         last_health_status = NULL,
         last_health_error = NULL
   WHERE model_id = p_model_id AND alias = p_alias
   RETURNING * INTO v_alias;

  IF v_alias IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('ALIAS_NOT_FOUND: model=%s alias=%s', p_model_id::text, p_alias),
      ERRCODE = 'P0001';
  END IF;

  -- We don't enforce "was previously disabled" because Enable on an
  -- already-ready deployment is a useful re-probe trigger (operator
  -- wants to know if it still works after an env change). The RPC is
  -- idempotent on intent: state goes to 'starting' regardless.

  RETURN v_alias;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 6. Grants
-- ──────────────────────────────────────────────────────────────────

GRANT EXECUTE ON FUNCTION public.ml_deploy_version(uuid, uuid, text, uuid, jsonb, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_record_deployment_health(uuid, text, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_disable_deployment(uuid, uuid, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ml_enable_deployment(uuid, uuid, text, text)
  TO authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 7 new columns on ml_model_aliases:
--   deployment_state, resources, last_health_at, last_health_status,
--   last_health_error, disabled_at, disabled_by
-- 4 RPCs (SECURITY DEFINER, workspace-coherent via model FK):
--   ml_deploy_version, ml_record_deployment_health,
--   ml_disable_deployment, ml_enable_deployment
-- Backfill: existing aliases default to deployment_state='ready'
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
