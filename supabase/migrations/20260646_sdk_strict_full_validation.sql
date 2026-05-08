-- 20260646_sdk_strict_full_validation.sql
--
-- Phase 3.1 of the SDK hardening plan.
--
-- The strict-mode commit today samples 200 staged rows, infers the
-- canonical column shape, and validates against the dataset's
-- declared schema. The shape inference is statistical — for a write
-- of 10M rows with mixed types in column #N, a homogeneous-by-luck
-- sample passes, the mismatch lands in dataset_rows post-commit,
-- and the dataset's declared schema is silently violated.
--
-- This migration adds two pieces:
--
--   1. A new validation_mode value: ``'strict-full'``. Selected at
--      open time; persists on the txn row.
--
--   2. ``sdk_validate_staged_full(p_txn_id, p_workspace_id,
--                                  p_inferred_columns)`` — given the
--      shape produced by the (still TS-side) sample inference,
--      streams every staging row server-side and reports any
--      column whose values violate the inferred shape.
--
-- The TS commit handler wires it like this:
--   · 'strict'      → existing path: sample → infer → validate-vs-declared.
--   · 'strict-full' → existing path AS BEFORE, then ALSO run
--                     sdk_validate_staged_full to verify every row
--                     matches the inferred shape. Fail-closed if
--                     any violation surfaces.
--   · 'evolve'      → unchanged.
--
-- Why keep inference in TS: the canonical type vocabulary
-- (compatGroup tolerance, normalizeDbType) lives in shared TS code
-- (lib/types/base-types.ts) used by the polling writer too. Porting
-- it to PL/pgSQL would fork the source of truth. The SQL function
-- is a pure VERIFIER given a TS-produced shape.
--
-- Performance posture: sdk_validate_staged_full runs an indexed
-- scan over dataset_row_staging WHERE transaction_id = p_txn_id and
-- aggregates jsonb_typeof per (column, jtype). For a 10M-row write
-- this is bounded by the staging table size (already existing) — no
-- new IO, just one extra pass. Caps the violation report at 100
-- entries to keep the response payload small even for catastrophic
-- mismatches.

-- ──────────────────────────────────────────────────────────────────
-- 1. Extend the validation_mode CHECK constraint
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.sdk_dataset_transactions
  DROP CONSTRAINT IF EXISTS sdk_dataset_transactions_validation_mode_check;

ALTER TABLE public.sdk_dataset_transactions
  ADD CONSTRAINT sdk_dataset_transactions_validation_mode_check
  CHECK (validation_mode IN ('strict', 'strict-full', 'evolve'));


-- ──────────────────────────────────────────────────────────────────
-- 2. RPC: sdk_validate_staged_full
-- ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sdk_validate_staged_full(
  p_txn_id            uuid,
  p_workspace_id      uuid,
  p_inferred_columns  jsonb
)
RETURNS TABLE (
  ok                boolean,
  scanned_rows      integer,
  extra_columns     text[],
  type_violations   jsonb     -- array of {column, expected, observed, sample_row_index}
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_dataset_id      uuid;
  v_scanned         integer;
  v_extras          text[];
  v_violations      jsonb;
  v_inferred_map    jsonb;  -- {col_name: expected_jtype}
BEGIN
  -- Verify txn exists, is open, in this workspace.
  SELECT dataset_id INTO v_dataset_id
    FROM public.sdk_dataset_transactions
   WHERE id = p_txn_id
     AND workspace_id = p_workspace_id
     AND status = 'open';

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(p_inferred_columns) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: inferred_columns must be a JSON array',
      ERRCODE = 'P0001';
  END IF;

  -- Build a name → expected_jsonb_type map. We map the SDK's
  -- canonical types to jsonb_typeof outputs:
  --
  --   text/json/string  → 'string' or 'object' (json types accept either)
  --   integer/number    → 'number'
  --   boolean           → 'boolean'
  --   timestamp         → 'string' (ISO-8601 strings on the wire)
  --
  -- A column with type='json' is intentionally permissive — it
  -- accepts any jsonb_typeof EXCEPT 'null' (which is null-handling).
  SELECT jsonb_object_agg(
           col->>'name',
           CASE lower(col->>'type')
             WHEN 'integer'    THEN 'number'
             WHEN 'long'       THEN 'number'
             WHEN 'number'     THEN 'number'
             WHEN 'float'      THEN 'number'
             WHEN 'double'     THEN 'number'
             WHEN 'decimal'    THEN 'number'
             WHEN 'boolean'    THEN 'boolean'
             WHEN 'bool'       THEN 'boolean'
             WHEN 'timestamp'  THEN 'string'
             WHEN 'date'       THEN 'string'
             WHEN 'datetime'   THEN 'string'
             WHEN 'json'       THEN '*'  -- wildcard
             ELSE 'string'
           END
         )
    INTO v_inferred_map
    FROM jsonb_array_elements(p_inferred_columns) AS col;

  IF v_inferred_map IS NULL THEN
    -- Empty inferred shape (degenerate; commit nothing). Trivially valid.
    RETURN QUERY SELECT true, 0, ARRAY[]::text[], '[]'::jsonb;
    RETURN;
  END IF;

  -- ── Scan staging row-by-row ──────────────────────────────────
  -- Aggregate:
  --   · keys observed in staging
  --   · per-(row, key) jsonb_typeof violations vs the inferred map
  --   · scanned row count
  WITH staging AS (
    SELECT row_index, data
      FROM public.dataset_row_staging
     WHERE transaction_id = p_txn_id
  ),
  pairs AS (
    SELECT
      s.row_index,
      kv.key,
      jsonb_typeof(kv.value) AS observed_jtype,
      v_inferred_map ? kv.key AS in_inferred,
      v_inferred_map ->> kv.key AS expected_jtype,
      kv.value
    FROM staging s
    CROSS JOIN LATERAL jsonb_each(s.data) AS kv(key, value)
  ),
  -- Columns the staging contains but the inferred shape does not.
  -- (These are extras inferred-from-sample missed; full-scan
  -- catches them.)
  unknown_cols AS (
    SELECT DISTINCT key
      FROM pairs
     WHERE NOT in_inferred
  ),
  -- Per-row violations. Skip nulls (jsonb_typeof returns 'null') —
  -- nullability is handled at the validateStrict layer; here we only
  -- check non-null type fit.
  violations AS (
    SELECT
      row_index,
      key,
      expected_jtype,
      observed_jtype,
      value
    FROM pairs
    WHERE in_inferred
      AND observed_jtype <> 'null'
      AND expected_jtype <> '*'
      AND observed_jtype IS DISTINCT FROM expected_jtype
    -- Cap the violation report so a totally-broken dataset doesn't
    -- send back a 50MB JSON payload. Sorted by row_index so the
    -- earliest mismatches surface first (more useful for triage).
    ORDER BY row_index, key
    LIMIT 100
  )
  SELECT
    (SELECT array_agg(DISTINCT key) FROM unknown_cols),
    (
      SELECT jsonb_agg(
        jsonb_build_object(
          'column', v.key,
          'expected', v.expected_jtype,
          'observed', v.observed_jtype,
          'sampleRowIndex', v.row_index,
          'sampleValue', v.value
        )
      )
      FROM violations v
    ),
    (SELECT count(*)::integer FROM staging)
  INTO v_extras, v_violations, v_scanned;

  RETURN QUERY SELECT
    (COALESCE(array_length(v_extras, 1), 0) = 0
     AND v_violations IS NULL),
    COALESCE(v_scanned, 0),
    COALESCE(v_extras, ARRAY[]::text[]),
    COALESCE(v_violations, '[]'::jsonb);
END;
$$;


GRANT EXECUTE ON FUNCTION public.sdk_validate_staged_full(uuid, uuid, jsonb)
  TO authenticated, service_role;


-- ──────────────────────────────────────────────────────────────────
-- 3. Extend sdk_healthz_strict with the new RPC
-- ──────────────────────────────────────────────────────────────────
-- Re-issue the healthz function with the additional component check
-- so the SDK's pre-flight self-check confirms the verifier is
-- present. Same pattern as 20260641 + 20260645.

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
  SELECT 'rpc:sdk_commit_dataset_transaction',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction'
    )
  UNION ALL
  SELECT 'rpc:sdk_commit_dataset_transaction_v2',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction_v2'
    )
  UNION ALL
  SELECT 'rpc:sdk_append_dataset_rows',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_append_dataset_rows'
    )
  UNION ALL
  SELECT 'rpc:sdk_abort_dataset_transaction',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_dataset_transaction'
    )
  UNION ALL
  SELECT 'rpc:record_dataset_schema_version',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='record_dataset_schema_version'
    )
  UNION ALL
  SELECT 'rpc:sdk_reap_orphan_transactions',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_reap_orphan_transactions'
    )
  UNION ALL
  SELECT 'rpc:sdk_stage_file_in_batch',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_stage_file_in_batch'
    )
  UNION ALL
  SELECT 'rpc:sdk_commit_file_batch',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_file_batch'
    )
  UNION ALL
  SELECT 'rpc:sdk_abort_file_batch',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_file_batch'
    )
  UNION ALL
  SELECT 'rpc:sdk_workspace_healthz_check',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_workspace_healthz_check'
    )
  UNION ALL
  SELECT 'rpc:sdk_validate_staged_full',
    EXISTS(
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_validate_staged_full'
    )
  UNION ALL
  SELECT 'table:sdk_request_metrics',
    EXISTS(
      SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_request_metrics'
    )
  UNION ALL
  SELECT 'table:sdk_idempotency_keys',
    EXISTS(
      SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_idempotency_keys'
    )
  UNION ALL
  SELECT 'table:sdk_file_batches',
    EXISTS(
      SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_file_batches'
    )
  UNION ALL
  SELECT 'table:sdk_file_staging',
    EXISTS(
      SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_file_staging'
    )
  UNION ALL
  SELECT 'bucket:dataset-files',
    EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='dataset-files')
  UNION ALL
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
