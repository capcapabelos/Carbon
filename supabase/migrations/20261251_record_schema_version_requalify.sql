-- ═══════════════════════════════════════════════════════════════════
-- 20261251_record_schema_version_requalify.sql
--
-- Drift recovery for public.record_dataset_schema_version.
--
-- Symptom (observed on the control-plane DB during the 2d.3 Tier B
-- native-write work): EVERY iceberg-native write logged
--
--   [recordSchemaVersion] RPC failed for <datasetId> sync :
--     column reference "version_number" is ambiguous
--
-- so schema versioning was SILENTLY not emitting rows. recordSchemaVersion
-- is best-effort (the schema is already persisted on datasets.schema, so a
-- failed version emit doesn't roll back the write — see
-- lib/datasets/recordSchemaVersion.ts + iceberg-native-write.ts step 5),
-- which is exactly why it went unnoticed: green writes, no history rows.
--
-- Root cause: the function's body referenced `version_number` UNqualified
-- while `version_number` is ALSO a RETURNS TABLE OUT column (a variable in
-- scope). Under plpgsql.variable_conflict='error' (PG 14+ default) that
-- reference is ambiguous and the whole RPC raises. This is the same
-- shadowing class fixed in 20260634_rpc_alias_audit_fixes.sql.
--
-- Why this migration exists (corrected 2026-07-09 after a full drift
-- audit — scripts/dataspaces/audit-migration-drift.ts): 20260634 already
-- carries the correct (aliased `dsv.version_number`) body, but a drift
-- audit showed ALL THREE of 20260634's functions were on their pre-fix
-- bodies on the control-plane DB — i.e. 20260634 was never applied here.
-- This DB has NO migration tracker (supabase_migrations.schema_migrations
-- is absent); migrations are applied manually/selectively, and many were
-- skipped (see docs/ops/controlplane-db-drift-2026-07-09.md). This file is
-- the canonical latest def of the function and re-asserts the qualified
-- body idempotently so it's the last word wherever migrations are replayed.
-- (20260634's two rebind_* fns were reconciled separately in the same pass.)
--
-- Idempotent (CREATE OR REPLACE). Wire shape identical to 20260621 /
-- 20260634: same signature, same OUT params, same RETURN QUERY shape —
-- Node callers (record_dataset_schema_version RPC) are unchanged.
--
-- Rollback: none needed — this only qualifies column references. To revert
-- to the buggy body, re-apply 20260621 (not recommended).
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.record_dataset_schema_version(
  p_dataset_id    uuid,
  p_workspace_id  uuid,
  p_columns       jsonb,
  p_origin        text,
  p_created_by    text DEFAULT NULL
)
RETURNS TABLE (
  version_id     uuid,
  version_number integer,
  is_new         boolean
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_current_id      uuid;
  v_current_columns jsonb;
  v_current_number  integer;
  v_new_id          uuid;
  v_new_number      integer;
BEGIN
  IF p_origin NOT IN ('sync', 'parse', 'ingest', 'sdk', 'edit', 'backfill') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_ORIGIN: %s', p_origin),
      ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(p_columns) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: columns must be a JSON array',
      ERRCODE = 'P0001';
  END IF;

  -- Aliased d.* — d.id / d.workspace_id can't shadow OUT params.
  SELECT d.current_schema_version_id
    INTO v_current_id
    FROM public.datasets d
   WHERE d.id           = p_dataset_id
     AND d.workspace_id = p_workspace_id
     FOR UPDATE OF d;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', p_dataset_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_current_id IS NOT NULL THEN
    -- THE FIX: dsv.version_number — bare `version_number` here is
    -- ambiguous against the RETURNS TABLE OUT column of the same name.
    SELECT dsv.columns, dsv.version_number
      INTO v_current_columns, v_current_number
      FROM public.dataset_schema_versions dsv
     WHERE dsv.id = v_current_id;
  END IF;

  -- Short-circuit: same schema as current head → no-op.
  IF v_current_columns IS NOT NULL AND v_current_columns = p_columns THEN
    RETURN QUERY SELECT v_current_id, v_current_number, false;
    RETURN;
  END IF;

  v_new_number := COALESCE(v_current_number, 0) + 1;

  INSERT INTO public.dataset_schema_versions
    (dataset_id, workspace_id, version_number, columns,
     parent_version_id, origin, created_by)
  VALUES
    (p_dataset_id, p_workspace_id, v_new_number, p_columns,
     v_current_id, p_origin, p_created_by)
  RETURNING id INTO v_new_id;

  IF v_current_id IS NOT NULL THEN
    UPDATE public.dataset_schema_versions dsv
       SET superseded_at = now()
     WHERE dsv.id = v_current_id;
  END IF;

  UPDATE public.datasets d
     SET current_schema_version_id = v_new_id
   WHERE d.id = p_dataset_id;

  RETURN QUERY SELECT v_new_id, v_new_number, true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.record_dataset_schema_version(uuid, uuid, jsonb, text, text)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
