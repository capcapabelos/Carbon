-- ═══════════════════════════════════════════════════════════════════
-- 20261130_checkpoint_tier.sql
--
-- Checkpoint roadmap P4a — the EPHEMERAL TIER substrate + reaper.
--
-- The `output` checkpoint strategy (P2/P3) reuses the artifact's existing,
-- structural `output_dataset_id` (a permanent, project_files-satellited,
-- user-visible dataset). The `disk` / `memory` strategies promise a
-- TRANSIENT result "deleted after the build" — which the structural
-- dataset can't be. P4b will materialise those into a SEPARATE dataset
-- marked `kind = 'checkpoint'` (no project_files satellite, hidden from
-- Datasets / Project & Files). This migration lays the substrate so that
-- transient tier can never LEAK:
--
--   1. `datasets.kind` — 'standard' (default, every dataset today) vs
--      'checkpoint' (transient scratch a disk/memory build writes). Listing
--      surfaces filter to 'standard'; the reaper targets 'checkpoint'.
--   2. `datasets.checkpoint_owner_pipeline_id` / `checkpoint_deployment_id`
--      — provenance so a transient checkpoint is attributable + reapable,
--      and (F6) so a later build can distrust a checkpoint from a
--      non-success deploy.
--   3. `reap_orphan_checkpoint_datasets()` — bounded pg_cron sweep that
--      deletes transient checkpoint datasets older than a grace window,
--      mirroring `sdk_reap_orphan_transactions` (20260642). A no-op until
--      P4b actually writes transient datasets; the cron is the safety net,
--      the prompt post-deploy reap is P4b.
--
-- `output`-tier checkpoints are unaffected — they stay `kind = 'standard'`
-- (the default), never owned, never reaped.
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP FUNCTION IF EXISTS public.reap_orphan_checkpoint_datasets(interval, integer);
--   ALTER TABLE public.datasets
--     DROP COLUMN IF EXISTS kind,
--     DROP COLUMN IF EXISTS checkpoint_owner_pipeline_id,
--     DROP COLUMN IF EXISTS checkpoint_deployment_id;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Columns — fast adds (NOT NULL DEFAULT doesn't rewrite in PG11+).
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'standard';

-- Constrain to the known vocabulary. Guarded so a re-run doesn't error.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'datasets_kind_check'
  ) THEN
    ALTER TABLE public.datasets
      ADD CONSTRAINT datasets_kind_check CHECK (kind IN ('standard', 'checkpoint'));
  END IF;
END $$;

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS checkpoint_owner_pipeline_id uuid
    REFERENCES public.pipelines(id) ON DELETE CASCADE;

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS checkpoint_deployment_id uuid
    REFERENCES public.deployed_pipelines(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.datasets.kind IS
  'Dataset tier: ''standard'' (permanent, listed, user-visible — every dataset today incl. output-tier checkpoints) or ''checkpoint'' (transient disk/memory checkpoint scratch — hidden from listings, reaped post-build).';
COMMENT ON COLUMN public.datasets.checkpoint_owner_pipeline_id IS
  'Pipeline that produced a transient (kind=''checkpoint'') dataset. NULL for standard datasets. ON DELETE CASCADE so deleting the pipeline reaps its scratch.';
COMMENT ON COLUMN public.datasets.checkpoint_deployment_id IS
  'Deployment that produced a transient checkpoint dataset — lets a later build distrust a checkpoint from a non-success deploy (F6) and the reaper key on deploy completion.';

-- Hot path: the reaper's "old transient checkpoints" scan. Partial index
-- keeps it tiny (no standard datasets) + index-only on age.
CREATE INDEX IF NOT EXISTS idx_datasets_checkpoint_reap
  ON public.datasets (created_at)
  WHERE kind = 'checkpoint';

-- ──────────────────────────────────────────────────────────────────
-- 2. Reaper — bounded sweep of orphaned transient checkpoint datasets.
-- ──────────────────────────────────────────────────────────────────
-- Reaps `kind = 'checkpoint'` datasets older than the grace window
-- (safety net: a transient scratch older than 24h is definitively
-- orphaned — its deploy finished long ago). Deletes the rows first
-- (cheap) then the dataset row; pipeline_build_transactions cascade via
-- their dataset_id FK (ON DELETE CASCADE, 20261128). Bounded to 200 per
-- call so a backlog clears across a few ticks instead of one giant write.
-- The PROMPT post-deploy reap (keyed on the deploy's terminal status)
-- lands in P4b alongside the disk-tier writer.
CREATE OR REPLACE FUNCTION public.reap_orphan_checkpoint_datasets(
  p_threshold interval DEFAULT interval '24 hours',
  p_batch_size integer DEFAULT 200
)
RETURNS TABLE (
  reaped_datasets integer,
  rows_freed      integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_targets uuid[];
  v_reaped  integer;
  v_rows    integer;
BEGIN
  SELECT array_agg(id)
    INTO v_targets
    FROM (
      SELECT id
        FROM public.datasets
       WHERE kind = 'checkpoint'
         AND created_at < now() - p_threshold
       ORDER BY created_at
       LIMIT GREATEST(p_batch_size, 1)
    ) AS t;

  IF v_targets IS NULL OR array_length(v_targets, 1) IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  -- Free the rows first (the bulk of the storage).
  WITH freed AS (
    DELETE FROM public.dataset_rows
     WHERE dataset_id = ANY(v_targets)
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_rows FROM freed;

  -- Delete the dataset rows themselves — build transactions cascade.
  WITH gone AS (
    DELETE FROM public.datasets
     WHERE id = ANY(v_targets)
       AND kind = 'checkpoint'  -- belt-and-suspenders against a re-tier race
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_reaped FROM gone;

  RETURN QUERY SELECT COALESCE(v_reaped, 0), COALESCE(v_rows, 0);
END;
$$;

GRANT EXECUTE ON FUNCTION public.reap_orphan_checkpoint_datasets(interval, integer)
  TO service_role;

-- ──────────────────────────────────────────────────────────────────
-- 3. Schedule via pg_cron — graceful fallback (same pattern as the SDK
--    txn reaper, 20260642). Every 15 minutes; bounded + no-op at rest.
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available; reap_orphan_checkpoint_datasets must be invoked via an external scheduler.';
    RETURN;
  END IF;

  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Cannot CREATE EXTENSION pg_cron; checkpoint reaper will not auto-schedule.';
    RETURN;
  END;

  PERFORM cron.schedule(
    'checkpoint-dataset-reaper',
    '*/15 * * * *',
    $cron$ SELECT public.reap_orphan_checkpoint_datasets(); $cron$
  );
  RAISE NOTICE 'Scheduled reap_orphan_checkpoint_datasets every 15 minutes via pg_cron.';
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- datasets: +kind (standard|checkpoint), +checkpoint_owner_pipeline_id,
--           +checkpoint_deployment_id; 1 partial index.
-- 1 reaper function + pg_cron schedule (15 min, graceful fallback).
-- Output-tier checkpoints stay 'standard' (default) — unaffected.
-- No-op until P4b writes transient (kind='checkpoint') datasets.
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
