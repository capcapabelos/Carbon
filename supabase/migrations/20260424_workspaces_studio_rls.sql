-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — Studio RLS policies (Milestone 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Enables RLS on the two Studio tables and rewrites any legacy policy
-- so tenancy is enforced by workspace membership, not by
-- `user_id = auth.jwt() ->> 'sub'`.
--
-- Prerequisite: 20260423_workspaces_studio_direct.sql applied.
-- Both tables now carry `workspace_id NOT NULL` + `created_by`.
--
-- Pattern (identical to 20260422 for Model Manager direct tables):
--
--     USING      (workspace_id IN (SELECT user_workspace_ids()))
--     WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))
--
-- Tables covered (2):
--
--   1  training_purposes
--   2  training_pairs
--
-- Both are direct-tenant tables with the standard column shape, so no
-- derived / cascade policy is needed here.
--
-- Safety
--   · ENABLE RLS is idempotent.
--   · Every CREATE POLICY is preceded by DROP POLICY IF EXISTS for
--     both the new name (<t>_workspace) and any plausible legacy names
--     (<t>_own, <t>_user). Re-running is a no-op.
--   · BEGIN / COMMIT atomicity — both tables succeed or neither does.
--   · Tables not present in this instance are skipped via DO block.
--
-- Rollback (per table):
--   DROP POLICY IF EXISTS "<table>_workspace" ON <table>;
--   ALTER TABLE <table> DISABLE ROW LEVEL SECURITY;  -- if desired
-- ═══════════════════════════════════════════════════════════════════

BEGIN;


-- ══════════════════════════════════════════════════════════════════
-- 1/2  training_purposes
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='training_purposes') THEN

    EXECUTE 'ALTER TABLE training_purposes ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "training_purposes_own"       ON training_purposes';
    EXECUTE 'DROP POLICY IF EXISTS "training_purposes_user"      ON training_purposes';
    EXECUTE 'DROP POLICY IF EXISTS "training_purposes_workspace" ON training_purposes';
    EXECUTE 'CREATE POLICY "training_purposes_workspace" ON training_purposes
             FOR ALL TO authenticated
             USING      (workspace_id IN (SELECT user_workspace_ids()))
             WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))';
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 2/2  training_pairs
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='training_pairs') THEN

    EXECUTE 'ALTER TABLE training_pairs ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "training_pairs_own"       ON training_pairs';
    EXECUTE 'DROP POLICY IF EXISTS "training_pairs_user"      ON training_pairs';
    EXECUTE 'DROP POLICY IF EXISTS "training_pairs_workspace" ON training_pairs';
    EXECUTE 'CREATE POLICY "training_pairs_workspace" ON training_pairs
             FOR ALL TO authenticated
             USING      (workspace_id IN (SELECT user_workspace_ids()))
             WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))';
  END IF;
END $$;


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- Studio tables now under workspace-aware RLS:
--   training_purposes, training_pairs
--
-- Combined with Milestone 1, Studio now follows the exact same tenancy
-- model as graphs / datasets / model manager:
--   - direct workspace_id column
--   - created_by audit column
--   - workspace_id IN user_workspace_ids() policy
--
-- Next milestone: refactor the 10 Studio routes and 2 workers to use
-- requirePermission() + supabaseRLS. No further SQL work required.
-- ═══════════════════════════════════════════════════════════════════
