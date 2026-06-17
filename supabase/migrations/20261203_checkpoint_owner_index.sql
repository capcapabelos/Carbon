-- ═══════════════════════════════════════════════════════════════════
-- 20261203_checkpoint_owner_index.sql
--
-- Checkpoint roadmap P4b / P-e — prompt-reap support index.
--
-- The disk/memory transient tier (lib/workers/pipelines/checkpoint-ephemeral.ts)
-- writes `kind='checkpoint'` scratch datasets and, on a successful deploy,
-- prompt-reaps the SUPERSEDED ones for the pipeline:
--
--   DELETE FROM datasets
--    WHERE kind = 'checkpoint'
--      AND checkpoint_owner_pipeline_id = $1
--      AND checkpoint_deployment_id IS DISTINCT FROM $2;
--
-- The P4a reaper index (idx_datasets_checkpoint_reap) is keyed on
-- created_at for the age sweep; this partial index keys the prompt sweep
-- on the owner so it's an index-scan over the (tiny) transient set rather
-- than a filter over every checkpoint row. Partial → only checkpoint rows.
--
-- Idempotency: IF NOT EXISTS. Rollback:
--   DROP INDEX IF EXISTS public.idx_datasets_checkpoint_owner;
-- ═══════════════════════════════════════════════════════════════════

CREATE INDEX IF NOT EXISTS idx_datasets_checkpoint_owner
  ON public.datasets (checkpoint_owner_pipeline_id)
  WHERE kind = 'checkpoint';

NOTIFY pgrst, 'reload schema';
