-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — Studio direct tables (Milestone 1)
-- ═══════════════════════════════════════════════════════════════════
--
-- Adds `workspace_id` + backfills + renames `user_id → created_by` on
-- the two Studio tables that still carry legacy per-user tenancy.
--
-- Pattern is identical to 20260419 / 20260421 so the end state stays
-- homogeneous: ADD column FK → workspaces, index it, backfill from
-- workspace_members where role='owner', SET NOT NULL, rename user_id.
--
-- Tables processed (2):
--
--   1  training_purposes   (Clerk TEXT user_id — standard)
--   2  training_pairs      (Clerk TEXT user_id — standard)
--
-- Both tables are tenant-scoped through Clerk user_id today. They also
-- carry `training_run_id` → project_files.id (already workspace-migrated)
-- so we could in theory derive tenancy through the parent FK — but
-- a direct workspace_id column is cheaper to index / query and keeps
-- the RLS policy shape uniform with every other direct table.
--
-- FK dependency: training_pairs.purpose_id → training_purposes.id
-- (nullable). Order matters for the NOT NULL transition — we migrate
-- purposes first, then pairs.
--
-- This migration does NOT create RLS policies. Policy rewrite is the
-- sole responsibility of 20260424_workspaces_studio_rls.sql.
--
-- Safety
--   · Wrapped in BEGIN / COMMIT — all-or-nothing.
--   · Column adds use IF NOT EXISTS; backfill guarded by IS NULL.
--   · Column renames guarded by information_schema check.
--   · Tables that don't exist in this instance (optional metadata
--     fallback still used in some code paths) are skipped via DO block.
--
-- Rollback:
--   ALTER TABLE training_purposes DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE training_purposes RENAME COLUMN created_by TO user_id;
--   ALTER TABLE training_pairs    DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE training_pairs    RENAME COLUMN created_by TO user_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;


-- ══════════════════════════════════════════════════════════════════
-- 1/2  training_purposes   (standard)
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='training_purposes') THEN

    ALTER TABLE training_purposes ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS training_purposes_workspace_id_idx ON training_purposes(workspace_id);

    UPDATE training_purposes t
    SET workspace_id = wm.workspace_id
    FROM workspace_members wm
    WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

    ALTER TABLE training_purposes ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='training_purposes' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE training_purposes RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 2/2  training_pairs   (standard)
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='training_pairs') THEN

    ALTER TABLE training_pairs ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS training_pairs_workspace_id_idx ON training_pairs(workspace_id);

    UPDATE training_pairs t
    SET workspace_id = wm.workspace_id
    FROM workspace_members wm
    WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

    ALTER TABLE training_pairs ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='training_pairs' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE training_pairs RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state after this migration
-- ═══════════════════════════════════════════════════════════════════
-- Tables with workspace_id NOT NULL:
--   training_purposes, training_pairs
--
-- Column renames (user_id → created_by):
--   training_purposes, training_pairs
--
-- Next: 20260424_workspaces_studio_rls.sql — RLS policies scoped to
-- workspace membership. Pattern mirrors 20260422 exactly:
--   CREATE POLICY "<t>_workspace" ON <t>
--     FOR ALL TO authenticated
--     USING      (workspace_id IN (SELECT user_workspace_ids()))
--     WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
-- ═══════════════════════════════════════════════════════════════════
