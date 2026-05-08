-- 20260650_workspace_branches.sql
--
-- Branches & Pull Requests, Phase A.1 — workspace_branches table.
--
-- Branches are workspace-level entities. Every workspace has a `main`
-- branch (default + protected) auto-created here for existing
-- workspaces and via trigger for new ones. Other branches are
-- ephemeral working copies that diverge from main and either get
-- merged back via a pull request or archived.
--
-- Storage model (see 20260651): copy-on-write coarse-grained at the
-- dataset level. A branch's view of a dataset is its override (if
-- any commit on that branch touched the dataset) or main's state
-- (lazy inheritance). This migration is metadata-only — actual row
-- overrides live in dataset_branch_rows.
--
-- Lifecycle: active → merged | archived. Both terminal. Archived
-- branches keep their metadata for audit; their overlays are reaped
-- by 20260657's pg_cron job after a TTL.
--
-- Idempotent throughout.
-- Rollback:
--   DROP TRIGGER IF EXISTS workspace_branches_set_updated_at ON public.workspace_branches;
--   DROP TRIGGER IF EXISTS workspaces_seed_main_branch_trg ON public.workspaces;
--   DROP FUNCTION IF EXISTS public.workspaces_seed_main_branch();
--   DROP TABLE  IF EXISTS public.workspace_branches;

-- ──────────────────────────────────────────────────────────────────
-- 1. workspace_branches table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.workspace_branches (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Display name. Lowercase + dash + slash + dot allowed (git-ish).
  -- Auto-generated names from the UI follow `<email>/<ISO-timestamp>`
  -- — accommodate slashes here.
  name            text        NOT NULL
                  CHECK (char_length(name) BETWEEN 1 AND 200
                         AND name ~ '^[A-Za-z0-9._/-]+$'),

  description     text,

  -- Lineage: parent branch this one was forked from. NULL for `main`.
  -- Used by the diff RPC to compute "what diverged since fork".
  parent_branch_id uuid       REFERENCES public.workspace_branches(id) ON DELETE SET NULL,

  -- Lifecycle. Both 'merged' and 'archived' are terminal — a branch
  -- in either state is read-only and its overlays are eligible for
  -- reaper cleanup after 20260657's TTL.
  state           text        NOT NULL DEFAULT 'active'
                  CHECK (state IN ('active', 'merged', 'archived')),

  -- Workspace's default branch. Exactly one per workspace via
  -- partial unique index below. New notebooks land on this branch.
  is_default      boolean     NOT NULL DEFAULT false,

  -- Protected branches refuse direct deletion / direct write
  -- without a PR. main is protected by default; the merge RPC
  -- bypasses this gate atomically.
  is_protected    boolean     NOT NULL DEFAULT false,

  created_by      text,                                  -- clerk user id
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  -- Captured on terminal-state transitions. NULL otherwise.
  merged_at       timestamptz,
  merged_by       text,
  archived_at     timestamptz,
  archived_by     text,

  -- Branch's `head` reference: the most recent committed transaction
  -- on this branch across all datasets. Updated by the commit RPC
  -- (A.6). NULL for branches with no commits yet (the lazy-COW case).
  head_transaction_id uuid,
  head_committed_at   timestamptz,

  UNIQUE (workspace_id, name)
);

-- Exactly one default per workspace.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_workspace_default_branch
  ON public.workspace_branches(workspace_id)
  WHERE is_default = true;

CREATE INDEX IF NOT EXISTS idx_workspace_branches_workspace_state
  ON public.workspace_branches(workspace_id, state);

CREATE INDEX IF NOT EXISTS idx_workspace_branches_parent
  ON public.workspace_branches(parent_branch_id)
  WHERE parent_branch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_workspace_branches_active_age
  ON public.workspace_branches(created_at)
  WHERE state = 'active';

DROP TRIGGER IF EXISTS workspace_branches_set_updated_at ON public.workspace_branches;
CREATE TRIGGER workspace_branches_set_updated_at
  BEFORE UPDATE ON public.workspace_branches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace members read; writes via service-role + RPCs
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.workspace_branches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS workspace_branches_select ON public.workspace_branches;
CREATE POLICY workspace_branches_select
  ON public.workspace_branches FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- Direct INSERT/UPDATE/DELETE denied at the RLS layer; mutations
-- flow through the RPCs in 20260655 which validate workspace
-- membership + branch-protection invariants under FOR UPDATE locks.
DROP POLICY IF EXISTS workspace_branches_deny_writes ON public.workspace_branches;
CREATE POLICY workspace_branches_deny_writes
  ON public.workspace_branches FOR ALL
  TO authenticated
  USING (false)
  WITH CHECK (false);


-- ──────────────────────────────────────────────────────────────────
-- 3. Auto-create `main` for every existing workspace
-- ──────────────────────────────────────────────────────────────────

INSERT INTO public.workspace_branches
  (workspace_id, name, description, is_default, is_protected, created_by)
SELECT w.id,
       'main',
       'Default branch — production state of the workspace.',
       true,
       true,
       NULL
  FROM public.workspaces w
ON CONFLICT (workspace_id, name) DO NOTHING;


-- ──────────────────────────────────────────────────────────────────
-- 4. Trigger: new workspaces auto-seed their `main`
-- ──────────────────────────────────────────────────────────────────
-- A workspace without a default branch is a broken state — every
-- subsequent feature (notebook creation, dataset writes, kernel
-- spawn) assumes a default exists. The trigger guarantees the
-- invariant at workspace-insert time, before any other code can
-- observe a workspace without main.

CREATE OR REPLACE FUNCTION public.workspaces_seed_main_branch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.workspace_branches
    (workspace_id, name, description, is_default, is_protected, created_by)
  VALUES
    (NEW.id, 'main',
     'Default branch — production state of the workspace.',
     true, true, NULL)
  ON CONFLICT (workspace_id, name) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS workspaces_seed_main_branch_trg ON public.workspaces;
CREATE TRIGGER workspaces_seed_main_branch_trg
  AFTER INSERT ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION public.workspaces_seed_main_branch();


NOTIFY pgrst, 'reload schema';
