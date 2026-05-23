-- ═══════════════════════════════════════════════════════════════════
-- 20260524_api_keys.sql
--
-- Workspace-scoped API keys for machine-to-machine auth. Lets a user's
-- backend / cron / integration call our HTTP endpoints (most importantly
-- /api/ml/predict/...) without juggling Clerk session JWTs (which are
-- ~60s-lived and tied to a browser).
--
-- Design (Stripe-style):
--   - Token format: sk_live_<48 chars base62> generated client-side
--     and shown to the user ONCE at creation.
--   - DB stores HMAC-SHA256(secret, token) — keyed hash, not bcrypt:
--       1. Token has 256+ bits of entropy → bcrypt's slow-by-design
--          property buys nothing; HMAC verify is O(1).
--       2. Lookup happens on every authenticated request → must be fast.
--       3. Keyed by env secret → DB dump alone is useless without
--          API_KEY_HMAC_SECRET.
--   - `prefix` (sk_live_<first4>) + `last4` give the UI enough to
--     identify the key without ever holding plaintext.
--   - `revoked_at` is soft-delete: we keep the row so audit / "what
--     key called this endpoint last Tuesday?" still resolves after
--     revocation.
--
-- RLS:
--   - SELECT/INSERT/UPDATE/DELETE only for owner+admin of the workspace.
--   - The auth middleware (Phase 3) does its own lookup via the SERVICE
--     ROLE client so it can resolve any active key regardless of who's
--     calling — RLS protects the management surface, not the auth path.
--
-- Idempotency: every DDL guarded with IF [NOT] EXISTS + CREATE OR
-- REPLACE. Safe to re-run.
--
-- Rollback (emergency):
--   DROP TABLE IF EXISTS public.api_keys CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- Table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.api_keys (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  workspace_id    uuid        NOT NULL
                  REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Human label set by the creator. "Production backend", "CI bot",
  -- "Postman dev key", etc. Not unique — duplicates are fine.
  name            text        NOT NULL,

  -- Public-visible identifier: "sk_live_" + first 4 chars of secret.
  -- Used by the UI to render which key is which without storing the
  -- full token anywhere. NOT unique on its own — two keys could share
  -- the same first 4 chars by chance (1 in 14M for base62).
  prefix          text        NOT NULL,

  -- Last 4 chars of the secret, also for UI display ("sk_live_abc1…xyz9").
  last4           text        NOT NULL,

  -- HMAC-SHA256 of the full plaintext token, hex-encoded (64 chars).
  -- UNIQUE because two distinct tokens producing the same HMAC would
  -- mean a collision in SHA-256 — practically impossible. Index on this
  -- is the hot lookup path for the auth middleware.
  hashed_token    text        NOT NULL UNIQUE,

  -- Scope vocabulary (parked for later — Phase 6). Default '["*"]' =
  -- can call anything the workspace allows. When granular scopes land,
  -- existing keys keep their "*" and the middleware short-circuits.
  scopes          jsonb       NOT NULL DEFAULT '["*"]'::jsonb,

  -- Clerk user_id of whoever created the key. NULL for system-seeded
  -- keys (none today; included for future tooling).
  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),

  -- Updated by the middleware after every successful auth. Debounced
  -- write (Phase 3) so high-throughput predict calls don't hammer this.
  last_used_at    timestamptz,

  -- Soft delete. Once set, the middleware rejects the key with 401.
  -- The row stays so audit logs that reference api_key_id still resolve.
  revoked_at      timestamptz,

  CONSTRAINT api_keys_prefix_format CHECK (
    prefix ~ '^sk_live_[A-Za-z0-9]{4}$'
  ),
  CONSTRAINT api_keys_last4_format CHECK (
    last4 ~ '^[A-Za-z0-9]{4}$'
  ),
  CONSTRAINT api_keys_hashed_token_format CHECK (
    hashed_token ~ '^[a-f0-9]{64}$'
  ),
  CONSTRAINT api_keys_name_size CHECK (
    char_length(name) BETWEEN 1 AND 100
  )
);


-- ──────────────────────────────────────────────────────────────────
-- Indexes
-- ──────────────────────────────────────────────────────────────────

-- Auth hot path: middleware computes HMAC of the presented token and
-- does a single equality lookup against this index. Partial-index on
-- non-revoked rows so the planner skips revoked entries entirely.
CREATE INDEX IF NOT EXISTS api_keys_active_hashed_token_idx
  ON public.api_keys (hashed_token)
  WHERE revoked_at IS NULL;

-- Management hot path: "list keys for this workspace, active first".
CREATE INDEX IF NOT EXISTS api_keys_workspace_active_idx
  ON public.api_keys (workspace_id, created_at DESC)
  WHERE revoked_at IS NULL;

-- Full history (including revoked) — used by audit views.
CREATE INDEX IF NOT EXISTS api_keys_workspace_all_idx
  ON public.api_keys (workspace_id, created_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- Row Level Security
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

-- Reuse the same SECURITY DEFINER helper that powers workspace_members
-- RLS (defined in 20260418_workspaces.sql). It returns the workspace_ids
-- the current JWT user belongs to, bypassing RLS recursion.
--
-- The role gate (owner/admin only) is enforced via an inline subquery
-- against workspace_members because user_workspace_ids() doesn't carry
-- role info. SECURITY DEFINER on workspace_members is not strictly
-- needed here because the FROM-clause subquery is one hop deep.

DROP POLICY IF EXISTS api_keys_admins_select ON public.api_keys;
CREATE POLICY api_keys_admins_select
  ON public.api_keys FOR SELECT
  USING (
    workspace_id IN (
      SELECT wm.workspace_id
      FROM public.workspace_members wm
      WHERE wm.user_id = (auth.jwt() ->> 'sub')
        AND wm.role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS api_keys_admins_insert ON public.api_keys;
CREATE POLICY api_keys_admins_insert
  ON public.api_keys FOR INSERT
  WITH CHECK (
    workspace_id IN (
      SELECT wm.workspace_id
      FROM public.workspace_members wm
      WHERE wm.user_id = (auth.jwt() ->> 'sub')
        AND wm.role IN ('owner', 'admin')
    )
  );

DROP POLICY IF EXISTS api_keys_admins_update ON public.api_keys;
CREATE POLICY api_keys_admins_update
  ON public.api_keys FOR UPDATE
  USING (
    workspace_id IN (
      SELECT wm.workspace_id
      FROM public.workspace_members wm
      WHERE wm.user_id = (auth.jwt() ->> 'sub')
        AND wm.role IN ('owner', 'admin')
    )
  )
  WITH CHECK (
    workspace_id IN (
      SELECT wm.workspace_id
      FROM public.workspace_members wm
      WHERE wm.user_id = (auth.jwt() ->> 'sub')
        AND wm.role IN ('owner', 'admin')
    )
  );

-- DELETE is intentionally NOT exposed — revocation is an UPDATE
-- (set revoked_at). Hard DELETE would lose audit trail.

-- The auth middleware MUST use the service-role client to bypass RLS
-- when resolving a presented token, since the caller's JWT (a
-- different workspace's user, or no JWT at all when calling with just
-- an API key) won't satisfy the SELECT policy.
