-- ═══════════════════════════════════════════════════════════════════
-- 20260625_property_rebinding.sql
--
-- Phase B of the schema-resolution toolkit. Adds the atomic operation
-- the UI invokes when a user picks a new source column for a
-- deprecated property:
--
--     rebind_object_type_property
--
-- The RPC owns four invariants in a single transaction:
--
--   1. Workspace tenancy. The property's parent object_type must
--      belong to the caller's workspace. Verified inside FOR UPDATE.
--   2. Dataset binding. If the new column lives in a different
--      backing dataset, that dataset must already be linked to the
--      object_type via object_type_datasets — adding a new dataset
--      is the responsibility of the existing 'datasets' resource
--      flow in /api/model, not this RPC.
--   3. Column uniqueness. No two properties of the same object_type
--      may share a column_name (matches existing constraint enforced
--      by the API at insert/update time).
--   4. Deprecation hygiene. On a successful rebind, deprecated_at +
--      deprecation_reason are cleared. The next reconciliation pass
--      will re-stamp them only if the new binding itself drifts.
--
-- Refreshing schema_dependencies.column_refs (drop old col, add new
-- col) is delegated to the calling Node handler so the call site
-- can invoke the canonical lib/datasets/refreshObjectTypeDependencies
-- helper. Splitting RPC vs Node lets us keep the SQL focused on the
-- mutation that requires a row lock; deps refresh is best-effort.
--
-- Tenancy: same SECURITY INVOKER pattern as
-- acknowledge_schema_dependency in 20260624. Service-role bypasses
-- RLS; the RPC verifies the workspace match itself.
--
-- Idempotency: re-running with the same args yields the same row
-- (column_name update is a no-op, deprecated_at is already NULL
-- after the first run, etc.). Safe to retry on transient failures.
--
-- Prerequisites:
--   - public.object_type_properties (deprecated_at + deprecation_reason
--     from 20260624)
--   - public.object_types
--   - public.object_type_datasets
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.rebind_object_type_property(
--     uuid, uuid, text, text, uuid, text);
-- ═══════════════════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.rebind_object_type_property(
  p_property_id           uuid,
  p_workspace_id          uuid,
  p_new_column_name       text,
  p_new_data_type         text DEFAULT NULL,
  p_new_source_dataset_id uuid DEFAULT NULL,
  p_rebound_by            text DEFAULT NULL
)
RETURNS TABLE (
  id                  uuid,
  object_type_id      uuid,
  column_name         text,
  data_type           text,
  source_dataset_id   uuid,
  deprecated_at       timestamptz,
  deprecation_reason  text,
  previous_column     text,
  previous_dataset_id uuid
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_object_type_id   uuid;
  v_old_column       text;
  v_old_dataset_id   uuid;
  v_target_dataset   uuid;
  v_workspace_id     uuid;
  v_new_column_name  text;
BEGIN
  IF p_new_column_name IS NULL OR length(trim(p_new_column_name)) = 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: new column_name required',
      ERRCODE = 'P0001';
  END IF;
  v_new_column_name := trim(p_new_column_name);

  -- Lock the property row + read parent OT's workspace in one go.
  SELECT p.object_type_id,
         p.column_name,
         p.source_dataset_id,
         ot.workspace_id
    INTO v_object_type_id,
         v_old_column,
         v_old_dataset_id,
         v_workspace_id
    FROM public.object_type_properties p
    JOIN public.object_types ot ON ot.id = p.object_type_id
   WHERE p.id = p_property_id
     FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PROPERTY_NOT_FOUND: %s', p_property_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = 'WORKSPACE_MISMATCH',
      ERRCODE = 'P0001';
  END IF;

  -- Resolve target dataset. NULL means "keep current binding".
  IF p_new_source_dataset_id IS NOT NULL THEN
    v_target_dataset := p_new_source_dataset_id;

    -- New dataset must already be linked to the OT. Adding a new
    -- backing dataset is a separate operation (see /api/model
    -- resource='datasets').
    IF NOT EXISTS (
      SELECT 1
        FROM public.object_type_datasets
       WHERE object_type_id = v_object_type_id
         AND dataset_id     = v_target_dataset
    ) THEN
      RAISE EXCEPTION USING
        MESSAGE = format(
          'DATASET_NOT_LINKED: dataset %s is not a backing source for object_type %s',
          v_target_dataset::text,
          v_object_type_id::text),
        ERRCODE = 'P0001';
    END IF;
  ELSE
    v_target_dataset := v_old_dataset_id;
  END IF;

  -- Column uniqueness within the OT. Allowed: rebinding to the same
  -- column_name (idempotent retries). Forbidden: stealing a column
  -- already mapped to another property.
  IF EXISTS (
    SELECT 1
      FROM public.object_type_properties
     WHERE object_type_id = v_object_type_id
       AND column_name    = v_new_column_name
       AND id            <> p_property_id
  ) THEN
    RAISE EXCEPTION USING
      MESSAGE = format(
        'COLUMN_ALREADY_MAPPED: %s is already used by another property of this object_type',
        v_new_column_name),
      ERRCODE = 'P0001';
  END IF;

  -- Apply the rebind. data_type stays as-is when caller passes NULL —
  -- that lets same-compatGroup rebinds keep the user-set canonical
  -- label intact. Cross-compatGroup rebinds will pass the new type
  -- explicitly so the dropdown stays coherent.
  UPDATE public.object_type_properties
     SET column_name        = v_new_column_name,
         data_type          = COALESCE(p_new_data_type, data_type),
         source_dataset_id  = v_target_dataset,
         deprecated_at      = NULL,
         deprecation_reason = NULL
   WHERE id = p_property_id;

  -- Optional audit: if the OT carries a JSONB metadata column, append
  -- the rebound_by stamp. Currently object_types.metadata is the
  -- only place we have for this — kept commented because not every
  -- deployment has the column. Wire when needed.
  -- UPDATE public.object_types
  --    SET metadata = jsonb_set(
  --      COALESCE(metadata, '{}'::jsonb),
  --      '{lastPropertyRebind}',
  --      jsonb_build_object('by', COALESCE(p_rebound_by, ''),
  --                         'at', now()::text,
  --                         'property_id', p_property_id::text),
  --      true)
  --  WHERE id = v_object_type_id;

  RETURN QUERY
    SELECT p.id,
           p.object_type_id,
           p.column_name,
           p.data_type,
           p.source_dataset_id,
           p.deprecated_at,
           p.deprecation_reason,
           v_old_column      AS previous_column,
           v_old_dataset_id  AS previous_dataset_id
      FROM public.object_type_properties p
     WHERE p.id = p_property_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rebind_object_type_property(uuid, uuid, text, text, uuid, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 RPC: rebind_object_type_property — atomic property re-bind
--   with workspace + dataset-link + column-uniqueness invariants.
-- + Returns previous_column / previous_dataset_id so the caller can
--   correctly refresh schema_dependencies.column_refs (drop old,
--   add new) without an extra SELECT.
-- + No table changes — all needed columns shipped in 20260624.
-- ═══════════════════════════════════════════════════════════════════
