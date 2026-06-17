-- ═══════════════════════════════════════════════════════════════════
-- 20261205_workspace_group_permissions.sql
--
-- Organization paradigm — Groups, delta over 20261204_workspace_groups
-- (which was already applied when the Group permissions surface landed
-- in the UI, hence the separate migration).
--
-- Adds workspace_group_permissions: per-user admin grants on a group,
-- backing the detail view's "Group permissions" panel. `roles` is the
-- set of grants:
--   manage_permissions — add/remove members AND grant Manage
--                        permissions to others
--   manage_membership  — add/remove members only
-- The group creator is seeded with manage_permissions on create.
--
-- Tenancy, FK shape, and RLS mirror workspace_group_members exactly:
-- denormalized workspace_id kept consistent via the composite FK to
-- workspace_groups(id, workspace_id); SELECT for workspace members via
-- user_workspace_ids(); writes service_role-only.
--
-- Idempotency: IF NOT EXISTS throughout. Rollback:
--   DROP TABLE workspace_group_permissions;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS workspace_group_permissions (
  group_id      uuid        NOT NULL,
  workspace_id  uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       text        NOT NULL,           -- Clerk user_id

  roles         text[]      NOT NULL DEFAULT '{}'
                CHECK (roles <@ ARRAY['manage_permissions', 'manage_membership']),

  granted_by    text,
  granted_at    timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (group_id, user_id),

  FOREIGN KEY (group_id, workspace_id)
    REFERENCES workspace_groups (id, workspace_id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS workspace_group_permissions_user_idx
  ON workspace_group_permissions (workspace_id, user_id);

ALTER TABLE workspace_group_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_group_permissions_member_read" ON workspace_group_permissions;
CREATE POLICY "workspace_group_permissions_member_read" ON workspace_group_permissions
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- No INSERT/UPDATE/DELETE policies → default deny for authenticated.
-- Writes are service_role-only via the groups API routes.

NOTIFY pgrst, 'reload schema';
