-- ═══════════════════════════════════════════════════════════════════
-- 20260643_lakehouse_sync_partitions.sql
--
-- Fase 5 — FAN-OUT full_sync staging manifest.
--
-- A large table's full_sync is parallelized across N partition workers
-- (Snowflake/Spark "partitioned read"): the coordinator plans N disjoint
-- PK ranges, N workers each read their slice and STAGE Parquet files to R2
-- (no commit), and a barrier job registers every file in ONE add_files
-- snapshot. This table is the shared control-plane state that makes that
-- coordinatable + resumable:
--
--   · The coordinator inserts one 'pending' row per partition when it plans
--     the run (keyed by sync_run_id + partition_index).
--   · Each partition worker, after staging, updates its row to 'staged'
--     with the R2 `paths`, `rows`, `size_bytes`, and the actual
--     `row_index_end` (base + rows).
--   · The barrier reads every partition of the run: once all are 'staged'
--     it commits their union in one snapshot and marks them 'committed';
--     a partition that keeps failing (attempts) aborts the run.
--
-- Why a manifest (vs. passing paths through job payloads):
--   · Resumability — a partition retry is idempotent (re-stage → overwrite
--     its row); the barrier only fires when every partition is 'staged', so
--     a mid-run worker death can't produce a partial snapshot (this is what
--     designs out the resume-corruption of the single-POST path).
--   · Observability — the run's progress is one query.
--   · The commit needs the FULL path set atomically; a table is the natural
--     place to collect it.
--
-- The DATA plane still lives in R2 (Parquet) + the Iceberg catalog; this is
-- pure Postgres CONTROL plane, written by the worker via the admin client
-- (service-role), exactly like iceberg_sync_log / dataset_transactions.
--
-- Tenancy / security:
--   `workspace_id` denormalizes from datasets so members can watch their own
--   runs' progress; all writes are deny-default for `authenticated` (only
--   service-role, which bypasses RLS, writes). No RPC — the coordinator does
--   plain INSERT/UPDATE with the admin client.
--
-- Idempotency: IF NOT EXISTS throughout; UNIQUE(sync_run_id, partition_index).
--
-- Prerequisites: public.datasets (pre-existing), pgcrypto for
--   gen_random_uuid (pre-existing), user_workspace_ids() (pre-existing).
--
-- Rollback:
--   DROP TABLE IF EXISTS public.lakehouse_sync_partitions;
-- ═══════════════════════════════════════════════════════════════════


CREATE TABLE IF NOT EXISTS public.lakehouse_sync_partitions (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- One logical fan-out run (minted by the coordinator/parent job). All the
  -- partitions of a single full_sync of one dataset share this id.
  sync_run_id      uuid        NOT NULL,
  dataset_id       uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  -- Denormalized from datasets.workspace_id so RLS doesn't JOIN per query.
  workspace_id     uuid,

  -- 0-based partition ordinal within the run.
  partition_index  integer     NOT NULL CHECK (partition_index >= 0),
  -- Full overwrite (replace) creates the table fresh once; append loads it.
  write_mode       text        NOT NULL DEFAULT 'replace'
                               CHECK (write_mode IN ('replace', 'append')),

  -- The plan: the half-open PK range [range_lo, range_hi) this partition
  -- reads. Stored as text so the same column serves numeric and (future)
  -- timestamp cursors; NULL = unbounded on that side (first/last partition).
  cursor_column    text,
  range_lo         text,
  range_hi         text,
  -- Reserved base __row_index for this partition (index * stride) so its
  -- staged files carry a disjoint, monotonic footer range.
  row_index_base   bigint      NOT NULL,

  -- Progress. pending → staged (worker) → committed (barrier); failed on a
  -- terminal stage error.
  status           text        NOT NULL DEFAULT 'pending'
                               CHECK (status IN ('pending', 'staged', 'committed', 'failed')),

  -- Filled in by the worker after staging.
  paths            jsonb       NOT NULL DEFAULT '[]'::jsonb,
  rows             bigint      NOT NULL DEFAULT 0,
  size_bytes       bigint      NOT NULL DEFAULT 0,
  -- Actual end of this partition's stamped range (base + rows), for the
  -- barrier's bookkeeping / gap inspection.
  row_index_end    bigint,

  -- Retry bookkeeping; the barrier aborts the run when a partition can't
  -- reach 'staged' within the coordinator's attempt budget.
  attempts         integer     NOT NULL DEFAULT 0,
  error            text,

  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),

  UNIQUE (sync_run_id, partition_index)
);

-- The barrier scans a whole run (and its status counts); UNIQUE already
-- indexes the sync_run_id prefix, so add only the by-dataset lookup used for
-- cleanup / "runs of this dataset".
CREATE INDEX IF NOT EXISTS idx_lakehouse_sync_partitions_dataset
  ON public.lakehouse_sync_partitions(dataset_id);
-- Fast "is the whole run staged yet?" and pending/failed sweeps.
CREATE INDEX IF NOT EXISTS idx_lakehouse_sync_partitions_run_status
  ON public.lakehouse_sync_partitions(sync_run_id, status);


ALTER TABLE public.lakehouse_sync_partitions ENABLE ROW LEVEL SECURITY;

-- Reads: workspace members can watch their own runs' progress. Rows whose
-- workspace_id is NULL (coordinator didn't resolve it) are service-role only.
DROP POLICY IF EXISTS lakehouse_sync_partitions_select ON public.lakehouse_sync_partitions;
CREATE POLICY lakehouse_sync_partitions_select
  ON public.lakehouse_sync_partitions
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- Writes: deny-default. Only service-role (bypasses RLS) writes, via the
-- worker's admin client. Authenticated sessions never insert/update/delete.
DROP POLICY IF EXISTS lakehouse_sync_partitions_deny_writes ON public.lakehouse_sync_partitions;
CREATE POLICY lakehouse_sync_partitions_deny_writes
  ON public.lakehouse_sync_partitions
  FOR INSERT TO authenticated
  WITH CHECK (false);
DROP POLICY IF EXISTS lakehouse_sync_partitions_deny_updates ON public.lakehouse_sync_partitions;
CREATE POLICY lakehouse_sync_partitions_deny_updates
  ON public.lakehouse_sync_partitions
  FOR UPDATE TO authenticated
  USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS lakehouse_sync_partitions_deny_deletes ON public.lakehouse_sync_partitions;
CREATE POLICY lakehouse_sync_partitions_deny_deletes
  ON public.lakehouse_sync_partitions
  FOR DELETE TO authenticated
  USING (false);


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 table:   lakehouse_sync_partitions (fan-out staging manifest)
-- + 2 indexes: by-dataset, (sync_run_id, status)
-- + 4 RLS policies (1 SELECT for workspace members, 3 deny-default writes)
-- ═══════════════════════════════════════════════════════════════════
