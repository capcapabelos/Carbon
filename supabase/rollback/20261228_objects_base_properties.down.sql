-- ═══════════════════════════════════════════════════════════════════
-- ROLLBACK for 20261228_objects_base_properties.sql  (Fase 3 · Track A)
--
-- NOT a forward migration — lives in supabase/rollback/ so the Supabase CLI does
-- NOT auto-apply it. Run manually only to revert Track A: restores the
-- dataset_rows-joining objects_resolved view + the two dataset_rows-reading link
-- functions to their prior definitions (20260603 / 20260511), then drops the
-- base_properties column.
--
-- PREREQUISITE: revert the code that writes objects.base_properties FIRST
-- (app/api/model/objects/sync.ts + route.ts handleBulkCreate), else new object
-- writes will fail on the dropped column. dataset_rows must still hold the rows
-- (the view/functions read dr.data again).
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Restore objects_resolved (20260603 — LEFT JOIN dataset_rows) ──
CREATE OR REPLACE VIEW public.objects_resolved
  WITH (security_invoker = on) AS
SELECT
  o.id,
  o.object_type_id,
  o.workspace_id,
  o.user_id,
  o.name,
  o.primary_key,
  o.dataset_row_id,
  o.confidence,
  o.status,
  o.created_by,
  o.created_at,
  o.updated_at,
  o.source_dataset_ids,
  CASE
    WHEN o.dataset_row_id IS NOT NULL AND dr.data IS NOT NULL
      THEN dr.data || COALESCE(o.property_overrides, '{}'::jsonb)
    ELSE o.properties
  END AS properties
FROM objects o
LEFT JOIN dataset_rows dr ON dr.id = o.dataset_row_id;

-- ── 2. Restore fn_instantiate_links_for_new_objects (20260511) ──
CREATE OR REPLACE FUNCTION public.fn_instantiate_links_for_new_objects()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_lt RECORD;
  v_fk_value TEXT;
  v_target_id UUID;
BEGIN
  FOR v_lt IN
    SELECT lt.id, lt.target_type_id, lt.foreign_key_column,
           lt.workspace_id, lt.created_by
    FROM link_types lt
    WHERE lt.source_type_id = NEW.object_type_id
      AND lt.workspace_id    = NEW.workspace_id
      AND lt.foreign_key_column IS NOT NULL
      AND lt.foreign_key_column != ''
      AND lt.status = 'active'
  LOOP
    v_fk_value := COALESCE(
      (SELECT dr.data ->> v_lt.foreign_key_column FROM dataset_rows dr WHERE dr.id = NEW.dataset_row_id),
      NEW.properties          ->> v_lt.foreign_key_column,
      NEW.property_overrides  ->> v_lt.foreign_key_column
    );

    IF v_fk_value IS NULL OR v_fk_value = '' THEN CONTINUE; END IF;

    SELECT id INTO v_target_id
    FROM objects
    WHERE object_type_id = v_lt.target_type_id
      AND workspace_id   = NEW.workspace_id
      AND (primary_key = v_fk_value OR lower(trim(primary_key)) = lower(trim(v_fk_value)))
      AND status = 'active'
    LIMIT 1;

    IF v_target_id IS NULL THEN CONTINUE; END IF;

    INSERT INTO object_links (
      link_type_id, source_object_id, target_object_id,
      workspace_id, user_id, confidence, created_by
    )
    VALUES (
      v_lt.id, NEW.id, v_target_id,
      NEW.workspace_id, NEW.user_id, 1.0, 'auto-fk'
    )
    ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING;
  END LOOP;

  FOR v_lt IN
    SELECT lt.id, lt.source_type_id, lt.foreign_key_column,
           lt.workspace_id, lt.created_by
    FROM link_types lt
    WHERE lt.target_type_id = NEW.object_type_id
      AND lt.workspace_id    = NEW.workspace_id
      AND lt.foreign_key_column IS NOT NULL
      AND lt.foreign_key_column != ''
      AND lt.status = 'active'
  LOOP
    INSERT INTO object_links (
      link_type_id, source_object_id, target_object_id,
      workspace_id, user_id, confidence, created_by
    )
    SELECT v_lt.id, o.id, NEW.id,
           o.workspace_id, o.user_id, 1.0, 'auto-fk'
    FROM objects o
    LEFT JOIN dataset_rows dr ON dr.id = o.dataset_row_id
    WHERE o.object_type_id = v_lt.source_type_id
      AND o.workspace_id   = NEW.workspace_id
      AND o.status = 'active'
      AND (
        COALESCE(
          dr.data               ->> v_lt.foreign_key_column,
          o.properties          ->> v_lt.foreign_key_column,
          o.property_overrides  ->> v_lt.foreign_key_column
        ) = NEW.primary_key
        OR lower(trim(COALESCE(
          dr.data               ->> v_lt.foreign_key_column,
          o.properties          ->> v_lt.foreign_key_column,
          o.property_overrides  ->> v_lt.foreign_key_column
        ))) = lower(trim(NEW.primary_key))
      )
    ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$function$;

-- ── 3. Restore fn_instantiate_links_for_type (20260511) ──
CREATE OR REPLACE FUNCTION public.fn_instantiate_links_for_type(p_link_type_id uuid)
RETURNS TABLE(created integer, skipped integer)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_lt RECORD;
  v_created INT := 0;
  v_skipped INT := 0;
  v_src RECORD;
  v_target_id UUID;
BEGIN
  SELECT lt.id, lt.workspace_id, lt.created_by, lt.source_type_id, lt.target_type_id,
         lt.foreign_key_column, lt.cardinality
  INTO v_lt
  FROM link_types lt
  WHERE lt.id = p_link_type_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  IF v_lt.foreign_key_column IS NULL OR v_lt.foreign_key_column = '' THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  FOR v_src IN
    SELECT o.id AS obj_id,
           o.workspace_id AS ws_id,
           o.user_id      AS src_user_id,
           COALESCE(
             dr.data               ->> v_lt.foreign_key_column,
             o.properties          ->> v_lt.foreign_key_column,
             o.property_overrides  ->> v_lt.foreign_key_column
           ) AS fk_val
    FROM objects o
    LEFT JOIN dataset_rows dr ON dr.id = o.dataset_row_id
    WHERE o.object_type_id = v_lt.source_type_id
      AND o.workspace_id   = v_lt.workspace_id
      AND o.status = 'active'
  LOOP
    IF v_src.fk_val IS NULL OR v_src.fk_val = '' THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    SELECT id INTO v_target_id
    FROM objects
    WHERE object_type_id = v_lt.target_type_id
      AND workspace_id   = v_lt.workspace_id
      AND primary_key    = v_src.fk_val
      AND status = 'active'
    LIMIT 1;

    IF v_target_id IS NULL THEN
      SELECT id INTO v_target_id
      FROM objects
      WHERE object_type_id = v_lt.target_type_id
        AND workspace_id   = v_lt.workspace_id
        AND lower(trim(primary_key)) = lower(trim(v_src.fk_val))
        AND status = 'active'
      LIMIT 1;
    END IF;

    IF v_target_id IS NULL THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    INSERT INTO object_links (
      link_type_id, source_object_id, target_object_id,
      workspace_id, user_id, confidence, created_by
    ) VALUES (
      v_lt.id, v_src.obj_id, v_target_id,
      v_src.ws_id, v_src.src_user_id, 1.0, 'auto-fk'
    )
    ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING;

    IF FOUND THEN
      v_created := v_created + 1;
    END IF;
  END LOOP;

  RETURN QUERY SELECT v_created, v_skipped;
END;
$function$;

-- ── 4. Drop the column (DESTRUCTIVE — omit to keep the denormalised data) ──
ALTER TABLE public.objects DROP COLUMN IF EXISTS base_properties;

NOTIFY pgrst, 'reload schema';
