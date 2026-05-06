-- ═══════════════════════════════════════════════════════════════════
-- 20260628_link_type_schema_resolution.sql
--
-- Phase E — extends the schema-resolution paradigm to link_types.
--
-- The 3 join methods carry distinct break vectors:
--
--   fk             — link.foreign_key_column lives on the source
--                    object_type's backing dataset. Dropped/retyped
--                    columns silently break the auto-link trigger.
--   backing_object — m2m via a third object_type. Breaks cascade
--                    through that OT's own resolution flow (Phases
--                    A-D); the link itself doesn't need its own
--                    rebind path.
--   join_table     — m2m via a junction dataset. Out of scope for
--                    Phase E; banner-only detection lives in the UI.
--
-- This migration owns the cross-cutting plumbing for ALL three:
--
--   1. Allow consumer_kind = 'link_type' on schema_dependencies.
--   2. Track resolution events keyed by link_type_id.
--   3. Provide an atomic rebind RPC for the dominant fk case.
--   4. Backfill schema_dependencies for every existing fk-style
--      link_type so the next reconciliation pass picks them up
--      without a write-trigger to seed.
--
-- The reconciler-side hook + api wiring is handled in TS so the
-- usual lib/datasets/refresh* + RPC orchestration patterns hold.
--
-- Tenancy: SECURITY INVOKER on the new RPC, workspace verification
-- inside the FOR UPDATE select.
--
-- Prerequisites:
--   - public.schema_dependencies (Phase 3a, 20260622)
--   - public.property_resolution_events (Phase C, 20260626)
--   - public.link_types
--
-- Rollback (reverse order):
--   DROP FUNCTION IF EXISTS public.rebind_link_type_foreign_key(uuid, uuid, text, text);
--   ALTER TABLE public.property_resolution_events DROP COLUMN IF EXISTS link_type_id;
--   ALTER TABLE public.schema_dependencies
--     DROP CONSTRAINT IF EXISTS schema_dependencies_consumer_kind_check;
--   ALTER TABLE public.schema_dependencies
--     ADD CONSTRAINT schema_dependencies_consumer_kind_check
--       CHECK (consumer_kind IN (
--         'object_type', 'dashboard_widget', 'graph_catalog',
--         'ml_training_run', 'action_type_binding', 'notebook_pin'));
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. schema_dependencies — extend consumer_kind vocabulary
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.schema_dependencies
  DROP CONSTRAINT IF EXISTS schema_dependencies_consumer_kind_check;
ALTER TABLE public.schema_dependencies
  ADD CONSTRAINT schema_dependencies_consumer_kind_check
    CHECK (consumer_kind IN (
      'object_type',
      'dashboard_widget',
      'graph_catalog',
      'ml_training_run',
      'action_type_binding',
      'notebook_pin',
      'link_type'
    ));


-- ──────────────────────────────────────────────────────────────────
-- 2. property_resolution_events — link_type column + indexes
-- ──────────────────────────────────────────────────────────────────
-- The events table started as property-only (Phase C). For link_types
-- we add a sibling pointer instead of a parallel table — the kind
-- enum (deprecated/rebound/acknowledged) applies cleanly to both
-- and unifying lets the timeline UI render either kind from the same
-- source. `object_type_id` stays NOT NULL on the table; for link
-- events we store the SOURCE OT (lt.source_type_id) so workspace
-- scoping continues to work via the existing FK chain.

ALTER TABLE public.property_resolution_events
  ADD COLUMN IF NOT EXISTS link_type_id uuid
    REFERENCES public.link_types(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_property_resolution_events_link_type
  ON public.property_resolution_events(link_type_id, at DESC)
  WHERE link_type_id IS NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 3. RPC: rebind_link_type_foreign_key
-- ──────────────────────────────────────────────────────────────────
-- Atomic FK rebind with workspace tenancy + event log emission.
-- Mirrors rebind_object_type_property's contract:
--   · Locks the link_types row + reads parent OT workspace.
--   · Verifies the new column is non-empty.
--   · Updates link_types.foreign_key_column.
--   · Inserts a 'rebound' event with link_type_id set so the
--     timeline can attribute it to this link.
--   · Returns the previous column for the caller's deps refresh
--     payload (refresh logic lives in TS, not here, since it
--     re-reads the source OT's dataset_id).
--
-- The link_types table schema doesn't carry deprecated_at — links
-- are never silently disabled, only their schema dependency goes
-- broken/degraded. So this RPC doesn't have property-style
-- "deprecated_at = null" cleanup; the dep refresh that follows
-- this RPC computes new health.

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

  -- Resolve source OT's primary dataset for the event payload. May
  -- be NULL on multi-dataset OTs that don't carry a legacy
  -- object_types.dataset_id — that's fine, the event still records
  -- the rebind, only the schema_version_id pin is skipped.
  SELECT dataset_id INTO v_source_ds
    FROM public.object_types
   WHERE id = v_source_type_id;

  UPDATE public.link_types
     SET foreign_key_column = v_new_fk,
         updated_at         = now()
   WHERE id = p_link_type_id;

  INSERT INTO public.property_resolution_events
    (workspace_id, object_type_id, link_type_id, dependency_id,
     schema_version_id, kind, by_user_id, payload)
  VALUES
    (v_workspace_id,
     v_source_type_id,    -- workspace scoping anchor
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
-- 4. Backfill schema_dependencies for existing fk-style link_types
-- ──────────────────────────────────────────────────────────────────
-- Walks every link_type whose join_method resolves to 'fk':
--   - metadata.join_method IS NOT IN ('backing_object','join_table')
--   - foreign_key_column IS NOT NULL
-- and whose source OT has a primary dataset_id. Inserts one
-- schema_dependencies row per link with:
--   consumer_kind = 'link_type'
--   consumer_id   = lt.id
--   dataset_id    = source_ot.dataset_id
--   column_refs   = ARRAY[lt.foreign_key_column]
--   pinned_version_id / last_acknowledged_version_id = dataset head
--
-- ON CONFLICT (the (consumer_kind, consumer_id, dataset_id) unique
-- key from 20260622) DO NOTHING — re-running this migration is a
-- no-op. The TS write-path takes over for new/updated links.
--
-- Backing-object and join-table links are NOT registered here.
-- backing-object inherits health from its backing OT; join-table
-- registration ships when its rebind UX does.

INSERT INTO public.schema_dependencies (
  workspace_id,
  consumer_kind,
  consumer_id,
  dataset_id,
  pinned_version_id,
  last_acknowledged_version_id,
  column_refs,
  follow_mode,
  metadata
)
SELECT
  lt.workspace_id,
  'link_type'::text,
  lt.id,
  ot.dataset_id,
  d.current_schema_version_id,
  d.current_schema_version_id,
  jsonb_build_array(lt.foreign_key_column),
  'auto_compatible'::text,
  jsonb_build_object(
    'cardinality',         lt.cardinality,
    'sourceTypeId',        lt.source_type_id,
    'targetTypeId',        lt.target_type_id,
    'backfilledAt',        now()::text
  )
FROM public.link_types lt
JOIN public.object_types ot ON ot.id = lt.source_type_id
LEFT JOIN public.datasets d ON d.id = ot.dataset_id
WHERE lt.foreign_key_column IS NOT NULL
  AND lt.foreign_key_column <> ''
  AND ot.dataset_id IS NOT NULL
  AND COALESCE(lt.metadata->>'join_method', 'fk') NOT IN ('backing_object', 'join_table')
ON CONFLICT (consumer_kind, consumer_id, dataset_id) DO NOTHING;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + CHECK constraint on schema_dependencies extended to include
--   'link_type' (drop + re-add to extend the IN list).
-- + property_resolution_events.link_type_id added (FK to link_types,
--   ON DELETE CASCADE) + partial index on (link_type_id, at DESC).
-- + 1 RPC: rebind_link_type_foreign_key — atomic FK rebind that
--   logs a 'rebound' event with consumer='link_type' in payload.
-- + Backfill: every fk-style link_type with a primary source dataset
--   gets a schema_dependencies row at the dataset's current head,
--   so the reconciler picks them up on the next schema commit.
-- ═══════════════════════════════════════════════════════════════════
