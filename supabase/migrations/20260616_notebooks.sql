-- ═══════════════════════════════════════════════════════════════════
-- 20260616_notebooks.sql
--
-- Jupyter notebooks as first-class workspace artifacts.
--
-- Each row represents one .ipynb living in the JupyterHub filesystem
-- (mounted at /workspace/<workspace_id>/) — the JupyterTab home is a
-- grid over this table; clicking an item opens that notebook in the
-- embedded JupyterLab iframe at /user/<workspace>/lab/tree/<path>.
--
-- Mirrors the workspace-artifact paradigm of the model registry:
--   - workspace_id NOT NULL FK → workspaces (RLS scope)
--   - created_by  text (Clerk user_id)
--   - created_at / updated_at with set_updated_at() trigger
--   - 4 RLS policies (select/insert/update/delete) gated on
--     workspace_id IN (SELECT user_workspace_ids())
--
-- Tables in this file:
--   notebooks — notebook artifact metadata
--
-- Prerequisites:
--   - 20260418_workspaces.sql (workspaces, user_workspace_ids,
--     set_updated_at)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:    DROP TABLE notebooks CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. notebooks — Jupyter notebook artifacts
-- ──────────────────────────────────────────────────────────────────
-- One row per .ipynb. `path` is the location inside the user-server
-- filesystem (relative to the user's home, e.g. "notebooks/<id>.ipynb")
-- and is what we feed to /lab/tree/<path> when opening the iframe.
--
-- `state` is soft-archive — we never DELETE notebooks; archived rows
-- drop out of the home grid but the underlying .ipynb is preserved
-- so audit and FS reconciliation stay consistent.
--
-- `cell_count`, `size_bytes` and `fingerprint` are denormalized FS
-- facts kept fresh by the reconciliation worker (Phase 2). The home
-- view reads them straight from this table to avoid pulling .ipynb
-- bodies for a list render.
--
CREATE TABLE IF NOT EXISTS public.notebooks (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name              text        NOT NULL,
  description       text,

  -- Filesystem coordinates (Jupyter Server Contents API)
  path              text        NOT NULL,                       -- e.g. notebooks/<id>.ipynb
  kernel_spec       text        NOT NULL DEFAULT 'python3',     -- python3 / ir / julia (future)

  -- Lifecycle
  state             text        NOT NULL DEFAULT 'active'
                    CHECK (state IN ('active','archived')),
  last_opened_at    timestamptz,                                -- iframe open
  last_executed_at  timestamptz,                                -- distinct from open: cells ran

  -- FS facts (kept fresh by reconciliation)
  cell_count        integer     NOT NULL DEFAULT 0,
  size_bytes        bigint      NOT NULL DEFAULT 0,
  fingerprint       text,                                       -- sha256 of .ipynb contents

  -- Free-form metadata + tagging
  tags              jsonb       NOT NULL DEFAULT '[]'::jsonb,   -- ["analysis","q1","churn"]
  metadata          jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- cover image, color, pinned, ...

  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notebooks_workspace_name
  ON public.notebooks(workspace_id, name);

CREATE UNIQUE INDEX IF NOT EXISTS idx_notebooks_workspace_path
  ON public.notebooks(workspace_id, path);

CREATE INDEX IF NOT EXISTS idx_notebooks_workspace_recent
  ON public.notebooks(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notebooks_workspace_state
  ON public.notebooks(workspace_id, state);

DROP TRIGGER IF EXISTS notebooks_set_updated_at ON public.notebooks;
CREATE TRIGGER notebooks_set_updated_at
  BEFORE UPDATE ON public.notebooks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.notebooks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notebooks_select ON public.notebooks;
CREATE POLICY notebooks_select
  ON public.notebooks FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebooks_insert ON public.notebooks;
CREATE POLICY notebooks_insert
  ON public.notebooks FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebooks_update ON public.notebooks;
CREATE POLICY notebooks_update
  ON public.notebooks FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebooks_delete ON public.notebooks;
CREATE POLICY notebooks_delete
  ON public.notebooks FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: notebooks
-- Workspace scoping: workspaces → notebooks (direct FK).
-- Soft archive via state='archived' (no DELETE in normal flow).
-- FS facts (cell_count, size_bytes, fingerprint) reconciled by worker.
-- Idempotency: every statement uses IF [NOT] EXISTS — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
