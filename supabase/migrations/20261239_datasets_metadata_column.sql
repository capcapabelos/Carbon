-- 20261239_datasets_metadata_column.sql
-- ═══════════════════════════════════════════════════════════════════
-- Give `datasets` a general-purpose `metadata jsonb` — the home for
-- artifact config that used to live ONLY on the project_files satellite.
--
-- Warehouse-native file-backed datasets (media_set / unstructured_dataset
-- created from the Warehouse's "Upload files" / "Create a media set" flows)
-- have NO project_files row (file_id NULL), so config that the append flow
-- reads back — transaction_policy, primary/additional formats, retention,
-- media_sync, schema_label, multimodal, item_count — needs a home ON the
-- dataset. `handleFileBackedDatasetAppend` prefers this column when file_id
-- is NULL and falls back to project_files.metadata for legacy (satellited)
-- artifacts.
--
-- Nullable, default NULL, no backfill: existing datasets keep reading config
-- off their project_files satellite. Idempotent.
-- Rollback: ALTER TABLE public.datasets DROP COLUMN IF EXISTS metadata;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS metadata jsonb;

NOTIFY pgrst, 'reload schema';
