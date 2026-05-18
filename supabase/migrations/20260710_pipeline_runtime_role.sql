-- ═══════════════════════════════════════════════════════════════════
-- Phase H.6 — Pipeline transform runtime DB role
--
-- The Transform path runtime executes user-typed SQL fragments (filter
-- expressions, if-condition predicates, etc.) verbatim. The /run and
-- /preview endpoints already mitigate runaway queries with
-- `statement_timeout` and ROLLBACK on error, but the long-term safe
-- ground is to run those queries under a least-privileged DB role
-- that physically cannot reach anything outside the workspace data
-- surface.
--
-- This migration creates that role + grants. The runtime uses it via
-- the new `PIPELINE_RUNTIME_DB_URL` env var; if unset, it falls back
-- to `SUPABASE_DB_URL` (current behaviour) so existing dev environments
-- keep working without manual setup.
--
-- ROLE PERMISSIONS:
--   - SELECT/INSERT/UPDATE on `datasets`, `dataset_rows`, `project_files`
--   - SELECT on `pipelines` (look up workspace_id only)
--   - USAGE on `public` schema, no CREATE
--   - **No** access to `auth.*`, `storage.*`, or any other schema
--   - **No** ability to GRANT, ALTER, or otherwise mutate privileges
-- ═══════════════════════════════════════════════════════════════════

-- Idempotent: skip if the role already exists. We don't set a password
-- here — the operator sets it out-of-band (via Supabase dashboard or
-- `ALTER ROLE node_transform_runtime WITH PASSWORD 'xxx'`) and uses it
-- in the connection string.
--
-- NOTE: `CREATE ROLE … LOGIN` already implies NOSUPERUSER NOCREATEDB
-- NOCREATEROLE NOREPLICATION INHERIT (Postgres defaults), so we skip
-- the explicit `ALTER ROLE` that those attributes would require. On
-- Supabase the connection user is NOT a real superuser, and altering
-- the SUPERUSER attribute (even to set NO) needs SU — the migration
-- would fail with `42501: permission denied to alter role`.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'node_transform_runtime') THEN
    CREATE ROLE node_transform_runtime LOGIN;
  END IF;
END
$$;

-- ── Schema & table grants ────────────────────────────────────────

-- The role lives in `public` only. No CREATE — it can't make new
-- tables, just operate on the ones below.
GRANT USAGE ON SCHEMA public TO node_transform_runtime;
REVOKE CREATE ON SCHEMA public FROM node_transform_runtime;

-- Tables the runtime touches.
GRANT SELECT, INSERT, UPDATE ON public.datasets       TO node_transform_runtime;
GRANT SELECT, INSERT, UPDATE ON public.dataset_rows   TO node_transform_runtime;
GRANT SELECT, INSERT, UPDATE ON public.project_files  TO node_transform_runtime;
-- Read-only access to pipelines so the endpoint can verify the
-- pipeline's workspace_id before letting the runtime open a tx.
GRANT SELECT ON public.pipelines TO node_transform_runtime;

-- INSERTs on dataset_rows / project_files / datasets need access to
-- the underlying sequences (for default-generated `id` UUIDs we use
-- gen_random_uuid(), but if any column ever uses a serial, it'll fail
-- without USAGE here).
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO node_transform_runtime;

-- ── Required functions in `public` ──────────────────────────────

GRANT EXECUTE ON FUNCTION gen_random_uuid() TO node_transform_runtime;

-- ── Sensitive schema isolation (best-effort) ────────────────────
--
-- The role never received grants on `auth.*` / `storage.*` / `vault.*`,
-- so it cannot read them — that's the actual barrier. Explicit REVOKE
-- statements would require ownership of those schemas, which the
-- migration runner lacks on Supabase. We wrap them in EXCEPTION-
-- swallowing DO blocks so they remain documentation in the migration
-- log without aborting deployment when permission is denied.
DO $$
BEGIN
  BEGIN
    EXECUTE 'REVOKE ALL ON SCHEMA auth FROM node_transform_runtime';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM node_transform_runtime';
  EXCEPTION WHEN insufficient_privilege OR undefined_object THEN
    RAISE NOTICE 'Skipping REVOKE on auth.* — non-superuser deployment';
  END;
  BEGIN
    EXECUTE 'REVOKE ALL ON SCHEMA storage FROM node_transform_runtime';
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA storage FROM node_transform_runtime';
  EXCEPTION WHEN insufficient_privilege OR undefined_object THEN
    RAISE NOTICE 'Skipping REVOKE on storage.* — non-superuser or schema absent';
  END;
  BEGIN
    EXECUTE 'REVOKE ALL ON SCHEMA vault FROM node_transform_runtime';
  EXCEPTION WHEN insufficient_privilege OR undefined_object THEN
    RAISE NOTICE 'Skipping REVOKE on vault — non-superuser or schema absent';
  END;
END
$$;

-- ── Operator notes ──────────────────────────────────────────────

-- 1. Set a password:
--      ALTER ROLE node_transform_runtime WITH PASSWORD '<strong>';
--
-- 2. Build a connection string (same host/db/port as SUPABASE_DB_URL,
--    different user/password):
--      postgres://node_transform_runtime:<pw>@<host>:6543/postgres
--
-- 3. Set in the deployment env:
--      PIPELINE_RUNTIME_DB_URL=postgres://...
--
--    The runtime + sql-query-pool fall back to SUPABASE_DB_URL when
--    this is unset, so deploying the migration alone is a no-op until
--    the env var is wired.
--
-- 4. Smoke test (psql under the new role):
--      \dt   -- should list datasets, dataset_rows, project_files,
--            -- pipelines, plus other readable tables. Should NOT
--            -- show auth.users.
--      SELECT count(*) FROM auth.users;  -- expect "permission denied"
