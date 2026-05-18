-- ═══════════════════════════════════════════════════════════════════
-- 20260710_notebook_cell_snapshots.sql
--
-- Phase 4.0 — Cell-level diff foundation.
--
-- Up to and including M4, branches diff at the DATASET level only.
-- The notebook .ipynb file is shared across branches: when the user
-- checks out a branch, the kernel respawns with a new branch claim,
-- but the source file content is identical regardless of branch.
-- The Pull Request "diff" was therefore "what data changed", not
-- "what code changed" — accurate but underwhelming versus the
-- "Notebook branches" naming.
--
-- This migration adds the storage layer for cell-level snapshots so
-- the platform can answer the question users actually ask:
--   "What changed in the notebook itself between these two branches?"
--
-- Approach: append-only snapshots, one row per (notebook, branch,
-- moment-in-time). The diff RPC then compares the LATEST snapshot
-- per branch. Snapshots are captured:
--
--   • Automatically when a PR is opened (head + base both captured).
--   • On demand via the snapshot endpoint (manual save button).
--   • Future (Phase 4.1): on every JupyterHub save via a webhook.
--
-- Storage strategy: full cells jsonb per snapshot, not content-
-- addressed. Reasonable for the row count we expect at MVP (a few
-- snapshots per branch per notebook). When storage cost grows past
-- the reasonable threshold, a follow-up migration introduces a
-- content-addressed `cell_blobs` table and snapshots reference rows
-- by hash. The current jsonb shape is forward-compatible with that
-- refactor — snapshots stay queryable, the storage layer migrates
-- underneath.
--
-- Prerequisites:
--   - 20260616_notebooks.sql        (notebooks table)
--   - 20260650_workspace_branches.sql (workspace_branches)
--   - 20260653_notebooks_current_branch.sql (notebook→branch binding)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.notebook_cell_snapshots CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. notebook_cell_snapshots
-- ──────────────────────────────────────────────────────────────────
-- Append-only log of .ipynb cell state at moments tied to branches.
-- One row = "this is what the notebook looked like on this branch at
-- this captured_at". Two rows on the same (notebook, branch) are
-- two snapshots in time; the LATEST one wins for diff purposes.
--
-- We intentionally store the full cells jsonb so:
--   • The diff RPC is a single-row lookup per branch (no JOINs).
--   • Restore-from-snapshot becomes trivial later (just rewrite the
--     .ipynb from cells).
--
-- nbformat / nbformat_minor are captured for diff fidelity — a
-- snapshot taken under nbformat 4.5 (cells have stable ids) can be
-- diffed cell-by-cell; older formats fall back to position-based
-- diff. The TypeScript service decides per snapshot.

CREATE TABLE IF NOT EXISTS public.notebook_cell_snapshots (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  notebook_id  uuid        NOT NULL
               REFERENCES public.notebooks(id) ON DELETE CASCADE,
  branch_id    uuid        NOT NULL
               REFERENCES public.workspace_branches(id) ON DELETE CASCADE,

  -- nbformat top-level fields. Defaults match JupyterLab's current
  -- output if the .ipynb didn't surface them.
  nbformat        int     NOT NULL DEFAULT 4,
  nbformat_minor  int     NOT NULL DEFAULT 5,

  -- The cells array, captured verbatim from the .ipynb.
  -- Validating shape at the DB layer would tie us to a specific
  -- nbformat version; we let the application validate before insert.
  cells           jsonb   NOT NULL,

  -- Top-level notebook metadata (kernelspec, language_info, etc).
  -- Kept so restore-from-snapshot is lossless.
  notebook_metadata jsonb,

  -- Audit
  captured_at  timestamptz NOT NULL DEFAULT now(),
  captured_by  text,                                 -- Clerk user_id
  trigger      text        NOT NULL DEFAULT 'manual'
               CHECK (trigger IN ('manual', 'pr_open', 'checkout',
                                  'save_hook', 'merge')),

  -- Denormalised stats — power the snapshot-list UI without
  -- decoding the cells jsonb every render.
  cell_count          int NOT NULL,
  total_source_chars  int NOT NULL DEFAULT 0
);


-- ──────────────────────────────────────────────────────────────────
-- 2. Indexes
-- ──────────────────────────────────────────────────────────────────

-- "Latest snapshot for this (notebook, branch)" — the hot path for
-- the cell-diff endpoint. Two queries (one per branch) hit this.
CREATE INDEX IF NOT EXISTS idx_ncs_notebook_branch_recent
  ON public.notebook_cell_snapshots(notebook_id, branch_id, captured_at DESC);

-- "All snapshots on branch X" — powers the branch detail view's
-- "history" tab (post-MVP).
CREATE INDEX IF NOT EXISTS idx_ncs_branch_recent
  ON public.notebook_cell_snapshots(branch_id, captured_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- 3. Row Level Security
-- ──────────────────────────────────────────────────────────────────
-- Workspace-scoped via the notebook FK. A user can read/write
-- snapshots for any notebook in their workspace.

ALTER TABLE public.notebook_cell_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ncs_select ON public.notebook_cell_snapshots;
CREATE POLICY ncs_select
  ON public.notebook_cell_snapshots FOR SELECT
  USING (
    notebook_id IN (
      SELECT id FROM public.notebooks
       WHERE workspace_id IN (SELECT user_workspace_ids())
    )
  );

DROP POLICY IF EXISTS ncs_insert ON public.notebook_cell_snapshots;
CREATE POLICY ncs_insert
  ON public.notebook_cell_snapshots FOR INSERT
  WITH CHECK (
    notebook_id IN (
      SELECT id FROM public.notebooks
       WHERE workspace_id IN (SELECT user_workspace_ids())
    )
  );

-- No UPDATE / DELETE policies: append-only audit log. The reaper
-- sweeps old snapshots via service_role (post-MVP); the user
-- doesn't get to revise history.


-- ──────────────────────────────────────────────────────────────────
-- 4. latest_notebook_cell_snapshot — convenience RPC
-- ──────────────────────────────────────────────────────────────────
-- Returns the most recent snapshot for a (notebook, branch) pair,
-- or NULL if none exists yet. Used by the cell-diff endpoint to
-- pull head + base in two cheap calls.
--
-- STABLE: same input → same output within a transaction.
-- SECURITY DEFINER: bypasses RLS so the diff endpoint can resolve
-- snapshots regardless of which workspace the caller is in. The
-- endpoint applies its own tenancy gate before invoking.

CREATE OR REPLACE FUNCTION public.latest_notebook_cell_snapshot(
  p_notebook_id uuid,
  p_branch_id   uuid
)
RETURNS public.notebook_cell_snapshots
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT *
  FROM   public.notebook_cell_snapshots
  WHERE  notebook_id = p_notebook_id
    AND  branch_id   = p_branch_id
  ORDER BY captured_at DESC
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.latest_notebook_cell_snapshot(uuid, uuid)
  TO authenticated, service_role;


-- ──────────────────────────────────────────────────────────────────
-- 5. PostgREST schema cache nudge
-- ──────────────────────────────────────────────────────────────────
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + Table notebook_cell_snapshots — append-only cell snapshots
--   keyed by (notebook, branch, captured_at).
-- + 2 indexes — (notebook, branch, time) hot path + (branch, time)
--   for the post-MVP history view.
-- + RLS — workspace-scoped via the notebook FK.
-- + latest_notebook_cell_snapshot(notebook_id, branch_id) RPC for
--   the diff endpoint's hot path.
-- Idempotent: CREATE … IF NOT EXISTS everywhere.
-- Rollback: DROP TABLE notebook_cell_snapshots CASCADE.
-- ═══════════════════════════════════════════════════════════════════
