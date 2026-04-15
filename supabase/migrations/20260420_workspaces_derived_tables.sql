-- ═══════════════════════════════════════════════════════════════════
-- Workspaces Fase 1.2.B — Derived tenant tables RLS rewrite
-- ═══════════════════════════════════════════════════════════════════
--
-- This migration does NOT add any workspace_id column. Instead it
-- simplifies the RLS policies of the 7 derived tables, which inherit
-- tenancy through their FK to a direct parent.
--
-- How derived tenancy works now:
--
--   graph_node_labels  ──catalog_id──▶  graph_catalogs  (has workspace_id + RLS)
--       │
--       ├── graph_node_properties ──node_label_id──▶ (inherits 2 hops)
--       │
--   graph_edge_labels  ──catalog_id──▶  graph_catalogs
--       │
--       └── graph_edge_properties ──edge_label_id──▶ (2 hops)
--
--   graph_managed_indexes ──catalog_id──▶ graph_catalogs
--
--   dataset_rows          ──dataset_id──▶ datasets (has workspace_id + RLS)
--   dataset_transactions  ──dataset_id──▶ datasets
--
-- Old policies queried the parent explicitly with a user_id filter.
-- New policies rely on the parent's OWN RLS to do the filtering —
-- a subquery `SELECT id FROM graph_catalogs` only returns ids the
-- current user can see, because Postgres applies RLS inside subqueries.
--
-- Net effect: cleaner SQL, same enforcement, uses membership-based
-- tenancy end-to-end.
--
-- Prerequisites:
--   - 20260419_workspaces_direct_tables.sql applied. Direct parents
--     (graph_catalogs, graph_node_labels, graph_edge_labels, datasets)
--     now have workspace_id + workspace-based RLS.
--
-- Safety: Idempotent via DROP POLICY IF EXISTS. Wrapped in a
-- transaction so all 7 table policies succeed or all roll back.
--
-- Rollback: DROP POLICY IF EXISTS "<name>_workspace" ON <table>;
--           then re-apply 20260415 / 20260416 / 20260417 for old ones.
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- 1/7  graph_node_labels — catalog_id → graph_catalogs
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "graph_node_labels_own" ON graph_node_labels;
DROP POLICY IF EXISTS "graph_node_labels_workspace" ON graph_node_labels;

CREATE POLICY "graph_node_labels_workspace" ON graph_node_labels
  FOR ALL
  TO authenticated
  USING      (catalog_id IN (SELECT id FROM graph_catalogs))
  WITH CHECK (catalog_id IN (SELECT id FROM graph_catalogs));
  -- graph_catalogs' own RLS filters the subquery → only rows belonging
  -- to catalogs in workspaces the caller is a member of are visible.


-- ──────────────────────────────────────────────────────────────────
-- 2/7  graph_node_properties — node_label_id → graph_node_labels (2 hops)
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "graph_node_properties_own" ON graph_node_properties;
DROP POLICY IF EXISTS "graph_node_properties_workspace" ON graph_node_properties;

CREATE POLICY "graph_node_properties_workspace" ON graph_node_properties
  FOR ALL
  TO authenticated
  USING      (node_label_id IN (SELECT id FROM graph_node_labels))
  WITH CHECK (node_label_id IN (SELECT id FROM graph_node_labels));
  -- 2-hop RLS cascade: node_labels → catalogs → workspace membership.


-- ──────────────────────────────────────────────────────────────────
-- 3/7  graph_edge_labels — catalog_id → graph_catalogs
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "graph_edge_labels_own" ON graph_edge_labels;
DROP POLICY IF EXISTS "graph_edge_labels_workspace" ON graph_edge_labels;

CREATE POLICY "graph_edge_labels_workspace" ON graph_edge_labels
  FOR ALL
  TO authenticated
  USING      (catalog_id IN (SELECT id FROM graph_catalogs))
  WITH CHECK (catalog_id IN (SELECT id FROM graph_catalogs));


-- ──────────────────────────────────────────────────────────────────
-- 4/7  graph_edge_properties — edge_label_id → graph_edge_labels (2 hops)
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "graph_edge_properties_own" ON graph_edge_properties;
DROP POLICY IF EXISTS "graph_edge_properties_workspace" ON graph_edge_properties;

CREATE POLICY "graph_edge_properties_workspace" ON graph_edge_properties
  FOR ALL
  TO authenticated
  USING      (edge_label_id IN (SELECT id FROM graph_edge_labels))
  WITH CHECK (edge_label_id IN (SELECT id FROM graph_edge_labels));


-- ──────────────────────────────────────────────────────────────────
-- 5/7  graph_managed_indexes — catalog_id → graph_catalogs
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "graph_managed_indexes_own" ON graph_managed_indexes;
DROP POLICY IF EXISTS "graph_managed_indexes_workspace" ON graph_managed_indexes;

CREATE POLICY "graph_managed_indexes_workspace" ON graph_managed_indexes
  FOR ALL
  TO authenticated
  USING      (catalog_id IN (SELECT id FROM graph_catalogs))
  WITH CHECK (catalog_id IN (SELECT id FROM graph_catalogs));


-- ──────────────────────────────────────────────────────────────────
-- 6/7  dataset_rows — dataset_id → datasets
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "dataset_rows_own" ON dataset_rows;
DROP POLICY IF EXISTS "dataset_rows_workspace" ON dataset_rows;

CREATE POLICY "dataset_rows_workspace" ON dataset_rows
  FOR ALL
  TO authenticated
  USING      (dataset_id IN (SELECT id FROM datasets))
  WITH CHECK (dataset_id IN (SELECT id FROM datasets));


-- ──────────────────────────────────────────────────────────────────
-- 7/7  dataset_transactions — dataset_id → datasets
-- ──────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "dataset_transactions_own" ON dataset_transactions;
DROP POLICY IF EXISTS "dataset_transactions_workspace" ON dataset_transactions;

CREATE POLICY "dataset_transactions_workspace" ON dataset_transactions
  FOR ALL
  TO authenticated
  USING      (dataset_id IN (SELECT id FROM datasets))
  WITH CHECK (dataset_id IN (SELECT id FROM datasets));


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- Post-migration verification
-- ═══════════════════════════════════════════════════════════════════
--
-- 1. All derived tables have their workspace policy:
--    SELECT tablename, policyname FROM pg_policies
--    WHERE tablename IN (
--      'graph_node_labels','graph_node_properties',
--      'graph_edge_labels','graph_edge_properties',
--      'graph_managed_indexes','dataset_rows','dataset_transactions'
--    ) ORDER BY tablename;
--    -- 7 rows, each ending in "_workspace".
--
-- 2. No orphan old policies left:
--    SELECT tablename, policyname FROM pg_policies
--    WHERE policyname LIKE '%_own'
--    ORDER BY tablename;
--    -- 0 rows. If any remain, DROP POLICY IF EXISTS them.
--
-- 3. Functional test as the authenticated user in your browser:
--    -- Your current workspace has 1 graph + 1 dataset. SELECTs from
--    -- any of the derived tables should return only rows belonging
--    -- to those (currently: empty, but the RLS chain resolves cleanly).
-- ═══════════════════════════════════════════════════════════════════
