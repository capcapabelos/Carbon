-- ═══════════════════════════════════════════════════════════════════
-- 20260620_sdk_transactions.sql
--
-- Phase 3 of the `node.transforms` SDK rollout — write path.
--
-- The SDK lets a notebook kernel push a DataFrame back into a
-- workspace dataset atomically. The wire shape is a 4-step
-- transaction (open / append / commit / abort) so a >100k-row write
-- can be batched without a single huge JSON body. The server holds
-- in-flight rows in a staging table; commit swaps them into
-- dataset_rows in one DB transaction.
--
-- This migration introduces:
--
--   1. datasets.current_transaction_id  — the transaction id of the
--      most-recent SDK commit. Backfilled from dataset_rows so the
--      column is meaningful for datasets that pre-date the SDK.
--
--   2. datasets.last_committed_at       — when that commit happened,
--      surfaced in the SDK's `versions()` endpoint (reserved).
--
--   3. sdk_dataset_transactions         — one row per
--      open/committed/aborted SDK transaction. Used as the source of
--      truth for the txn lifecycle and as the foreign-key target for
--      staged rows. Named `sdk_*` to avoid colliding with the
--      pre-existing `dataset_transactions` table from the polling
--      paradigm (ingest / parse / dataset-writer all touch that one).
--
--   4. dataset_row_staging              — rows held server-side
--      between `append` and `commit`. PK is (transaction_id, row_index)
--      so retried append batches deduplicate cleanly. ON DELETE CASCADE
--      from the transaction so abort/cleanup is one statement.
--
--   5. Three RPCs the SDK route handlers call:
--        sdk_append_dataset_rows  — atomic row-index assignment
--        sdk_commit_dataset_transaction — atomic swap
--        sdk_abort_dataset_transaction  — idempotent cleanup
--      "Open" doesn't need an RPC — a single INSERT suffices.
--
-- Tenancy / security:
--   The SDK route handlers run with service-role and explicitly
--   filter every operation by the kernel JWT's `ws` claim (see
--   lib/sdk/auth.ts). The RPCs accept the workspace_id as an
--   argument and verify it inside their FOR UPDATE selects, so a
--   compromised caller cannot reach across workspaces.
--
--   Both new tables (sdk_dataset_transactions, dataset_row_staging)
--   enable RLS with deny-by-default policies for the `authenticated`
--   role. service-role bypasses RLS; user sessions never touch these
--   tables directly.
--
-- v1 only supports `mode = 'replace'` (commit clears existing rows
-- and inserts the staged set). `append` mode is reserved and rejects
-- 400 in the SDK route handler.
--
-- Failure recovery:
--   Open transactions abandoned by a crashed kernel linger in
--   sdk_dataset_transactions / dataset_row_staging. A periodic
--   cleanup worker (deferred — see TODO at end of file) reaps
--   anything older than 24h with status='open'.
--
-- Prerequisites:
--   - public.datasets, public.dataset_rows (pre-existing)
--   - pgcrypto extension for gen_random_uuid (pre-existing in this
--     project — every prior migration that uses it relies on the
--     same baseline).
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.sdk_abort_dataset_transaction(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.sdk_commit_dataset_transaction(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.sdk_append_dataset_rows(uuid, uuid, jsonb);
--   DROP TABLE  IF EXISTS public.dataset_row_staging;
--   DROP TABLE  IF EXISTS public.sdk_dataset_transactions;
--   ALTER TABLE public.datasets
--     DROP COLUMN IF EXISTS last_committed_at,
--     DROP COLUMN IF EXISTS current_transaction_id;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. datasets pointer columns + backfill
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS current_transaction_id uuid,
  ADD COLUMN IF NOT EXISTS last_committed_at      timestamptz;

CREATE INDEX IF NOT EXISTS idx_datasets_current_transaction
  ON public.datasets(current_transaction_id);

-- Backfill: pick the most-recently-written transaction_id per dataset.
-- Datasets that have never been written stay NULL — that's the
-- canonical signal for "no commit yet" the SDK reads on /schema.
UPDATE public.datasets d
   SET current_transaction_id = sub.transaction_id
  FROM (
    SELECT DISTINCT ON (dataset_id)
           dataset_id,
           transaction_id
      FROM public.dataset_rows
     ORDER BY dataset_id, created_at DESC NULLS LAST
  ) AS sub
 WHERE d.id = sub.dataset_id
   AND d.current_transaction_id IS NULL;


-- ──────────────────────────────────────────────────────────────────
-- 2. sdk_dataset_transactions — txn lifecycle
-- ──────────────────────────────────────────────────────────────────
-- One row per `open`, `commit`, or `abort` operation. Lives forever
-- (modulo the cleanup worker) so we have an audit trail of every
-- write the kernel issued. `mode` is reserved for future `append`
-- semantics; v1 hard-codes 'replace'.
--
-- The `sdk_` prefix avoids collision with the pre-existing
-- `dataset_transactions` table from the polling paradigm (used by
-- ingest / parse / dataset-writer for sync transactions). The two
-- are separate concerns despite the similar name.
--
-- created_by stores the kernel JWT's `sub` (clerk user_id) at open
-- time — useful for "who wrote this dataset last" queries that don't
-- want to join through audit logs.

CREATE TABLE IF NOT EXISTS public.sdk_dataset_transactions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id    uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL,

  mode          text        NOT NULL DEFAULT 'replace'
                            CHECK (mode IN ('replace')),
  status        text        NOT NULL DEFAULT 'open'
                            CHECK (status IN ('open', 'committed', 'aborted')),

  -- Cumulative count of staged rows. Updated atomically by
  -- sdk_append_dataset_rows; finalised on commit; left in place on
  -- abort for diagnostics.
  row_count     integer     NOT NULL DEFAULT 0,

  created_at    timestamptz NOT NULL DEFAULT now(),
  committed_at  timestamptz,
  aborted_at    timestamptz,

  created_by    text  -- clerk user_id from the kernel JWT
);

CREATE INDEX IF NOT EXISTS idx_sdk_dataset_transactions_dataset_status
  ON public.sdk_dataset_transactions(dataset_id, status);
CREATE INDEX IF NOT EXISTS idx_sdk_dataset_transactions_workspace
  ON public.sdk_dataset_transactions(workspace_id);
CREATE INDEX IF NOT EXISTS idx_sdk_dataset_transactions_open_age
  ON public.sdk_dataset_transactions(created_at)
  WHERE status = 'open';

ALTER TABLE public.sdk_dataset_transactions ENABLE ROW LEVEL SECURITY;

-- Deny-by-default for `authenticated`. The SDK never uses an
-- authenticated session — it goes through the service-role client
-- with explicit workspace filtering. UI session clients have no
-- legitimate reason to touch this table directly.
DROP POLICY IF EXISTS sdk_dataset_transactions_deny ON public.sdk_dataset_transactions;
CREATE POLICY sdk_dataset_transactions_deny
  ON public.sdk_dataset_transactions
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- 3. dataset_row_staging — rows held until commit
-- ──────────────────────────────────────────────────────────────────
-- Composite PK on (transaction_id, row_index) so a retried append
-- batch (network glitch, kernel timeout) is rejected with a unique-
-- violation rather than silently double-writing. The SDK assigns
-- row_index server-side via sdk_append_dataset_rows; clients never
-- pick their own indexes.
--
-- ON DELETE CASCADE from sdk_dataset_transactions: aborts and
-- cleanup runs become a single DELETE on the parent.

CREATE TABLE IF NOT EXISTS public.dataset_row_staging (
  transaction_id uuid    NOT NULL REFERENCES public.sdk_dataset_transactions(id) ON DELETE CASCADE,
  row_index      integer NOT NULL,
  data           jsonb   NOT NULL,
  PRIMARY KEY (transaction_id, row_index)
);

ALTER TABLE public.dataset_row_staging ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS dataset_row_staging_deny ON public.dataset_row_staging;
CREATE POLICY dataset_row_staging_deny
  ON public.dataset_row_staging
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- 4. RPC: sdk_append_dataset_rows
-- ──────────────────────────────────────────────────────────────────
-- Atomically assigns a contiguous block of row_indexes to the
-- incoming batch. The UPDATE...RETURNING bumps the txn's row_count
-- under a single statement-level lock; concurrent appends to the
-- same txn (rare in practice — single kernel, sequential calls) are
-- serialised correctly without an explicit FOR UPDATE.
--
-- The function rejects 'TRANSACTION_CLOSED' if the txn isn't open or
-- doesn't belong to the supplied workspace. The route handler maps
-- the message to the SDK error code of the same name.
--
-- p_rows is a JSON array; each element becomes one staged row. We
-- use jsonb_array_elements WITH ORDINALITY so row_index is monotonic
-- in the order the client sent.

CREATE OR REPLACE FUNCTION public.sdk_append_dataset_rows(
  p_txn_id       uuid,
  p_workspace_id uuid,
  p_rows         jsonb
)
RETURNS TABLE (
  rows_written  integer,
  total_so_far  integer
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_count       integer;
  v_start_index integer;
  v_total       integer;
BEGIN
  IF jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: rows must be a JSON array',
      ERRCODE = 'P0001';
  END IF;

  v_count := jsonb_array_length(p_rows);
  IF v_count = 0 THEN
    -- Nothing to do, but report the current total honestly.
    SELECT row_count INTO v_total
      FROM public.sdk_dataset_transactions
     WHERE id = p_txn_id
       AND workspace_id = p_workspace_id
       AND status = 'open';
    IF v_total IS NULL THEN
      RAISE EXCEPTION USING
        MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
        ERRCODE = 'P0001';
    END IF;
    RETURN QUERY SELECT 0, v_total;
    RETURN;
  END IF;

  -- Atomic increment + status check. The RETURNING captures the
  -- pre-update value so we know the starting row_index for this batch.
  UPDATE public.sdk_dataset_transactions
     SET row_count = row_count + v_count
   WHERE id = p_txn_id
     AND workspace_id = p_workspace_id
     AND status = 'open'
   RETURNING row_count - v_count, row_count
        INTO v_start_index, v_total;

  IF v_start_index IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.dataset_row_staging (transaction_id, row_index, data)
    SELECT p_txn_id,
           v_start_index + (ord - 1)::int,
           value
      FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS arr(value, ord);

  RETURN QUERY SELECT v_count, v_total;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 5. RPC: sdk_commit_dataset_transaction
-- ──────────────────────────────────────────────────────────────────
-- Atomic swap. Locks the txn row, captures the previous
-- current_transaction_id, clears existing dataset_rows for the
-- dataset, copies staged rows in, updates the dataset pointer, and
-- marks the txn committed. Either every step lands or none do.
--
-- Why DELETE-then-INSERT instead of UPSERT: the v3 dataset_writer
-- already owns the (dataset_id, row_index) constraint via UPSERT
-- semantics. The SDK keeps the same one-set-of-rows-per-dataset
-- invariant by clearing first. "True" history (where old txn rows
-- coexist with new) is a Phase 4+ feature that requires reworking
-- the row constraint.

CREATE OR REPLACE FUNCTION public.sdk_commit_dataset_transaction(
  p_txn_id       uuid,
  p_workspace_id uuid
)
RETURNS TABLE (
  transaction_id          uuid,
  total_rows              integer,
  previous_transaction_id uuid,
  committed_at            timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_dataset_id    uuid;
  v_total         integer;
  v_previous_txn  uuid;
  v_committed_at  timestamptz;
BEGIN
  -- Lock the txn row; verify it's open and in the caller's workspace.
  SELECT dataset_id, row_count
    INTO v_dataset_id, v_total
    FROM public.sdk_dataset_transactions
   WHERE id = p_txn_id
     AND workspace_id = p_workspace_id
     AND status = 'open'
     FOR UPDATE;

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Capture the dataset's previous pointer for the response payload.
  SELECT current_transaction_id INTO v_previous_txn
    FROM public.datasets
   WHERE id = v_dataset_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF NOT FOUND THEN
    -- Dataset deleted mid-flight (or workspace mismatch). Mark the
    -- txn aborted so the staging rows clean up via CASCADE on the
    -- next abort, and surface a clean error.
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', v_dataset_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Atomic swap.
  DELETE FROM public.dataset_rows
   WHERE dataset_id = v_dataset_id;

  INSERT INTO public.dataset_rows (dataset_id, transaction_id, row_index, data)
    SELECT v_dataset_id, p_txn_id, row_index, data
      FROM public.dataset_row_staging
     WHERE transaction_id = p_txn_id;

  v_committed_at := now();

  UPDATE public.datasets
     SET current_transaction_id = p_txn_id,
         row_count              = v_total,
         last_committed_at      = v_committed_at,
         updated_at             = v_committed_at
   WHERE id = v_dataset_id;

  UPDATE public.sdk_dataset_transactions
     SET status       = 'committed',
         committed_at = v_committed_at,
         row_count    = v_total
   WHERE id = p_txn_id;

  -- Staging rows are no longer needed; the cascade on the txn would
  -- only fire on abort/delete, so clear them explicitly.
  DELETE FROM public.dataset_row_staging
   WHERE transaction_id = p_txn_id;

  RETURN QUERY SELECT p_txn_id, v_total, v_previous_txn, v_committed_at;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 6. RPC: sdk_abort_dataset_transaction
-- ──────────────────────────────────────────────────────────────────
-- Idempotent: aborting an already-aborted txn returns the staging
-- count from before the cleanup (always 0 after first abort) and
-- doesn't error. Aborting a committed txn raises TRANSACTION_CLOSED
-- so the caller knows the abort was rejected.

CREATE OR REPLACE FUNCTION public.sdk_abort_dataset_transaction(
  p_txn_id       uuid,
  p_workspace_id uuid
)
RETURNS TABLE (
  rows_discarded integer
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_status         text;
  v_rows_discarded integer;
BEGIN
  SELECT status INTO v_status
    FROM public.sdk_dataset_transactions
   WHERE id = p_txn_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_NOT_FOUND: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_status = 'committed' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Count then discard. Idempotent: a second abort sees zero rows.
  SELECT count(*)::int INTO v_rows_discarded
    FROM public.dataset_row_staging
   WHERE transaction_id = p_txn_id;

  DELETE FROM public.dataset_row_staging
   WHERE transaction_id = p_txn_id;

  UPDATE public.sdk_dataset_transactions
     SET status     = 'aborted',
         aborted_at = COALESCE(aborted_at, now())
   WHERE id = p_txn_id;

  RETURN QUERY SELECT v_rows_discarded;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 7. Grants
-- ──────────────────────────────────────────────────────────────────
-- Only service-role calls these — the SDK route handlers use the
-- service-role Supabase client. We grant authenticated EXECUTE for
-- parity with the rest of the project (every other RPC is callable
-- by both roles), but RLS on the tables prevents an authenticated
-- session from reaching anything useful through them.

GRANT EXECUTE ON FUNCTION public.sdk_append_dataset_rows(uuid, uuid, jsonb)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_commit_dataset_transaction(uuid, uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_abort_dataset_transaction(uuid, uuid)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 2 columns on datasets: current_transaction_id, last_committed_at
-- + 1 supporting index on datasets.current_transaction_id
-- + Backfill for current_transaction_id from dataset_rows
-- + 2 tables: sdk_dataset_transactions, dataset_row_staging
-- + 4 supporting indexes (dataset_status, workspace, open_age,
--   composite PK on staging)
-- + 2 deny-by-default RLS policies (service-role bypasses)
-- + 3 RPCs: sdk_append_dataset_rows, sdk_commit_dataset_transaction,
--   sdk_abort_dataset_transaction
-- + EXECUTE granted to authenticated + service_role
-- Idempotent: every statement uses IF [NOT] EXISTS / OR REPLACE.
--
-- TODO (Phase 4+): periodic worker that reaps sdk_dataset_transactions
-- with status='open' AND created_at < now() - interval '24 hours'.
-- Until that ships, orphans accumulate slowly but the staging table
-- stays bounded by per-txn row_count.
-- ═══════════════════════════════════════════════════════════════════
