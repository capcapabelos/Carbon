-- ═══════════════════════════════════════════════════════════════════
-- 20260626_property_resolution_events.sql
--
-- Phase C of the schema-resolution toolkit. Adds an append-only event
-- log for every action that shapes a property's binding lifecycle:
--
--     deprecated   — reconciler stamped deprecated_at on a property
--     rebound      — user picked a new source column for a property
--     acknowledged — user accepted a breaking schema change for a dep
--
-- Why an explicit log instead of deriving from existing tables:
--
--   · `object_type_properties.deprecated_at` is a SINGLE timestamp —
--     it answers "is this deprecated NOW?" but not "when was it
--     deprecated, cleared, deprecated again?" A flapping schema
--     leaves no visible trail without an event log.
--   · Re-bind clears `deprecated_at` and overwrites `column_name`
--     in place. Without a log, every successful re-bind erases its
--     own history.
--   · Acknowledge today writes only the LAST acknowledger into
--     `schema_dependencies.metadata.lastAcknowledgedBy/At`.
--
-- The log is the source of truth for the BindingTimeline UI.
--
-- The two existing RPCs (rebind_object_type_property,
-- acknowledge_schema_dependency) are replaced via CREATE OR REPLACE
-- to insert an event row at the end of their transaction. Both RPCs
-- stay backwards-compatible at the API surface — same signature,
-- same return shape.
--
-- The reconciler (lib/datasets/reconcilers/objectType.ts) inserts
-- 'deprecated' events from Node-side code; we don't add a trigger
-- because the reconciler already has the workspace + property ids
-- in scope and a trigger would couple SQL to TS data shapes.
--
-- Tenancy: workspace_id denormalized for cheap RLS. Reads scoped to
-- workspace members. Writes deny-default for `authenticated`; only
-- service-role + the RPCs above + reconciler INSERT.
--
-- Prerequisites:
--   - public.workspaces (for FK)
--   - public.object_types, public.object_type_properties
--   - public.schema_dependencies (Phase 3a)
--   - acknowledge_schema_dependency  (20260624)
--   - rebind_object_type_property    (20260625)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.property_resolution_events;
--   (RPC bodies stay; revert by re-running 20260624 / 20260625)
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. property_resolution_events table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.property_resolution_events (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- The OT this event scopes to. Always set — every event is rooted
  -- in a single object_type even when the proximate target is a
  -- specific property or dependency.
  object_type_id  uuid        NOT NULL REFERENCES public.object_types(id) ON DELETE CASCADE,

  -- The property this event mutates. NULL for events that act at
  -- the dependency level (acknowledge fires once per dep, not once
  -- per property — every property bound to that dataset benefits).
  property_id     uuid        REFERENCES public.object_type_properties(id) ON DELETE CASCADE,

  -- The dependency this event was raised against. Always set for
  -- 'acknowledged' events. Optional for 'rebound' / 'deprecated'
  -- since those are property-scoped (the dep refresh runs after).
  dependency_id   uuid        REFERENCES public.schema_dependencies(id) ON DELETE SET NULL,

  -- The schema_version that triggered the event. For 'deprecated':
  -- the version where the column was dropped or retyped. For
  -- 'rebound': the dataset's head at rebind time. For
  -- 'acknowledged': the version being accepted.
  schema_version_id uuid REFERENCES public.dataset_schema_versions(id) ON DELETE SET NULL,

  kind            text        NOT NULL
                              CHECK (kind IN ('deprecated', 'rebound', 'acknowledged')),

  at              timestamptz NOT NULL DEFAULT now(),
  -- Clerk user id when known. Reconciler-stamped events leave NULL.
  by_user_id      text,

  -- Event-specific data. Shape per kind:
  --   deprecated  : { columnName, dataType, reason, droppedFromVersion?, retypedFrom?, retypedTo? }
  --   rebound     : { previousColumnName, previousDataType, previousDatasetId,
  --                   newColumnName, newDataType, newDatasetId, sameCompatGroup }
  --   acknowledged: { columnRefs[], previousVersionId?, newVersionId, breakReason? }
  payload         jsonb       NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_property_resolution_events_property
  ON public.property_resolution_events(property_id, at DESC)
  WHERE property_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_property_resolution_events_object_type
  ON public.property_resolution_events(object_type_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_property_resolution_events_dependency
  ON public.property_resolution_events(dependency_id, at DESC)
  WHERE dependency_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_property_resolution_events_workspace
  ON public.property_resolution_events(workspace_id);

ALTER TABLE public.property_resolution_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS property_resolution_events_select
  ON public.property_resolution_events;
CREATE POLICY property_resolution_events_select
  ON public.property_resolution_events
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS property_resolution_events_deny_writes
  ON public.property_resolution_events;
CREATE POLICY property_resolution_events_deny_writes
  ON public.property_resolution_events
  FOR INSERT TO authenticated
  WITH CHECK (false);

DROP POLICY IF EXISTS property_resolution_events_deny_updates
  ON public.property_resolution_events;
CREATE POLICY property_resolution_events_deny_updates
  ON public.property_resolution_events
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS property_resolution_events_deny_deletes
  ON public.property_resolution_events;
CREATE POLICY property_resolution_events_deny_deletes
  ON public.property_resolution_events
  FOR DELETE TO authenticated
  USING (false);


-- ──────────────────────────────────────────────────────────────────
-- 2. rebind_object_type_property — replace to log 'rebound' event
-- ──────────────────────────────────────────────────────────────────
-- Same signature + same return shape as the 20260625 version, plus
-- one INSERT into property_resolution_events at the end of the
-- transaction. The event captures the from/to state so the timeline
-- can render the diff without re-querying the property.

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
  v_old_data_type    text;
  v_target_dataset   uuid;
  v_target_data_type text;
  v_workspace_id     uuid;
  v_new_column_name  text;
  v_head_version_id  uuid;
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
         p.data_type,
         ot.workspace_id
    INTO v_object_type_id,
         v_old_column,
         v_old_dataset_id,
         v_old_data_type,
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

  v_target_data_type := COALESCE(p_new_data_type, v_old_data_type);

  UPDATE public.object_type_properties
     SET column_name        = v_new_column_name,
         data_type          = v_target_data_type,
         source_dataset_id  = v_target_dataset,
         deprecated_at      = NULL,
         deprecation_reason = NULL
   WHERE id = p_property_id;

  -- Resolve the head version of the target dataset for the event
  -- payload. Best-effort: NULL if the dataset has no version pointer
  -- yet (rare — only datasets that never had a schema written).
  IF v_target_dataset IS NOT NULL THEN
    SELECT current_schema_version_id
      INTO v_head_version_id
      FROM public.datasets
     WHERE id = v_target_dataset;
  END IF;

  INSERT INTO public.property_resolution_events
    (workspace_id, object_type_id, property_id, dependency_id,
     schema_version_id, kind, by_user_id, payload)
  VALUES
    (v_workspace_id,
     v_object_type_id,
     p_property_id,
     NULL,
     v_head_version_id,
     'rebound',
     p_rebound_by,
     jsonb_build_object(
       'previousColumnName', v_old_column,
       'previousDataType',   v_old_data_type,
       'previousDatasetId',  v_old_dataset_id,
       'newColumnName',      v_new_column_name,
       'newDataType',        v_target_data_type,
       'newDatasetId',       v_target_dataset,
       'crossDataset',       (v_old_dataset_id IS DISTINCT FROM v_target_dataset),
       'typeChanged',        (v_old_data_type IS DISTINCT FROM v_target_data_type)
     ));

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
-- 3. acknowledge_schema_dependency — replace to log 'acknowledged'
-- ──────────────────────────────────────────────────────────────────
-- Same signature + same return shape. Adds an event row capturing
-- the dependency state at acknowledge time so the timeline can show
-- what the user accepted.

CREATE OR REPLACE FUNCTION public.acknowledge_schema_dependency(
  p_dependency_id   uuid,
  p_workspace_id    uuid,
  p_version_id      uuid DEFAULT NULL,
  p_acknowledged_by text DEFAULT NULL
)
RETURNS TABLE (
  health_status                text,
  last_acknowledged_version_id uuid
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_dataset_id            uuid;
  v_object_type_id        uuid;
  v_consumer_kind         text;
  v_target_version        uuid;
  v_previous_version      uuid;
  v_previous_break_reason jsonb;
  v_existing_meta         jsonb;
  v_column_refs           jsonb;
BEGIN
  SELECT dataset_id,
         consumer_kind,
         consumer_id,
         last_acknowledged_version_id,
         last_break_reason,
         to_jsonb(column_refs)
    INTO v_dataset_id,
         v_consumer_kind,
         v_object_type_id,
         v_previous_version,
         v_previous_break_reason,
         v_column_refs
    FROM public.schema_dependencies
   WHERE id = p_dependency_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DEPENDENCY_NOT_FOUND: %s', p_dependency_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF p_version_id IS NULL THEN
    SELECT current_schema_version_id
      INTO v_target_version
      FROM public.datasets
     WHERE id = v_dataset_id;
  ELSE
    v_target_version := p_version_id;
  END IF;

  SELECT metadata INTO v_existing_meta
    FROM public.schema_dependencies
   WHERE id = p_dependency_id;
  IF v_existing_meta IS NULL THEN
    v_existing_meta := '{}'::jsonb;
  END IF;
  v_existing_meta := jsonb_set(
    v_existing_meta,
    '{lastAcknowledgedBy}',
    to_jsonb(COALESCE(p_acknowledged_by, '')),
    true
  );
  v_existing_meta := jsonb_set(
    v_existing_meta,
    '{lastAcknowledgedAt}',
    to_jsonb(now()::text),
    true
  );

  UPDATE public.schema_dependencies
     SET health_status                = 'healthy',
         last_acknowledged_version_id = v_target_version,
         last_break_reason            = NULL,
         metadata                     = v_existing_meta,
         updated_at                   = now()
   WHERE id = p_dependency_id;

  -- Only log events for object_type consumers — that's the only
  -- consumer kind whose properties carry the resolution UI today.
  -- Other consumers (dashboards, ML, etc.) acknowledge through
  -- their own surfaces and don't need this log.
  IF v_consumer_kind = 'object_type' THEN
    INSERT INTO public.property_resolution_events
      (workspace_id, object_type_id, property_id, dependency_id,
       schema_version_id, kind, by_user_id, payload)
    VALUES
      (p_workspace_id,
       v_object_type_id,
       NULL,
       p_dependency_id,
       v_target_version,
       'acknowledged',
       p_acknowledged_by,
       jsonb_build_object(
         'columnRefs',         v_column_refs,
         'previousVersionId',  v_previous_version,
         'newVersionId',       v_target_version,
         'breakReason',        v_previous_break_reason
       ));
  END IF;

  RETURN QUERY
    SELECT sd.health_status, sd.last_acknowledged_version_id
      FROM public.schema_dependencies sd
     WHERE sd.id = p_dependency_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.acknowledge_schema_dependency(uuid, uuid, uuid, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table: property_resolution_events — append-only forensic log.
-- + 4 indices on (property_id, at), (object_type_id, at),
--   (dependency_id, at), (workspace_id).
-- + RLS: workspace-scoped reads, deny-default writes.
-- + 2 RPC replacements (rebind, acknowledge) that write events at
--   the end of their transaction. Signatures unchanged.
-- + Reconciler-side 'deprecated' events are inserted from
--   lib/datasets/reconcilers/objectType.ts (not from SQL) since
--   that's where the workspace + property ids are already in scope.
-- ═══════════════════════════════════════════════════════════════════
