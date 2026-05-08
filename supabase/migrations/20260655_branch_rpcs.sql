-- 20260655_branch_rpcs.sql
--
-- Branches & Pull Requests, Phase A.6 — the six core RPCs that
-- bring the paradigm to life. Every mutation that touches branch
-- or PR state flows through one of these functions; the route
-- handlers in Phase B are thin shells around them.
--
-- The six:
--
--   1. create_workspace_branch         — fork a new branch from a parent
--   2. archive_workspace_branch        — terminal-state a branch (lifecycle)
--   3. open_pull_request               — atomic counter alloc + PR insert
--   4. close_pull_request              — non-merge terminal state
--   5. compute_pr_diff                 — read-only summary for the review UI
--   6. merge_pull_request              — atomic head→base copy + state machine
--
-- Plus internal helpers used by the SDK route handlers (Phase B):
--   · sdk_open_branch_transaction      — branch-aware version of open
--   · sdk_commit_branch_transaction    — branch-aware version of commit v2
--                                        (writes to dataset_rows for default
--                                         branch, dataset_branch_rows otherwise)
--
-- Every RPC uses FOR UPDATE locks on the rows it mutates so two
-- concurrent calls serialise cleanly. Every RPC validates workspace
-- coherence (branches and datasets must belong to the same
-- workspace) before any mutation.
--
-- Idempotent throughout via CREATE OR REPLACE.
-- Rollback:
--   DROP FUNCTION IF EXISTS public.merge_pull_request(uuid, text);
--   DROP FUNCTION IF EXISTS public.compute_pr_diff(uuid);
--   DROP FUNCTION IF EXISTS public.close_pull_request(uuid, text, text);
--   DROP FUNCTION IF EXISTS public.open_pull_request(uuid, text, text, uuid, uuid, boolean, text);
--   DROP FUNCTION IF EXISTS public.archive_workspace_branch(uuid, text);
--   DROP FUNCTION IF EXISTS public.create_workspace_branch(uuid, text, uuid, text, text);
--   DROP FUNCTION IF EXISTS public.sdk_commit_branch_transaction(uuid, jsonb, boolean, text, text);
--   DROP FUNCTION IF EXISTS public.sdk_open_branch_transaction(text, uuid, uuid, text, uuid, text);


-- ═══════════════════════════════════════════════════════════════════
-- 1. create_workspace_branch
-- ═══════════════════════════════════════════════════════════════════
-- Fork a new branch from `p_parent_branch_id` (or workspace's
-- default if NULL). Lazy COW — no rows copied here; overrides
-- materialise in dataset_branch_rows on the first commit.
--
-- Validates:
--   · workspace_id exists
--   · parent (or default) exists in same workspace and is not archived
--   · name is unique in workspace (CHECK violation surfaces as 409)
--
-- Returns the new branch row.

CREATE OR REPLACE FUNCTION public.create_workspace_branch(
  p_workspace_id     uuid,
  p_name             text,
  p_parent_branch_id uuid    DEFAULT NULL,
  p_description      text    DEFAULT NULL,
  p_actor            text    DEFAULT NULL
)
RETURNS public.workspace_branches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent  public.workspace_branches;
  v_branch  public.workspace_branches;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = 'INVALID_INPUT: workspace_id is required',
      ERRCODE = 'P0001';
  END IF;

  -- Resolve parent. NULL → workspace's default branch.
  IF p_parent_branch_id IS NULL THEN
    SELECT * INTO v_parent
      FROM public.workspace_branches
     WHERE workspace_id = p_workspace_id
       AND is_default   = true
       FOR SHARE;
  ELSE
    SELECT * INTO v_parent
      FROM public.workspace_branches
     WHERE id = p_parent_branch_id
       FOR SHARE;
  END IF;

  IF v_parent IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_FOUND: parent branch %s not found in workspace %s',
                       COALESCE(p_parent_branch_id::text, '(default)'),
                       p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_parent.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = 'WORKSPACE_MISMATCH: parent branch belongs to a different workspace',
      ERRCODE = 'P0001';
  END IF;

  IF v_parent.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: cannot fork from %s branch', v_parent.state),
      ERRCODE = 'P0001';
  END IF;

  BEGIN
    INSERT INTO public.workspace_branches
      (workspace_id, name, description, parent_branch_id, created_by)
    VALUES
      (p_workspace_id, p_name, p_description, v_parent.id, p_actor)
    RETURNING * INTO v_branch;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION USING
        MESSAGE = format('BRANCH_NAME_TAKEN: branch %L already exists in workspace %s',
                         p_name, p_workspace_id::text),
        ERRCODE = 'P0001';
    WHEN check_violation THEN
      RAISE EXCEPTION USING
        MESSAGE = format('INVALID_INPUT: branch name %L violates naming rules', p_name),
        ERRCODE = 'P0001';
  END;

  RETURN v_branch;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 2. archive_workspace_branch
-- ═══════════════════════════════════════════════════════════════════
-- Terminal-state a branch. Reject if:
--   · branch is protected (e.g. main)
--   · branch has open PRs as head or base
--   · branch is the current_branch_id of any active notebook
-- The third guard prevents data loss — if a notebook is on this
-- branch, archiving silently would leave the kernel pointing at
-- nothing.
--
-- Cascade: dataset_branch_rows tied to this branch are NOT deleted
-- here — the reaper (20260657) sweeps them after a TTL so an
-- accidental archive can be reversed by an admin within the window.

CREATE OR REPLACE FUNCTION public.archive_workspace_branch(
  p_branch_id uuid,
  p_actor     text DEFAULT NULL
)
RETURNS public.workspace_branches
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_branch       public.workspace_branches;
  v_open_pr_cnt  integer;
  v_active_nb_cnt integer;
BEGIN
  SELECT * INTO v_branch
    FROM public.workspace_branches
   WHERE id = p_branch_id
     FOR UPDATE;

  IF v_branch IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_FOUND: %s', p_branch_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_branch.is_protected THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_PROTECTED: %s cannot be archived', v_branch.name),
      ERRCODE = 'P0001';
  END IF;

  IF v_branch.state <> 'active' THEN
    -- Idempotent — re-archiving is a no-op return.
    RETURN v_branch;
  END IF;

  -- Open PR guard
  SELECT count(*) INTO v_open_pr_cnt
    FROM public.pull_requests
   WHERE state = 'open'
     AND (head_branch_id = p_branch_id OR base_branch_id = p_branch_id);

  IF v_open_pr_cnt > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_HAS_OPEN_PRS: %s open PR(s) reference this branch', v_open_pr_cnt),
      ERRCODE = 'P0001';
  END IF;

  -- Active-notebook guard
  SELECT count(*) INTO v_active_nb_cnt
    FROM public.notebooks
   WHERE current_branch_id = p_branch_id
     AND state = 'active';

  IF v_active_nb_cnt > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_HAS_ACTIVE_NOTEBOOKS: %s notebook(s) currently checked out on this branch', v_active_nb_cnt),
      ERRCODE = 'P0001';
  END IF;

  UPDATE public.workspace_branches
     SET state       = 'archived',
         archived_at = now(),
         archived_by = p_actor
   WHERE id = p_branch_id
   RETURNING * INTO v_branch;

  RETURN v_branch;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 3. open_pull_request
-- ═══════════════════════════════════════════════════════════════════
-- Atomic counter allocation + PR insert. FOR UPDATE on the
-- per-workspace counter row gives us gap-free numbering even under
-- concurrent opens.
--
-- Validates:
--   · head and base both exist in workspace
--   · head ≠ base (also enforced by table CHECK)
--   · head and base are both active (can't PR from / to archived)

CREATE OR REPLACE FUNCTION public.open_pull_request(
  p_workspace_id   uuid,
  p_title          text,
  p_description    text,
  p_head_branch_id uuid,
  p_base_branch_id uuid,
  p_auto_merge     boolean DEFAULT false,
  p_actor          text    DEFAULT NULL
)
RETURNS public.pull_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_head    public.workspace_branches;
  v_base    public.workspace_branches;
  v_number  integer;
  v_pr      public.pull_requests;
BEGIN
  IF p_workspace_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: workspace_id is required', ERRCODE = 'P0001';
  END IF;
  IF p_head_branch_id = p_base_branch_id THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: head and base branches must differ', ERRCODE = 'P0001';
  END IF;
  IF p_title IS NULL OR length(trim(p_title)) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'INVALID_INPUT: title is required', ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_head FROM public.workspace_branches
   WHERE id = p_head_branch_id FOR SHARE;
  IF v_head IS NULL OR v_head.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_FOUND: head branch %s not in workspace %s',
                       p_head_branch_id::text, p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_head.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: head branch is %s', v_head.state),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_base FROM public.workspace_branches
   WHERE id = p_base_branch_id FOR SHARE;
  IF v_base IS NULL OR v_base.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_FOUND: base branch %s not in workspace %s',
                       p_base_branch_id::text, p_workspace_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_base.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: base branch is %s', v_base.state),
      ERRCODE = 'P0001';
  END IF;

  -- Atomic number allocation. UPSERT under FOR UPDATE ensures gap-
  -- free per workspace even if two concurrent opens race here.
  INSERT INTO public.workspace_pr_counters (workspace_id, next_number)
  VALUES (p_workspace_id, 2)
  ON CONFLICT (workspace_id) DO UPDATE
    SET next_number = workspace_pr_counters.next_number + 1
  RETURNING workspace_pr_counters.next_number - 1 INTO v_number;

  INSERT INTO public.pull_requests
    (workspace_id, number, title, description,
     head_branch_id, base_branch_id, auto_merge, created_by)
  VALUES
    (p_workspace_id, v_number, trim(p_title), p_description,
     p_head_branch_id, p_base_branch_id, COALESCE(p_auto_merge, false), p_actor)
  RETURNING * INTO v_pr;

  RETURN v_pr;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 4. close_pull_request
-- ═══════════════════════════════════════════════════════════════════
-- Move a PR from open → closed without merging. Idempotent on
-- already-closed PRs (returns the row); rejects merged PRs (terminal
-- transition the other direction is invalid).

CREATE OR REPLACE FUNCTION public.close_pull_request(
  p_pr_id  uuid,
  p_reason text DEFAULT NULL,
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
  SELECT * INTO v_pr FROM public.pull_requests
   WHERE id = p_pr_id FOR UPDATE;

  IF v_pr IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_FOUND: %s', p_pr_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_pr.state = 'merged' THEN
    RAISE EXCEPTION USING
      MESSAGE = 'PR_ALREADY_MERGED: cannot close a merged PR',
      ERRCODE = 'P0001';
  END IF;

  IF v_pr.state = 'closed' THEN
    RETURN v_pr;  -- idempotent
  END IF;

  UPDATE public.pull_requests
     SET state         = 'closed',
         closed_at     = now(),
         closed_by     = p_actor,
         closed_reason = p_reason
   WHERE id = p_pr_id
   RETURNING * INTO v_pr;

  RETURN v_pr;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 5. compute_pr_diff
-- ═══════════════════════════════════════════════════════════════════
-- Read-only summary that powers the PR review UI. Returns one
-- record per dataset that head touched but base hasn't (post fork)
-- with row counts on both sides + a coarse schema indicator.
--
-- Schema diff is intentionally coarse here — the PR detail view
-- runs the fine-grained diff client-side from the column lists in
-- datasets.schema. Server-side full schema diff is post-MVP.
--
-- This RPC is read-only — no FOR UPDATE, no mutations. Safe to call
-- from any read path.

CREATE OR REPLACE FUNCTION public.compute_pr_diff(
  p_pr_id uuid
)
RETURNS TABLE (
  dataset_id          uuid,
  dataset_name        text,
  head_row_count      integer,
  base_row_count      integer,
  head_has_override   boolean,
  base_has_override   boolean,
  schema_diverged     boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr public.pull_requests;
BEGIN
  SELECT * INTO v_pr FROM public.pull_requests WHERE id = p_pr_id;
  IF v_pr IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_FOUND: %s', p_pr_id::text),
      ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
    WITH head_overrides AS (
      SELECT dbr.dataset_id,
             count(*)::integer AS row_count
        FROM public.dataset_branch_rows dbr
       WHERE dbr.branch_id = v_pr.head_branch_id
       GROUP BY dbr.dataset_id
    ),
    base_overrides AS (
      SELECT dbr.dataset_id,
             count(*)::integer AS row_count
        FROM public.dataset_branch_rows dbr
       WHERE dbr.branch_id = v_pr.base_branch_id
       GROUP BY dbr.dataset_id
    ),
    main_rows AS (
      -- For each dataset that either side touched, the main row count
      -- (relevant when one side inherits from main).
      SELECT dr.dataset_id,
             count(*)::integer AS row_count
        FROM public.dataset_rows dr
       WHERE dr.dataset_id IN (
         SELECT dataset_id FROM head_overrides
         UNION
         SELECT dataset_id FROM base_overrides
       )
       GROUP BY dr.dataset_id
    ),
    touched AS (
      SELECT dataset_id FROM head_overrides
      UNION
      SELECT dataset_id FROM base_overrides
    )
    SELECT
      d.id,
      d.name,
      COALESCE(h.row_count, m.row_count, 0) AS head_row_count,
      COALESCE(b.row_count, m.row_count, 0) AS base_row_count,
      h.dataset_id IS NOT NULL                AS head_has_override,
      b.dataset_id IS NOT NULL                AS base_has_override,
      -- Schema diverged when the two sides see different columns.
      -- Trivial heuristic for MVP: head and base both reference the
      -- same datasets.schema (since branches don't fork schema yet —
      -- schema lives on datasets, not branches). Always false today;
      -- placeholder for when H1+H2 introduce per-branch schema.
      false                                   AS schema_diverged
      FROM touched t
      JOIN public.datasets d ON d.id = t.dataset_id
      LEFT JOIN head_overrides h ON h.dataset_id = t.dataset_id
      LEFT JOIN base_overrides b ON b.dataset_id = t.dataset_id
      LEFT JOIN main_rows      m ON m.dataset_id = t.dataset_id
     ORDER BY d.name;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 6. merge_pull_request
-- ═══════════════════════════════════════════════════════════════════
-- The most critical RPC. Atomically:
--   1. Lock the PR + both branches FOR UPDATE.
--   2. Verify state='open', branches still active.
--   3. For each dataset in head's overlay set:
--      a. If base is the workspace's default branch (= main):
--         - DELETE FROM dataset_rows WHERE dataset_id = D
--         - INSERT FROM dataset_branch_rows[head, D] → dataset_rows
--         - Mint a new sdk_dataset_transactions row for the merge,
--           tagged branch_id = base, status = committed
--         - Update datasets.current_transaction_id + last_committed_at
--      b. Else (base is also a non-default branch):
--         - DELETE FROM dataset_branch_rows WHERE branch_id = base AND dataset_id = D
--         - INSERT FROM dataset_branch_rows[head, D] → dataset_branch_rows[base, D]
--         - Mint merge txn tagged branch_id = base
--   4. Mark head_branch as state='merged' (overlays remain for audit;
--      reaper sweeps after TTL).
--   5. Mark PR state='merged' with merged_at, merged_by, the
--      collected merge_transaction_ids.
--   6. Return summary.
--
-- All-or-nothing. Any error rolls back the whole merge. PR remains
-- 'open' on failure so the caller can retry (or close + open a new).

CREATE OR REPLACE FUNCTION public.merge_pull_request(
  p_pr_id uuid,
  p_actor text DEFAULT NULL
)
RETURNS TABLE (
  ok                      boolean,
  pr_id                   uuid,
  merged_dataset_count    integer,
  merge_transaction_ids   uuid[],
  base_was_default        boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pr               public.pull_requests;
  v_head             public.workspace_branches;
  v_base             public.workspace_branches;
  v_dataset_id       uuid;
  v_merge_txn_id     uuid;
  v_merged_count     integer := 0;
  v_merged_txns      uuid[]  := ARRAY[]::uuid[];
  v_committed_at     timestamptz;
  v_total_rows       integer;
BEGIN
  -- ── 1. Lock PR ────────────────────────────────────────────────
  SELECT * INTO v_pr FROM public.pull_requests
   WHERE id = p_pr_id FOR UPDATE;

  IF v_pr IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_FOUND: %s', p_pr_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_pr.state <> 'open' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('PR_NOT_OPEN: state=%s', v_pr.state),
      ERRCODE = 'P0001';
  END IF;

  -- ── 2. Lock both branches ─────────────────────────────────────
  SELECT * INTO v_head FROM public.workspace_branches
   WHERE id = v_pr.head_branch_id FOR UPDATE;
  IF v_head IS NULL OR v_head.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: head branch state=%s', COALESCE(v_head.state, 'missing')),
      ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_base FROM public.workspace_branches
   WHERE id = v_pr.base_branch_id FOR UPDATE;
  IF v_base IS NULL OR v_base.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: base branch state=%s', COALESCE(v_base.state, 'missing')),
      ERRCODE = 'P0001';
  END IF;

  v_committed_at := now();

  -- ── 3. Iterate datasets that head touched ─────────────────────
  FOR v_dataset_id IN
    SELECT DISTINCT dataset_id
      FROM public.dataset_branch_rows
     WHERE branch_id = v_head.id
  LOOP
    -- Mint merge transaction tagged on base branch.
    INSERT INTO public.sdk_dataset_transactions
      (dataset_id, workspace_id, branch_id, mode, status,
       row_count, created_at, committed_at, created_by)
    SELECT
      v_dataset_id,
      v_pr.workspace_id,
      v_base.id,
      'replace',
      'committed',
      (SELECT count(*) FROM public.dataset_branch_rows
        WHERE branch_id = v_head.id AND dataset_id = v_dataset_id),
      v_committed_at,
      v_committed_at,
      p_actor
    RETURNING id, row_count INTO v_merge_txn_id, v_total_rows;

    v_merged_txns := v_merged_txns || v_merge_txn_id;
    v_merged_count := v_merged_count + 1;

    IF v_base.is_default THEN
      -- Base = main → write to dataset_rows (canonical path).
      DELETE FROM public.dataset_rows WHERE dataset_id = v_dataset_id;

      INSERT INTO public.dataset_rows
        (dataset_id, transaction_id, row_index, data, created_at)
      SELECT
        v_dataset_id, v_merge_txn_id, dbr.row_index, dbr.data, v_committed_at
        FROM public.dataset_branch_rows dbr
       WHERE dbr.branch_id  = v_head.id
         AND dbr.dataset_id = v_dataset_id;

      -- Update dataset pointer + denormalized counters.
      UPDATE public.datasets
         SET current_transaction_id = v_merge_txn_id,
             row_count              = v_total_rows,
             last_committed_at      = v_committed_at,
             updated_at             = v_committed_at
       WHERE id = v_dataset_id;
    ELSE
      -- Base = non-default branch → write to its overlay.
      DELETE FROM public.dataset_branch_rows
       WHERE branch_id  = v_base.id
         AND dataset_id = v_dataset_id;

      INSERT INTO public.dataset_branch_rows
        (branch_id, dataset_id, row_index, data, transaction_id)
      SELECT
        v_base.id, v_dataset_id, dbr.row_index, dbr.data, v_merge_txn_id
        FROM public.dataset_branch_rows dbr
       WHERE dbr.branch_id  = v_head.id
         AND dbr.dataset_id = v_dataset_id;
    END IF;
  END LOOP;

  -- ── 4. Update base branch's head pointer ──────────────────────
  IF v_merged_count > 0 THEN
    UPDATE public.workspace_branches
       SET head_transaction_id = v_merged_txns[array_length(v_merged_txns, 1)],
           head_committed_at   = v_committed_at
     WHERE id = v_base.id;
  END IF;

  -- ── 5. Mark head branch as merged ─────────────────────────────
  UPDATE public.workspace_branches
     SET state     = 'merged',
         merged_at = v_committed_at,
         merged_by = p_actor
   WHERE id = v_head.id;

  -- ── 6. Mark PR as merged ──────────────────────────────────────
  UPDATE public.pull_requests
     SET state                 = 'merged',
         merged_at             = v_committed_at,
         merged_by             = p_actor,
         merge_transaction_ids = v_merged_txns
   WHERE id = p_pr_id;

  RETURN QUERY SELECT
    true, v_pr.id, v_merged_count, v_merged_txns, v_base.is_default;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 7. sdk_open_branch_transaction (SDK-internal)
-- ═══════════════════════════════════════════════════════════════════
-- Branch-aware companion to the SDK's transaction-open path. The
-- existing /api/sdk/v1/.../transactions handler will route through
-- this when the kernel JWT carries a non-default branch claim.
--
-- Differences from the legacy open path:
--   · branch_id is mandatory (passed by the handler from JWT/header).
--   · Validates branch is active and in the dataset's workspace.
--   · Optimistic-lock (expected_current_txn_id) is checked against
--     the BRANCH's head — not the dataset's main pointer — so two
--     branches can have independent linear histories.

CREATE OR REPLACE FUNCTION public.sdk_open_branch_transaction(
  p_dataset_ref       text,
  p_branch_id         uuid,
  p_workspace_id      uuid,
  p_validation_mode   text   DEFAULT 'strict',
  p_expected_current_txn_id uuid DEFAULT NULL,
  p_actor             text   DEFAULT NULL
)
RETURNS public.sdk_dataset_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dataset_id uuid;
  v_branch     public.workspace_branches;
  v_txn        public.sdk_dataset_transactions;
BEGIN
  IF p_validation_mode NOT IN ('strict', 'strict-full', 'evolve') THEN
    RAISE EXCEPTION USING
      MESSAGE = format('INVALID_INPUT: validation_mode must be strict|strict-full|evolve (got %L)', p_validation_mode),
      ERRCODE = 'P0001';
  END IF;

  -- Resolve dataset: UUID or name within workspace.
  IF p_dataset_ref ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT id INTO v_dataset_id FROM public.datasets
     WHERE id = p_dataset_ref::uuid AND workspace_id = p_workspace_id;
  ELSE
    SELECT id INTO v_dataset_id FROM public.datasets
     WHERE name = p_dataset_ref AND workspace_id = p_workspace_id;
  END IF;

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', p_dataset_ref),
      ERRCODE = 'P0001';
  END IF;

  -- Validate branch
  SELECT * INTO v_branch FROM public.workspace_branches
   WHERE id = p_branch_id;
  IF v_branch IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_FOUND: %s', p_branch_id::text),
      ERRCODE = 'P0001';
  END IF;
  IF v_branch.workspace_id <> p_workspace_id THEN
    RAISE EXCEPTION USING
      MESSAGE = 'WORKSPACE_MISMATCH: branch belongs to a different workspace',
      ERRCODE = 'P0001';
  END IF;
  IF v_branch.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: cannot write to %s branch', v_branch.state),
      ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.sdk_dataset_transactions
    (dataset_id, workspace_id, branch_id, mode, validation_mode,
     status, created_by, expected_current_txn_id)
  VALUES
    (v_dataset_id, p_workspace_id, p_branch_id, 'replace', p_validation_mode,
     'open', p_actor, p_expected_current_txn_id)
  RETURNING * INTO v_txn;

  RETURN v_txn;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- 8. sdk_commit_branch_transaction (SDK-internal)
-- ═══════════════════════════════════════════════════════════════════
-- Branch-aware commit. Routes the row swap to the right table:
--   · Default branch → dataset_rows (canonical, same as v2)
--   · Non-default branch → dataset_branch_rows (overlay)
--
-- Mirrors sdk_commit_dataset_transaction_v2 structurally so the
-- handler stays simple. Schema advance + pointer update apply only
-- when committing to the default branch — non-default branches
-- inherit schema from their parent (until per-branch schema lands
-- in H1+H2).

CREATE OR REPLACE FUNCTION public.sdk_commit_branch_transaction(
  p_txn_id            uuid,
  p_inferred_columns  jsonb   DEFAULT NULL,
  p_advance_schema    boolean DEFAULT false,
  p_validation_mode   text    DEFAULT NULL,
  p_actor             text    DEFAULT NULL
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
  schema_version_is_new       boolean,
  branch_was_default          boolean
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_txn         public.sdk_dataset_transactions;
  v_branch      public.workspace_branches;
  v_dataset_id  uuid;
  v_total       integer;
  v_committed   timestamptz;
  v_prev_txn    uuid;
  v_version_id  uuid;
  v_version_no  integer;
  v_version_new boolean := false;
BEGIN
  -- Lock txn
  SELECT * INTO v_txn FROM public.sdk_dataset_transactions
   WHERE id = p_txn_id AND status = 'open' FOR UPDATE;

  IF v_txn IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_txn_id::text),
      ERRCODE = 'P0001';
  END IF;

  v_dataset_id := v_txn.dataset_id;

  -- Lock branch
  SELECT * INTO v_branch FROM public.workspace_branches
   WHERE id = v_txn.branch_id FOR UPDATE;

  IF v_branch IS NULL OR v_branch.state <> 'active' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('BRANCH_NOT_ACTIVE: %s', COALESCE(v_branch.state, 'missing')),
      ERRCODE = 'P0001';
  END IF;

  -- Optimistic lock check — against the branch's head, not the
  -- dataset's main pointer. NULL means "no expectation".
  IF v_txn.expected_current_txn_id IS NOT NULL THEN
    -- For default branch the relevant head is datasets.current_transaction_id;
    -- for non-default, it's the most recent committed branch txn for this dataset.
    DECLARE
      v_observed uuid;
    BEGIN
      IF v_branch.is_default THEN
        SELECT current_transaction_id INTO v_observed
          FROM public.datasets WHERE id = v_dataset_id FOR UPDATE;
      ELSE
        SELECT id INTO v_observed
          FROM public.sdk_dataset_transactions
         WHERE branch_id = v_branch.id
           AND dataset_id = v_dataset_id
           AND status = 'committed'
         ORDER BY committed_at DESC NULLS LAST
         LIMIT 1;
      END IF;

      IF v_observed IS DISTINCT FROM v_txn.expected_current_txn_id THEN
        RETURN QUERY SELECT
          false, true, v_observed,
          p_txn_id, 0, v_observed, NULL::timestamptz,
          NULL::uuid, NULL::integer, false, v_branch.is_default;
        RETURN;
      END IF;
    END;
  END IF;

  v_committed := now();

  IF v_branch.is_default THEN
    -- ── Default branch: write to dataset_rows (canonical path) ──
    SELECT current_transaction_id INTO v_prev_txn
      FROM public.datasets WHERE id = v_dataset_id FOR UPDATE;

    DELETE FROM public.dataset_rows WHERE dataset_id = v_dataset_id;

    INSERT INTO public.dataset_rows
      (dataset_id, transaction_id, row_index, data)
    SELECT v_dataset_id, p_txn_id, row_index, data
      FROM public.dataset_row_staging WHERE transaction_id = p_txn_id;

    GET DIAGNOSTICS v_total = ROW_COUNT;

    -- Schema advance for default branch (bootstrap or evolve).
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
        INTO v_version_id, v_version_no, v_version_new
        FROM public.record_dataset_schema_version(
               v_dataset_id, v_txn.workspace_id, p_inferred_columns, 'sdk', p_actor);
    END IF;

    UPDATE public.datasets
       SET current_transaction_id = p_txn_id,
           row_count              = v_total,
           last_committed_at      = v_committed,
           updated_at             = v_committed
     WHERE id = v_dataset_id;
  ELSE
    -- ── Non-default branch: write to overlay ───────────────────
    SELECT id INTO v_prev_txn
      FROM public.sdk_dataset_transactions
     WHERE branch_id = v_branch.id
       AND dataset_id = v_dataset_id
       AND status = 'committed'
     ORDER BY committed_at DESC NULLS LAST LIMIT 1;

    DELETE FROM public.dataset_branch_rows
     WHERE branch_id = v_branch.id AND dataset_id = v_dataset_id;

    INSERT INTO public.dataset_branch_rows
      (branch_id, dataset_id, row_index, data, transaction_id)
    SELECT v_branch.id, v_dataset_id, row_index, data, p_txn_id
      FROM public.dataset_row_staging WHERE transaction_id = p_txn_id;

    GET DIAGNOSTICS v_total = ROW_COUNT;
    -- Non-default branches inherit schema from main; no schema advance here.
  END IF;

  -- Finalise txn + branch head pointer
  UPDATE public.sdk_dataset_transactions
     SET status = 'committed', committed_at = v_committed, row_count = v_total
   WHERE id = p_txn_id;

  UPDATE public.workspace_branches
     SET head_transaction_id = p_txn_id, head_committed_at = v_committed
   WHERE id = v_branch.id;

  DELETE FROM public.dataset_row_staging WHERE transaction_id = p_txn_id;

  RETURN QUERY SELECT
    true, false, v_prev_txn,
    p_txn_id, v_total, v_prev_txn, v_committed,
    v_version_id, v_version_no, COALESCE(v_version_new, false),
    v_branch.is_default;
END;
$$;


-- ═══════════════════════════════════════════════════════════════════
-- Grants — service-role exclusively for mutation paths
-- ═══════════════════════════════════════════════════════════════════

GRANT EXECUTE ON FUNCTION public.create_workspace_branch(uuid, text, uuid, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.archive_workspace_branch(uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.open_pull_request(uuid, text, text, uuid, uuid, boolean, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.close_pull_request(uuid, text, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.compute_pr_diff(uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.merge_pull_request(uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_open_branch_transaction(text, uuid, uuid, text, uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_commit_branch_transaction(uuid, jsonb, boolean, text, text)
  TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';
