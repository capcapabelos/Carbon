-- ═══════════════════════════════════════════════════════════════════
-- 20261223_iceberg_dual_write.sql
--
-- Stage 0a of the lakehouse pivot — dual-write control plane.
--
-- We publish every committed dataset to an Apache Iceberg table (one
-- snapshot per commit) WITHOUT touching the write hot path. Instead of
-- hooking the ~15 write sites, a poller follows the platform's existing
-- writer-agnostic commit ledger — the `dataset_transactions_all` VIEW
-- (union of dataset_transactions + sdk_dataset_transactions +
-- pipeline_build_transactions) introduced in 20261128_incremental_execution.
--
-- This migration adds the two control tables that poller + worker need:
--
--   1. iceberg_sync_cursor  — singleton high-water mark over the ledger.
--      The poller processes commits in (last_committed_at, last_txn_id) <
--      (committed_at, transaction_id) <= upper-bound order, then advances
--      the cursor. A small upper-bound lag (applied in the poller, not
--      here) lets in-flight transactions settle before we cross them.
--
--   2. iceberg_sync_log     — one row per publish attempt, keyed by
--      (dataset_id, pg_transaction_id) for idempotency + an audit trail
--      (snapshot id, rows, bytes, error, timing). Because a publish is a
--      full OVERWRITE of the dataset's current state, re-running one is
--      always safe — the log lets us skip already-succeeded work and
--      surface failures.
--
-- Tenancy / security:
--   Internal control-plane tables. The poller + worker reach them through
--   the privileged worker pg pool (bypasses RLS). We still enable RLS with
--   deny-by-default for `authenticated` so a UI session can never touch
--   them — matching the posture of sdk_dataset_transactions et al.
--
-- Prerequisites:
--   - public.datasets, public.dataset_transactions_all (pre-existing)
--   - pgcrypto for gen_random_uuid (baseline in this project)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.iceberg_sync_log;
--   DROP TABLE IF EXISTS public.iceberg_sync_cursor;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. iceberg_sync_cursor — singleton watermark over the commit ledger
-- ──────────────────────────────────────────────────────────────────
-- A single row (id = 'singleton') holds the position the poller has
-- consumed up to. Ordering is the composite (committed_at,
-- transaction_id): committed_at is the primary key of the window;
-- transaction_id breaks ties so two commits sharing a millisecond can't
-- be skipped. Seeded at -infinity so the first poll sees all history
-- (the Phase 3 backfill prefers to enqueue everything explicitly, but a
-- fresh cursor is correct on its own).

CREATE TABLE IF NOT EXISTS public.iceberg_sync_cursor (
  id                  text        PRIMARY KEY DEFAULT 'singleton',
  last_committed_at   timestamptz NOT NULL DEFAULT '-infinity',
  last_transaction_id uuid,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT iceberg_sync_cursor_singleton CHECK (id = 'singleton')
);

-- Materialise the singleton row so the poller can always UPDATE it.
INSERT INTO public.iceberg_sync_cursor (id)
VALUES ('singleton')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.iceberg_sync_cursor ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS iceberg_sync_cursor_deny ON public.iceberg_sync_cursor;
CREATE POLICY iceberg_sync_cursor_deny
  ON public.iceberg_sync_cursor
  FOR ALL
  TO authenticated
  USING      (false)
  WITH CHECK (false);


-- ──────────────────────────────────────────────────────────────────
-- 2. iceberg_sync_log — per-publish idempotency + audit trail
-- ──────────────────────────────────────────────────────────────────
-- One row per (dataset_id, pg_transaction_id) publish. pg_transaction_id
-- is the ledger transaction that TRIGGERED the publish (the latest commit
-- for that dataset in the poll window). status walks
-- pending → running → succeeded | failed. The unique index makes the
-- enqueue idempotent: a poller retry after a crash upserts the same row
-- rather than double-queuing.

CREATE TABLE IF NOT EXISTS public.iceberg_sync_log (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id          uuid        NOT NULL,
  -- The ledger commit that triggered this publish. NULL only for
  -- backfill/manual enqueues that aren't tied to a specific commit.
  pg_transaction_id   uuid,
  workspace_id        uuid,

  status              text        NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending', 'running', 'succeeded', 'failed')),

  -- Result of a successful publish.
  iceberg_table       text,
  iceberg_snapshot_id bigint,
  rows                bigint,
  size_bytes          bigint,
  error               text,

  enqueued_at         timestamptz NOT NULL DEFAULT now(),
  started_at          timestamptz,
  finished_at         timestamptz
);

-- Idempotency: at most one log row per (dataset, triggering commit).
CREATE UNIQUE INDEX IF NOT EXISTS iceberg_sync_log_dataset_txn_uq
  ON public.iceberg_sync_log (dataset_id, pg_transaction_id)
  WHERE pg_transaction_id IS NOT NULL;

-- "Latest publish for this dataset" lookups (worker dedup, dashboards).
CREATE INDEX IF NOT EXISTS iceberg_sync_log_dataset_idx
  ON public.iceberg_sync_log (dataset_id, enqueued_at DESC);

-- Cheap scan of outstanding work (retry sweeps, observability).
CREATE INDEX IF NOT EXISTS iceberg_sync_log_open_idx
  ON public.iceberg_sync_log (status)
  WHERE status IN ('pending', 'running');

ALTER TABLE public.iceberg_sync_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS iceberg_sync_log_deny ON public.iceberg_sync_log;
CREATE POLICY iceberg_sync_log_deny
  ON public.iceberg_sync_log
  FOR ALL
  TO authenticated
  USING      (false)
  WITH CHECK (false);


-- Let PostgREST (supabaseAdmin) discover the new tables.
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + iceberg_sync_cursor  (singleton, seeded)  + deny RLS
-- + iceberg_sync_log      (+ 3 indexes)        + deny RLS
-- Idempotent: IF NOT EXISTS / ON CONFLICT throughout.
--
-- Catalog note: the PyIceberg SQL catalog (Phase 2, ml-runner) needs a
-- WRITABLE Postgres role to own its `iceberg_tables` /
-- `iceberg_namespace_properties` — the `ml_runner_reader` role is
-- read-only. That writable catalog DSN/role is provisioned in the Phase 2
-- migration, not here (Phase 1 = poller control plane only).
-- ═══════════════════════════════════════════════════════════════════
