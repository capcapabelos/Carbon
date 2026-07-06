-- 20261236_retire_orphaned_flags.sql
-- ═══════════════════════════════════════════════════════════════════
-- Retire the "orphaned dataset" paradigm (data cleanup).
--
-- Post data/Files decoupling, datasets live in the Warehouse independent of
-- the source that fed them, so deleting a source no longer orphans anything
-- (see app/api/integrations/[service]/disconnect/route.ts → detachSourceArtifacts,
-- and lib/datasets/orphan-rebirth.ts, now inert shims).
--
-- The orphaned signal was persisted in TWO places and read directly by ~15 UI
-- surfaces, so neutralizing the code shims is not enough — we must clear the
-- existing flags so the warning badge disappears everywhere:
--   1. datasets.status = 'orphaned'                  → cleared to NULL
--   2. project_files.metadata.orphaned / orphanedAt  → keys stripped
--
-- Idempotent: re-running is a no-op (the WHERE clauses match nothing after
-- the first pass). No schema change.
-- ═══════════════════════════════════════════════════════════════════

-- 1. Datasets: clear the lifecycle flag. NULL is the canonical "not orphaned"
--    value. The dataset stays a live, queryable Warehouse table.
UPDATE public.datasets
SET status = NULL
WHERE status = 'orphaned';

-- 2. project_files (both type='dataset' and type='sync'): drop the orphan
--    markers from the metadata JSONB. The OrphanIndicator across the app reads
--    these keys; removing them clears the badge in Files, FileBrowserModal,
--    GraphEditor lineage cards, etc.
UPDATE public.project_files
SET metadata = metadata - 'orphaned' - 'orphanedAt'
WHERE metadata IS NOT NULL
  AND (metadata ? 'orphaned' OR metadata ? 'orphanedAt');
