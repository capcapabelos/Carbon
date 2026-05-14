-- 20260701_sdk_ontology_rpcs.sql
--
-- SDK ↔ ontología, capa de RPCs. Cinco funciones que cubren el
-- mínimo viable para que un kernel Jupyter pueda crear, actualizar y
-- archivar entidades del modelo desde código Python:
--
--   1. sdk_upsert_object         — single object create/update
--   2. sdk_upsert_objects_batch  — bulk variant atómico
--   3. sdk_archive_object        — soft delete (status='archived')
--   4. sdk_create_link           — single link create con idempotencia
--   5. sdk_delete_link           — hard delete por id (idempotente)
--
-- Patrón de errores (compatible con translateRpcError de
-- lib/branches/errors.ts — el dev replica el helper en lib/ontology/):
--   RAISE EXCEPTION USING MESSAGE = '<CODE>: detail', ERRCODE='P0001';
-- Códigos:
--   INVALID_INPUT, OBJECT_TYPE_NOT_FOUND, OBJECT_TYPE_NOT_ACTIVE,
--   LINK_TYPE_NOT_FOUND, LINK_TYPE_NOT_ACTIVE, OBJECT_NOT_FOUND,
--   LINK_NOT_FOUND, WORKSPACE_MISMATCH, CARDINALITY_VIOLATION
--
-- Filosofía de validación: las RPCs imponen invariantes estructurales
-- (existencia, workspace coherence, cardinalidad). Validación de
-- schema de propiedades (campos requeridos, tipos, formato) vive en
-- el handler API — mismo patrón que sdk_commit_dataset_transaction_v2.
-- Esto mantiene las RPCs ágiles y permite evolucionar las reglas de
-- validación sin tocar SQL.
--
-- Idempotente vía CREATE OR REPLACE.
-- Rollback:
--   DROP FUNCTION IF EXISTS public.sdk_delete_link(uuid, text);
--   DROP FUNCTION IF EXISTS public.sdk_create_link(uuid, uuid, uuid, uuid, jsonb, real, text, text);
--   DROP FUNCTION IF EXISTS public.sdk_archive_object(uuid, text);
--   DROP FUNCTION IF EXISTS public.sdk_upsert_objects_batch(uuid, uuid, jsonb, text);
--   DROP FUNCTION IF EXISTS public.sdk_upsert_object(uuid, uuid, text, text, jsonb, jsonb, text, real, text);


-- ═══════════════════════════════════════════════════════════════════
-- 1. sdk_upsert_object
-- ═══════════════════════════════════════════════════════════════════
-- Single object create-or-update. Tres caminos posibles:
--   · Idempotency replay → devuelve el objeto previo (was_created=false)
--   · Active object con mismo (OT, primary_key) → UPDATE
--   · Nada coincide → INSERT con status='active'
--
-- El campo `properties` es la fuente de verdad cuando el objeto es
-- SDK-native (sin dataset_row_id). Para objetos materializados desde
-- dataset, el merge con dataset_rows.data sigue ocurriendo en la
-- vista objects_resolved.

CREATE OR REPLACE FUNCTION public.sdk_upsert_object(
  p_workspace_id        uuid,
  p_object_type_id      uuid,
  p_primary_key         text,
  p_name                text,
  p_properties          jsonb DEFAULT '{}'::jsonb,
  p_property_overrides  jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key     text  DEFAULT NULL,
  p_confidence          real  DEFAULT 1.0,
  p_actor               text  DEFAULT NULL
)
RETURNS TABLE (
  ok           boolean,
  was_created  boolean,
  object_id    uuid,
  primary_key  text,
  name         text,
  properties   jsonb,
  status       text,
  updated_at   timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_otype     public.object_types;
  v_prev      public.objects;
  v_object    public.objects;
  v_was_new   boolean;
BEGIN
  -- ── Validación estructural ──────────────────────────────────
  IF p_workspace_id   IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: workspace_id is required',   ERRCODE='P0001'; END IF;
  IF p_object_type_id IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: object_type_id is required', ERRCODE='P0001'; END IF;
  IF p_primary_key IS NULL OR length(trim(p_primary_key)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: primary_key is required', ERRCODE='P0001';
  END IF;
  IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: name is required', ERRCODE='P0001';
  END IF;

  -- ── ObjectType existence + workspace coherence + estado ────
  SELECT * INTO v_otype FROM public.object_types
   WHERE id = p_object_type_id FOR SHARE;

  IF v_otype IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('OBJECT_TYPE_NOT_FOUND: %s', p_object_type_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_otype.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = 'WORKSPACE_MISMATCH: object_type belongs to a different workspace',
      ERRCODE = 'P0001';
  END IF;
  IF v_otype.status <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('OBJECT_TYPE_NOT_ACTIVE: %s is %s', v_otype.name, v_otype.status),
      ERRCODE = 'P0001';
  END IF;

  -- ── Idempotency replay ─────────────────────────────────────
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.objects
     WHERE workspace_id = p_workspace_id
       AND source_idempotency_key = p_idempotency_key
     LIMIT 1;
    IF v_prev IS NOT NULL THEN
      RETURN QUERY SELECT
        true, false, v_prev.id, v_prev.primary_key,
        v_prev.name, v_prev.properties, v_prev.status, v_prev.updated_at;
      RETURN;
    END IF;
  END IF;

  -- ── Localizar objeto activo existente por (OT, PK) ─────────
  SELECT * INTO v_prev FROM public.objects
   WHERE workspace_id   = p_workspace_id
     AND object_type_id = p_object_type_id
     AND primary_key    = p_primary_key
     AND status         = 'active'
   FOR UPDATE;

  IF v_prev IS NULL THEN
    -- Insert path
    INSERT INTO public.objects
      (object_type_id, workspace_id, name, primary_key,
       properties, property_overrides, confidence,
       source_idempotency_key, created_by, status, user_id)
    VALUES
      (p_object_type_id, p_workspace_id, p_name, p_primary_key,
       p_properties, p_property_overrides, p_confidence,
       p_idempotency_key, COALESCE(p_actor, 'sdk'), 'active', COALESCE(p_actor, 'sdk'))
    RETURNING * INTO v_object;
    v_was_new := true;

    -- Bump record_count en object_types (best-effort, no critical).
    UPDATE public.object_types
       SET record_count = COALESCE(record_count, 0) + 1,
           updated_at   = now()
     WHERE id = p_object_type_id;
  ELSE
    -- Update path: merge values manualmente para no clobbear
    -- campos no provistos. Para MVP simplificamos: el SDK envía
    -- el snapshot completo, así que sobreescribimos directo.
    UPDATE public.objects SET
      name                   = p_name,
      properties             = p_properties,
      property_overrides     = p_property_overrides,
      confidence             = p_confidence,
      source_idempotency_key = COALESCE(p_idempotency_key, source_idempotency_key),
      updated_at             = now()
     WHERE id = v_prev.id
     RETURNING * INTO v_object;
    v_was_new := false;
  END IF;

  RETURN QUERY SELECT
    true, v_was_new, v_object.id, v_object.primary_key,
    v_object.name, v_object.properties, v_object.status, v_object.updated_at;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 2. sdk_upsert_objects_batch
-- ═══════════════════════════════════════════════════════════════════
-- Bulk atómico. Recibe jsonb array de items, cada uno con la misma
-- forma que las p_* del upsert single. All-or-nothing: cualquier
-- error en cualquier item rolloutea la batch entera (BEGIN/ROLLBACK
-- implícitos de la función).
--
-- Limit hard-coded a 1000 items por batch para evitar locks largos.
-- Si el SDK necesita más, hace varios batches.

CREATE OR REPLACE FUNCTION public.sdk_upsert_objects_batch(
  p_workspace_id   uuid,
  p_object_type_id uuid,
  p_items          jsonb,
  p_actor          text DEFAULT NULL
)
RETURNS TABLE (
  ok            boolean,
  total_count   integer,
  created_count integer,
  updated_count integer,
  results       jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item            jsonb;
  v_n               integer := 0;
  v_created         integer := 0;
  v_updated         integer := 0;
  v_results         jsonb   := '[]'::jsonb;
  v_pk              text;
  v_name            text;
  v_props           jsonb;
  v_overrides       jsonb;
  v_idemp           text;
  v_conf            real;
  v_row             record;
BEGIN
  IF p_workspace_id   IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: workspace_id is required', ERRCODE='P0001'; END IF;
  IF p_object_type_id IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: object_type_id is required', ERRCODE='P0001'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: items must be a JSON array', ERRCODE='P0001';
  END IF;
  IF jsonb_array_length(p_items) > 1000 THEN
    RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: batch size exceeds 1000 items', ERRCODE='P0001';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_n := v_n + 1;
    v_pk        := v_item->>'primary_key';
    v_name      := v_item->>'name';
    v_props     := COALESCE(v_item->'properties',         '{}'::jsonb);
    v_overrides := COALESCE(v_item->'property_overrides', '{}'::jsonb);
    v_idemp     := v_item->>'idempotency_key';
    v_conf      := COALESCE((v_item->>'confidence')::real, 1.0);

    SELECT * INTO v_row FROM public.sdk_upsert_object(
      p_workspace_id, p_object_type_id, v_pk, v_name,
      v_props, v_overrides, v_idemp, v_conf, p_actor);

    IF v_row.was_created THEN v_created := v_created + 1;
    ELSE                       v_updated := v_updated + 1;
    END IF;

    v_results := v_results || jsonb_build_object(
      'primary_key', v_row.primary_key,
      'object_id',   v_row.object_id,
      'was_created', v_row.was_created
    );
  END LOOP;

  RETURN QUERY SELECT true, v_n, v_created, v_updated, v_results;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 3. sdk_archive_object
-- ═══════════════════════════════════════════════════════════════════
-- Soft delete por id. status='archived'. Idempotente: archivar un
-- objeto ya archivado es no-op exitoso. Cascade NO se hace aquí —
-- los object_links que lo referencian quedan colgando hasta que un
-- reaper o el dev los limpie. El UI / SDK debería hacerlo explícito
-- si quiere.

CREATE OR REPLACE FUNCTION public.sdk_archive_object(
  p_object_id uuid,
  p_actor     text DEFAULT NULL
)
RETURNS public.objects
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_obj public.objects;
BEGIN
  SELECT * INTO v_obj FROM public.objects
   WHERE id = p_object_id FOR UPDATE;

  IF v_obj IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('OBJECT_NOT_FOUND: %s', p_object_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_obj.status = 'archived' THEN
    RETURN v_obj;  -- idempotent
  END IF;

  UPDATE public.objects
     SET status     = 'archived',
         updated_at = now()
   WHERE id = p_object_id
   RETURNING * INTO v_obj;

  -- Decrementar record_count (best-effort).
  UPDATE public.object_types
     SET record_count = GREATEST(COALESCE(record_count, 0) - 1, 0),
         updated_at   = now()
   WHERE id = v_obj.object_type_id;

  RETURN v_obj;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 4. sdk_create_link
-- ═══════════════════════════════════════════════════════════════════
-- Crea una edge entre dos objetos. Validations:
--   · link_type existe en workspace y status='active'
--   · ambos objetos existen, en mismo workspace que el link_type,
--     y status='active'
--   · cardinality enforcement:
--       · one_to_one    → falla si source ya tiene un link de este tipo
--                         O si target ya tiene un link de este tipo
--       · one_to_many   → falla si source ya tiene un link de este tipo
--                         (target puede recibir múltiples)
--       · many_to_one   → falla si target ya tiene un link de este tipo
--                         (source puede emitir múltiples)
--       · many_to_many  → sin restricción adicional
--
-- Idempotency replay vía source_idempotency_key. Triple uniqueness
-- (link_type, source, target) viene del índice creado en 20260700.

CREATE OR REPLACE FUNCTION public.sdk_create_link(
  p_workspace_id     uuid,
  p_link_type_id     uuid,
  p_source_object_id uuid,
  p_target_object_id uuid,
  p_properties       jsonb DEFAULT '{}'::jsonb,
  p_confidence       real  DEFAULT 1.0,
  p_idempotency_key  text  DEFAULT NULL,
  p_actor            text  DEFAULT NULL
)
RETURNS TABLE (
  ok          boolean,
  was_created boolean,
  link_id     uuid,
  link_type_id uuid,
  source_object_id uuid,
  target_object_id uuid,
  created_at  timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_lt          public.link_types;
  v_src         public.objects;
  v_tgt         public.objects;
  v_prev        public.object_links;
  v_existing    public.object_links;
  v_link        public.object_links;
  v_card        text;
  v_count       integer;
BEGIN
  -- ── Validación estructural básica ──────────────────────────
  IF p_workspace_id     IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: workspace_id is required',     ERRCODE='P0001'; END IF;
  IF p_link_type_id     IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: link_type_id is required',     ERRCODE='P0001'; END IF;
  IF p_source_object_id IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: source_object_id is required', ERRCODE='P0001'; END IF;
  IF p_target_object_id IS NULL THEN RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: target_object_id is required', ERRCODE='P0001'; END IF;
  IF p_source_object_id = p_target_object_id THEN
    RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: source and target must differ', ERRCODE='P0001';
  END IF;

  -- ── LinkType existe + workspace + active ───────────────────
  SELECT * INTO v_lt FROM public.link_types
   WHERE id = p_link_type_id FOR SHARE;
  IF v_lt IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = format('LINK_TYPE_NOT_FOUND: %s', p_link_type_id::text), ERRCODE='P0001';
  END IF;
  IF v_lt.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING MESSAGE = 'WORKSPACE_MISMATCH: link_type belongs to a different workspace', ERRCODE='P0001';
  END IF;
  IF COALESCE(v_lt.status, 'active') <> 'active' THEN
    RAISE EXCEPTION USING MESSAGE = format('LINK_TYPE_NOT_ACTIVE: %s is %s', v_lt.name, v_lt.status), ERRCODE='P0001';
  END IF;

  -- ── Source y target existen + workspace + active ───────────
  SELECT * INTO v_src FROM public.objects WHERE id = p_source_object_id FOR SHARE;
  IF v_src IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = format('OBJECT_NOT_FOUND: source %s', p_source_object_id::text), ERRCODE='P0001';
  END IF;
  IF v_src.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING MESSAGE = 'WORKSPACE_MISMATCH: source object belongs to a different workspace', ERRCODE='P0001';
  END IF;
  IF v_src.status <> 'active' THEN
    RAISE EXCEPTION USING MESSAGE = format('OBJECT_NOT_ACTIVE: source object is %s', v_src.status), ERRCODE='P0001';
  END IF;

  SELECT * INTO v_tgt FROM public.objects WHERE id = p_target_object_id FOR SHARE;
  IF v_tgt IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = format('OBJECT_NOT_FOUND: target %s', p_target_object_id::text), ERRCODE='P0001';
  END IF;
  IF v_tgt.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING MESSAGE = 'WORKSPACE_MISMATCH: target object belongs to a different workspace', ERRCODE='P0001';
  END IF;
  IF v_tgt.status <> 'active' THEN
    RAISE EXCEPTION USING MESSAGE = format('OBJECT_NOT_ACTIVE: target object is %s', v_tgt.status), ERRCODE='P0001';
  END IF;

  -- ── Idempotency replay ─────────────────────────────────────
  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.object_links
     WHERE workspace_id = p_workspace_id
       AND source_idempotency_key = p_idempotency_key
     LIMIT 1;
    IF v_prev IS NOT NULL THEN
      RETURN QUERY SELECT
        true, false, v_prev.id, v_prev.link_type_id,
        v_prev.source_object_id, v_prev.target_object_id, v_prev.created_at;
      RETURN;
    END IF;
  END IF;

  -- ── Triple uniqueness (link_type, source, target) ──────────
  SELECT * INTO v_existing FROM public.object_links
   WHERE link_type_id = p_link_type_id
     AND source_object_id = p_source_object_id
     AND target_object_id = p_target_object_id
   LIMIT 1;
  IF v_existing IS NOT NULL THEN
    -- Edge ya existe → tratamos como "creación previa exitosa"
    RETURN QUERY SELECT
      true, false, v_existing.id, v_existing.link_type_id,
      v_existing.source_object_id, v_existing.target_object_id, v_existing.created_at;
    RETURN;
  END IF;

  -- ── Cardinality enforcement ─────────────────────────────────
  v_card := COALESCE(v_lt.cardinality, 'many_to_one');

  IF v_card IN ('one_to_one', 'one_to_many') THEN
    -- Source ya tiene un link de este tipo? Falla.
    SELECT count(*) INTO v_count FROM public.object_links
     WHERE link_type_id = p_link_type_id
       AND source_object_id = p_source_object_id;
    IF v_count > 0 THEN
      RAISE EXCEPTION USING
        MESSAGE = format('CARDINALITY_VIOLATION: %s already has a %s link', v_src.name, v_card),
        ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_card IN ('one_to_one', 'many_to_one') THEN
    -- Target ya tiene un link de este tipo? Falla.
    SELECT count(*) INTO v_count FROM public.object_links
     WHERE link_type_id = p_link_type_id
       AND target_object_id = p_target_object_id;
    IF v_count > 0 THEN
      RAISE EXCEPTION USING
        MESSAGE = format('CARDINALITY_VIOLATION: %s already has a %s link', v_tgt.name, v_card),
        ERRCODE = 'P0001';
    END IF;
  END IF;

  -- ── Insert ─────────────────────────────────────────────────
  INSERT INTO public.object_links
    (link_type_id, source_object_id, target_object_id,
     properties, confidence, source_idempotency_key,
     workspace_id, created_by, user_id)
  VALUES
    (p_link_type_id, p_source_object_id, p_target_object_id,
     p_properties, p_confidence, p_idempotency_key,
     p_workspace_id, COALESCE(p_actor, 'sdk'), COALESCE(p_actor, 'sdk'))
  RETURNING * INTO v_link;

  RETURN QUERY SELECT
    true, true, v_link.id, v_link.link_type_id,
    v_link.source_object_id, v_link.target_object_id, v_link.created_at;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 5. sdk_delete_link
-- ═══════════════════════════════════════════════════════════════════
-- Hard delete por id. Idempotente: borrar un link inexistente es
-- no-op exitoso (LINK_NOT_FOUND solo si nunca existió y el caller
-- exige assert estricto via flag — para MVP, idempotente siempre).

CREATE OR REPLACE FUNCTION public.sdk_delete_link(
  p_link_id uuid,
  p_actor   text DEFAULT NULL
)
RETURNS TABLE (
  ok      boolean,
  deleted boolean,
  link_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF p_link_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE='INVALID_INPUT: link_id is required', ERRCODE='P0001';
  END IF;

  DELETE FROM public.object_links WHERE id = p_link_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  RETURN QUERY SELECT true, (v_n > 0), p_link_id;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- Grants
-- ═══════════════════════════════════════════════════════════════════
-- Mismo patrón que las RPCs de branches: visible a authenticated y
-- service_role. Los handlers TS las llaman vía supabaseAdmin.

GRANT EXECUTE ON FUNCTION public.sdk_upsert_object(uuid, uuid, text, text, jsonb, jsonb, text, real, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_upsert_objects_batch(uuid, uuid, jsonb, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_archive_object(uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_create_link(uuid, uuid, uuid, uuid, jsonb, real, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_delete_link(uuid, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';
