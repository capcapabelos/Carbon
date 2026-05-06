-- ═══════════════════════════════════════════════════════════════════
-- 20260629_page_backlinks_create.sql
--
-- Creates `public.page_backlinks` with the Clerk-compatible RLS
-- pattern (`user_workspace_ids()`), replacing the never-applied
-- 20260606_page_backlinks migration whose policies used the legacy
-- `auth.uid()` shape that 20260503 / 20260504 explicitly retired.
--
-- Symptom on prod before this fix:
--     relation "public.page_backlinks" does not exist
-- (PostgREST PGRST200 / Postgres 42P01)
--
-- Notepads call this table on every save (writers in
-- /api/pages/save) and on every backlinks read (/api/pages/backlinks),
-- so its absence broke every dataset / dashboard / object detail
-- view that surfaces inbound page references.
--
-- Why a fresh migration vs editing 20260606:
--   · Migrations are immutable history; rewriting an old one would
--     desync any environment that already applied it.
--   · This migration is fully idempotent — every CREATE / DROP uses
--     IF (NOT) EXISTS so re-applying it on instances that somehow
--     have the table is a clean no-op.
--   · 20260606 stays as historical reference; its DDL is identical,
--     only the RLS pattern differs.
--
-- Tenancy: workspace_id denormalized for cheap RLS, mirroring the
-- pattern in dataset_schema_versions (20260621) and
-- schema_dependencies (20260622). Authenticated sessions read +
-- write via supabaseRLS scoped by their Clerk JWT's workspaces.
--
-- Prerequisites:
--   - public.workspaces (FK target via workspace_id)
--   - public.project_files (FK target via page_file_id)
--   - user_workspace_ids() function (created in 20260418)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.page_backlinks;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Table
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.page_backlinks (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  page_file_id  uuid        NOT NULL REFERENCES public.project_files(id) ON DELETE CASCADE,
  resource_id   text        NOT NULL,
  resource_type text        NOT NULL,
  resource_name text        NOT NULL,
  block_id      text,
  block_type    text,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),

  UNIQUE (page_file_id, resource_id, block_type)
);


-- ──────────────────────────────────────────────────────────────────
-- 2. Indexes
-- ──────────────────────────────────────────────────────────────────
-- Inbound: "who links to this resource?"
CREATE INDEX IF NOT EXISTS idx_backlinks_resource
  ON public.page_backlinks(resource_id, resource_type);

-- Outbound: "what does this page reference?"
CREATE INDEX IF NOT EXISTS idx_backlinks_page
  ON public.page_backlinks(page_file_id);

-- Workspace-scoped scans (RLS join optimization).
CREATE INDEX IF NOT EXISTS idx_backlinks_workspace
  ON public.page_backlinks(workspace_id);


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS — Clerk-compatible policies via user_workspace_ids()
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.page_backlinks ENABLE ROW LEVEL SECURITY;

-- Drop any policies left behind by the legacy 20260606 migration on
-- environments where it half-applied (table dropped but policies
-- lingering, etc). Quoted names match the originals exactly.
DROP POLICY IF EXISTS "Users can view backlinks in their workspaces"
  ON public.page_backlinks;
DROP POLICY IF EXISTS "Users can manage backlinks in their workspaces"
  ON public.page_backlinks;

-- Read: every workspace member sees backlinks in their workspaces.
DROP POLICY IF EXISTS page_backlinks_select ON public.page_backlinks;
CREATE POLICY page_backlinks_select
  ON public.page_backlinks
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- Insert: every workspace member can record backlinks for pages in
-- their workspaces. supabaseRLS-scoped writes from /api/pages/save
-- pass the file's workspace_id, which is verified here.
DROP POLICY IF EXISTS page_backlinks_insert ON public.page_backlinks;
CREATE POLICY page_backlinks_insert
  ON public.page_backlinks
  FOR INSERT TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- Update: same scope.
DROP POLICY IF EXISTS page_backlinks_update ON public.page_backlinks;
CREATE POLICY page_backlinks_update
  ON public.page_backlinks
  FOR UPDATE TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- Delete: same scope. /api/pages/save wipes prior backlinks before
-- re-inserting on every save, so DELETE has to be allowed.
DROP POLICY IF EXISTS page_backlinks_delete ON public.page_backlinks;
CREATE POLICY page_backlinks_delete
  ON public.page_backlinks
  FOR DELETE TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table: public.page_backlinks (was missing on prod).
-- + 3 indexes: resource lookup, page lookup, workspace scan.
-- + 4 RLS policies (select / insert / update / delete) using the
--   canonical user_workspace_ids() pattern; legacy auth.uid()
--   policies dropped if they survived a partial earlier apply.
-- + Schema cache reload so PostgREST picks up the FK metadata
--   immediately (the embed in /api/pages/backlinks isn't used after
--   the recent rewrite to a 2-step join, but other endpoints may
--   still rely on FK introspection).
-- ═══════════════════════════════════════════════════════════════════
