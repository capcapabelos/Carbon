-- ═══════════════════════════════════════════════════════════════════
-- 20260624_schema_health_reconciliation.sql
--
-- Phase 5 of the schema-enforcement paradigm — reconciliation
-- infrastructure. Builds on Phase 3's `schema_dependencies` (which
-- knows WHO depends on WHAT) by adding a HEALTH state per
-- dependency, plus the artifacts needed for the ontology layer
-- (object_type_properties) to carry their own deprecation status.
--
-- The architecture:
--
--   1. Every schema_dependencies row gains a `health_status` lifecycle:
--        healthy   — bound dataset's current head fits the consumer's
--                    column refs (or the consumer has acknowledged the
--                    last breaking version).
--        degraded  — the head differs but compatibly (additive
--                    columns, same-compatGroup type changes). The
--                    consumer keeps working but ops should know.
--        broken    — at least one column ref was dropped, or had a
--                    cross-compatGroup type change.
--      Updated by lib/datasets/reconcileSchemaImpact.ts on every
--      `record_dataset_schema_version` call (Phase 3e hook).
--
--   2. Object_type_properties gain `deprecated_at` + `deprecation_reason`.
--      When the reconciler determines a property's source column was
--      dropped or incompatibly typed, it stamps these so the UI can
--      render the property as deprecated without removing it
--      (preserving history + letting the user explicitly resolve).
--
--   3. A SECURITY INVOKER RPC `acknowledge_schema_dependency` lets a
--      workspace member explicitly accept a breaking change — flips
--      health_status back to 'healthy' and advances
--      last_acknowledged_version_id to the dataset's current head.
--      The next breaking commit re-flags it.
--
-- Tenancy: same pattern as the rest of the schema_dependencies
-- table. Service-role bypasses RLS; the RPC verifies workspace_id
-- inside its FOR UPDATE select.
--
-- Idempotency: every statement uses IF NOT EXISTS / OR REPLACE-ish.
--
-- Prerequisites:
--   - public.schema_dependencies (Phase 3a)
--   - public.dataset_schema_versions (Phase 2)
--   - public.object_type_properties
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.acknowledge_schema_dependency(uuid, uuid, uuid, text);
--   ALTER TABLE public.schema_dependencies
--     DROP COLUMN IF EXISTS last_health_check_at,
--     DROP COLUMN IF EXISTS last_break_reason,
--     DROP COLUMN IF EXISTS health_status;
--   ALTER TABLE public.object_type_properties
--     DROP COLUMN IF EXISTS deprecation_reason,
--     DROP COLUMN IF EXISTS deprecated_at;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. schema_dependencies — health lifecycle
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.schema_dependencies
  ADD COLUMN IF NOT EXISTS health_status text NOT NULL DEFAULT 'healthy';

ALTER TABLE public.schema_dependencies
  DROP CONSTRAINT IF EXISTS schema_dependencies_health_status_check;
ALTER TABLE public.schema_dependencies
  ADD CONSTRAINT schema_dependencies_health_status_check
    CHECK (health_status IN ('healthy', 'degraded', 'broken'));

ALTER TABLE public.schema_dependencies
  ADD COLUMN IF NOT EXISTS last_break_reason jsonb;

ALTER TABLE public.schema_dependencies
  ADD COLUMN IF NOT EXISTS last_health_check_at timestamptz;

-- Partial index that powers "show me everything broken in this
-- workspace" queries without scanning the healthy majority. Hot
-- path for the upcoming notifications endpoint.
CREATE INDEX IF NOT EXISTS idx_schema_dependencies_unhealthy
  ON public.schema_dependencies(workspace_id, dataset_id)
  WHERE health_status <> 'healthy';


-- ──────────────────────────────────────────────────────────────────
-- 2. object_type_properties — deprecation marker
-- ──────────────────────────────────────────────────────────────────
-- `deprecated_at` is set ONCE by the reconciler (idempotent — only
-- when currently NULL) so a flapping schema doesn't bounce the
-- timestamp. `deprecation_reason` is refreshed every time so the
-- latest cause is visible.
--
-- We deliberately keep `enabled` separate. `enabled` is the user's
-- own toggle (manual hide/show). `deprecated_at` is the system's
-- signal that the underlying data binding is stale. The two carry
-- different meaning and can coexist (a property can be user-enabled
-- AND system-deprecated; the UI shows both states distinctly).

ALTER TABLE public.object_type_properties
  ADD COLUMN IF NOT EXISTS deprecated_at      timestamptz;
ALTER TABLE public.object_type_properties
  ADD COLUMN IF NOT EXISTS deprecation_reason text;

CREATE INDEX IF NOT EXISTS idx_object_type_properties_deprecated
  ON public.object_type_properties(object_type_id)
  WHERE deprecated_at IS NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 3. RPC: acknowledge_schema_dependency
-- ──────────────────────────────────────────────────────────────────
-- Flips `health_status` back to 'healthy', advances
-- `last_acknowledged_version_id` to the supplied version (defaults
-- to the dataset's current head), and clears `last_break_reason`.
-- The next breaking schema_version will re-flag the row.
--
-- Argument shape:
--   p_dependency_id   the schema_dependencies row.
--   p_workspace_id    must match the row's workspace_id.
--   p_version_id      optional explicit version to ack against;
--                     when NULL, uses the dataset's current head.
--   p_acknowledged_by clerk user_id of whoever acked. Stored in
--                     metadata for audit; not its own column to
--                     keep the table lean.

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
  v_dataset_id    uuid;
  v_target_version uuid;
  v_existing_meta  jsonb;
BEGIN
  SELECT dataset_id
    INTO v_dataset_id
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

  -- Stamp acknowledger into metadata for audit. Keep the existing
  -- metadata; only mutate the `acknowledgments` array.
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
-- + 3 columns on schema_dependencies (health_status, last_break_reason,
--   last_health_check_at) + CHECK + partial index on unhealthy rows.
-- + 2 columns on object_type_properties (deprecated_at,
--   deprecation_reason) + partial index on deprecated rows.
-- + 1 RPC: acknowledge_schema_dependency.
-- + Default health_status='healthy' so existing rows land in the
--   neutral state until the next reconciliation pass.
-- ═══════════════════════════════════════════════════════════════════
