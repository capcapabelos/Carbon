-- ═══════════════════════════════════════════════════════════════════
-- Workspaces foundation — multi-tenant organization support
-- ═══════════════════════════════════════════════════════════════════
--
-- Scope: creates the 2 foundational tables that replace user_id-based
-- tenancy with workspace-based tenancy. No existing table is touched
-- in this migration; that happens in 20260419 (add workspace_id to
-- tenant tables) and 20260420 (rewrite RLS to workspace-based).
--
-- Tables:
--   workspaces          — one row per organization / Clerk Org
--   workspace_members   — user membership + role within a workspace
--
-- Design principles:
--   1. workspace_id is the tenant key. user_id becomes audit metadata.
--   2. Membership decides data visibility (RLS).
--   3. Roles decide ACTIONS (app-layer via requirePermission).
--   4. Clerk Organizations is the source of truth for membership;
--      webhook syncs to workspace_members (service_role bypass).
--
-- Clerk integration contract:
--   - `workspaces.clerk_org_id` maps 1:1 to a Clerk Organization.
--   - `workspace_members.user_id` is the Clerk user_id (auth.jwt().sub).
--   - JWT template adds an `org_id` claim carrying the active org.
--
-- RLS strategy for workspace_members:
--   This table is self-referential (a member checks if they are a
--   member). Postgres will recurse on such a policy unless we wrap
--   the lookup in a SECURITY DEFINER function. See user_workspace_ids()
--   below — it runs with table-owner privileges, skipping RLS on its
--   own query, and is marked STABLE so the planner caches it per
--   statement.
--
-- Idempotency: everything guarded with IF [NOT] EXISTS + CREATE OR
-- REPLACE. Safe to re-run.
--
-- Rollback (emergency):
--   DROP TABLE workspace_members CASCADE;
--   DROP TABLE workspaces CASCADE;
--   DROP FUNCTION user_workspace_ids();
--   DROP FUNCTION set_updated_at();
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 0. Shared trigger function — updated_at auto-stamping
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;


-- ──────────────────────────────────────────────────────────────────
-- 1. workspaces — the tenancy unit
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workspaces (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Clerk Organization ID (format: "org_2abc…"). Source of truth for
  -- membership, invites, SSO. This FK is logical, not DB-enforced —
  -- Clerk lives in their infra.
  clerk_org_id        text        NOT NULL UNIQUE,

  -- Human-readable name. Can contain spaces, unicode.
  name                text        NOT NULL,

  -- URL-safe identifier (e.g. "acme-corp"). Global uniqueness so
  -- routes like `/w/acme-corp/...` resolve to exactly one workspace.
  slug                text        NOT NULL UNIQUE
                      CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,49}$'),

  -- Original creator's Clerk user_id. Audit/display only — actual
  -- "can do owner stuff" is driven by workspace_members.role='owner'
  -- to support future multi-owner scenarios.
  owner_user_id       text        NOT NULL,

  -- Billing tier. Used by the app to gate features and by the
  -- deployment router (future Modelo C) to pick infra.
  plan                text        NOT NULL DEFAULT 'starter'
                      CHECK (plan IN ('starter', 'pro', 'enterprise')),

  -- Safety cap enforced in the invite flow. Enterprise overrides.
  max_members         integer     NOT NULL DEFAULT 100 CHECK (max_members > 0),

  -- Data residency placeholder. Today all workspaces land in the
  -- primary Supabase project; when a Tier-3 workspace provisions its
  -- own dedicated Supabase project this field picks the region.
  region              text        NOT NULL DEFAULT 'us-east'
                      CHECK (region IN ('us-east', 'us-west', 'eu-west', 'eu-central', 'ap-southeast')),

  -- BYOK (Bring Your Own Key) placeholder. When set, workspace-scoped
  -- secrets are re-encrypted with this KMS key. Today NULL → global
  -- ENCRYPTION_MASTER_KEY applies.
  encryption_key_ref  text,

  -- Routing config for future dedicated deployments (Modelo C).
  -- Example when this workspace runs on its own infra:
  --   { "supabaseUrl": "...", "supabaseAnonKey": "...", "kuzuServiceUrl": "..." }
  -- Today empty → uses the shared platform.
  deployment_config   jsonb       NOT NULL DEFAULT '{}'::jsonb,

  -- Free-form workspace settings (branding, feature flags, integrations).
  settings            jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),

  -- Soft delete. Hard delete cascades to all tenant data — prefer soft.
  deleted_at          timestamptz
);

CREATE INDEX IF NOT EXISTS workspaces_clerk_org_id_idx ON workspaces(clerk_org_id);
CREATE INDEX IF NOT EXISTS workspaces_owner_user_id_idx ON workspaces(owner_user_id);
CREATE INDEX IF NOT EXISTS workspaces_deleted_at_idx ON workspaces(deleted_at) WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS workspaces_set_updated_at ON workspaces;
CREATE TRIGGER workspaces_set_updated_at
  BEFORE UPDATE ON workspaces
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 2. workspace_members — user ↔ workspace with role
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id  uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       text        NOT NULL,           -- Clerk user_id

  -- Role enum — 5 standard Foundry-style roles.
  -- Future custom roles extend via role_definitions table; for now
  -- this CHECK constraint locks the set. A role_definition_id column
  -- will be added later without breaking the enum.
  role          text        NOT NULL DEFAULT 'viewer'
                CHECK (role IN ('owner', 'admin', 'editor', 'viewer', 'guest')),

  -- Who sent the invite that produced this membership. NULL for the
  -- original creator (seeded via backfill or signup auto-create).
  invited_by    text,
  invited_at    timestamptz,
  joined_at     timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (workspace_id, user_id)
);

-- Index for the "list workspaces this user is in" query (hot path:
-- every authenticated request hits this via the RLS helper function).
CREATE INDEX IF NOT EXISTS workspace_members_user_id_idx
  ON workspace_members(user_id);

-- Reverse index for the "list members of this workspace" query.
CREATE INDEX IF NOT EXISTS workspace_members_workspace_id_idx
  ON workspace_members(workspace_id);

-- Partial index on role=owner — fast "who owns workspace X" lookups,
-- useful for the app-level "can't remove last owner" guard.
CREATE INDEX IF NOT EXISTS workspace_members_owners_idx
  ON workspace_members(workspace_id)
  WHERE role = 'owner';


-- ──────────────────────────────────────────────────────────────────
-- 3. SECURITY DEFINER helper — avoids RLS recursion
-- ──────────────────────────────────────────────────────────────────
-- Problem: workspace_members' RLS policy needs to check if the caller
-- is a member, which means querying workspace_members — which triggers
-- RLS again — infinite loop. Postgres usually errors with
-- "infinite recursion detected in policy".
--
-- Solution: a STABLE SECURITY DEFINER function. It runs as the table
-- owner (skips RLS on its inner query) and returns the set of
-- workspace_ids the current JWT user belongs to. The RLS policies
-- above reference the function, never the table directly.
--
-- STABLE tells the planner the function returns the same result for
-- the same args within a single statement → cache once per query.

CREATE OR REPLACE FUNCTION user_workspace_ids()
RETURNS SETOF uuid
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT workspace_id
  FROM workspace_members
  WHERE user_id = (SELECT auth.jwt() ->> 'sub')
$$;

-- Restrict who can EXECUTE this function: only authenticated role.
-- Anon should never call it (nothing to return anyway).
REVOKE ALL ON FUNCTION user_workspace_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_workspace_ids() TO authenticated;


-- ──────────────────────────────────────────────────────────────────
-- 4. RLS — workspaces
-- ──────────────────────────────────────────────────────────────────
-- Policy model:
--   SELECT/UPDATE   → members of the workspace (app enforces role for write ops)
--   INSERT/DELETE   → service_role only (bypasses RLS). Row creation
--                     happens in the Clerk webhook handler.

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspaces_member_read" ON workspaces;
CREATE POLICY "workspaces_member_read" ON workspaces
  FOR SELECT
  TO authenticated
  USING (id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS "workspaces_member_update" ON workspaces;
CREATE POLICY "workspaces_member_update" ON workspaces
  FOR UPDATE
  TO authenticated
  USING      (id IN (SELECT user_workspace_ids()))
  WITH CHECK (id IN (SELECT user_workspace_ids()));

-- No policies for INSERT/DELETE → default deny for authenticated.
-- Service role (workers, webhook handlers) bypasses RLS automatically.


-- ──────────────────────────────────────────────────────────────────
-- 5. RLS — workspace_members
-- ──────────────────────────────────────────────────────────────────
-- Policy model:
--   SELECT → members can see co-members of their workspaces
--   DELETE → users can always remove THEMSELVES (leave workspace).
--            Admin-removing-other-members is app-layer (service_role).
--   INSERT/UPDATE → service_role only (webhook-driven).

ALTER TABLE workspace_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "workspace_members_read" ON workspace_members;
CREATE POLICY "workspace_members_read" ON workspace_members
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS "workspace_members_self_leave" ON workspace_members;
CREATE POLICY "workspace_members_self_leave" ON workspace_members
  FOR DELETE
  TO authenticated
  USING (user_id = (SELECT auth.jwt() ->> 'sub'));

-- No policies for INSERT/UPDATE → default deny for authenticated.
-- The only path to create/modify memberships is via service_role
-- (Clerk webhook → internal backend route → supabaseAdmin upsert).


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 2 tables created     (workspaces, workspace_members)
-- 1 helper function    (user_workspace_ids — SECURITY DEFINER, STABLE)
-- 1 trigger function   (set_updated_at — shared across future tables)
-- 4 policies defined   (workspaces read/update; members read/self-delete)
-- 5 indexes created    (clerk_org_id, owner_user_id, deleted_at partial;
--                       members by user_id, by workspace_id, owners partial)
--
-- What remains for workspaces to be fully wired:
--   • 20260419 — add workspace_id column to 20+ tenant tables
--   • 20260420 — rewrite existing RLS policies from user_id → workspace_id
--   • Backfill script — create a personal workspace per existing user,
--                       insert workspace_members (role='owner')
--   • Clerk Dashboard — enable Organizations + JWT template with org_id
--   • Clerk webhook handler — sync organization.* events to these tables
-- ═══════════════════════════════════════════════════════════════════
