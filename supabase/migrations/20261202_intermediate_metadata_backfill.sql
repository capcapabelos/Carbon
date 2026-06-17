-- ═══════════════════════════════════════════════════════════════════
-- 20261202_intermediate_metadata_backfill.sql
--
-- Intermediate-dataset paradigm — P-b (birth stamping, backfill half).
--
-- From P-b onward, every intermediate birth stamps an explicit
-- `metadata.intermediate: true` convenience flag (see transformPaths.ts,
-- model-node-materialiser.ts, and the transform-paths / model-output API
-- routes). This migration backfills that flag onto rows born BEFORE the
-- stamp so the denormalised cache is uniform.
--
-- NOT functionally required: `isIntermediateMetadata` already falls back
-- to `metadata->>'service'` for unflagged rows (lib/datasets/intermediate.ts),
-- so legacy rows discriminate correctly with or without this. This is
-- belt-and-suspenders so any future surface may read the flag alone.
--
-- `service` stays the source of truth; this only refreshes the cache.
-- Scope is by service (covers type='dataset' AND the split-per-branch /
-- API-created type='transform_path' rows). Idempotent via the
-- IS DISTINCT FROM guard — safe to re-run.
--
-- Rollback (flag is pure cache; service still discriminates):
--   UPDATE public.project_files
--     SET metadata = metadata - 'intermediate'
--   WHERE metadata->>'intermediate' = 'true';
-- ═══════════════════════════════════════════════════════════════════

UPDATE public.project_files
SET metadata = jsonb_set(
      coalesce(metadata, '{}'::jsonb),
      '{intermediate}',
      'true'::jsonb,
      true
    )
WHERE metadata->>'service' IN ('transform_path', 'model_predictions')
  AND (metadata->>'intermediate') IS DISTINCT FROM 'true';

NOTIFY pgrst, 'reload schema';
