-- 20260642_sdk_txn_reaper.sql
--
-- Phase 1.3 of the SDK hardening plan. Replaces the TODO at the
-- bottom of 20260620_sdk_transactions.sql.
--
-- A kernel that dies mid-write leaves an `open` row in
-- sdk_dataset_transactions with its staging rows still alive. The
-- index `idx_sdk_dataset_transactions_open_age` was provisioned for
-- this exact reaper but no scheduler was wired up. This migration
-- closes that.
--
-- Mechanism:
--   · sdk_reap_orphan_transactions() flips orphaned `open` txns to
--     `aborted`, deleting their staging rows in the same statement.
--     Bound to 500 reaped per call so a 24h backlog clears in a few
--     cron ticks rather than as one giant write.
--
--   · Scheduled every 5 minutes via pg_cron when available.
--     Defensive fallback (NOTICE + manual invoke) when the extension
--     is missing — same pattern as 20260609_idempotency_ttl_cleanup.sql.
--
-- Threshold: 24 hours. Matches the kernel JWT TTL — a txn opened at
-- the start of a session should never legitimately outlive the
-- session's auth token. Tunable via the constant below if real
-- traffic shows long-running pipelines that legitimately exceed it.

CREATE OR REPLACE FUNCTION public.sdk_reap_orphan_transactions(
  p_threshold interval DEFAULT interval '24 hours',
  p_batch_size integer DEFAULT 500
)
RETURNS TABLE (
  reaped_count       integer,
  staging_rows_freed integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_targets   uuid[];
  v_reaped    integer;
  v_staging   integer;
BEGIN
  -- Collect a bounded batch of orphan ids. Using the partial index
  -- on (created_at) WHERE status='open' makes this a fast index-scan.
  SELECT array_agg(id)
    INTO v_targets
    FROM (
      SELECT id
        FROM public.sdk_dataset_transactions
       WHERE status = 'open'
         AND created_at < now() - p_threshold
       ORDER BY created_at
       LIMIT GREATEST(p_batch_size, 1)
    ) AS t;

  IF v_targets IS NULL OR array_length(v_targets, 1) IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  -- Free staging rows first. Cheaper than DELETE-via-cascade because
  -- we don't need the cascade trigger pass — and the txn rows stay
  -- around as audit trail (status='aborted').
  WITH freed AS (
    DELETE FROM public.dataset_row_staging
     WHERE transaction_id = ANY(v_targets)
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_staging FROM freed;

  -- Mark txns aborted. We keep the row (don't DELETE) so dashboards
  -- can show "N reaped in the last 24h" as a deployment health signal.
  WITH aborted AS (
    UPDATE public.sdk_dataset_transactions
       SET status     = 'aborted',
           aborted_at = COALESCE(aborted_at, now())
     WHERE id = ANY(v_targets)
       AND status = 'open'  -- belt-and-suspenders against a race with abort()
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_reaped FROM aborted;

  RETURN QUERY SELECT COALESCE(v_reaped, 0), COALESCE(v_staging, 0);
END;
$$;


GRANT EXECUTE ON FUNCTION public.sdk_reap_orphan_transactions(interval, integer)
  TO service_role;


-- ──────────────────────────────────────────────────────────────────
-- Schedule via pg_cron — graceful fallback
-- ──────────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available; sdk_reap_orphan_transactions must be invoked via an external scheduler.';
    RETURN;
  END IF;

  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Cannot CREATE EXTENSION pg_cron; reaper will not auto-schedule.';
    RETURN;
  END;

  -- Every 5 minutes. The reaper is bounded to 500 rows per call so a
  -- multi-thousand backlog clears in a handful of ticks; steady-state
  -- it's a no-op.
  PERFORM cron.schedule(
    'sdk-orphan-txn-reaper',
    '*/5 * * * *',
    $cron$ SELECT public.sdk_reap_orphan_transactions(); $cron$
  );
  RAISE NOTICE 'Scheduled sdk_reap_orphan_transactions every 5 minutes via pg_cron.';
END;
$$;


NOTIFY pgrst, 'reload schema';
