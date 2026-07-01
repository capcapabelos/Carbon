-- ═══════════════════════════════════════════════════════════════════
-- 20261228_objects_base_properties.sql
--
-- Stage 1 · Fase 3 · Track A — decouple the ONTOLOGY from dataset_rows.
--
-- The `objects_resolved` view and the two auto-link functions merged/read the
-- dataset row's JSONB live via `LEFT JOIN dataset_rows dr ON dr.id = o.dataset_row_id`.
-- A SQL view/trigger cannot read Iceberg, so instead of joining dataset_rows we
-- DENORMALISE the row data into a new `objects.base_properties` column (the
-- pre-materialised `dr.data`), populated by the sync writers (objects.sync +
-- handleBulkCreate) which now source rows from Iceberg. The view and functions
-- then read base_properties, and the ontology stops touching dataset_rows.
--
-- Behaviour-preserving: base_properties == dr.data, so the resolved `properties`
-- output and the auto-link FK resolution are identical. dataset_row_id is KEPT
-- (still used by row edit/delete cascade, data-lineage, and as the object↔row
-- provenance link) — only the dataset_rows JOIN is removed.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. New column + one-time backfill from dataset_rows (last PG read) ──
ALTER TABLE public.objects
  ADD COLUMN IF NOT EXISTS base_properties jsonb;

UPDATE public.objects o
   SET base_properties = dr.data
  FROM public.dataset_rows dr
 WHERE dr.id = o.dataset_row_id
   AND o.base_properties IS NULL;

-- ── 2. Rewrite objects_resolved: read base_properties, drop the join ──
-- Same 14 columns + same CASE as the live view (security_invoker preserved for
-- RLS), swapping dr.data → o.base_properties. The ELSE branch keeps o.properties
-- for SDK-native / manually-created objects (no dataset_row_id / no base_properties).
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
    WHEN o.dataset_row_id IS NOT NULL
         AND o.base_properties IS NOT NULL
         AND o.base_properties <> '{}'::jsonb
      THEN o.base_properties || COALESCE(o.property_overrides, '{}'::jsonb)
    ELSE o.properties
  END AS properties
FROM public.objects o;

-- ── 3. Auto-link trigger function: FK from base_properties, no dataset_rows ──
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
    -- Fase 3: FK value from the denormalised base_properties (was dr.data),
    -- falling back to properties / property_overrides. No dataset_rows read.
    v_fk_value := COALESCE(
      NEW.base_properties     ->> v_lt.foreign_key_column,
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
    WHERE o.object_type_id = v_lt.source_type_id
      AND o.workspace_id   = NEW.workspace_id
      AND o.status = 'active'
      AND (
        COALESCE(
          o.base_properties     ->> v_lt.foreign_key_column,
          o.properties          ->> v_lt.foreign_key_column,
          o.property_overrides  ->> v_lt.foreign_key_column
        ) = NEW.primary_key
        OR lower(trim(COALESCE(
          o.base_properties     ->> v_lt.foreign_key_column,
          o.properties          ->> v_lt.foreign_key_column,
          o.property_overrides  ->> v_lt.foreign_key_column
        ))) = lower(trim(NEW.primary_key))
      )
    ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$function$;

-- ── 4. Batch variant (link-type editor): same base_properties swap ──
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
             o.base_properties     ->> v_lt.foreign_key_column,
             o.properties          ->> v_lt.foreign_key_column,
             o.property_overrides  ->> v_lt.foreign_key_column
           ) AS fk_val
    FROM objects o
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

-- Nudge PostgREST's schema cache (view + functions changed).
NOTIFY pgrst, 'reload schema';
