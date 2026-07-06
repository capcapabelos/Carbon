-- 20261237_datasets_source_coordinate_unique.sql
-- ═══════════════════════════════════════════════════════════════════
-- Enforce Warehouse-coordinate uniqueness for SOURCE-FED tables.
--
-- A dataset synced/streamed from a source is identified by its Warehouse
-- coordinate `(workspace_id, schema_id, name)` — not by the source that fed
-- it (see lib/workers/polling/dataset-writer.ts → findOrCreateDataset, which
-- deduplicates by this coordinate and adopts on hit). This index is the DB-level
-- backstop: it prevents two source-fed rows from ever sharing a coordinate
-- (races, or any non-worker path), and lets the worker adopt-on-conflict.
--
-- PARTIAL on `credential_id IS NOT NULL` so it constrains ONLY source-fed
-- tables. Pipeline outputs / manual tables / ad-hoc datasets (credential_id
-- NULL) legitimately reuse default names ("Transform path (1)", "New dataset …")
-- and stay UNCONSTRAINED — introspection confirmed 0 source-fed collisions, so
-- this builds clean with no dedup needed.
--
-- Non-CONCURRENT on purpose: `datasets` is a small metadata table (one row per
-- dataset, not per data-row), so the build is instant and the brief lock is
-- negligible — and it can run inside the migration transaction (CONCURRENTLY
-- cannot). IF NOT EXISTS → idempotent.
--
-- NOTE: OAuth-synced datasets (credential_id NULL) are exempt, consistent with
-- their Warehouse destination not being wired yet (a known follow-up).
-- ═══════════════════════════════════════════════════════════════════

CREATE UNIQUE INDEX IF NOT EXISTS idx_datasets_source_coordinate
  ON public.datasets (workspace_id, schema_id, name)
  WHERE credential_id IS NOT NULL;
