-- ═══════════════════════════════════════════════════════════════════
-- 20260603_fix_objects_resolved_view.sql
--
-- Fixes `objects_resolved` — the view used by /api/model/objects (GET)
-- to surface dataset-backed objects with their property overrides
-- merged in. The legacy definition (created in Supabase dashboard,
-- never version-controlled) had two bugs that surfaced after the
-- workspaces refactor:
--
-- 1. Missing `workspace_id` column.
-- 2. SECURITY DEFINER semantics: the view runs as its owner, so the
--    RLS policy on `objects` (`workspace_id IN user_workspace_ids()`)
--    evaluates `auth.uid()` in the owner's context (NULL) → every
--    authenticated query returns 0 rows even when objects exist.
--
-- Symptom: sync writes 20 objects successfully, DB confirms 20 rows,
-- but the Objects tab shows empty — because the view filters them all
-- out before PostgREST can return anything.
--
-- Fix: recreate with security_invoker=on (PG 15+, Supabase supports)
-- so RLS is evaluated as the calling user, and expose workspace_id.
-- ═══════════════════════════════════════════════════════════════════

DROP VIEW IF EXISTS public.objects_resolved;

CREATE VIEW public.objects_resolved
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

GRANT SELECT ON public.objects_resolved TO authenticated;

-- Nudge PostgREST's schema cache.
NOTIFY pgrst, 'reload schema';
