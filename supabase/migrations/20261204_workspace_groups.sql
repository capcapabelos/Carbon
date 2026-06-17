-- ═══════════════════════════════════════════════════════════════════
-- 20261204_workspace_groups.sql
--
-- Organization paradigm — Groups.
--
-- Groups are named collections of workspace members used to grant
-- access and assign roles in bulk (project shares, future ACLs).
-- Managed from the Organization Center → Groups section.
--
-- Tables:
--   workspace_groups        — one row per group within a workspace
--   workspace_group_members — user membership within a group
--
-- Design:
--   1. Tenancy follows workspace_members: workspace_id is the tenant
--      key, user_id is the Clerk user_id (text, no DB-enforced FK —
--      Clerk lives in their infra).
--   2. group_type distinguishes hand-curated groups ('manual', the
--      only kind today) from future directory-synced ones ('synced',
--      SCIM/IdP). The CHECK already admits both so the sync feature
--      lands without a migration.
--   3. Group names are unique per workspace, case-insensitive — same
--      contract the Create-group modal enforces client-side.
--   4. workspace_id is denormalized onto workspace_group_members so
--      RLS filters without joining through workspace_groups; the
--      composite FK keeps it consistent with the parent group.
--
-- RLS (mirrors workspace_members):
--   SELECT → workspace members, via user_workspace_ids() (the
--            SECURITY DEFINER helper from 20260418_workspaces.sql).
--   INSERT/UPDATE/DELETE → default deny for authenticated. All writes
--            go through backend routes using service_role (same path
--            as /api/organization/members), where admin role is
--            enforced app-layer.
--
-- Idempotency: IF NOT EXISTS / OR REPLACE throughout. Rollback:
--   DROP TABLE workspace_group_members;
--   DROP TABLE workspace_groups;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. workspace_groups
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workspace_groups (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  name          text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description   text        NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),

  group_type    text        NOT NULL DEFAULT 'manual'
                CHECK (group_type IN ('manual', 'synced')),

  -- Clerk user_id of the creator. Audit/display only.
  created_by    text        NOT NULL,

  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  -- Composite uniqueness target for the group_members FK (keeps the
  -- denormalized workspace_id consistent with the parent group).
  UNIQUE (id, workspace_id)
);

-- Case-insensitive unique name per workspace.
CREATE UNIQUE INDEX IF NOT EXISTS workspace_groups_name_unique_idx
  ON workspace_groups (workspace_id, lower(name));

CREATE INDEX IF NOT EXISTS workspace_groups_workspace_id_idx
  ON workspace_groups (workspace_id);

DROP TRIGGER IF EXISTS workspace_groups_set_updated_at ON workspace_groups;
CREATE TRIGGER workspace_groups_set_updated_at
  BEFORE UPDATE ON workspace_groups
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 2. workspace_group_members
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workspace_group_members (
  group_id      uuid        NOT NULL,
  workspace_id  uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       text        NOT NULL,           -- Clerk user_id

  -- Clerk user_id of whoever added this member. NULL for seeds/sync.
  added_by      text,
  added_at      timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (group_id, user_id),

  FOREIGN KEY (group_id, workspace_id)
    REFERENCES workspace_groups (id, workspace_id)
    ON DELETE CASCADE
);

-- "List groups this user belongs to" (resolution hot path once groups
-- participate in access checks).
CREATE INDEX IF NOT EXISTS workspace_group_members_user_idx
  ON workspace_group_members (workspace_id, user_id);


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE workspace_groups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_groups_member_read" ON workspace_groups;
CREATE POLICY "workspace_groups_member_read" ON workspace_groups
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

ALTER TABLE workspace_group_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_group_members_member_read" ON workspace_group_members;
CREATE POLICY "workspace_group_members_member_read" ON workspace_group_members
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- No INSERT/UPDATE/DELETE policies → default deny for authenticated.
-- Writes are service_role-only via the groups API routes.

NOTIFY pgrst, 'reload schema';
