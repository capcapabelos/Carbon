-- ═══════════════════════════════════════════════════════════════════
-- 20260658_pr_reopen_rpc.sql
--
-- Phase 3.1 — Pull Request reopen.
--
-- Adds the inverse of close_pull_request:
--
--   reopen_pull_request(p_pr_id, p_actor)
--     closed → open transition, idempotent on already-open.
--     Rejects merged PRs (terminal in the other direction).
--     Clears closed_at / closed_by / closed_reason so the row looks
--     exactly like a freshly-opened PR.
--
-- The protected-branch enforcement on merges is implemented at the
-- API layer (it needs the Clerk role, which the RPC has no access to
-- under SECURITY DEFINER). See app/api/notebooks/[id]/pull-requests/
-- [prNumber]/merge/route.ts.
--
-- Prerequisites:
--   - 20260654_pull_requests.sql (pull_requests table + state machine)
--   - 20260655_branch_rpcs.sql   (close_pull_request, merge_pull_request)
--
-- Rollback:
--   DROP FUNCTION IF EXISTS public.reopen_pull_request(uuid, text);
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- reopen_pull_request
-- ──────────────────────────────────────────────────────────────────
-- Mirror of close_pull_request. Returns the canonical post-reopen
-- row so the caller can construct a DTO without a second SELECT.
--
-- State machine guards:
--   • merged → reopen     → 409  PR_ALREADY_MERGED (irreversible)
--   • open   → reopen     → 200  idempotent (returns the row as-is)
--   • closed → reopen     → 200  clears terminal-state fields
--
-- The transition is non-destructive on the rest of the row: title,
-- description, head/base, head_snapshot_at, comments, etc. are
-- preserved. Reopening a stale PR is equivalent to reopening a
-- GitHub PR — the diff may be very different now, the UI surfaces
-- that, the merge still succeeds or fails based on branch state.

CREATE OR REPLACE FUNCTION public.reopen_pull_request(
  p_pr_id  uuid,
  p_actor  text DEFAULT NULL
)
RETURNS public.pull_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr public.pull_requests;
BEGIN
  -- Lock the PR row for the duration of the transition.
  SELECT * INTO v_pr FROM public.pull_requests
   WHERE id = p_pr_id FOR UPDATE;

  IF v_pr IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_FOUND: %s', p_pr_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_pr.state = 'merged' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'PR_ALREADY_MERGED: cannot reopen a merged PR',
      ERRCODE = 'P0001';
  END IF;

  IF v_pr.state = 'open' THEN
    RETURN v_pr;  -- idempotent
  END IF;

  -- state = 'closed' → flip back to open, clear terminal-state fields.
  -- We intentionally keep `created_by` + `created_at` unchanged so the
  -- audit trail of who originally opened the PR survives the reopen.
  UPDATE public.pull_requests
     SET state         = 'open',
         closed_at     = NULL,
         closed_by     = NULL,
         closed_reason = NULL,
         updated_at    = now()
   WHERE id = p_pr_id
   RETURNING * INTO v_pr;

  -- Note about p_actor: we don't have a dedicated reopened_by column
  -- (would have added one if we needed audit on this event). For
  -- now the reopen actor is captured in pull_request_comments if the
  -- UI prompts the user for one, but the row itself only records the
  -- original creator.
  PERFORM p_actor;  -- accepted for symmetry with close_pull_request;
                    -- reserved for a future reopened_by column.

  RETURN v_pr;
END;
$$;


-- Grant execute to the standard application roles.
GRANT EXECUTE ON FUNCTION public.reopen_pull_request(uuid, text)
  TO authenticated, service_role;


-- ──────────────────────────────────────────────────────────────────
-- PostgREST schema cache nudge
-- ──────────────────────────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + reopen_pull_request(uuid, text) — closed → open with idempotency.
-- + Rejects merged PRs (PR_ALREADY_MERGED).
-- + Preserves audit fields (created_by, created_at).
-- + EXECUTE granted to authenticated + service_role.
-- Idempotent: CREATE OR REPLACE. Rollback: drop the function.
-- ═══════════════════════════════════════════════════════════════════
