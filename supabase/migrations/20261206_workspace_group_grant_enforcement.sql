-- ═══════════════════════════════════════════════════════════════════
-- 20261206_workspace_group_grant_enforcement.sql
--
-- Organization paradigm — Groups, delta over 20261205 (already applied).
--
-- Turns the workspace_group_permissions grants from stored-but-decorative
-- into the authoritative source for "who can administer THIS group"
-- (Foundry-style delegation): a member holding manage_permissions /
-- manage_membership can administer the group even when they are NOT a
-- workspace admin. Enforcement lives in the groups API
-- (app/api/organization/groups/[id]/route.ts gates each field by grant;
-- workspace owners/admins are elevated to both grants there).
--
-- This migration is the DATA half of that change: delegation only works
-- if every group has at least one manage_permissions grantee — otherwise
-- the group can be administered solely by workspace admins, defeating the
-- point. POST already seeds the creator, but groups created before this
-- migration (or whose grant was later cleared) may have none. Backfill
-- created_by with manage_permissions wherever a group has no
-- manage_permissions grantee.
--
-- Idempotent: re-running only touches groups still missing a grantee.
-- Rollback: none required — backfilled grants are intentionally kept.
-- ═══════════════════════════════════════════════════════════════════

INSERT INTO workspace_group_permissions (group_id, workspace_id, user_id, roles, granted_by)
SELECT g.id, g.workspace_id, g.created_by, ARRAY['manage_permissions'], g.created_by
FROM workspace_groups g
WHERE NOT EXISTS (
  SELECT 1
  FROM workspace_group_permissions p
  WHERE p.group_id = g.id
    AND 'manage_permissions' = ANY (p.roles)
)
ON CONFLICT (group_id, user_id) DO UPDATE
  -- created_by already had a row (e.g. manage_membership only) → fold in
  -- manage_permissions without dropping their existing roles.
  SET roles = ARRAY(
    SELECT DISTINCT e
    FROM unnest(workspace_group_permissions.roles || EXCLUDED.roles) AS e
  );

NOTIFY pgrst, 'reload schema';
