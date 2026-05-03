-- ═══════════════════════════════════════════════════════════════════
-- 20260618_notebooks_deprecate_ipynb_columns.sql
--
-- Phase 3.4 — schema cleanup for the named-server (Foundry-style)
-- pivot. The original `notebooks` schema (20260616) was modeled
-- around "1 artifact = 1 .ipynb file". Phase 3 moves to
-- "1 artifact = 1 JupyterHub named server with its own filesystem",
-- so several columns no longer represent a single source of truth:
--
--   path             → was the .ipynb location; named server has many
--   kernel_spec      → was the artifact's kernel; each .ipynb picks its own
--   cell_count       → was per-file; artifact now wraps N files
--   size_bytes       → was per-file; reconciliation may aggregate later
--   fingerprint      → was per-file sha256; per-file in reconciliation
--   last_executed_at → was per-file; each file has its own timeline
--
-- Strategy: drop NOT NULL + drop the UNIQUE (workspace_id, path) index
-- (path is no longer unique to an artifact), keep DEFAULT values so
-- existing client code continues to function, annotate with COMMENT
-- so readers see the intent. Columns are NOT dropped — keeping them
-- makes the migration trivially reversible and lets downstream code
-- evolve at its own pace.
--
-- Idempotent. Reversible by:
--   ALTER ... SET NOT NULL on each column (after backfilling) +
--   recreate the UNIQUE index.
-- ═══════════════════════════════════════════════════════════════════


-- 1. Drop NOT NULL on the per-.ipynb columns.
ALTER TABLE public.notebooks
  ALTER COLUMN path        DROP NOT NULL,
  ALTER COLUMN kernel_spec DROP NOT NULL,
  ALTER COLUMN cell_count  DROP NOT NULL,
  ALTER COLUMN size_bytes  DROP NOT NULL;


-- 2. Drop the UNIQUE constraint on (workspace_id, path).
--    In the named-server model each artifact owns its own filesystem
--    so the same logical "path" string can repeat across artifacts.
DROP INDEX IF EXISTS public.idx_notebooks_workspace_path;


-- 3. Annotate each deprecated column so a reader of \d notebooks
--    immediately sees the schema intent without having to find this
--    migration.
COMMENT ON COLUMN public.notebooks.path IS
  'DEPRECATED (20260618). Pre-Phase-3 single-.ipynb path inside the workspace dir. Named-server artifacts have their own filesystem; this column is kept nullable for backwards compat with reads.';

COMMENT ON COLUMN public.notebooks.kernel_spec IS
  'DEPRECATED (20260618). Pre-Phase-3 single-.ipynb kernel hint. Kernel is per-file inside the named server now; this column is kept nullable for backwards compat with reads.';

COMMENT ON COLUMN public.notebooks.cell_count IS
  'DEPRECATED (20260618). Pre-Phase-3 single-.ipynb cell count. Reconciliation (Phase 3.7+) may sum across files inside the artifact in the future.';

COMMENT ON COLUMN public.notebooks.size_bytes IS
  'DEPRECATED (20260618). Pre-Phase-3 single-.ipynb size. Reconciliation may aggregate the artifact dir size in the future.';

COMMENT ON COLUMN public.notebooks.fingerprint IS
  'DEPRECATED (20260618). Pre-Phase-3 single-.ipynb sha256. Drift detection moves to per-file in reconciliation.';

COMMENT ON COLUMN public.notebooks.last_executed_at IS
  'DEPRECATED (20260618). Pre-Phase-3 single-.ipynb execution timestamp. Each .ipynb inside the named server has its own.';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- Columns that remain authoritative for an artifact in the named-server
-- model:
--   id, workspace_id, project_id, file_id, name, description, state,
--   last_opened_at, tags, metadata, created_by, created_at, updated_at
-- Idempotency: ALTER ... DROP NOT NULL is a no-op when already
-- nullable; DROP INDEX IF EXISTS is safe to re-run; COMMENT ON
-- replaces previous comment text.
-- ═══════════════════════════════════════════════════════════════════
