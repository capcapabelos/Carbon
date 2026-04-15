-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — user_projects direct table (Milestone 1)
-- ═══════════════════════════════════════════════════════════════════
--
-- Closes the last major tenancy hole in the app: `user_projects`, the
-- PARENT of the whole Projects & Files hub, was never workspace-scoped.
-- Its children (`project_files`) were migrated back in 20260419, so for
-- several sprints we've had an asymmetric state where children were
-- tenancy-enforced but the parent was queryable free-form across every
-- workspace.
--
-- Every tab in the app pivots off this table (graphs, datasets, pages,
-- dashboards, studio, canvas, model manager, knowledge) — it's the
-- single most important table to get right.
--
-- Pattern is the same one used on 20260425 (canvas_workflows) with the
-- hierarchical backfill, because user_projects rows may have been
-- created by workspace MEMBERS (not only owners):
--
--     Pass A (authoritative — derive from children):
--       project_files.project_id → user_projects.id, and project_files
--       already carries workspace_id. If a project has any file, the
--       most-common child workspace_id wins.
--
--     Pass B (membership fallback):
--       For empty projects (no files yet), look up the creator's
--       workspace via workspace_members. DISTINCT ON (user_id) picks
--       one deterministically, preferring role='owner'.
--
--     Pass C (orphan purge):
--       Projects without children AND without any workspace membership
--       have nowhere to live — DELETE and RAISE NOTICE the count.
--
-- Column renames:
--   user_id → created_by  (user_id was Clerk TEXT, no collision with
--                          any existing audit column)
--
-- This migration does NOT create RLS policies. Policy rewrite is the
-- sole responsibility of 20260428_workspaces_user_projects_rls.sql.
--
-- Downstream impact (read before applying):
--   · `/api/projects` INSERT on user_projects currently supplies
--     `user_id: userId` — will break after the rename. That's fixed in
--     M3 route refactor (the next milestone after RLS).
--   · Queries that do `.eq('user_id', userId)` on user_projects will
--     ERROR with "column user_id does not exist" after this runs.
--   · Apply M1 + M2 + M3 (route refactor) back-to-back. Do not leave
--     the app running between M1 and M3 — it will fail on any write.
--
-- Safety
--   · BEGIN / COMMIT atomicity.
--   · ADD COLUMN IF NOT EXISTS, backfill guarded by IS NULL.
--   · Column rename guarded by information_schema.
--
-- Rollback:
--   ALTER TABLE user_projects DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE user_projects RENAME COLUMN created_by TO user_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='user_projects') THEN

    ALTER TABLE user_projects ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS user_projects_workspace_id_idx ON user_projects(workspace_id);

    -- ──────────────────────────────────────────────────────────────
    -- Pass A: authoritative — derive from child project_files.
    -- A project inherits the workspace_id most common among its files.
    -- Uses mode() WITHIN GROUP (ORDER BY ...) which returns the modal
    -- value; ties resolved by whichever the planner sees first, which
    -- is fine because all files in a project should ideally share one
    -- workspace (the FK could drift only if the parent moved).
    -- ──────────────────────────────────────────────────────────────
    UPDATE user_projects up
    SET workspace_id = agg.workspace_id
    FROM (
      SELECT project_id,
             mode() WITHIN GROUP (ORDER BY workspace_id) AS workspace_id
      FROM project_files
      WHERE project_id IS NOT NULL
      GROUP BY project_id
    ) agg
    WHERE up.id = agg.project_id AND up.workspace_id IS NULL;

    -- ──────────────────────────────────────────────────────────────
    -- Pass B: membership fallback for empty projects (no files yet).
    -- DISTINCT ON (user_id) picks one workspace per user, preferring
    -- role='owner' via the ORDER BY.
    -- ──────────────────────────────────────────────────────────────
    UPDATE user_projects up
    SET workspace_id = wm.workspace_id
    FROM (
      SELECT DISTINCT ON (user_id) user_id, workspace_id
      FROM workspace_members
      ORDER BY user_id, (role = 'owner') DESC, joined_at ASC
    ) wm
    WHERE up.user_id = wm.user_id AND up.workspace_id IS NULL;

    -- ──────────────────────────────────────────────────────────────
    -- Pass C: purge orphans (no files, no membership — pre-org legacy
    -- or deleted-user residue). RAISE NOTICE the count so whoever
    -- applies the migration can see exactly how much was lost.
    -- ──────────────────────────────────────────────────────────────
    DECLARE
      orphan_count int;
    BEGIN
      DELETE FROM user_projects WHERE workspace_id IS NULL;
      GET DIAGNOSTICS orphan_count = ROW_COUNT;
      IF orphan_count > 0 THEN
        RAISE NOTICE '[user_projects] purged % orphan rows (no project_files children, no workspace membership)', orphan_count;
      END IF;
    END;

    ALTER TABLE user_projects ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='user_projects' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE user_projects RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- user_projects now has:
--   · workspace_id uuid NOT NULL REFERENCES workspaces(id)
--   · created_by text (renamed from user_id)
--   · index on (workspace_id)
--
-- Parent/child asymmetry resolved:
--   user_projects  ✓ workspace_id    (this migration)
--   project_files  ✓ workspace_id    (since 20260419)
--
-- Next:
--   20260428_workspaces_user_projects_rls.sql — RLS policy.
--   After RLS: M3 (code) — fix INSERT bodies and any remaining
--     `.eq('user_id', ...)` references to user_projects.
-- ═══════════════════════════════════════════════════════════════════
