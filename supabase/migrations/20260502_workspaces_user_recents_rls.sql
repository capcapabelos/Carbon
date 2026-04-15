-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — user_recents RLS policy (Milestone 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Enables RLS on user_recents and installs a COMPOSITE policy scoped
-- to both workspace membership AND the caller's own user_id.
--
-- Privacy model (same as twin_view_config from 20260422):
--   · workspace_id IN user_workspace_ids()
--       → caller must be a member of the workspace the row belongs to.
--   · user_id = auth.jwt() ->> 'sub'
--       → caller only sees THEIR OWN recents; other members' lists are
--         invisible even to workspace owners/admins. Recents are a
--         per-user preference log (what the user clicked), not shared
--         workspace content — leaking them to admins would be a
--         behavioural privacy breach.
--
-- Prerequisite: 20260501_workspaces_user_recents_direct.sql applied.
-- user_recents now carries workspace_id NOT NULL + the composite
-- UNIQUE (workspace_id, user_id, key) + index on
-- (workspace_id, user_id, accessed_at DESC).
--
-- Safety
--   · ENABLE RLS is idempotent.
--   · DROP POLICY IF EXISTS covers the new name + any plausible
--     legacy names (_own, _user). Re-running is a no-op.
--   · BEGIN / COMMIT atomicity.
--   · DO block guards against missing table (defensive — this table
--     is auto-created so it may not exist on every instance until
--     20260501 ran).
--
-- Rollback:
--   DROP POLICY IF EXISTS "user_recents_workspace" ON user_recents;
--   ALTER TABLE user_recents DISABLE ROW LEVEL SECURITY;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='user_recents') THEN

    EXECUTE 'ALTER TABLE user_recents ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "user_recents_own"       ON user_recents';
    EXECUTE 'DROP POLICY IF EXISTS "user_recents_user"      ON user_recents';
    EXECUTE 'DROP POLICY IF EXISTS "user_recents_workspace" ON user_recents';
    EXECUTE 'CREATE POLICY "user_recents_workspace" ON user_recents
             FOR ALL TO authenticated
             USING (
               workspace_id IN (SELECT user_workspace_ids())
               AND user_id   = (SELECT auth.jwt() ->> ''sub'')
             )
             WITH CHECK (
               workspace_id IN (SELECT user_workspace_ids())
               AND user_id   = (SELECT auth.jwt() ->> ''sub'')
             )';
  END IF;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- user_recents now under composite RLS:
--   · workspace scope (via user_workspace_ids())
--   · per-user scope (via auth.jwt() sub claim)
--
-- Summary of behaviour across workspace members:
--
--   Alice (owner of WS-A, member of WS-B):
--     - In WS-A: sees only Alice's recents for WS-A
--     - In WS-B: sees only Alice's recents for WS-B
--     - Alice CANNOT see Bob's recents in WS-A, even as owner
--
-- Next milestone (M3 — code):
--   · /api/recents route refactor:
--       - requirePermission('view') on GET, ('write') on POST
--       - supabaseRLS client (drop service-role supabase)
--       - INSERT body adds workspace_id from ctx
--       - Drop manual .eq('user_id', userId) filter (RLS enforces)
--       - UPSERT onConflict becomes 'workspace_id,user_id,key'
--   · WorkspaceShell:
--       - localStorage key scoped per workspace: `ws_recents_<wsId>`
--       - Clear stale unscoped `ws_recents` key on first load (one-time
--         migration) to avoid a cross-workspace pollution flash.
-- ═══════════════════════════════════════════════════════════════════
