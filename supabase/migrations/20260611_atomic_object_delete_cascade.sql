-- ═══════════════════════════════════════════════════════════════════
-- 20260611_atomic_object_delete_cascade.sql
--
-- EX.3 — Atomic delete-with-cascade for objects + their object_links.
--
-- Problem
-- ───────
-- Two handlers (object-handler.deleteObject, link-handler.deleteLinkBacking)
-- delete in two separate supabase RPC calls:
--
--   1. DELETE FROM object_links WHERE source_object_id IN (...) OR target_object_id IN (...)
--   2. DELETE FROM objects WHERE id IN (...)
--
-- Each is a separate transaction. If step 2 fails after step 1 commits,
-- the rows in `objects` survive but their links are gone — orphan state
-- the audit log doesn't reflect. The wrapper returns an error, but the
-- partial damage is already permanent.
--
-- Approach
-- ────────
-- Single SQL function in PL/pgSQL. The function body runs in the
-- caller's transaction (Postgres semantic), so if EITHER DELETE
-- raises, the entire function aborts and rolls back BOTH operations.
-- No orphan state under any failure mode.
--
-- One RPC handles both single (deleteObject) and bulk (deleteLinkBacking)
-- callers via uuid[]. Workspace-scoped to enforce tenant isolation
-- inside the function (defense-in-depth even though service_role
-- bypasses RLS).
--
-- Returns the actually-deleted rows (id, primary_key, name) so callers
-- can:
--   · Count what was deleted (delete-spam idempotency: 0 = noop)
--   · Distinguish "deleted" from "not found"
--   · Surface the deleted PKs in audit
--
-- Non-goals
-- ─────────
-- · NOT triggering net_mutations / graph sync explicitly — those are
--   wired on the existing DELETE triggers and continue to fire as
--   normal because the DELETE statement itself is unchanged.
-- · NOT updating object_count on the OT — same reason as before:
--   that's a UI projection concern; the executor stays a pure data
--   mutation layer. (Object count is a CTE-driven query in the UI;
--   no maintenance trigger needed.)
--
-- Rollback
-- ────────
--   DROP FUNCTION IF EXISTS public.fn_delete_objects_with_links(uuid[], uuid);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_delete_objects_with_links(
  p_ids          uuid[],
  p_workspace_id uuid
) RETURNS TABLE(
  id          uuid,
  primary_key text,
  name        text
)
LANGUAGE plpgsql
AS $$
BEGIN
  -- Defensive: empty array is a noop, not an error.
  IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN
    RETURN;
  END IF;

  -- Step 1 — cascade object_links (both directions).
  -- We do NOT depend on FK ON DELETE CASCADE because the schema
  -- evolves across migrations; explicit cascade keeps the contract
  -- visible at the executor layer.
  DELETE FROM public.object_links
  WHERE workspace_id = p_workspace_id
    AND (source_object_id = ANY(p_ids) OR target_object_id = ANY(p_ids));

  -- Step 2 — hard delete the objects themselves.
  -- The `trg_objects_net_sync_delete` trigger fires per row → records
  -- 'object_deleted' in net_mutations → graph sync picks it up.
  RETURN QUERY
    DELETE FROM public.objects
    WHERE id = ANY(p_ids)
      AND workspace_id = p_workspace_id
    RETURNING
      objects.id,
      objects.primary_key,
      objects.name;

  -- If we reach here, both DELETEs committed. Function transaction OK.
  -- If either DELETE raised, Postgres rolls back the function call
  -- and the caller sees the error without orphan state.
END;
$$;

COMMENT ON FUNCTION public.fn_delete_objects_with_links(uuid[], uuid) IS
  'EX.3 — Atomic cascade delete: object_links + objects in one transaction. '
  'Used by object-handler.deleteObject (single id) and '
  'link-handler.deleteLinkBacking (bulk backing ids). Eliminates the '
  'orphan-state risk from two separate DELETEs. Returns the rows actually '
  'deleted; empty array means noop (idempotent for delete spam).';

REVOKE EXECUTE ON FUNCTION public.fn_delete_objects_with_links(uuid[], uuid) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.fn_delete_objects_with_links(uuid[], uuid) TO service_role;
GRANT  EXECUTE ON FUNCTION public.fn_delete_objects_with_links(uuid[], uuid) TO postgres;

COMMIT;
