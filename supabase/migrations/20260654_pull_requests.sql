-- 20260654_pull_requests.sql
--
-- Branches & Pull Requests, Phase A.5 — pull_requests + comments
-- thread + per-workspace number sequence.
--
-- Three tables:
--
--   1. workspace_pr_counters — one row per workspace; the next PR
--      number to assign. Single-row UPSERT under FOR UPDATE makes
--      number allocation atomic. PRs are referenced as "PR #142"
--      in the UI (workspace-scoped, gap-free per workspace).
--
--   2. pull_requests — the request itself. State machine
--      open → merged | closed (terminal). head_branch_id and
--      base_branch_id reference workspace_branches; both must be
--      in the same workspace.
--
--   3. pull_request_comments — review/discussion thread. Optional
--      for MVP merge but the schema is here so the UI can render
--      the conversation pane day one.
--
-- The merge action itself lives in 20260655's merge_pull_request
-- RPC — this migration is metadata + structure only.
--
-- Idempotent throughout.
-- Rollback:
--   DROP TABLE IF EXISTS public.pull_request_comments;
--   DROP TABLE IF EXISTS public.pull_requests;
--   DROP TABLE IF EXISTS public.workspace_pr_counters;

-- ──────────────────────────────────────────────────────────────────
-- 1. workspace_pr_counters
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.workspace_pr_counters (
  workspace_id uuid    PRIMARY KEY REFERENCES public.workspaces(id) ON DELETE CASCADE,
  next_number  integer NOT NULL DEFAULT 1
                  CHECK (next_number >= 1)
);

ALTER TABLE public.workspace_pr_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_pr_counters_deny ON public.workspace_pr_counters;
CREATE POLICY workspace_pr_counters_deny
  ON public.workspace_pr_counters
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- 2. pull_requests
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.pull_requests (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Per-workspace sequential number for "PR #142" UX. Allocated
  -- atomically by 20260655's open_pull_request RPC under FOR UPDATE
  -- on workspace_pr_counters.
  number          integer     NOT NULL CHECK (number >= 1),

  title           text        NOT NULL CHECK (char_length(title) BETWEEN 1 AND 280),
  description     text,

  head_branch_id  uuid        NOT NULL REFERENCES public.workspace_branches(id),
  base_branch_id  uuid        NOT NULL REFERENCES public.workspace_branches(id),

  state           text        NOT NULL DEFAULT 'open'
                  CHECK (state IN ('open', 'merged', 'closed')),

  -- When true, a future auto-merge worker (post-MVP) commits the
  -- PR as soon as required checks pass. MVP keeps merges manual.
  auto_merge      boolean     NOT NULL DEFAULT false,

  -- Snapshot timestamp captured at open() — the diff is computed
  -- against everything that landed on head since this point.
  -- (Not strictly necessary today since head's lineage suffices,
  --  but keeping it lets us reason about "stale PRs" without
  --  walking the txn log.)
  head_snapshot_at timestamptz NOT NULL DEFAULT now(),

  -- Terminal-state metadata
  merged_at       timestamptz,
  merged_by       text,
  merge_transaction_ids uuid[],          -- the txns the merge wrote into base
  closed_at       timestamptz,
  closed_by       text,
  closed_reason   text,

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, number),
  CHECK  (head_branch_id <> base_branch_id),
  -- Terminal-state coherence: if state is non-open, the right
  -- timestamps must be set.
  CHECK  ((state = 'merged'  AND merged_at  IS NOT NULL)
       OR (state = 'closed'  AND closed_at  IS NOT NULL)
       OR  state = 'open')
);

CREATE INDEX IF NOT EXISTS idx_pull_requests_workspace_state
  ON public.pull_requests(workspace_id, state, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pull_requests_head_branch
  ON public.pull_requests(head_branch_id);

CREATE INDEX IF NOT EXISTS idx_pull_requests_base_branch
  ON public.pull_requests(base_branch_id);

-- Open-PR scan — typical UI default (the "Open" tab). Partial
-- index keeps it tiny since most PRs end up terminal.
CREATE INDEX IF NOT EXISTS idx_pull_requests_open_per_workspace
  ON public.pull_requests(workspace_id, created_at DESC)
  WHERE state = 'open';

DROP TRIGGER IF EXISTS pull_requests_set_updated_at ON public.pull_requests;
CREATE TRIGGER pull_requests_set_updated_at
  BEFORE UPDATE ON public.pull_requests
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.pull_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pull_requests_select ON public.pull_requests;
CREATE POLICY pull_requests_select
  ON public.pull_requests FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pull_requests_deny_writes ON public.pull_requests;
CREATE POLICY pull_requests_deny_writes
  ON public.pull_requests FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);


-- ──────────────────────────────────────────────────────────────────
-- 3. pull_request_comments — review thread
-- ──────────────────────────────────────────────────────────────────
-- Single ordered list per PR; threading is post-MVP. Authors are
-- captured as text (clerk user_id) for parity with the rest of the
-- audit trail.

CREATE TABLE IF NOT EXISTS public.pull_request_comments (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pull_request_id uuid        NOT NULL REFERENCES public.pull_requests(id) ON DELETE CASCADE,
  workspace_id    uuid        NOT NULL,                        -- denormalized for RLS efficiency
  body            text        NOT NULL CHECK (char_length(body) BETWEEN 1 AND 8000),
  author          text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pull_request_comments_pr_created
  ON public.pull_request_comments(pull_request_id, created_at);

ALTER TABLE public.pull_request_comments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pull_request_comments_select ON public.pull_request_comments;
CREATE POLICY pull_request_comments_select
  ON public.pull_request_comments FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pull_request_comments_deny_writes ON public.pull_request_comments;
CREATE POLICY pull_request_comments_deny_writes
  ON public.pull_request_comments FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);


-- ──────────────────────────────────────────────────────────────────
-- 4. Seed counters for existing workspaces
-- ──────────────────────────────────────────────────────────────────

INSERT INTO public.workspace_pr_counters (workspace_id, next_number)
SELECT id, 1 FROM public.workspaces
ON CONFLICT (workspace_id) DO NOTHING;


-- ──────────────────────────────────────────────────────────────────
-- 5. Trigger: new workspace → seed counter
-- ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.workspaces_seed_pr_counter()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.workspace_pr_counters (workspace_id, next_number)
  VALUES (NEW.id, 1)
  ON CONFLICT (workspace_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS workspaces_seed_pr_counter_trg ON public.workspaces;
CREATE TRIGGER workspaces_seed_pr_counter_trg
  AFTER INSERT ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.workspaces_seed_pr_counter();


NOTIFY pgrst, 'reload schema';
