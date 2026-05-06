-- ═══════════════════════════════════════════════════════════════════
-- 20260634_rpc_alias_audit_fixes.sql
--
-- Profiláctico que sale de la auditoría B del plan de hardening
-- (scripts/sdk-audit-rpc-shadowing.sql). Patron común: una función
-- plpgsql declara `RETURNS TABLE (col_x ...)` (OUT param visible en
-- el body) y luego en el body referencia `col_x` sin alias contra
-- una tabla que también tiene una columna `col_x`. Bajo
-- `plpgsql.variable_conflict='error'` (default en PG 14+) la función
-- explota en runtime con "column reference is ambiguous" — el mismo
-- bug que vimos en sdk_commit_dataset_transaction (fixed 20260632).
--
-- Tres funciones con shadowing latente, todas se recrean con
-- aliases en cada tabla del body. Wire shapes intactas: mismas
-- signatures, mismos OUT params, mismas RETURN QUERYs. Solo cambia
-- el cuerpo.
--
--   1. rebind_link_type_foreign_key   (Phase E — link FK rebind)
--   2. rebind_object_type_property    (Phase 3e — property rebind)
--   3. record_dataset_schema_version  (Phase 2 — version emit)
--
-- Idempotente vía CREATE OR REPLACE. Rollback: re-aplicar la
-- migración original que las creó (20260628 / 20260625 / 20260621).
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1/3  rebind_link_type_foreign_key
-- ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.rebind_link_type_foreign_key(
  p_link_type_id            uuid,
  p_workspace_id            uuid,
  p_new_foreign_key_column  text,
  p_rebound_by              text DEFAULT NULL
)
RETURNS TABLE (
  id                          uuid,
  source_type_id              uuid,
  foreign_key_column          text,
  previous_foreign_key_column text,
  source_dataset_id           uuid
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_workspace_id   uuid;
  v_source_type_id uuid;
  v_old_fk         text;
  v_new_fk         text;
  v_source_ds      uuid;
BEGIN
  IF p_new_foreign_key_column IS NULL OR length(trim(p_new_foreign_key_column)) = 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: new foreign_key_column required',
      ERRCODE = 'P0001';
  END IF;
  v_new_fk := trim(p_new_foreign_key_column);

  SELECT lt.workspace_id,
         lt.source_type_id,
         lt.foreign_key_column
    INTO v_workspace_id,
         v_source_type_id,
         v_old_fk
    FROM public.link_types lt
   WHERE lt.id = p_link_type_id
     FOR UPDATE OF lt;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('LINK_TYPE_NOT_FOUND: %s', p_link_type_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = 'WORKSPACE_MISMATCH',
      ERRCODE = 'P0001';
  END IF;

  -- Aliased ot.* — was bare `id` shadowing OUT param.
  SELECT ot.dataset_id INTO v_source_ds
    FROM public.object_types ot
   WHERE ot.id = v_source_type_id;

  -- Aliased lt.* — was bare `id` shadowing OUT param.
  UPDATE public.link_types lt
     SET foreign_key_column = v_new_fk,
         updated_at         = now()
   WHERE lt.id = p_link_type_id;

  INSERT INTO public.property_resolution_events
    (workspace_id, object_type_id, link_type_id, dependency_id,
     schema_version_id, kind, by_user_id, payload)
  VALUES
    (v_workspace_id,
     v_source_type_id,
     p_link_type_id,
     NULL,
     NULL,
     'rebound',
     p_rebound_by,
     jsonb_build_object(
       'consumer',                 'link_type',
       'previousForeignKeyColumn', v_old_fk,
       'newForeignKeyColumn',      v_new_fk,
       'sourceTypeId',             v_source_type_id,
       'sourceDatasetId',          v_source_ds
     ));

  RETURN QUERY
    SELECT lt.id,
           lt.source_type_id,
           lt.foreign_key_column,
           v_old_fk     AS previous_foreign_key_column,
           v_source_ds  AS source_dataset_id
      FROM public.link_types lt
     WHERE lt.id = p_link_type_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rebind_link_type_foreign_key(uuid, uuid, text, text)
  TO authenticated, service_role;


-- ──────────────────────────────────────────────────────────────────
-- 2/3  rebind_object_type_property
-- ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.rebind_object_type_property(
  p_property_id            uuid,
  p_workspace_id           uuid,
  p_new_column_name        text,
  p_new_data_type          text DEFAULT NULL,
  p_new_source_dataset_id  uuid DEFAULT NULL,
  p_rebound_by             text DEFAULT NULL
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

  IF p_new_source_dataset_id IS NOT NULL THEN
    v_target_dataset := p_new_source_dataset_id;

    -- Aliased otd.* — was bare `object_type_id` / `dataset_id`.
    IF NOT EXISTS (
      SELECT 1
        FROM public.object_type_datasets otd
       WHERE otd.object_type_id = v_object_type_id
         AND otd.dataset_id     = v_target_dataset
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

  -- Aliased p.* — was triple shadowing on bare `object_type_id`,
  -- `column_name`, `id` against OUT params.
  IF EXISTS (
    SELECT 1
      FROM public.object_type_properties p
     WHERE p.object_type_id = v_object_type_id
       AND p.column_name    = v_new_column_name
       AND p.id            <> p_property_id
  ) THEN
    RAISE EXCEPTION USING
      MESSAGE = format(
        'COLUMN_ALREADY_MAPPED: %s is already used by another property of this object_type',
        v_new_column_name),
      ERRCODE = 'P0001';
  END IF;

  -- Aliased p.* — was bare `id` shadowing OUT param.
  UPDATE public.object_type_properties p
     SET column_name        = v_new_column_name,
         data_type          = COALESCE(p_new_data_type, p.data_type),
         source_dataset_id  = v_target_dataset,
         deprecated_at      = NULL,
         deprecation_reason = NULL
   WHERE p.id = p_property_id;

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


-- ──────────────────────────────────────────────────────────────────
-- 3/3  record_dataset_schema_version
-- ──────────────────────────────────────────────────────────────────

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

  -- Aliased d.* — preventive (no fire seen, but profilactic).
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
    -- Aliased dsv.* — was bare `version_number` shadowing OUT param.
    SELECT dsv.columns, dsv.version_number
      INTO v_current_columns, v_current_number
      FROM public.dataset_schema_versions dsv
     WHERE dsv.id = v_current_id;
  END IF;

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


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- ~ 3 RPCs recreated with table aliases on every body reference:
--   · rebind_link_type_foreign_key
--   · rebind_object_type_property
--   · record_dataset_schema_version
-- Wire shapes (signatures + OUT params + RETURN QUERY shape) all
-- preserved bit-for-bit — Node app code calling these is unchanged.
-- ═══════════════════════════════════════════════════════════════════
