-- ═══════════════════════════════════════════════════════════════════
-- 20261207_page_shares_backfill.sql
--
-- Sharing consolidation — retire the legacy page-only share path.
--
-- Notepads used to share through page_shares (migration 20260616) via a
-- folio-specific modal + /api/pages/share, with its own vocabulary
-- (view/comment/edit) that the unified "Shared with you" surface
-- (file_access_grants → /api/projects/shared-with-me) never read. The
-- folio now uses the canonical ShareResourceModal like every other app,
-- so this migration carries the existing page_shares rows over to
-- file_access_grants so nothing already shared disappears from the
-- recipient's "Shared with you".
--
-- Mapping:
--   recipient: shared_with_user_id → principal_type='user'
--              NULL (whole workspace) → principal_type='group' with
--              principal_id = the workspace's clerk_org_id (the
--              "everyone" convention file_access_grants already uses).
--   access:    edit → editor;  view / comment → viewer
--              (the canonical model has no 'comment' tier — collapses to
--              viewer, the closest no-write level).
--
-- ON CONFLICT DO NOTHING: never clobber a canonical grant that already
-- exists for the same (file, principal) — those are authoritative.
--
-- The page_shares table + /api/pages/share route are left in place but
-- dead (no remaining consumer); a later migration can DROP them once
-- this backfill is confirmed. Idempotent: safe to re-run.
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO file_access_grants (file_id, workspace_id, principal_type, principal_id, principal_name, role, granted_by)
SELECT
  ps.page_id,
  ps.workspace_id,
  CASE WHEN ps.shared_with_user_id IS NULL THEN 'group' ELSE 'user' END,
  COALESCE(ps.shared_with_user_id, w.clerk_org_id),
  CASE WHEN ps.shared_with_user_id IS NULL THEN 'Everyone' ELSE NULL END,
  CASE ps.permission WHEN 'edit' THEN 'editor' ELSE 'viewer' END,
  ps.shared_by
FROM page_shares ps
JOIN project_files f ON f.id = ps.page_id
LEFT JOIN workspaces w ON w.id = ps.workspace_id
-- Skip workspace-wide rows we can't represent (no org id to stand in for
-- "everyone"); user-specific rows always carry a principal.
WHERE ps.shared_with_user_id IS NOT NULL OR w.clerk_org_id IS NOT NULL
ON CONFLICT (file_id, principal_type, principal_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
