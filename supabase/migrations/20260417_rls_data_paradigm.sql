-- ═══════════════════════════════════════════════════════════════════
-- RLS for the rest of the data paradigm (Phase 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Tables protected by this migration (6):
--   1. user_credentials        — encrypted OAuth tokens / API keys
--   2. api_connections         — OAuth connection state (Microsoft, etc.)
--   3. project_files           — files / folders / sync sources / graphs metadata
--   4. dataset_transactions    — dataset write transactions (derived via dataset_id)
--   5. objects                 — domain entity instances
--   6. object_types            — domain entity type definitions
--
-- Authentication model is identical to the previous two RLS migrations
-- (20260415_rls_graphs.sql, 20260416_rls_datasets.sql):
--   - Clerk JWT carries `sub` = userId, claim `role: authenticated`.
--   - Policies use `(SELECT auth.jwt() ->> 'sub')` (cached as STABLE).
--   - All policies scoped TO authenticated.
--   - Service role bypasses (workers, ETL — unaffected).
--
-- Idempotency:
--   - `ENABLE ROW LEVEL SECURITY` is a no-op if already enabled.
--   - Every `CREATE POLICY` is preceded by `DROP POLICY IF EXISTS`.
--   - Every `CREATE INDEX` uses `IF NOT EXISTS`.
--
-- Note on dataset_transactions:
--   This table has no `user_id` column — ownership is derived through
--   `dataset_id → datasets.user_id`. The policy uses an indexed
--   subquery; we ensure `dataset_transactions(dataset_id)` is indexed
--   so the planner can do an index nested loop instead of a seq scan.
--
-- Rollback (per table, if something breaks):
--   ALTER TABLE <table> DISABLE ROW LEVEL SECURITY;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. user_credentials  (CRITICAL — encrypted secrets)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE user_credentials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_credentials_own" ON user_credentials;
CREATE POLICY "user_credentials_own" ON user_credentials
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS user_credentials_user_id_idx
  ON user_credentials(user_id);


-- ──────────────────────────────────────────────────────────────────
-- 2. api_connections  (CRITICAL — OAuth tokens for external services)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE api_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "api_connections_own" ON api_connections;
CREATE POLICY "api_connections_own" ON api_connections
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS api_connections_user_id_idx
  ON api_connections(user_id);


-- ──────────────────────────────────────────────────────────────────
-- 3. project_files  (file/folder/sync/graph metadata; high traffic)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE project_files ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "project_files_own" ON project_files;
CREATE POLICY "project_files_own" ON project_files
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS project_files_user_id_idx
  ON project_files(user_id);


-- ──────────────────────────────────────────────────────────────────
-- 4. dataset_transactions  (derived via dataset_id → datasets.user_id)
-- ──────────────────────────────────────────────────────────────────
-- This table is also touched by the polling scheduler / dataset writer
-- (worker context, service_role) — those continue to bypass RLS. The
-- policy here only kicks in when the API reads from a user session.
--
-- If a previous Dashboard-click ENABLEd RLS on this table without a
-- policy, the table is currently invisible to authenticated reads.
-- Creating this policy makes it correctly visible per-tenant.
ALTER TABLE dataset_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dataset_transactions_own" ON dataset_transactions;
CREATE POLICY "dataset_transactions_own" ON dataset_transactions
  FOR ALL
  TO authenticated
  USING (
    dataset_id IN (
      SELECT id FROM datasets
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    dataset_id IN (
      SELECT id FROM datasets
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );

-- Required for the IN-subquery to use an index nested loop join
-- against datasets(user_id) instead of a seq scan over transactions.
CREATE INDEX IF NOT EXISTS dataset_transactions_dataset_id_idx
  ON dataset_transactions(dataset_id);


-- ──────────────────────────────────────────────────────────────────
-- 5. objects  (domain entities; can grow large)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE objects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "objects_own" ON objects;
CREATE POLICY "objects_own" ON objects
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS objects_user_id_idx
  ON objects(user_id);


-- ──────────────────────────────────────────────────────────────────
-- 6. object_types
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE object_types ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "object_types_own" ON object_types;
CREATE POLICY "object_types_own" ON object_types
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS object_types_user_id_idx
  ON object_types(user_id);


-- ═══════════════════════════════════════════════════════════════════
-- Summary of what this migration does
-- ═══════════════════════════════════════════════════════════════════
-- 6 tables newly protected with RLS:
--   5 with direct user_id column   → simple equality policy
--   1 with derived ownership       → dataset_transactions via dataset_id
--
-- 6 policies created (one per table), all FOR ALL / TO authenticated.
-- 6 indexes ensured (idempotent IF NOT EXISTS).
--
-- Combined RLS coverage after this migration runs:
--   - 10 graph tables       (20260415)
--   - 2 dataset tables      (20260416)
--   - 6 data-paradigm tables (this migration)
--   = 18 tables under RLS
--
-- Tables NOT yet under RLS (out of scope, may need separate sprint):
--   - user_projects           (project metadata)
--   - link_types              (relationship type definitions)
--   - links                   (relationship instances)
--   - outlook_subscriptions   (cron-managed via service role)
--   - any other workspace-specific tables outside graphs/datasets
-- ═══════════════════════════════════════════════════════════════════
