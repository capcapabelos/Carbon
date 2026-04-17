-- ═══════════════════════════════════════════════════════════════════
-- 20260511_fix_instantiate_links_workspaces.sql
--
-- Updates two legacy functions that still referenced the dropped
-- `link_types.user_id` column.  The workspaces migration renamed it
-- to `created_by` and introduced `link_types.workspace_id` /
-- `object_links.workspace_id`.  The functions were silently broken
-- until a new caller (the ActionType wrapper) started inserting
-- objects programmatically — the trigger
-- `trg_instantiate_links_for_new_object` fires AFTER INSERT and
-- aborts the whole insert with:
--
--     column lt.user_id does not exist     (42703)
--
-- Fix strategy:
--   • Filter link_types by workspace_id (workspace_id is NOT NULL
--     on both objects and link_types after 20260421).
--   • Include workspace_id in every object_links INSERT so the new
--     NOT NULL constraint is satisfied.
--   • Keep `user_id` in the object_links insert — it remains as a
--     legacy column for backwards compatibility.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Trigger function: fires on every INSERT into objects ───────
CREATE OR REPLACE FUNCTION public.fn_instantiate_links_for_new_objects()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  v_lt RECORD;
  v_fk_value TEXT;
  v_target_id UUID;
BEGIN
  -- This type is the SOURCE of some FK-backed link type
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

  -- This type is the TARGET of some FK-backed link type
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


-- ── 2. Batch variant: invoked manually / from link-type editor ────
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

-- Nudge PostgREST's schema cache.
NOTIFY pgrst, 'reload schema';
