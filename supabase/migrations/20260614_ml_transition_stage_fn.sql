-- ═══════════════════════════════════════════════════════════════════
-- 20260614_ml_transition_stage_fn.sql
--
-- Atomic stage transition for ml_model_versions + audit append.
--
-- The PR5.1 service implementation did the transition as two separate
-- statements (UPDATE then INSERT) with best-effort rollback if the
-- audit insert failed. This is fine in the absence of crashes / RLS
-- mid-flight failures, but the registry is governance-critical: a
-- production promotion that updates the stage but loses its audit row
-- is a compliance hole.
--
-- This migration introduces `ml_transition_stage(...)` as a single
-- atomic operation:
--   - SELECT FOR UPDATE locks the version row to capture from_stage.
--   - UPDATE the stage if it actually changed (no-op transitions are
--     allowed — they record an audit row but skip the UPDATE).
--   - INSERT the audit row.
-- All wrapped in the function's implicit transaction; either both
-- writes commit or neither does.
--
-- SECURITY INVOKER: the function executes with the caller's role and
-- their RLS policies. Workspace scoping on ml_model_versions /
-- ml_model_stage_transitions is preserved — a caller who can't see a
-- version row gets VERSION_NOT_FOUND, not a silent transition.
--
-- Error contract (raised via RAISE EXCEPTION, surfaced through PostgREST
-- with ERRCODE 'P0001' and a tagged MESSAGE):
--   STAGE_INVALID:        invalid to_stage value (defensive — CHECK
--                         constraint also catches it on the audit insert)
--   VERSION_NOT_FOUND:    no version row visible to the caller
--
-- The Node service maps these MESSAGE prefixes to RegistryError codes.
--
-- Prerequisites:
--   - 20260607_ml_model_registry.sql
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.ml_transition_stage(uuid, text, text, text);
-- ═══════════════════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.ml_transition_stage(
  p_version_id   uuid,
  p_to_stage     text,
  p_comment      text DEFAULT NULL,
  p_performed_by text DEFAULT NULL
)
RETURNS TABLE (
  transition_id uuid,
  from_stage    text,
  to_stage      text,
  comment       text,
  performed_by  text,
  performed_at  timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_from_stage    text;
  v_transition_id uuid;
  v_performed_at  timestamptz;
BEGIN
  -- Defensive validation. The audit-row CHECK also catches this, but
  -- a clean tagged error here is much easier to map server-side.
  IF p_to_stage NOT IN ('none', 'staging', 'production', 'archived') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('STAGE_INVALID: %s', p_to_stage),
      ERRCODE = 'P0001';
  END IF;

  -- Lock the version row and capture from_stage.
  SELECT v.stage INTO v_from_stage
  FROM public.ml_model_versions v
  WHERE v.id = p_version_id
  FOR UPDATE;

  IF v_from_stage IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('VERSION_NOT_FOUND: %s', p_version_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Skip the UPDATE on no-op transitions; still record the audit row
  -- so re-affirmations (e.g. "yes, this should stay in staging") are
  -- visible to ops.
  IF v_from_stage IS DISTINCT FROM p_to_stage THEN
    UPDATE public.ml_model_versions
    SET stage = p_to_stage
    WHERE id = p_version_id;
  END IF;

  INSERT INTO public.ml_model_stage_transitions
    (version_id, from_stage, to_stage, comment, performed_by)
  VALUES
    (p_version_id, v_from_stage, p_to_stage, p_comment, p_performed_by)
  RETURNING id, public.ml_model_stage_transitions.performed_at
       INTO v_transition_id, v_performed_at;

  RETURN QUERY SELECT
    v_transition_id,
    v_from_stage,
    p_to_stage,
    p_comment,
    p_performed_by,
    v_performed_at;
END;
$$;


-- The function inherits SECURITY INVOKER, so it needs no extra GRANT
-- beyond the caller's existing rights on ml_model_versions /
-- ml_model_stage_transitions. EXECUTE is granted to authenticated +
-- service_role so PostgREST can dispatch RPC calls from API routes
-- and from any maintenance script using the service-role key.
GRANT EXECUTE ON FUNCTION public.ml_transition_stage(uuid, text, text, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + ml_transition_stage(uuid, text, text, text): atomic stage change
--   + audit insert. SECURITY INVOKER preserves workspace RLS.
-- + EXECUTE granted to authenticated, service_role.
-- Idempotent: CREATE OR REPLACE; safe to re-run.
-- Rollback: DROP FUNCTION public.ml_transition_stage(uuid, text, text, text);
-- ═══════════════════════════════════════════════════════════════════
