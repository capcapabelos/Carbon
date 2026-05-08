-- 20260656_branch_healthz_invariants.sql
--
-- Branches & Pull Requests, Phase A.7 — extend healthz to verify
-- the new substrate.
--
-- Two functions get re-issued (CREATE OR REPLACE) with additional
-- check rows:
--
--   sdk_healthz_strict()           — deployment-level: every new
--                                     table, column, RPC must exist.
--   sdk_workspace_healthz_check()  — workspace-level: state machine
--                                     coherence, no orphan PRs, no
--                                     dangling notebook → branch
--                                     pointers.
--
-- The full body of each is reproduced (PG semantics of OR REPLACE)
-- so the next person reading this file sees the complete check list
-- without hunting through 4 prior migrations.
--
-- Idempotent throughout. No data mutations.
-- Rollback: re-apply 20260646's version of sdk_healthz_strict and
-- 20260645's version of sdk_workspace_healthz_check.

-- ──────────────────────────────────────────────────────────────────
-- 1. sdk_healthz_strict — adds branches/PR components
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
  -- ── Phase 0–3 components (preserved) ───────────────────────────
  SELECT 'column:sdk_dataset_transactions.validation_mode'::text AS component,
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='validation_mode') AS ok
  UNION ALL
  SELECT 'column:sdk_dataset_transactions.expected_current_txn_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='expected_current_txn_id')
  UNION ALL
  SELECT 'column:sdk_dataset_transactions.branch_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='branch_id')
  UNION ALL
  SELECT 'column:datasets.current_transaction_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='current_transaction_id')
  UNION ALL
  SELECT 'column:datasets.last_committed_at',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='last_committed_at')
  UNION ALL
  SELECT 'column:datasets.content_type',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='content_type')
  UNION ALL
  SELECT 'column:notebooks.current_branch_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='notebooks'
         AND column_name='current_branch_id')
  UNION ALL
  -- ── RPCs (Phase 0–3) ──────────────────────────────────────────
  SELECT 'rpc:sdk_commit_dataset_transaction',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction')
  UNION ALL
  SELECT 'rpc:sdk_commit_dataset_transaction_v2',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction_v2')
  UNION ALL
  SELECT 'rpc:sdk_append_dataset_rows',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_append_dataset_rows')
  UNION ALL
  SELECT 'rpc:sdk_abort_dataset_transaction',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_dataset_transaction')
  UNION ALL
  SELECT 'rpc:record_dataset_schema_version',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='record_dataset_schema_version')
  UNION ALL
  SELECT 'rpc:sdk_reap_orphan_transactions',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_reap_orphan_transactions')
  UNION ALL
  SELECT 'rpc:sdk_stage_file_in_batch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_stage_file_in_batch')
  UNION ALL
  SELECT 'rpc:sdk_commit_file_batch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_file_batch')
  UNION ALL
  SELECT 'rpc:sdk_abort_file_batch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_file_batch')
  UNION ALL
  SELECT 'rpc:sdk_workspace_healthz_check',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_workspace_healthz_check')
  UNION ALL
  SELECT 'rpc:sdk_validate_staged_full',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_validate_staged_full')
  UNION ALL
  -- ── Branches RPCs (Phase A.6) ─────────────────────────────────
  SELECT 'rpc:create_workspace_branch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='create_workspace_branch')
  UNION ALL
  SELECT 'rpc:archive_workspace_branch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='archive_workspace_branch')
  UNION ALL
  SELECT 'rpc:open_pull_request',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='open_pull_request')
  UNION ALL
  SELECT 'rpc:close_pull_request',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='close_pull_request')
  UNION ALL
  SELECT 'rpc:compute_pr_diff',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='compute_pr_diff')
  UNION ALL
  SELECT 'rpc:merge_pull_request',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='merge_pull_request')
  UNION ALL
  SELECT 'rpc:sdk_open_branch_transaction',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_open_branch_transaction')
  UNION ALL
  SELECT 'rpc:sdk_commit_branch_transaction',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_branch_transaction')
  UNION ALL
  -- ── Tables ────────────────────────────────────────────────────
  SELECT 'table:sdk_request_metrics',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_request_metrics')
  UNION ALL
  SELECT 'table:sdk_idempotency_keys',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_idempotency_keys')
  UNION ALL
  SELECT 'table:sdk_file_batches',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_file_batches')
  UNION ALL
  SELECT 'table:sdk_file_staging',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_file_staging')
  UNION ALL
  SELECT 'table:workspace_branches',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='workspace_branches')
  UNION ALL
  SELECT 'table:dataset_branch_rows',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='dataset_branch_rows')
  UNION ALL
  SELECT 'table:pull_requests',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='pull_requests')
  UNION ALL
  SELECT 'table:pull_request_comments',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='pull_request_comments')
  UNION ALL
  SELECT 'table:workspace_pr_counters',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='workspace_pr_counters')
  UNION ALL
  SELECT 'bucket:dataset-files',
    EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='dataset-files')
  UNION ALL
  SELECT 'fk-absent:dataset_rows_transaction_id_fkey',
    NOT EXISTS(SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = 'public.dataset_rows'::regclass
         AND c.conname  = 'dataset_rows_transaction_id_fkey')
  UNION ALL
  -- ── Branch substrate invariants ───────────────────────────────
  -- Every workspace MUST have exactly one default branch — the
  -- new-workspace trigger guarantees this for new ones; this check
  -- catches drift for legacy workspaces.
  SELECT 'invariant:every_workspace_has_default_branch',
    NOT EXISTS(
      SELECT 1 FROM public.workspaces w
       WHERE NOT EXISTS (
         SELECT 1 FROM public.workspace_branches wb
          WHERE wb.workspace_id = w.id AND wb.is_default = true
       )
    )
)
SELECT
  c.component,
  c.ok,
  CASE WHEN c.ok THEN 'present' ELSE 'missing or misconfigured' END AS detail
FROM checks c
ORDER BY c.component;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 2. sdk_workspace_healthz_check — adds branch/PR coherence checks
-- ──────────────────────────────────────────────────────────────────
-- Per-workspace runtime checks. The Phase 2.4 originals are
-- preserved verbatim; the additions live at the end of the function
-- body.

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
  v_default_branch_cnt  integer;
  v_orphan_branches     integer;
  v_dangling_notebooks  integer;
  v_invalid_pr_state    integer;
  v_stale_open_prs      integer;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: workspace_id is required',
      ERRCODE = 'P0001';
  END IF;

  -- ── Phase 2.4 checks (preserved) ─────────────────────────────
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

  SELECT count(*)::integer INTO v_orphan_staging
    FROM public.dataset_row_staging s
    JOIN public.sdk_dataset_transactions t ON t.id = s.transaction_id
   WHERE t.workspace_id = p_workspace_id AND t.status <> 'open';
  RETURN QUERY SELECT
    'orphan-staging-rows'::text,
    v_orphan_staging = 0,
    CASE WHEN v_orphan_staging = 0
         THEN 'no staging rows attached to closed transactions'
         ELSE format('%s staging rows attached to closed transactions — commit/abort path bug', v_orphan_staging)
    END,
    v_orphan_staging;

  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='sdk_file_batches') THEN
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

  SELECT count(*)::integer INTO v_schema_inconsistent
    FROM public.datasets d
    LEFT JOIN public.dataset_schema_versions v ON v.id = d.current_schema_version_id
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

  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='sdk_request_metrics') THEN
    EXECUTE format(
      $q$ SELECT count(*)::integer FROM public.sdk_request_metrics
            WHERE workspace_id = %L AND recorded_at > now() - interval '60 minutes' $q$,
      p_workspace_id
    ) INTO v_recent_total;
    EXECUTE format(
      $q$ SELECT count(*)::integer FROM public.sdk_request_metrics
            WHERE workspace_id = %L AND recorded_at > now() - interval '60 minutes'
              AND status_code >= 500 $q$,
      p_workspace_id
    ) INTO v_recent_errors;
    IF v_recent_total >= 10 THEN
      v_error_rate := v_recent_errors::numeric / v_recent_total::numeric;
      RETURN QUERY SELECT
        'recent-error-rate'::text,
        v_error_rate < 0.5,
        format('%s/%s 5xx in the last 60 min (%s%%)',
          v_recent_errors, v_recent_total,
          to_char(v_error_rate * 100, 'FM999.0')),
        v_recent_errors;
    ELSE
      RETURN QUERY SELECT
        'recent-error-rate'::text,
        true,
        format('insufficient sample (%s requests in the last 60 min)', v_recent_total),
        v_recent_total;
    END IF;
  END IF;

  -- ── Phase A.7 — branches / PR coherence ──────────────────────

  -- Default branch invariant
  SELECT count(*)::integer INTO v_default_branch_cnt
    FROM public.workspace_branches
   WHERE workspace_id = p_workspace_id AND is_default = true;
  RETURN QUERY SELECT
    'default-branch-exists'::text,
    v_default_branch_cnt = 1,
    CASE WHEN v_default_branch_cnt = 1
         THEN 'workspace has exactly one default branch'
         ELSE format('expected 1 default branch, found %s', v_default_branch_cnt)
    END,
    v_default_branch_cnt;

  -- Orphan archived branches still holding overlay rows past TTL.
  -- The reaper (20260657) keeps this 0; non-zero = reaper down.
  IF EXISTS (SELECT 1 FROM information_schema.tables
              WHERE table_schema='public' AND table_name='dataset_branch_rows') THEN
    SELECT count(DISTINCT wb.id)::integer INTO v_orphan_branches
      FROM public.workspace_branches wb
      JOIN public.dataset_branch_rows dbr ON dbr.branch_id = wb.id
     WHERE wb.workspace_id = p_workspace_id
       AND wb.state = 'archived'
       AND wb.archived_at < now() - interval '30 days';
    RETURN QUERY SELECT
      'orphan-archived-branch-overlays'::text,
      v_orphan_branches = 0,
      CASE WHEN v_orphan_branches = 0
           THEN 'no archived branches retain overlays past TTL'
           ELSE format('%s archived branches still hold overlay rows after 30d — reaper down?', v_orphan_branches)
      END,
      v_orphan_branches;
  END IF;

  -- Notebooks pointing at branches that no longer exist or are archived.
  -- Should be 0 — the FK + archive guard prevent this — but defence
  -- in depth catches schema corruption.
  SELECT count(*)::integer INTO v_dangling_notebooks
    FROM public.notebooks n
    LEFT JOIN public.workspace_branches wb ON wb.id = n.current_branch_id
   WHERE n.workspace_id = p_workspace_id
     AND n.state = 'active'
     AND (wb.id IS NULL OR wb.state = 'archived');
  RETURN QUERY SELECT
    'dangling-notebook-branch-pointers'::text,
    v_dangling_notebooks = 0,
    CASE WHEN v_dangling_notebooks = 0
         THEN 'every active notebook points at an active branch'
         ELSE format('%s active notebook(s) point at missing or archived branches', v_dangling_notebooks)
    END,
    v_dangling_notebooks;

  -- PR state machine coherence.
  SELECT count(*)::integer INTO v_invalid_pr_state
    FROM public.pull_requests
   WHERE workspace_id = p_workspace_id
     AND ((state = 'merged' AND merged_at IS NULL)
       OR (state = 'closed' AND closed_at IS NULL)
       OR (state = 'open'   AND (merged_at IS NOT NULL OR closed_at IS NOT NULL)));
  RETURN QUERY SELECT
    'pr-state-machine-coherence'::text,
    v_invalid_pr_state = 0,
    CASE WHEN v_invalid_pr_state = 0
         THEN 'all PRs have coherent state + timestamps'
         ELSE format('%s PR(s) have incoherent state vs timestamp combinations', v_invalid_pr_state)
    END,
    v_invalid_pr_state;

  -- Stale open PRs — purely informational. >30 days open often
  -- means abandoned; flagged for the dashboard but ok=true.
  SELECT count(*)::integer INTO v_stale_open_prs
    FROM public.pull_requests
   WHERE workspace_id = p_workspace_id
     AND state = 'open'
     AND created_at < now() - interval '30 days';
  RETURN QUERY SELECT
    'stale-open-prs'::text,
    true,
    CASE WHEN v_stale_open_prs = 0
         THEN 'no PRs older than 30 days are open'
         ELSE format('%s PR(s) have been open for more than 30 days — consider closing', v_stale_open_prs)
    END,
    v_stale_open_prs;
END;
$$;


NOTIFY pgrst, 'reload schema';
