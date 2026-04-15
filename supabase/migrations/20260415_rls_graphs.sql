-- ═══════════════════════════════════════════════════════════════════
-- RLS for graph-related tables — Clerk-authenticated tenant isolation
-- ═══════════════════════════════════════════════════════════════════
--
-- Scope: every table created by the graphs paradigm.
--
-- Authentication model:
--   - Clerk mints JWTs (template: 'supabase') containing `sub` = userId.
--   - Supabase third-party auth (HS256 / legacy secret) verifies them.
--   - Inside a policy, `(SELECT auth.jwt() ->> 'sub')` returns the
--     Clerk userId as TEXT. Our user_id columns are already TEXT.
--
-- Role mapping:
--   - Clerk JWT carries claim `role: authenticated` → PG role authenticated.
--   - All policies are scoped TO authenticated (anon gets denied by default).
--   - Service role (workers, ETL) bypasses RLS automatically — workers
--     continue to use `supabaseAdmin` without changes.
--
-- Idempotency:
--   - Every `CREATE POLICY` is preceded by `DROP POLICY IF EXISTS`.
--   - `ENABLE ROW LEVEL SECURITY` is a no-op if already enabled.
--   - Indexes use `IF NOT EXISTS`.
--
-- Rollback (per table, if something breaks):
--   ALTER TABLE <table> DISABLE ROW LEVEL SECURITY;
--
-- Perf note:
--   Wrapping the JWT lookup in `(SELECT ...)` lets Postgres treat it as
--   STABLE and cache it once per query. Meaningful on policies hit by
--   large-row scans (dataset_rows in particular).
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Tables with a direct `user_id` column (simple policies)
-- ──────────────────────────────────────────────────────────────────

-- ── graphs ────────────────────────────────────────────────────────
ALTER TABLE graphs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graphs_own" ON graphs;
CREATE POLICY "graphs_own" ON graphs
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));


-- ── graph_catalogs ────────────────────────────────────────────────
ALTER TABLE graph_catalogs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_catalogs_own" ON graph_catalogs;
CREATE POLICY "graph_catalogs_own" ON graph_catalogs
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));


-- ── graph_explorer ────────────────────────────────────────────────
ALTER TABLE graph_explorer ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_explorer_own" ON graph_explorer;
CREATE POLICY "graph_explorer_own" ON graph_explorer
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS graph_explorer_user_id_idx
  ON graph_explorer(user_id);


-- ── graph_import_runs ─────────────────────────────────────────────
ALTER TABLE graph_import_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_import_runs_own" ON graph_import_runs;
CREATE POLICY "graph_import_runs_own" ON graph_import_runs
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS graph_import_runs_user_id_idx
  ON graph_import_runs(user_id);


-- ── explorer_config ───────────────────────────────────────────────
ALTER TABLE explorer_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "explorer_config_own" ON explorer_config;
CREATE POLICY "explorer_config_own" ON explorer_config
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS explorer_config_user_id_idx
  ON explorer_config(user_id);


-- ──────────────────────────────────────────────────────────────────
-- 2. Tables with DERIVED ownership (scope via FK to graph_catalogs)
-- ──────────────────────────────────────────────────────────────────

-- ── graph_node_labels (catalog_id → graph_catalogs.user_id) ──────
ALTER TABLE graph_node_labels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_node_labels_own" ON graph_node_labels;
CREATE POLICY "graph_node_labels_own" ON graph_node_labels
  FOR ALL
  TO authenticated
  USING (
    catalog_id IN (
      SELECT id FROM graph_catalogs
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    catalog_id IN (
      SELECT id FROM graph_catalogs
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );


-- ── graph_node_properties (node_label_id → graph_node_labels → ...)
ALTER TABLE graph_node_properties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_node_properties_own" ON graph_node_properties;
CREATE POLICY "graph_node_properties_own" ON graph_node_properties
  FOR ALL
  TO authenticated
  USING (
    node_label_id IN (
      SELECT nl.id FROM graph_node_labels nl
      JOIN graph_catalogs c ON nl.catalog_id = c.id
      WHERE c.user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    node_label_id IN (
      SELECT nl.id FROM graph_node_labels nl
      JOIN graph_catalogs c ON nl.catalog_id = c.id
      WHERE c.user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );


-- ── graph_edge_labels (catalog_id → graph_catalogs.user_id) ──────
ALTER TABLE graph_edge_labels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_edge_labels_own" ON graph_edge_labels;
CREATE POLICY "graph_edge_labels_own" ON graph_edge_labels
  FOR ALL
  TO authenticated
  USING (
    catalog_id IN (
      SELECT id FROM graph_catalogs
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    catalog_id IN (
      SELECT id FROM graph_catalogs
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );


-- ── graph_edge_properties (edge_label_id → graph_edge_labels → ...)
ALTER TABLE graph_edge_properties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_edge_properties_own" ON graph_edge_properties;
CREATE POLICY "graph_edge_properties_own" ON graph_edge_properties
  FOR ALL
  TO authenticated
  USING (
    edge_label_id IN (
      SELECT el.id FROM graph_edge_labels el
      JOIN graph_catalogs c ON el.catalog_id = c.id
      WHERE c.user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    edge_label_id IN (
      SELECT el.id FROM graph_edge_labels el
      JOIN graph_catalogs c ON el.catalog_id = c.id
      WHERE c.user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );


-- ── graph_managed_indexes (catalog_id → graph_catalogs.user_id) ──
ALTER TABLE graph_managed_indexes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "graph_managed_indexes_own" ON graph_managed_indexes;
CREATE POLICY "graph_managed_indexes_own" ON graph_managed_indexes
  FOR ALL
  TO authenticated
  USING (
    catalog_id IN (
      SELECT id FROM graph_catalogs
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    catalog_id IN (
      SELECT id FROM graph_catalogs
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );

-- ═══════════════════════════════════════════════════════════════════
-- Summary of what this migration does
-- ═══════════════════════════════════════════════════════════════════
-- 10 tables protected:
--   5 base tables (user_id column):     graphs, graph_catalogs,
--                                       graph_explorer, graph_import_runs,
--                                       explorer_config
--   5 derived tables (FK to catalogs):  graph_node_labels,
--                                       graph_node_properties,
--                                       graph_edge_labels,
--                                       graph_edge_properties,
--                                       graph_managed_indexes
--
-- 10 policies total — one per table, FOR ALL (SELECT/INSERT/UPDATE/DELETE).
-- Every policy scoped TO authenticated (anon is implicitly denied).
-- Service role continues to bypass RLS (workers unaffected).
-- ═══════════════════════════════════════════════════════════════════
