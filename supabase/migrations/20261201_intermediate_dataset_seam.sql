-- ═══════════════════════════════════════════════════════════════════
-- 20261201_intermediate_dataset_seam.sql
--
-- Intermediate-dataset paradigm — P-a (seam substrate, ships DARK).
--
-- Adopts the Foundry distinction between DELIBERATE output datasets and
-- INTERMEDIATE (utilitarian) pipeline-operation outputs. The distinction
-- already exists in `datasets.service` ('transform_path' /
-- 'model_predictions' = intermediate; 'pipeline_output' / connector /
-- 'upload' / 'manual' = deliberate) and is mirrored at birth into
-- `project_files.metadata->>'service'`. No new column, no new
-- project_files.type — see lib/datasets/intermediate.ts for the SSOT.
--
-- This migration only adds the read-path INDEX so the P-c browse filters
-- (which discriminate on `project_files.metadata->>'service'` for the
-- Files tree / search / breadcrumb without joining datasets) are an
-- index-scan, not an O(n) JSONB extraction over every file. Nothing reads
-- the seam yet; this is purely a performance prerequisite.
--
-- Idempotency: IF NOT EXISTS. Rollback:
--   DROP INDEX IF EXISTS public.idx_project_files_metadata_service;
-- ═══════════════════════════════════════════════════════════════════

-- Partial expression index on the denormalised service discriminator,
-- scoped to dataset files (the only rows the intermediate filter checks).
-- Keeps it tiny + makes `metadata->>'service' [NOT] IN (...)` an
-- index-scan across the Files tree / search scopes.
CREATE INDEX IF NOT EXISTS idx_project_files_metadata_service
  ON public.project_files ((metadata->>'service'))
  WHERE type = 'dataset';

NOTIFY pgrst, 'reload schema';
