-- ═══════════════════════════════════════════════════════════════════
-- 20260631_datasets_file_id_nullable.sql
--
-- Relax `datasets.file_id` from NOT NULL → NULL so notebook-driven
-- non-tabular uploads (content_type='file', service='upload') can
-- live without a backing `project_files` row.
--
-- Why nullable instead of mandating a project_files row:
--   The "From computer" upload happens inside a notebook's Datasets
--   side-panel. The dataset is a notebook-scoped artifact (visible
--   only via notebook_datasets), not a project file the user wanted
--   to publish into the workspace's Files browser. Forcing a
--   project_files row would clutter Files for every upload — same
--   reason Foundry's "raw file dataset" path doesn't auto-create a
--   project entry either. If the user later wants to promote one,
--   that's an additive flow, not a schema constraint.
--
-- Pre-migration: every existing dataset has a non-null file_id (the
-- polling worker, parse pipeline, and orphan-rebirth path all set it),
-- so this change is a strict relaxation — no row drift, no backfill.
--
-- The FK to project_files(id) stays in place; nullable just means
-- "either NULL or a valid id". Service-role inserts that already pass
-- a file_id keep working unchanged.
--
-- Idempotent — Postgres no-ops the ALTER if the column is already
-- nullable. Rollback (after deleting any null-bearing rows):
--   ALTER TABLE public.datasets ALTER COLUMN file_id SET NOT NULL;
-- ═══════════════════════════════════════════════════════════════════


ALTER TABLE public.datasets ALTER COLUMN file_id DROP NOT NULL;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- ~ datasets.file_id: NOT NULL → NULL.
-- Existing rows untouched. FK to project_files preserved.
-- ═══════════════════════════════════════════════════════════════════
