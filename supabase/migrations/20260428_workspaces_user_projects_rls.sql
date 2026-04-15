-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — user_projects RLS policy (Milestone 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Closes the last tenancy hole: enables RLS on user_projects and
-- installs the workspace-aware policy, so the PARENT of the whole
-- Projects & Files hub is now tenant-isolated at the database level.
--
-- Prerequisite: 20260427_workspaces_user_projects_direct.sql applied.
-- user_projects now has workspace_id NOT NULL + created_by.
--
-- Pattern (identical to 20260422 / 20260424 / 20260426):
--
--     USING      (workspace_id IN (SELECT user_workspace_ids()))
--     WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))
--
-- End state:
--   Every table in the Projects & Files paradigm (user_projects +
--   project_files) is now behind the same workspace-aware policy shape.
--   All 8 tabs (graphs, datasets, pages, dashboards, studio, canvas,
--   model manager, knowledge) pivot off these two tables with
--   consistent tenancy enforcement at the DB layer.
--
-- Worker caveat:
--   As with every other tenant table in this project, workers using the
--   service_role key BYPASS this policy — they must continue to filter
--   by workspace_id in their own queries. This is intentional and
--   matches how every other worker in the codebase already behaves.
--
-- Safety
--   · ENABLE RLS is idempotent.
--   · DROP POLICY IF EXISTS covers the new name + any plausible legacy
--     names (_own, _user). Re-running is a no-op.
--   · BEGIN / COMMIT atomicity.
--   · DO block guards against missing table (unlikely but defensive).
--
-- Rollback:
--   DROP POLICY IF EXISTS "user_projects_workspace" ON user_projects;
--   ALTER TABLE user_projects DISABLE ROW LEVEL SECURITY;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='user_projects') THEN

    EXECUTE 'ALTER TABLE user_projects ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "user_projects_own"       ON user_projects';
    EXECUTE 'DROP POLICY IF EXISTS "user_projects_user"      ON user_projects';
    EXECUTE 'DROP POLICY IF EXISTS "user_projects_workspace" ON user_projects';
    EXECUTE 'CREATE POLICY "user_projects_workspace" ON user_projects
             FOR ALL TO authenticated
             USING      (workspace_id IN (SELECT user_workspace_ids()))
             WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))';
  END IF;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- Paradigm complete
-- ═══════════════════════════════════════════════════════════════════
-- After this migration, EVERY table the app writes to carries either
-- a direct workspace_id with workspace-aware RLS, or inherits tenancy
-- through a parent FK that does. No remaining tenancy gaps.
--
-- Next milestone (M3 — code):
--   Fix the 6 routes that currently write/read user_projects with the
--   legacy user_id column name:
--     /api/projects/route.ts                    (INSERT + 7 SELECTs)
--     /api/model/twin/route.ts
--     /api/datasets/route.ts
--     /api/dashboards/data/route.ts
--     /api/dashboards/query/route.ts           (if any)
--     lib/ai/knowledge-sync-reactor.ts
--
--   For each:
--     · INSERT on user_projects must supply workspace_id + created_by
--       (NOT user_id — the column was renamed).
--     · SELECTs/UPDATEs must use created_by if they need author filter;
--       or drop the filter entirely (RLS handles workspace tenancy).
--     · Switch supabaseAdmin → supabaseRLS on tenant-scoped queries so
--       RLS actually enforces isolation.
-- ═══════════════════════════════════════════════════════════════════
