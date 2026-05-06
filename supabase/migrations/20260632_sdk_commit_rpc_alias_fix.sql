-- ═══════════════════════════════════════════════════════════════════
-- 20260632_sdk_commit_rpc_alias_fix.sql
--
-- Bugfix: `sdk_commit_dataset_transaction` errors with
--   "column reference 'transaction_id' is ambiguous"
-- on Postgres versions where `plpgsql.variable_conflict = error`
-- is enforced (default in PG 14+).
--
-- Cause: the RPC declares an OUT parameter `transaction_id` via
-- RETURNS TABLE. Inside the body, statements like
--
--     WHERE transaction_id = p_txn_id
--
-- against `dataset_row_staging` are ambiguous between the OUT
-- parameter (uuid) and the table column. Older planner versions
-- silent-resolved to the column; newer ones raise.
--
-- Fix: alias every table the body touches and qualify column
-- references (s.transaction_id, dr.dataset_id, …). The OUT params
-- stay as-is — the RPC's wire shape doesn't change.
--
-- Idempotent — CREATE OR REPLACE FUNCTION is the canonical pattern.
-- Rollback: re-apply 20260620_sdk_transactions.sql (it ships the
-- previous, ambiguous body).
-- ═══════════════════════════════════════════════════════════════════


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
  SELECT t.dataset_id, t.row_count
    INTO v_dataset_id, v_total
    FROM public.sdk_dataset_transactions t
   WHERE t.id            = p_txn_id
     AND t.workspace_id  = p_workspace_id
     AND t.status        = 'open'
     FOR UPDATE OF t;

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Capture the dataset's previous pointer for the response payload.
  SELECT d.current_transaction_id
    INTO v_previous_txn
    FROM public.datasets d
   WHERE d.id           = v_dataset_id
     AND d.workspace_id = p_workspace_id
     FOR UPDATE OF d;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', v_dataset_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Atomic swap.
  DELETE FROM public.dataset_rows dr
   WHERE dr.dataset_id = v_dataset_id;

  INSERT INTO public.dataset_rows (dataset_id, transaction_id, row_index, data)
    SELECT v_dataset_id, p_txn_id, s.row_index, s.data
      FROM public.dataset_row_staging s
     WHERE s.transaction_id = p_txn_id;

  v_committed_at := now();

  UPDATE public.datasets d
     SET current_transaction_id = p_txn_id,
         row_count              = v_total,
         last_committed_at      = v_committed_at,
         updated_at             = v_committed_at
   WHERE d.id = v_dataset_id;

  UPDATE public.sdk_dataset_transactions t
     SET status       = 'committed',
         committed_at = v_committed_at,
         row_count    = v_total
   WHERE t.id = p_txn_id;

  -- Staging rows no longer needed.
  DELETE FROM public.dataset_row_staging s
   WHERE s.transaction_id = p_txn_id;

  RETURN QUERY SELECT p_txn_id, v_total, v_previous_txn, v_committed_at;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sdk_commit_dataset_transaction(uuid, uuid)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- ~ sdk_commit_dataset_transaction recreated with table aliases on
--   every reference inside the body. OUT parameter names + wire
--   shape unchanged. Idempotent via CREATE OR REPLACE.
-- ═══════════════════════════════════════════════════════════════════
