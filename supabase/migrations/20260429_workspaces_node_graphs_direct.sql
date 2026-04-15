-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — node_graphs direct table (Milestone 1)
-- ═══════════════════════════════════════════════════════════════════
--
-- Node tab (the "Canvas / data-lineage" editor at
-- components/workspace/tabs/node/**) persists its ReactFlow graphs in
-- the `node_graphs` table. This is a DIFFERENT paradigm from the
-- already-migrated `graphs` satellite table — node_graphs stores
-- lineage/exploration graphs, graphs stores the schema-compiled
-- artefacts hooked into project_files. Neither replaces the other.
--
-- The table was originally auto-created by the POST endpoint and
-- never had a CREATE TABLE migration checked into the repo — so this
-- migration is idempotent in two ways:
--
--   A. CREATE TABLE IF NOT EXISTS  — with the target workspace-aware
--      shape from day one. Instances that never ran the endpoint get
--      a clean table.
--
--   B. If the table already exists (created by the endpoint on a
--      legacy instance), ADD workspace_id + backfill + SET NOT NULL
--      + rename user_id → created_by. Same pattern used on every
--      other direct table since 20260419.
--
-- Backfill strategy:
--   Pass A (membership lookup):
--     node_graphs has no FK to any already-migrated parent, so the
--     authoritative path is workspace_members directly. DISTINCT ON
--     (user_id) picks one deterministically, preferring role='owner'.
--
--   Pass B (orphan purge):
--     Anything still NULL after Pass A has no resolvable tenant
--     (deleted user / pre-org test data). DELETE + RAISE NOTICE.
--
-- Column renames:
--   user_id → created_by  (Clerk TEXT, no collision)
--
-- This migration does NOT create RLS policies. Policy rewrite is the
-- sole responsibility of 20260430_workspaces_node_graphs_rls.sql.
--
-- Downstream impact (read before applying):
--   · `/api/node/graphs` route still uses the legacy shape — INSERT
--     supplies `user_id: userId` and queries use `.eq('user_id', ...)`.
--     After this migration both will FAIL until M3 refactor.
--   · Apply M1 + M2 + M3 back-to-back.
--
-- Safety: BEGIN/COMMIT, IF NOT EXISTS, information_schema guards.
--
-- Rollback:
--   ALTER TABLE node_graphs DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE node_graphs RENAME COLUMN created_by TO user_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- A. Create target-shape table if the instance never had it
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS node_graphs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid REFERENCES workspaces(id),
  created_by      text,
  name            text NOT NULL,
  description     text DEFAULT '',
  graph_data      jsonb DEFAULT '{"nodes":[],"edges":[],"viewport":{"x":0,"y":0,"zoom":1}}'::jsonb,
  is_template     boolean DEFAULT false,
  is_favorite     boolean DEFAULT false,
  is_promoted     boolean DEFAULT false,
  created_at      timestamptz DEFAULT NOW(),
  updated_at      timestamptz DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────────
-- B. Migrate existing legacy columns if present (instance pre-this-migration)
-- ──────────────────────────────────────────────────────────────────
DO $$ BEGIN
  -- Ensure the workspace_id column exists (no-op if A already added it).
  ALTER TABLE node_graphs ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
  CREATE INDEX IF NOT EXISTS node_graphs_workspace_id_idx ON node_graphs(workspace_id);

  -- If there's still a legacy user_id column and no created_by yet,
  -- we're in migrate-legacy mode.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='node_graphs' AND column_name='user_id') THEN

    -- Pass A: membership backfill via workspace_members.
    UPDATE node_graphs t
    SET workspace_id = wm.workspace_id
    FROM (
      SELECT DISTINCT ON (user_id) user_id, workspace_id
      FROM workspace_members
      ORDER BY user_id, (role = 'owner') DESC, joined_at ASC
    ) wm
    WHERE t.user_id = wm.user_id AND t.workspace_id IS NULL;

    -- Pass B: purge orphans + log the count.
    DECLARE
      orphan_count int;
    BEGIN
      DELETE FROM node_graphs WHERE workspace_id IS NULL;
      GET DIAGNOSTICS orphan_count = ROW_COUNT;
      IF orphan_count > 0 THEN
        RAISE NOTICE '[node_graphs] purged % orphan rows (no workspace membership)', orphan_count;
      END IF;
    END;

    -- Now safe to set NOT NULL.
    ALTER TABLE node_graphs ALTER COLUMN workspace_id SET NOT NULL;

    -- Rename the legacy column to created_by.
    EXECUTE 'ALTER TABLE node_graphs RENAME COLUMN user_id TO created_by';
  ELSE
    -- Fresh table from section A — workspace_id is still nullable for
    -- its legal default-value semantics, enforce NOT NULL now that the
    -- schema is clean.
    -- (An empty table SET NOT NULL is a no-op; a fresh populated one
    -- wouldn't exist because section A created with no rows.)
    ALTER TABLE node_graphs ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- node_graphs schema:
--   id            uuid PK
--   workspace_id  uuid NOT NULL REFERENCES workspaces(id)
--   created_by    text
--   name, description, graph_data, is_template, is_favorite,
--     is_promoted, created_at, updated_at
--
-- Index on (workspace_id).
--
-- Next:
--   20260430_workspaces_node_graphs_rls.sql — workspace-aware policy.
--   Then M3 code: /api/node/graphs route refactor + /api/data-lineage
--   refactor + UI cleanup + 4 pre-existing TS errors fix.
-- ═══════════════════════════════════════════════════════════════════
