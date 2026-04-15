-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — Canvas / Workflows direct tables (Milestone 1)
-- ═══════════════════════════════════════════════════════════════════
--
-- Adds `workspace_id` + backfills + renames `user_id → created_by` on
-- the two Canvas / Workflows tables that still carry legacy per-user
-- tenancy. Pattern is identical to 20260419 / 20260421 / 20260423 so
-- the end state stays homogeneous across the entire app.
--
-- Tables processed (2):
--
--   1  canvas_workflows     (workflow definitions — nodes, edges, meta)
--   2  ciro_conversations   (AI-assisted canvas chat history)
--
-- Backfill strategy (hierarchical, per table):
--
--   Unlike simpler Studio / Model Manager tables, canvas rows may have
--   been created by workspace MEMBERS (not just owners), so the
--   `workspace_members.role = 'owner'` shortcut misses them. We use a
--   multi-pass fallback:
--
--     Pass A (authoritative — canvas_workflows only):
--       Derive workspace from parent project_files.workspace_id via
--       canvas_workflows.file_id. ciro_conversations has no equivalent
--       — user_projects is NOT workspace-migrated, so its project_id
--       parent FK is useless for backfill here.
--
--     Pass B (member fallback — both tables):
--       Look up the user's workspace via workspace_members, preferring
--       role='owner' but accepting any membership. DISTINCT ON (user_id)
--       picks one row deterministically.
--
--     Pass C (orphan purge — both tables):
--       Anything still NULL after A+B has no resolvable tenant (user
--       deleted, FK broken, pre-organisation test data). These rows
--       are DELETEd — keeping them would block SET NOT NULL, and
--       there's no safe workspace to assign them to. Row counts are
--       RAISE NOTICE-reported for visibility.
--
-- Scope clarification:
--   · The audit originally flagged `ciro_knowledge` as a third table,
--     but ciro knowledge snippets are actually stored in `project_files`
--     (with metadata.kind='ciro_snippet') — already migrated.
--   · Several other canvas concepts (execution runs, logs, trigger
--     state) live in Redis / BullMQ / `canvas_workflows.meta` rather
--     than in SQL — nothing to migrate for them here.
--
-- This migration does NOT create RLS policies. Policy rewrite is the
-- sole responsibility of 20260426_workspaces_canvas_rls.sql.
--
-- Safety
--   · Wrapped in BEGIN / COMMIT — all-or-nothing.
--   · Column adds use IF NOT EXISTS; backfill guarded by IS NULL.
--   · Column renames guarded by information_schema check.
--   · Tables absent from this instance are skipped via DO block.
--
-- Rollback:
--   ALTER TABLE canvas_workflows   DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE canvas_workflows   RENAME COLUMN created_by TO user_id;
--   ALTER TABLE ciro_conversations DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE ciro_conversations RENAME COLUMN created_by TO user_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;


-- ══════════════════════════════════════════════════════════════════
-- 1/2  canvas_workflows
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='canvas_workflows') THEN

    ALTER TABLE canvas_workflows ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS canvas_workflows_workspace_id_idx ON canvas_workflows(workspace_id);

    -- Pass A: authoritative — derive from parent project_files.workspace_id
    UPDATE canvas_workflows t
    SET workspace_id = pf.workspace_id
    FROM project_files pf
    WHERE t.file_id = pf.id AND t.workspace_id IS NULL;

    -- Pass B: fallback — look up the user's workspace membership.
    -- DISTINCT ON (user_id) picks one row deterministically, preferring
    -- role='owner' via the ORDER BY.
    UPDATE canvas_workflows t
    SET workspace_id = wm.workspace_id
    FROM (
      SELECT DISTINCT ON (user_id) user_id, workspace_id
      FROM workspace_members
      ORDER BY user_id, (role = 'owner') DESC, joined_at ASC
    ) wm
    WHERE t.user_id = wm.user_id AND t.workspace_id IS NULL;

    -- Pass C: purge orphans (no parent, no membership — pre-org legacy).
    DECLARE
      orphan_count int;
    BEGIN
      DELETE FROM canvas_workflows WHERE workspace_id IS NULL;
      GET DIAGNOSTICS orphan_count = ROW_COUNT;
      IF orphan_count > 0 THEN
        RAISE NOTICE '[canvas_workflows] purged % orphan rows (no file_id parent, no workspace membership)', orphan_count;
      END IF;
    END;

    ALTER TABLE canvas_workflows ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='canvas_workflows' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE canvas_workflows RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 2/2  ciro_conversations
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='ciro_conversations') THEN

    ALTER TABLE ciro_conversations ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS ciro_conversations_workspace_id_idx ON ciro_conversations(workspace_id);

    -- Pass A skipped: user_projects has no workspace_id (not migrated).
    -- Pass B: membership lookup (same pattern as canvas_workflows).
    UPDATE ciro_conversations t
    SET workspace_id = wm.workspace_id
    FROM (
      SELECT DISTINCT ON (user_id) user_id, workspace_id
      FROM workspace_members
      ORDER BY user_id, (role = 'owner') DESC, joined_at ASC
    ) wm
    WHERE t.user_id = wm.user_id AND t.workspace_id IS NULL;

    -- Pass C: purge orphans.
    DECLARE
      orphan_count int;
    BEGIN
      DELETE FROM ciro_conversations WHERE workspace_id IS NULL;
      GET DIAGNOSTICS orphan_count = ROW_COUNT;
      IF orphan_count > 0 THEN
        RAISE NOTICE '[ciro_conversations] purged % orphan rows (no project_id parent, no workspace membership)', orphan_count;
      END IF;
    END;

    ALTER TABLE ciro_conversations ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='ciro_conversations' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE ciro_conversations RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state after this migration
-- ═══════════════════════════════════════════════════════════════════
-- Tables with workspace_id NOT NULL:
--   canvas_workflows, ciro_conversations
--
-- Column renames (user_id → created_by):
--   canvas_workflows, ciro_conversations
--
-- Next: 20260426_workspaces_canvas_rls.sql — RLS policies workspace-
-- aware. Same shape as 20260422 / 20260424:
--
--   USING      (workspace_id IN (SELECT user_workspace_ids()))
--   WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))
-- ═══════════════════════════════════════════════════════════════════
