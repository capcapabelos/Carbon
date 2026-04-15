-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — Canvas / Workflows RLS policies (Milestone 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Enables RLS on the two Canvas tables and installs workspace-aware
-- policies, so tenancy is enforced at the database level (not by app
-- code) — the last defensive layer for cross-tenant access.
--
-- Prerequisite: 20260425_workspaces_canvas_direct.sql applied.
-- Both tables now carry `workspace_id NOT NULL` + `created_by`.
--
-- Pattern (identical to 20260422 / 20260424):
--
--     USING      (workspace_id IN (SELECT user_workspace_ids()))
--     WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))
--
-- Tables covered (2):
--
--   1  canvas_workflows
--   2  ciro_conversations
--
-- Both are direct-tenant tables with the standard column shape, so no
-- derived / cascade policy is needed.
--
-- Worker caveat:
--   The canvas-execution worker (lib/workers/canvas-execution-worker.ts)
--   uses the service_role key and therefore BYPASSES these policies —
--   RLS only kicks in for the anon/authenticated role. Workers must
--   continue to filter explicitly by workspace_id in their queries.
--   This is intentional and matches how graphs/datasets/studio workers
--   already behave.
--
-- Safety
--   · ENABLE RLS is idempotent.
--   · Every CREATE POLICY is preceded by DROP POLICY IF EXISTS for
--     the new name AND any plausible legacy names (<t>_own, <t>_user).
--   · BEGIN / COMMIT atomicity — both tables succeed or neither does.
--   · Tables absent from this instance are skipped via DO block.
--
-- Rollback (per table):
--   DROP POLICY IF EXISTS "<table>_workspace" ON <table>;
--   ALTER TABLE <table> DISABLE ROW LEVEL SECURITY;  -- if desired
-- ═══════════════════════════════════════════════════════════════════

BEGIN;


-- ══════════════════════════════════════════════════════════════════
-- 1/2  canvas_workflows
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='canvas_workflows') THEN

    EXECUTE 'ALTER TABLE canvas_workflows ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "canvas_workflows_own"       ON canvas_workflows';
    EXECUTE 'DROP POLICY IF EXISTS "canvas_workflows_user"      ON canvas_workflows';
    EXECUTE 'DROP POLICY IF EXISTS "canvas_workflows_workspace" ON canvas_workflows';
    EXECUTE 'CREATE POLICY "canvas_workflows_workspace" ON canvas_workflows
             FOR ALL TO authenticated
             USING      (workspace_id IN (SELECT user_workspace_ids()))
             WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))';
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 2/2  ciro_conversations
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='ciro_conversations') THEN

    EXECUTE 'ALTER TABLE ciro_conversations ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "ciro_conversations_own"       ON ciro_conversations';
    EXECUTE 'DROP POLICY IF EXISTS "ciro_conversations_user"      ON ciro_conversations';
    EXECUTE 'DROP POLICY IF EXISTS "ciro_conversations_workspace" ON ciro_conversations';
    EXECUTE 'CREATE POLICY "ciro_conversations_workspace" ON ciro_conversations
             FOR ALL TO authenticated
             USING      (workspace_id IN (SELECT user_workspace_ids()))
             WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))';
  END IF;
END $$;


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- Canvas tables now under workspace-aware RLS:
--   canvas_workflows, ciro_conversations
--
-- Combined with Milestone 1, Canvas follows the exact same tenancy
-- model as graphs / datasets / model manager / studio:
--   - direct workspace_id column
--   - created_by audit column
--   - workspace_id IN user_workspace_ids() policy
--
-- Next milestone (M3):
--   Refactor the 8 canvas-workflows routes + 101 orquestador routes +
--   3 workers to requirePermission() + supabaseRLS + workspace-aware
--   job payloads. No further SQL work required.
-- ═══════════════════════════════════════════════════════════════════
