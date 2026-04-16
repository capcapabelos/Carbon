-- ═══════════════════════════════════════════════════════════════════
-- Drop legacy `auth.uid()::text` policies across tenant tables.
-- ═══════════════════════════════════════════════════════════════════
--
-- Problem:
--   Several tables still carry RLS policies from before the Clerk
--   migration that use `auth.uid()` — Supabase's native-auth function
--   that returns `uuid`. With Clerk JWTs, the `sub` claim is
--   `user_XXXXXXXXXXXXXXX` (not a valid UUID), so `auth.uid()` fails
--   with `invalid input syntax for type uuid` (SQLSTATE 22P02).
--
--   Because Postgres evaluates ALL matching policies per action and
--   short-circuits on ANY error (not just on the first DENY), this
--   causes the entire query to 500 — even though the newer
--   workspace-based policy (`..._workspace`) would have allowed it.
--
-- Fix:
--   Drop the four legacy policies on `datasets`. The workspace-based
--   policy installed by 20260419_workspaces_direct_tables.sql remains
--   in place and is the sole source of authorisation after this.
--
-- Other tables:
--   Run the diagnostic at the bottom of this file to find any other
--   tables carrying `auth.uid()` policies — each should be dropped the
--   same way.
-- ═══════════════════════════════════════════════════════════════════

DROP POLICY IF EXISTS "Users can view own datasets" ON datasets;
DROP POLICY IF EXISTS "datasets_delete_own"          ON datasets;
DROP POLICY IF EXISTS "datasets_insert_own"          ON datasets;
DROP POLICY IF EXISTS "datasets_update_own"          ON datasets;

-- ── Diagnostic: list all policies that still reference auth.uid() ──
-- Run in the SQL editor to find the rest:
--
--   SELECT tablename, policyname, cmd, qual, with_check
--   FROM pg_policies
--   WHERE qual       ILIKE '%auth.uid%'
--      OR with_check ILIKE '%auth.uid%';
--
-- Expected output after this migration: zero rows referencing
-- `datasets`. Any remaining rows are tables whose legacy policies also
-- need dropping (e.g. user_credentials, project_files, sync_files).
