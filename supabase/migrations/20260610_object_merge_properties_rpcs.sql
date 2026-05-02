-- ═══════════════════════════════════════════════════════════════════
-- 20260610_object_merge_properties_rpcs.sql
--
-- EX.2 — Concurrency safety for `objects.properties` writes.
--
-- Problem
-- ───────
-- The wrapper executors (object-handler.modifyObject, link-handler
-- addLinkFk/deleteLinkFk) used to do a read-modify-write cycle:
--
--   1. SELECT id, properties FROM objects WHERE …
--   2. (in TS) merged_props = { ...row.properties, ...patch }
--   3. UPDATE objects SET properties = merged_props WHERE id = …
--
-- Two parallel runs both see the same `row.properties`, both compute
-- their patches against THAT snapshot, and the second UPDATE replaces
-- whatever the first wrote with its own merged version → silent data
-- loss for any column the first wrote that the second didn't.
--
-- Approach
-- ────────
-- Replace the read-modify-write with a single atomic UPDATE that uses
-- the jsonb concat operator `||`. PostgreSQL evaluates it inside the
-- statement, so no race window exists between read and write.
--
-- Two RPCs:
--   · by_id  — link-handler uses this; the source object id is known
--              directly from the link config.
--   · by_pk  — object-handler.modifyObject uses this; identity is
--              (workspace_id, object_type_id, primary_key).
--
-- Both RETURN TABLE(id, primary_key, name, properties) so callers can:
--   · Detect "not found" (length = 0)
--   · Detect data anomaly "multiple PK matches" (length > 1)
--   · Surface the post-write row to the audit/response
--
-- Title sync is folded in via `p_name`: COALESCE($p_name, name) keeps
-- the existing name when the caller passes NULL (no title row mapped).
--
-- Security model
-- ──────────────
-- SECURITY INVOKER (default): functions run as the caller. The handler
-- code calls these via supabaseAdmin (service_role) which already
-- bypasses RLS — same privilege as the previous direct UPDATE path.
--
-- We REVOKE PUBLIC + GRANT only to service_role + postgres. Authenticated
-- users CANNOT call these RPCs directly — they're internal infrastructure
-- for the wrapper, not a client API.
--
-- Rollback
-- ────────
--   DROP FUNCTION IF EXISTS public.fn_object_merge_properties_by_id(uuid, uuid, jsonb, text);
--   DROP FUNCTION IF EXISTS public.fn_object_merge_properties_by_pk(uuid, uuid, text, jsonb, text);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- 1) BY ID — used by link-handler addLinkFk / deleteLinkFk
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_object_merge_properties_by_id(
  p_id           uuid,
  p_workspace_id uuid,
  p_patch        jsonb,
  p_name         text DEFAULT NULL
) RETURNS TABLE(
  id          uuid,
  primary_key text,
  name        text,
  properties  jsonb
)
LANGUAGE sql
AS $$
  UPDATE public.objects
  SET properties = COALESCE(properties, '{}'::jsonb) || COALESCE(p_patch, '{}'::jsonb),
      name       = COALESCE(p_name, name),
      updated_at = NOW()
  WHERE id           = p_id
    AND workspace_id = p_workspace_id
  RETURNING
    objects.id,
    objects.primary_key,
    objects.name,
    objects.properties;
$$;

COMMENT ON FUNCTION public.fn_object_merge_properties_by_id(uuid, uuid, jsonb, text) IS
  'EX.2 — Atomic shallow-merge of properties jsonb on objects, scoped by (id, workspace_id). '
  'Eliminates the read-modify-write race in link-handler FK paths. Pass NULL p_name to keep '
  'the existing name. Returns 0 rows when no match (caller treats as NOT_FOUND).';

REVOKE EXECUTE ON FUNCTION public.fn_object_merge_properties_by_id(uuid, uuid, jsonb, text) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.fn_object_merge_properties_by_id(uuid, uuid, jsonb, text) TO service_role;
GRANT  EXECUTE ON FUNCTION public.fn_object_merge_properties_by_id(uuid, uuid, jsonb, text) TO postgres;

-- ──────────────────────────────────────────────────────────────────
-- 2) BY PK — used by object-handler.modifyObject
-- ──────────────────────────────────────────────────────────────────
-- Identity here is (workspace_id, object_type_id, primary_key) because
-- the wizard config carries the PK value, not the row uuid. Returning
-- multiple rows is an anomaly the handler logs as MULTIPLE_PK_MATCHES.
CREATE OR REPLACE FUNCTION public.fn_object_merge_properties_by_pk(
  p_workspace_id   uuid,
  p_object_type_id uuid,
  p_primary_key    text,
  p_patch          jsonb,
  p_name           text DEFAULT NULL
) RETURNS TABLE(
  id          uuid,
  primary_key text,
  name        text,
  properties  jsonb
)
LANGUAGE sql
AS $$
  UPDATE public.objects
  SET properties = COALESCE(properties, '{}'::jsonb) || COALESCE(p_patch, '{}'::jsonb),
      name       = COALESCE(p_name, name),
      updated_at = NOW()
  WHERE workspace_id   = p_workspace_id
    AND object_type_id = p_object_type_id
    AND primary_key    = p_primary_key
  RETURNING
    objects.id,
    objects.primary_key,
    objects.name,
    objects.properties;
$$;

COMMENT ON FUNCTION public.fn_object_merge_properties_by_pk(uuid, uuid, text, jsonb, text) IS
  'EX.2 — Atomic shallow-merge of properties jsonb on objects, scoped by '
  '(workspace_id, object_type_id, primary_key). Eliminates the read-modify-write '
  'race in object-handler.modifyObject. Pass NULL p_name to keep existing name. '
  'Returns 0 rows when no match (caller treats as OBJECT_NOT_FOUND); 2+ rows '
  'indicates a data anomaly the caller logs as MULTIPLE_PK_MATCHES.';

REVOKE EXECUTE ON FUNCTION public.fn_object_merge_properties_by_pk(uuid, uuid, text, jsonb, text) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.fn_object_merge_properties_by_pk(uuid, uuid, text, jsonb, text) TO service_role;
GRANT  EXECUTE ON FUNCTION public.fn_object_merge_properties_by_pk(uuid, uuid, text, jsonb, text) TO postgres;

COMMIT;
