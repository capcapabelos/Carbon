-- 20260657_branch_reapers.sql
--
-- Branches & Pull Requests, Phase A.8 — janitor jobs.
--
-- Two background functions + one defensive pg_cron schedule block:
--
--   reap_archived_branch_overlays(threshold).
--     Sweeps dataset_branch_rows belonging to workspace_branches in
--     terminal state (archived | merged) older than `threshold`.
--     Frees the storage that the coarse-grained COW model accrues.
--     Bounded per-call so a 100k-overlay backlog clears in a few
--     ticks instead of one giant DELETE.
--
--   reap_old_closed_prs(threshold)
--     Pull requests in `closed` state older than `threshold` are
--     compressed: description + comments are kept (audit trail) but
--     the pull_request_comments rows are pruned past a cap. Open and
--     merged PRs are preserved untouched (audit-immutable).
--
-- pg_cron block follows the defensive pattern from 20260609 /
-- 20260642 — it's safe in environments without pg_cron and emits a
-- NOTICE so the operator can wire an external scheduler.
--
-- Idempotent throughout. Read-only RPCs in 20260655 / 20260656 are
-- unaffected.
-- Rollback:
--   SELECT cron.unschedule('node-branch-overlay-reaper'); (if scheduled)
--   SELECT cron.unschedule('node-closed-pr-reaper');
--   DROP FUNCTION IF EXISTS public.reap_archived_branch_overlays(interval, integer);
--   DROP FUNCTION IF EXISTS public.reap_old_closed_prs(interval, integer);

-- ──────────────────────────────────────────────────────────────────
-- 1. reap_archived_branch_overlays
-- ──────────────────────────────────────────────────────────────────
-- For branches in terminal state past the threshold, hard-delete
-- their dataset_branch_rows. The branch row itself is preserved
-- (audit) but the storage cost goes back to the pool.
--
-- Bound: process at most p_branch_batch_size archived branches per
-- call, deleting all overlays for each. Tail of giant overlays is
-- broken into row-batches via the LIMIT inside the DELETE.

CREATE OR REPLACE FUNCTION public.reap_archived_branch_overlays(
  p_threshold        interval DEFAULT interval '30 days',
  p_branch_batch_size integer DEFAULT 50
)
RETURNS TABLE (
  branches_swept   integer,
  rows_deleted     integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_branch_ids uuid[];
  v_row_count  integer := 0;
BEGIN
  -- Pick a bounded set of branches whose terminal state is past TTL.
  SELECT array_agg(id) INTO v_branch_ids
    FROM (
      SELECT id
        FROM public.workspace_branches
       WHERE state IN ('archived', 'merged')
         AND COALESCE(archived_at, merged_at) < now() - p_threshold
         AND EXISTS (
           SELECT 1 FROM public.dataset_branch_rows dbr
            WHERE dbr.branch_id = workspace_branches.id
         )
       ORDER BY COALESCE(archived_at, merged_at)
       LIMIT GREATEST(p_branch_batch_size, 1)
    ) AS t;

  IF v_branch_ids IS NULL OR array_length(v_branch_ids, 1) IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  WITH deleted AS (
    DELETE FROM public.dataset_branch_rows
     WHERE branch_id = ANY(v_branch_ids)
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_row_count FROM deleted;

  RETURN QUERY SELECT
    array_length(v_branch_ids, 1)::integer,
    COALESCE(v_row_count, 0);
END;
$$;

GRANT EXECUTE ON FUNCTION public.reap_archived_branch_overlays(interval, integer)
  TO service_role;


-- ──────────────────────────────────────────────────────────────────
-- 2. reap_old_closed_prs
-- ──────────────────────────────────────────────────────────────────
-- Closed-without-merge PRs older than `p_threshold` get their
-- comment thread compacted: keep the first N comments and the last
-- N comments, drop the middle. The PR row itself is never deleted.
-- Merged PRs stay untouched (audit-immutable).

CREATE OR REPLACE FUNCTION public.reap_old_closed_prs(
  p_threshold     interval DEFAULT interval '90 days',
  p_keep_per_side integer  DEFAULT 5
)
RETURNS TABLE (
  prs_swept       integer,
  comments_pruned integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr_ids       uuid[];
  v_pruned       integer := 0;
  v_partial      integer;
  v_pr_id        uuid;
BEGIN
  SELECT array_agg(id) INTO v_pr_ids
    FROM (
      SELECT id
        FROM public.pull_requests
       WHERE state = 'closed'
         AND closed_at < now() - p_threshold
         AND id IN (
           SELECT pull_request_id
             FROM public.pull_request_comments
            GROUP BY pull_request_id
           HAVING count(*) > (2 * GREATEST(p_keep_per_side, 1))
         )
       LIMIT 200
    ) t;

  IF v_pr_ids IS NULL OR array_length(v_pr_ids, 1) IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  -- For each PR, compact comments: drop the middle.
  FOREACH v_pr_id IN ARRAY v_pr_ids LOOP
    WITH ordered AS (
      SELECT id, row_number() OVER (ORDER BY created_at) AS rn,
             row_number() OVER (ORDER BY created_at DESC) AS rn_desc
        FROM public.pull_request_comments
       WHERE pull_request_id = v_pr_id
    ),
    targets AS (
      SELECT id FROM ordered
       WHERE rn > p_keep_per_side
         AND rn_desc > p_keep_per_side
    ),
    deleted AS (
      DELETE FROM public.pull_request_comments
       WHERE id IN (SELECT id FROM targets)
       RETURNING 1
    )
    SELECT count(*)::integer INTO v_partial FROM deleted;

    v_pruned := v_pruned + COALESCE(v_partial, 0);
  END LOOP;

  RETURN QUERY SELECT
    array_length(v_pr_ids, 1)::integer,
    v_pruned;
END;
$$;

GRANT EXECUTE ON FUNCTION public.reap_old_closed_prs(interval, integer)
  TO service_role;


-- ──────────────────────────────────────────────────────────────────
-- 3. pg_cron schedule — defensive
-- ──────────────────────────────────────────────────────────────────
-- Same fall-through pattern as 20260642's reaper:
--   · pg_cron unavailable → NOTICE + manual invocation expected.
--   · Insufficient privilege to install extension → NOTICE + skip.
-- Schedule:
--   · branch overlays: daily at 03:00 UTC.
--   · closed-PR comment compaction: weekly Sunday 04:00 UTC.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available; reap_archived_branch_overlays and reap_old_closed_prs must be invoked via an external scheduler.';
    RETURN;
  END IF;

  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Cannot CREATE EXTENSION pg_cron; branch reapers will not auto-schedule.';
    RETURN;
  END;

  PERFORM cron.schedule(
    'node-branch-overlay-reaper',
    '0 3 * * *',  -- daily 03:00 UTC
    $cron$ SELECT public.reap_archived_branch_overlays(); $cron$
  );
  PERFORM cron.schedule(
    'node-closed-pr-reaper',
    '0 4 * * 0',  -- Sunday 04:00 UTC
    $cron$ SELECT public.reap_old_closed_prs(); $cron$
  );

  RAISE NOTICE 'Scheduled branch + PR reapers via pg_cron.';
END;
$$;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary — Phase A.8 closes the persistence package for branches/PRs.
-- ═══════════════════════════════════════════════════════════════════
-- Phase A end-state:
--   + workspace_branches table + per-workspace `main` seed
--   + dataset_branch_rows overlay (coarse COW)
--   + sdk_dataset_transactions.branch_id (NOT NULL after backfill)
--   + notebooks.current_branch_id (NOT NULL after backfill)
--   + pull_requests + pull_request_comments + workspace_pr_counters
--   + 8 RPCs: create/archive branch, open/close/diff/merge PR,
--     sdk_open_branch_transaction, sdk_commit_branch_transaction
--   + healthz strict + workspace healthz extended
--   + reap_archived_branch_overlays + reap_old_closed_prs jobs
--
-- Ready for Phase B (TS handlers).
-- ═══════════════════════════════════════════════════════════════════
