-- ═══════════════════════════════════════════════════════════════════
-- 20261252_egress_policies.sql
--
-- Network Egress Policies — Foundry-style governance/traceability layer
-- for the new-source wizard's Step 3 "Network connectivity" card. Declares
-- which host:port a source is allowed to reach; does NOT enforce traffic
-- (no proxy/agent sits in front of it yet — this is audit/governance only).
--
-- `connection_type` reserves the 4 Foundry policy kinds so no migration is
-- needed when the other 3 get UI later; only 'direct_connection' has a
-- form in this pass.
--
-- Approval workflow reuses the existing `admin` permission tier (owner/admin
-- in lib/graphs/auth.ts) — no dedicated "Information Security Officer" role.
-- A policy created by an owner/admin is self-approved by the API route;
-- anyone else's request lands `pending` until an owner/admin flips it.
--
-- `credential_egress_policies` is the N-to-N join — a policy can cover
-- several sources (credentials), mirroring how a Foundry egress policy is
-- applied to multiple Data Connections.
--
-- Tenancy, FK shape, and RLS mirror workspace_group_permissions exactly:
-- SELECT for workspace members via user_workspace_ids(); writes go through
-- the /api/egress-policies routes (service_role, requirePermission-gated).
--
-- Idempotency: IF NOT EXISTS throughout. Rollback:
--   DROP TABLE credential_egress_policies; DROP TABLE egress_policies;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS egress_policies (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  connection_type   text        NOT NULL DEFAULT 'direct_connection'
                    CHECK (connection_type IN ('direct_connection', 'agent_proxy', 'private_link', 'bucket_endpoint')),
  description       text        NOT NULL,
  address_type      text        NOT NULL DEFAULT 'dns' CHECK (address_type IN ('dns', 'ip')),
  address            text        NOT NULL,
  port_mode         text        NOT NULL DEFAULT 'single' CHECK (port_mode IN ('single', 'range')),
  port_start        integer     NOT NULL,
  port_end          integer,                    -- NULL when port_mode='single'
  advanced_settings jsonb       NOT NULL DEFAULT '{}',

  status            text        NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'approved', 'revoked', 'paused')),
  created_by        text        NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  approved_by       text,
  approved_at       timestamptz
);

CREATE INDEX IF NOT EXISTS egress_policies_workspace_idx
  ON egress_policies (workspace_id, status);

ALTER TABLE egress_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "egress_policies_member_read" ON egress_policies;
CREATE POLICY "egress_policies_member_read" ON egress_policies
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- No INSERT/UPDATE/DELETE policies → default deny for authenticated.
-- Writes are service_role-only via the /api/egress-policies routes.


CREATE TABLE IF NOT EXISTS credential_egress_policies (
  credential_id  uuid        NOT NULL REFERENCES user_credentials(id) ON DELETE CASCADE,
  policy_id      uuid        NOT NULL REFERENCES egress_policies(id) ON DELETE CASCADE,
  workspace_id   uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by     text        NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (credential_id, policy_id)
);

CREATE INDEX IF NOT EXISTS credential_egress_policies_workspace_idx
  ON credential_egress_policies (workspace_id);

ALTER TABLE credential_egress_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "credential_egress_policies_member_read" ON credential_egress_policies;
CREATE POLICY "credential_egress_policies_member_read" ON credential_egress_policies
  FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- No INSERT/UPDATE/DELETE policies → default deny for authenticated.
-- Writes are service_role-only via the connect route (best-effort insert
-- after the credential is created) and the /api/egress-policies routes.

NOTIFY pgrst, 'reload schema';
