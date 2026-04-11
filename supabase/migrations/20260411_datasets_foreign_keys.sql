-- ════════════════════════════════════════════════════════════════════
-- datasets.foreign_keys — first-class FK metadata for synced tables
-- ════════════════════════════════════════════════════════════════════
-- Adds an optional JSONB column to `datasets` that mirrors the existing
-- `schema` column's lifecycle: it's populated by the polling worker at
-- discovery time, refreshed on every sync, and served as part of the
-- standard /api/datasets payload.
--
-- Shape (one entry per FK on the source table):
--   [
--     {
--       "name":      "orders_customer_id_fkey",
--       "column":    "customer_id",
--       "refSchema": "public",
--       "refTable":  "customers",
--       "refColumn": "id"
--     },
--     ...
--   ]
--
-- Default `'[]'::jsonb` so:
--   • Existing dataset rows are non-NULL the moment this migration runs
--     (no follow-up backfill required to keep the SELECTs sane).
--   • Adapters that don't introspect FKs (cloud connectors, MySQL,
--     SQL Server, Oracle on this first pass) write nothing and the
--     column stays at the empty default — semantically correct: "we
--     don't know of any FKs on this dataset".
--   • Consumers (the upcoming graph schema generator, the catalog
--     validator's REFERENTIAL_INTEGRITY_VIOLATION code, etc.) can read
--     `foreign_keys` unconditionally without null checks.
--
-- Idempotent so re-running the migration (or running it on a partial
-- environment) is a no-op.
-- ════════════════════════════════════════════════════════════════════

ALTER TABLE datasets
  ADD COLUMN IF NOT EXISTS foreign_keys JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN datasets.foreign_keys IS
  'Foreign-key constraints introspected from the source database at sync time. '
  'Array of { name, column, refSchema, refTable, refColumn }. '
  'Empty array means either "no FKs found" or "this adapter does not introspect FKs". '
  'Refreshed on every full_sync alongside the schema column.';
