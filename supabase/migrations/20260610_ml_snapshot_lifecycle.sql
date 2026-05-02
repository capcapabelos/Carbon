-- ═══════════════════════════════════════════════════════════════════
-- 20260610_ml_snapshot_lifecycle.sql
--
-- Snapshot lifecycle: pending → materializing → ready / failed.
-- Adds the lifecycle columns to ml_dataset_snapshots and creates the
-- surgical ml_runner_reader role used by the Python service to stream
-- dataset_rows during materialization.
--
-- Why: PR3 created snapshots synchronously with `placeholder://` URIs.
-- PR4 introduces real async materialization (Python streams PG → Parquet
-- → Storage). The row needs an explicit lifecycle so workers can wait,
-- reuse, and surface failures cleanly. Snapshot reuse keys off
-- (dataset_id, schema_hash, status='ready') so retraining the same
-- dataset doesn't rematerialize.
--
-- Prerequisites:
--   - 20260606_ml_runs_and_tracking.sql (ml_dataset_snapshots exists)
--
-- Rollback:
--   DROP INDEX idx_mlds_dataset_schema_ready;
--   ALTER TABLE ml_dataset_snapshots
--     DROP COLUMN status, DROP COLUMN error,
--     DROP COLUMN materialized_at, DROP COLUMN partition_count;
--   ALTER TABLE ml_dataset_snapshots ALTER COLUMN storage_uri SET NOT NULL;  -- only if no NULL rows
--   DROP ROLE ml_runner_reader;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Lifecycle columns on ml_dataset_snapshots
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.ml_dataset_snapshots
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'materializing', 'ready', 'failed')),
  ADD COLUMN IF NOT EXISTS error text,
  ADD COLUMN IF NOT EXISTS materialized_at timestamptz,
  ADD COLUMN IF NOT EXISTS partition_count integer NOT NULL DEFAULT 1;

-- storage_uri is NULL until materialization completes
ALTER TABLE public.ml_dataset_snapshots
  ALTER COLUMN storage_uri DROP NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 2. Backfill of pre-existing rows
-- ──────────────────────────────────────────────────────────────────
-- Snapshots created in PR3 had `storage_uri='placeholder://...'`. They
-- stay 'pending' (default) and never get reused (the reuse query
-- filters by status='ready'). Real-URI snapshots, if any, jump straight
-- to 'ready' so they remain valid.
UPDATE public.ml_dataset_snapshots
   SET status = 'ready',
       materialized_at = COALESCE(materialized_at, created_at)
 WHERE status = 'pending'
   AND storage_uri IS NOT NULL
   AND storage_uri NOT LIKE 'placeholder://%';


-- ──────────────────────────────────────────────────────────────────
-- 3. Snapshot-reuse index
-- ──────────────────────────────────────────────────────────────────
-- "Latest ready snapshot for (dataset_id, schema_hash)" — the hot path
-- for createTrainingRun. Partial index so it stays small.
CREATE INDEX IF NOT EXISTS idx_mlds_dataset_schema_ready
  ON public.ml_dataset_snapshots(dataset_id, schema_hash, version DESC)
  WHERE status = 'ready';


-- ──────────────────────────────────────────────────────────────────
-- 4. ml_runner_reader role
-- ──────────────────────────────────────────────────────────────────
-- Surgical role for the Python materialization/training service.
--   LOGIN     — connects directly via its own DATABASE_URL_READER
--   BYPASSRLS — no Clerk JWT context; must read dataset_rows by id
--   NOINHERIT — never picks up permissions from group memberships
-- The password is set out-of-band by ops:
--   ALTER ROLE ml_runner_reader WITH PASSWORD '<rotated-secret>';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ml_runner_reader') THEN
    CREATE ROLE ml_runner_reader WITH LOGIN BYPASSRLS NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO ml_runner_reader;

-- SELECT on the data plane the runner needs to read
GRANT SELECT ON public.datasets             TO ml_runner_reader;
GRANT SELECT ON public.dataset_rows         TO ml_runner_reader;
GRANT SELECT ON public.ml_dataset_snapshots TO ml_runner_reader;
GRANT SELECT ON public.ml_training_runs     TO ml_runner_reader;

-- UPDATE only on the lifecycle/manifest columns of ml_dataset_snapshots.
-- The runner CANNOT alter row_count, columns, schema_hash, version, dataset_id,
-- workspace_id, etc. — those are immutable from the runner's perspective.
GRANT UPDATE (status, error, materialized_at, storage_uri, partition_count, size_bytes)
  ON public.ml_dataset_snapshots TO ml_runner_reader;


-- ──────────────────────────────────────────────────────────────────
-- 5. PostgREST cache nudge
-- ──────────────────────────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 4 columns on ml_dataset_snapshots: status, error, materialized_at,
--   partition_count.
-- + storage_uri is now nullable.
-- + idx_mlds_dataset_schema_ready for O(1) reuse lookups.
-- + ml_runner_reader role with SELECT on data plane + surgical UPDATE
--   on snapshot lifecycle columns.
-- Idempotent: safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
