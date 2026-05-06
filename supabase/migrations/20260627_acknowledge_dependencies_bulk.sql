-- ═══════════════════════════════════════════════════════════════════
-- 20260627_acknowledge_dependencies_bulk.sql
--
-- Phase D — bulk acknowledge for an object_type's full schema
-- dependency set. Lets the operator clear every pending break for
-- one OT in a single round-trip ("I know my schema changed, accept
-- the new state — I don't want to rebind").
--
-- Why this exists separately from acknowledge_schema_dependency:
--   · The single-dep RPC is fine for one-off fixes but yields N
--     round-trips for N deps. With multi-dataset OTs (a typical
--     refactor scenario) that becomes a bottleneck both for the
--     network and for clear-event-log emission.
--   · A single transaction lets us write all events at once and
--     return a clean count for the toast-notification path.
--
-- Behaviour per dependency:
--   skip when the dep is already acknowledged at head AND has no
--   pending break_reason. Idempotent: re-running the RPC on an
--   already-clean OT is a no-op (returns 0).
--
-- Otherwise: advances last_acknowledged_version_id to the dataset's
-- current head, clears last_break_reason, flips health_status to
-- 'healthy', stamps lastAcknowledgedBy/At into metadata, and inserts
-- one 'acknowledged' event into property_resolution_events with
-- payload.bulk = true so the timeline can render bulk acks
-- distinctly.
--
-- Tenancy: SECURITY INVOKER + workspace match enforced inside the
-- FOR UPDATE select.
--
-- Prerequisites:
--   - public.schema_dependencies (Phase 3a)
--   - public.property_resolution_events (Phase C, 20260626)
--   - acknowledge_schema_dependency (20260624 → 20260626 v2)
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.acknowledge_dependencies_by_version(uuid, uuid, text);
-- ═══════════════════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.acknowledge_dependencies_by_version(
  p_object_type_id  uuid,
  p_workspace_id    uuid,
  p_acknowledged_by text DEFAULT NULL
)
RETURNS TABLE (
  acknowledged_count integer,
  skipped_count      integer,
  dependency_ids     uuid[]
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_dep              record;
  v_acked_count      integer := 0;
  v_skipped_count    integer := 0;
  v_dep_ids          uuid[]  := ARRAY[]::uuid[];
  v_target_version   uuid;
  v_existing_meta    jsonb;
  v_object_workspace uuid;
BEGIN
  -- Verify the OT belongs to the caller's workspace before iterating
  -- its deps. Without this an attacker could pass any OT id and the
  -- per-dep workspace check would still let through reads that
  -- weren't theirs (the per-row FOR UPDATE filters by workspace_id
  -- already, so this is belt-and-suspenders).
  SELECT workspace_id INTO v_object_workspace
    FROM public.object_types
   WHERE id = p_object_type_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('OBJECT_TYPE_NOT_FOUND: %s', p_object_type_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_object_workspace <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = 'WORKSPACE_MISMATCH',
      ERRCODE = 'P0001';
  END IF;

  -- Iterate every schema_dependency for this OT in the workspace.
  FOR v_dep IN
    SELECT id,
           dataset_id,
           last_acknowledged_version_id,
           last_break_reason,
           metadata,
           column_refs,
           health_status
      FROM public.schema_dependencies
     WHERE consumer_kind = 'object_type'
       AND consumer_id   = p_object_type_id
       AND workspace_id  = p_workspace_id
     FOR UPDATE
  LOOP
    -- Resolve the target dataset's current head version.
    SELECT current_schema_version_id
      INTO v_target_version
      FROM public.datasets
     WHERE id = v_dep.dataset_id;

    -- Skip if dataset has no head (rare — only datasets that never
    -- had a schema written), OR if the dep is already at head AND
    -- has no break_reason (idempotent re-run path).
    IF v_target_version IS NULL THEN
      v_skipped_count := v_skipped_count + 1;
      CONTINUE;
    END IF;

    IF v_dep.last_acknowledged_version_id = v_target_version
       AND v_dep.last_break_reason IS NULL
       AND v_dep.health_status = 'healthy' THEN
      v_skipped_count := v_skipped_count + 1;
      CONTINUE;
    END IF;

    -- Stamp metadata.
    v_existing_meta := COALESCE(v_dep.metadata, '{}'::jsonb);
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
     WHERE id = v_dep.id;

    INSERT INTO public.property_resolution_events
      (workspace_id, object_type_id, dependency_id, schema_version_id,
       kind, by_user_id, payload)
    VALUES
      (p_workspace_id,
       p_object_type_id,
       v_dep.id,
       v_target_version,
       'acknowledged',
       p_acknowledged_by,
       jsonb_build_object(
         'columnRefs',         to_jsonb(v_dep.column_refs),
         'previousVersionId',  v_dep.last_acknowledged_version_id,
         'newVersionId',       v_target_version,
         'breakReason',        v_dep.last_break_reason,
         'bulk',               true
       ));

    v_acked_count := v_acked_count + 1;
    v_dep_ids := array_append(v_dep_ids, v_dep.id);
  END LOOP;

  RETURN QUERY SELECT v_acked_count, v_skipped_count, v_dep_ids;
END;
$$;

GRANT EXECUTE ON FUNCTION public.acknowledge_dependencies_by_version(uuid, uuid, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 RPC: acknowledge_dependencies_by_version — bulk-acknowledge
--   every schema_dependency for an object_type in one transaction.
-- + Idempotent: skips deps already at head with no break_reason.
-- + Inserts one 'acknowledged' event per affected dep, with
--   payload.bulk = true so the timeline can flag bulk operations.
-- + Returns (acknowledged_count, skipped_count, dependency_ids[]) so
--   the API can render a precise toast.
-- ═══════════════════════════════════════════════════════════════════
