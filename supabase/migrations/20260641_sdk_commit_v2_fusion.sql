-- 20260641_sdk_commit_v2_fusion.sql
--
-- Phase 1.1 + 1.2 of the SDK hardening plan.
--
-- Two structural changes, deliberately bundled because they share a
-- single round-trip surface:
--
-- (a) sdk_commit_dataset_transaction_v2 — fuses the schema-update
--     and version-record steps that today live in the TS handler as
--     two separate Supabase calls. The pre-existing failure mode
--     (UPDATE datasets.schema succeeds, record_dataset_schema_version
--     fails, current_schema_version_id stays stale) is closed by
--     making both updates statements of the same SQL transaction.
--
-- (b) sdk_dataset_transactions.expected_current_txn_id — optimistic
--     lock. Set at open time, checked under FOR UPDATE at commit
--     time. Mismatch returns ok=false / stale_base=true and the
--     handler maps that to 409 STALE_BASE without touching any rows.
--
-- The v1 RPC stays in place; only the route handler points at v2.
-- Removing v1 is a follow-up migration once we're confident no
-- in-flight kernel session is using the legacy path.

-- ──────────────────────────────────────────────────────────────────
-- 1. Optimistic-lock column
-- ──────────────────────────────────────────────────────────────────
-- Stored on the txn row, not provided at commit time. This way the
-- SDK's `Transaction` object captures the user's intent at open and
-- the commit RPC enforces it without needing the SDK to re-supply.
-- NULL means "no expectation" — legacy behaviour (clobber whatever
-- is there).

ALTER TABLE public.sdk_dataset_transactions
  ADD COLUMN IF NOT EXISTS expected_current_txn_id uuid;


-- ──────────────────────────────────────────────────────────────────
-- 2. RPC: sdk_commit_dataset_transaction_v2
-- ──────────────────────────────────────────────────────────────────
-- Atomically:
--   · enforces the optimistic-lock (when expected_current_txn_id is
--     set on the txn row);
--   · swaps dataset_rows;
--   · advances datasets.schema (when p_advance_schema is true);
--   · emits a new dataset_schema_versions row when the inferred
--     shape diverges from the current head;
--   · marks the txn committed and updates the dataset pointer.
--
-- Validation (strict-mode column-shape inference) stays in the TS
-- handler — it needs to read a sample of the staging table and run
-- compatGroup logic that lives in shared TS. The handler passes the
-- result of validation in via p_inferred_columns + p_advance_schema.
--
-- If the optimistic-lock check fails, we exit early with the
-- observed current_transaction_id and the txn row is NOT marked
-- committed — the kernel can decide whether to abort + retry.

CREATE OR REPLACE FUNCTION public.sdk_commit_dataset_transaction_v2(
  p_txn_id            uuid,
  p_workspace_id      uuid,
  p_inferred_columns  jsonb,         -- canonical column shape from TS validation
  p_advance_schema    boolean,       -- true on bootstrap + evolve commits
  p_validation_mode   text,          -- 'strict' | 'evolve' (recorded in audit)
  p_actor             text DEFAULT NULL  -- clerk user_id, for schema-version origin
)
RETURNS TABLE (
  ok                          boolean,
  stale_base                  boolean,
  observed_current_txn_id     uuid,
  transaction_id              uuid,
  total_rows                  integer,
  previous_transaction_id     uuid,
  committed_at                timestamptz,
  schema_version_id           uuid,
  schema_version_number       integer,
  schema_version_is_new       boolean
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_dataset_id        uuid;
  v_total             integer;
  v_expected_txn      uuid;
  v_previous_txn      uuid;
  v_committed_at      timestamptz;
  v_version_id        uuid;
  v_version_number    integer;
  v_version_is_new    boolean;
BEGIN
  IF p_validation_mode IS NOT NULL AND p_validation_mode NOT IN ('strict', 'evolve') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_INPUT: validation_mode must be strict|evolve (got %L)', p_validation_mode),
      ERRCODE = 'P0001';
  END IF;

  -- Lock the txn; verify it's open, in this workspace, and capture
  -- the open-time optimistic-lock expectation.
  SELECT dataset_id, row_count, expected_current_txn_id
    INTO v_dataset_id, v_total, v_expected_txn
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

  -- Lock the dataset row to coordinate with concurrent commits and
  -- to read the current pointer atomically.
  SELECT current_transaction_id INTO v_previous_txn
    FROM public.datasets
   WHERE id = v_dataset_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', v_dataset_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- ── Optimistic-lock check ─────────────────────────────────────
  -- When the kernel opened the txn it pinned an expected base.
  -- If another commit moved the dataset since then, refuse this one.
  -- Surface as a regular result (ok=false) so the handler can return
  -- 409 without raising — keeps the txn row available for the SDK
  -- to abort cleanly.
  IF v_expected_txn IS NOT NULL AND v_previous_txn IS DISTINCT FROM v_expected_txn THEN
    RETURN QUERY
      SELECT false, true, v_previous_txn,
             p_txn_id, 0, v_previous_txn, NULL::timestamptz,
             NULL::uuid, NULL::integer, false;
    RETURN;
  END IF;

  -- ── Atomic row swap ──────────────────────────────────────────
  DELETE FROM public.dataset_rows
   WHERE dataset_id = v_dataset_id;

  INSERT INTO public.dataset_rows (dataset_id, transaction_id, row_index, data)
    SELECT v_dataset_id, p_txn_id, row_index, data
      FROM public.dataset_row_staging
     WHERE transaction_id = p_txn_id;

  v_committed_at := now();

  -- ── Schema advance (optional) ────────────────────────────────
  -- p_advance_schema is set by the caller on bootstrap (declared
  -- schema was empty) or evolve. We update datasets.schema and emit
  -- a new dataset_schema_versions row in the SAME transaction. If
  -- record_dataset_schema_version short-circuits because the inferred
  -- shape equals the current head, schema_version_is_new is false
  -- and the dataset's pointer stays where it was.
  IF p_advance_schema
     AND p_inferred_columns IS NOT NULL
     AND jsonb_typeof(p_inferred_columns) = 'array'
     AND jsonb_array_length(p_inferred_columns) > 0
  THEN
    UPDATE public.datasets
       SET schema       = p_inferred_columns,
           column_count = jsonb_array_length(p_inferred_columns)
     WHERE id = v_dataset_id;

    SELECT version_id, version_number, is_new
      INTO v_version_id, v_version_number, v_version_is_new
      FROM public.record_dataset_schema_version(
             v_dataset_id,
             p_workspace_id,
             p_inferred_columns,
             'sdk',
             p_actor
           );
  END IF;

  -- ── Finalise pointers + status ───────────────────────────────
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

  -- Staging rows are no longer needed — clear them explicitly so
  -- the staging table doesn't accumulate post-commit garbage.
  DELETE FROM public.dataset_row_staging
   WHERE transaction_id = p_txn_id;

  RETURN QUERY
    SELECT true, false, v_previous_txn,
           p_txn_id, v_total, v_previous_txn, v_committed_at,
           v_version_id, v_version_number, COALESCE(v_version_is_new, false);
END;
$$;


GRANT EXECUTE ON FUNCTION public.sdk_commit_dataset_transaction_v2(
  uuid, uuid, jsonb, boolean, text, text
) TO authenticated, service_role;


-- ──────────────────────────────────────────────────────────────────
-- 3. Extend sdk_healthz_strict to verify the v2 stack
-- ──────────────────────────────────────────────────────────────────
-- Re-issue the healthz function with three new components:
--   · column:sdk_dataset_transactions.expected_current_txn_id  (1.2)
--   · rpc:sdk_commit_dataset_transaction_v2                    (1.1)
--   · table:sdk_request_metrics                                (P0)
--
-- Kept colocated with the additions so a rollback of this migration
-- removes the healthz checks for the components it removed. The full
-- function body is reproduced (as required by CREATE OR REPLACE) so
-- the next person reading this file sees the complete list of checks.

CREATE OR REPLACE FUNCTION public.sdk_healthz_strict()
RETURNS TABLE (
  component text,
  ok        boolean,
  detail    text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
WITH checks AS (
  -- ── 1. Required columns ────────────────────────────────────────
  SELECT 'column:sdk_dataset_transactions.validation_mode'::text AS component,
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='validation_mode'
    ) AS ok
  UNION ALL
  SELECT 'column:sdk_dataset_transactions.expected_current_txn_id',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='expected_current_txn_id'
    )
  UNION ALL
  SELECT 'column:datasets.current_transaction_id',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='current_transaction_id'
    )
  UNION ALL
  SELECT 'column:datasets.last_committed_at',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='last_committed_at'
    )
  UNION ALL
  SELECT 'column:datasets.content_type',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='content_type'
    )
  UNION ALL
  -- ── 2. Required RPCs ───────────────────────────────────────────
  SELECT 'rpc:sdk_commit_dataset_transaction',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction'
    )
  UNION ALL
  SELECT 'rpc:sdk_commit_dataset_transaction_v2',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction_v2'
    )
  UNION ALL
  SELECT 'rpc:sdk_append_dataset_rows',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_append_dataset_rows'
    )
  UNION ALL
  SELECT 'rpc:sdk_abort_dataset_transaction',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_dataset_transaction'
    )
  UNION ALL
  SELECT 'rpc:record_dataset_schema_version',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='record_dataset_schema_version'
    )
  UNION ALL
  SELECT 'rpc:sdk_reap_orphan_transactions',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_reap_orphan_transactions'
    )
  UNION ALL
  -- ── 3. Required tables (telemetry foundation) ──────────────────
  SELECT 'table:sdk_request_metrics',
    EXISTS(
      SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_request_metrics'
    )
  UNION ALL
  -- ── 4. Storage buckets ─────────────────────────────────────────
  SELECT 'bucket:dataset-files',
    EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='dataset-files')
  UNION ALL
  -- ── 5. Legacy FK absence ───────────────────────────────────────
  -- The legacy FK on dataset_rows.transaction_id → dataset_transactions
  -- breaks SDK commits because SDK txn IDs live in sdk_dataset_transactions.
  -- We dropped it in 20260633; re-introduction here would silently
  -- break write_table again.
  SELECT 'fk-absent:dataset_rows_transaction_id_fkey',
    NOT EXISTS(
      SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = 'public.dataset_rows'::regclass
         AND c.conname  = 'dataset_rows_transaction_id_fkey'
    )
)
SELECT
  c.component,
  c.ok,
  CASE WHEN c.ok THEN 'present' ELSE 'missing or misconfigured' END AS detail
FROM checks c
ORDER BY c.component;
$$;


NOTIFY pgrst, 'reload schema';
