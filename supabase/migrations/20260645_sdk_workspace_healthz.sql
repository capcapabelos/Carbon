-- 20260645_sdk_workspace_healthz.sql
--
-- Phase 2.4 of the SDK hardening plan.
--
-- /healthz/strict (the deployment-level check) confirms columns,
-- RPCs, and buckets exist. /healthz/workspace (this migration's
-- function) confirms the kernel's WORKSPACE is in a self-consistent
-- state — the kind of thing only the workspace owner cares about,
-- and only the kernel can ask about (no cross-workspace leakage).
--
-- Checks (per workspace):
--   1. orphan-txns:       no sdk_dataset_transactions in status='open'
--                          older than 24h. Reaper should keep this 0;
--                          a non-zero value is a deployment-level red
--                          flag (cron not running, etc).
--   2. orphan-staging:    no dataset_row_staging rows whose txn is
--                          NOT 'open'. The commit + abort paths clear
--                          staging explicitly; lingering rows imply a
--                          bug or a partial migration.
--   3. orphan-file-batches: same as orphan-txns but for file batches.
--   4. schema-pointer-consistency: every dataset with
--                          current_schema_version_id NOT NULL must
--                          have a matching dataset_schema_versions
--                          row. Detects the pre-Phase-1 split-write
--                          window's leftover state.
--   5. recent-commit-error-rate: SDK commit endpoints (commit + rows
--                          + files/upload) — if ≥10 requests in the
--                          last 60 minutes and error_rate ≥ 0.5,
--                          flag as 'degraded'. Threshold is conservative;
--                          tune via constants below.
--
-- Each check returns one row {check, ok, detail, count}. The handler
-- maps ok=false to HTTP 503; the SDK Python surfaces the failures
-- in NodeWorkspaceHealthError.
--
-- LANGUAGE plpgsql (not sql) because we conditionally early-return
-- the error-rate check when there's not enough sample to be meaningful.

CREATE OR REPLACE FUNCTION public.sdk_workspace_healthz_check(
  p_workspace_id uuid
)
RETURNS TABLE (
  check_name text,
  ok         boolean,
  detail     text,
  count      integer
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_orphan_txns         integer;
  v_orphan_staging      integer;
  v_orphan_batches      integer;
  v_schema_inconsistent integer;
  v_recent_total        integer;
  v_recent_errors       integer;
  v_error_rate          numeric;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: workspace_id is required',
      ERRCODE = 'P0001';
  END IF;

  -- ── 1. Orphan txns ──────────────────────────────────────────
  SELECT count(*)::integer INTO v_orphan_txns
    FROM public.sdk_dataset_transactions
   WHERE workspace_id = p_workspace_id
     AND status = 'open'
     AND created_at < now() - interval '24 hours';

  RETURN QUERY SELECT
    'orphan-txns'::text,
    v_orphan_txns = 0,
    CASE WHEN v_orphan_txns = 0
         THEN 'no SDK transactions older than 24h are open'
         ELSE format('%s open SDK transactions older than 24h — reaper may not be running', v_orphan_txns)
    END,
    v_orphan_txns;

  -- ── 2. Orphan staging rows ──────────────────────────────────
  SELECT count(*)::integer INTO v_orphan_staging
    FROM public.dataset_row_staging s
    JOIN public.sdk_dataset_transactions t
      ON t.id = s.transaction_id
   WHERE t.workspace_id = p_workspace_id
     AND t.status <> 'open';

  RETURN QUERY SELECT
    'orphan-staging-rows'::text,
    v_orphan_staging = 0,
    CASE WHEN v_orphan_staging = 0
         THEN 'no staging rows attached to closed transactions'
         ELSE format('%s staging rows attached to closed transactions — commit/abort path bug', v_orphan_staging)
    END,
    v_orphan_staging;

  -- ── 3. Orphan file batches ──────────────────────────────────
  -- Skip gracefully if the table doesn't exist yet (migration 20260644
  -- not applied). This makes the workspace check forward-compatible.
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'sdk_file_batches'
  ) THEN
    EXECUTE format(
      $q$ SELECT count(*)::integer FROM public.sdk_file_batches
            WHERE workspace_id = %L
              AND status = 'open'
              AND created_at < now() - interval '24 hours' $q$,
      p_workspace_id
    ) INTO v_orphan_batches;

    RETURN QUERY SELECT
      'orphan-file-batches'::text,
      v_orphan_batches = 0,
      CASE WHEN v_orphan_batches = 0
           THEN 'no file batches older than 24h are open'
           ELSE format('%s open file batches older than 24h', v_orphan_batches)
      END,
      v_orphan_batches;
  END IF;

  -- ── 4. Schema pointer consistency ───────────────────────────
  SELECT count(*)::integer INTO v_schema_inconsistent
    FROM public.datasets d
    LEFT JOIN public.dataset_schema_versions v
      ON v.id = d.current_schema_version_id
   WHERE d.workspace_id = p_workspace_id
     AND d.current_schema_version_id IS NOT NULL
     AND v.id IS NULL;

  RETURN QUERY SELECT
    'schema-pointer-consistency'::text,
    v_schema_inconsistent = 0,
    CASE WHEN v_schema_inconsistent = 0
         THEN 'every dataset.current_schema_version_id resolves'
         ELSE format('%s datasets point at non-existent schema versions', v_schema_inconsistent)
    END,
    v_schema_inconsistent;

  -- ── 5. Recent error rate ────────────────────────────────────
  -- Aggregate the last 60 minutes of /api/sdk/v1/* metrics for this
  -- workspace. Need a meaningful sample (10+) before flagging — for
  -- low-traffic workspaces noise dominates.
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'sdk_request_metrics'
  ) THEN
    EXECUTE format(
      $q$ SELECT count(*)::integer FROM public.sdk_request_metrics
            WHERE workspace_id = %L
              AND recorded_at > now() - interval '60 minutes' $q$,
      p_workspace_id
    ) INTO v_recent_total;

    EXECUTE format(
      $q$ SELECT count(*)::integer FROM public.sdk_request_metrics
            WHERE workspace_id = %L
              AND recorded_at > now() - interval '60 minutes'
              AND status_code >= 500 $q$,
      p_workspace_id
    ) INTO v_recent_errors;

    IF v_recent_total >= 10 THEN
      v_error_rate := v_recent_errors::numeric / v_recent_total::numeric;
      RETURN QUERY SELECT
        'recent-error-rate'::text,
        v_error_rate < 0.5,
        format('%s/%s 5xx in the last 60 min (%s%%)',
          v_recent_errors,
          v_recent_total,
          to_char(v_error_rate * 100, 'FM999.0')),
        v_recent_errors;
    ELSE
      -- Not enough sample to call. Surface as ok with a hint so the
      -- caller knows the check ran but didn't have data.
      RETURN QUERY SELECT
        'recent-error-rate'::text,
        true,
        format('insufficient sample (%s requests in the last 60 min)', v_recent_total),
        v_recent_total;
    END IF;
  END IF;
END;
$$;


GRANT EXECUTE ON FUNCTION public.sdk_workspace_healthz_check(uuid)
  TO authenticated, service_role;


-- ──────────────────────────────────────────────────────────────────
-- Extend sdk_healthz_strict with the P2 components
-- ──────────────────────────────────────────────────────────────────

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
  SELECT 'rpc:sdk_stage_file_in_batch',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_stage_file_in_batch'
    )
  UNION ALL
  SELECT 'rpc:sdk_commit_file_batch',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_file_batch'
    )
  UNION ALL
  SELECT 'rpc:sdk_abort_file_batch',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_file_batch'
    )
  UNION ALL
  SELECT 'rpc:sdk_workspace_healthz_check',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_workspace_healthz_check'
    )
  UNION ALL
  -- ── 3. Required tables ─────────────────────────────────────────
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
  -- ── 4. Storage buckets ─────────────────────────────────────────
  SELECT 'bucket:dataset-files',
    EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='dataset-files')
  UNION ALL
  -- ── 5. Legacy FK absence ───────────────────────────────────────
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
