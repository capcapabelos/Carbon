-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — node_graphs RLS policy (Milestone 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Enables RLS on node_graphs (the Node tab / data-lineage canvas
-- storage) and installs the workspace-aware policy. Closes the last
-- remaining table-level tenancy gap in the entire app.
--
-- Prerequisite: 20260429_workspaces_node_graphs_direct.sql applied.
-- node_graphs now carries workspace_id NOT NULL + created_by.
--
-- Pattern (identical to every RLS migration since 20260422):
--
--     USING      (workspace_id IN (SELECT user_workspace_ids()))
--     WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))
--
-- Safety
--   · ENABLE RLS is idempotent.
--   · DROP POLICY IF EXISTS covers the new name + any plausible
--     legacy names (_own, _user). Re-running is a no-op.
--   · BEGIN / COMMIT atomicity.
--   · DO block guards against missing table (defensive — this table
--     is auto-created so it may not exist on every instance until
--     20260429 ran).
--
-- Rollback:
--   DROP POLICY IF EXISTS "node_graphs_workspace" ON node_graphs;
--   ALTER TABLE node_graphs DISABLE ROW LEVEL SECURITY;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='node_graphs') THEN

    EXECUTE 'ALTER TABLE node_graphs ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "node_graphs_own"       ON node_graphs';
    EXECUTE 'DROP POLICY IF EXISTS "node_graphs_user"      ON node_graphs';
    EXECUTE 'DROP POLICY IF EXISTS "node_graphs_workspace" ON node_graphs';
    EXECUTE 'CREATE POLICY "node_graphs_workspace" ON node_graphs
             FOR ALL TO authenticated
             USING      (workspace_id IN (SELECT user_workspace_ids()))
             WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))';
  END IF;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- Paradigm fully closed
-- ═══════════════════════════════════════════════════════════════════
-- Every writable table in the application now has:
--   · direct workspace_id + workspace-aware RLS, OR
--   · tenancy inherited through a workspace-scoped parent FK.
--
-- No tenancy gaps remain at the DB layer.
--
-- Next milestone (M3 — code):
--   · Refactor `/api/node/graphs/route.ts`:
--       - requirePermission + supabaseRLS
--       - INSERT: workspace_id + created_by (drop user_id)
--       - Drop `.eq('user_id', ...)` filters (RLS enforces)
--   · Refactor `/api/data-lineage/route.ts`:
--       - requirePermission + supabaseRLS
--       - Update column references (graphs.user_id is now created_by,
--         link_types.user_id is now created_by, etc.)
--       - Drop redundant per-user filters
--   · Fix 4 pre-existing TS errors:
--       - data-lineage/route.ts:74 (.catch on thenable)
--       - GraphEditor.tsx:1906-1908 (type union mismatches)
--   · Strip `?userId=` from UI callsites to /api/node/graphs,
--     /api/data-lineage.
-- ═══════════════════════════════════════════════════════════════════
