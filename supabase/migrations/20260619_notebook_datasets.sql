-- ═══════════════════════════════════════════════════════════════════
-- 20260619_notebook_datasets.sql
--
-- Datasets pulled into a notebook surface as artifacts in the
-- notebook's side-panel (DatasetsPanel). Each row binds a notebook
-- to a dataset the user explicitly pulled from the workspace via
-- FileBrowserModal. The list lives in the DB — not in the
-- JupyterHub filesystem — so the side-panel renders identically
-- whether the named server is running, paused, or never spawned.
--
-- Mirrors the workspace-artifact RLS shape:
--   - workspace_id NOT NULL FK → workspaces (RLS scope)
--   - notebook_id  NOT NULL FK → notebooks   (CASCADE on delete)
--   - dataset_id   NOT NULL FK → datasets    (CASCADE on delete)
--   - 4 RLS policies gated on user_workspace_ids()
--
-- Industry-standard duplicate handling (Hex / Deepnote / Foundry):
-- a dataset can only be pulled once into a given notebook. The
-- UNIQUE(notebook_id, dataset_id) constraint enforces it at the DB
-- level; the API turns a duplicate pull into an idempotent
-- "return existing row" response.
--
-- Tables in this file:
--   notebook_datasets — pulled-dataset bindings per notebook
--
-- Prerequisites:
--   - 20260418_workspaces.sql (workspaces, user_workspace_ids,
--     set_updated_at)
--   - 20260616_notebooks.sql (notebooks)
--   - public.datasets (pre-existing)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:    DROP TABLE notebook_datasets CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. notebook_datasets — datasets pulled into a notebook
-- ──────────────────────────────────────────────────────────────────
-- `source_name` is denormalized at insert time so the side-panel has
-- something to render if the dataset is renamed or soft-deleted
-- between refreshes. The DatasetsPanel renders directly off this
-- column without joining `datasets`.
--
-- `state` tracks the pull pipeline (wired in a later phase):
--   pending — row inserted, transfer to FS not started
--   ready   — dataset materialized in /workspace/<ws>/<id>/
--   error   — transfer failed; UI surfaces an error chip
--
CREATE TABLE IF NOT EXISTS public.notebook_datasets (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  notebook_id       uuid        NOT NULL REFERENCES public.notebooks(id)  ON DELETE CASCADE,
  dataset_id        uuid        NOT NULL REFERENCES public.datasets(id)   ON DELETE CASCADE,

  -- Denormalized for UI resilience (dataset rename / delete races)
  source_name       text        NOT NULL,

  -- Pull-pipeline lifecycle (wired in a later phase)
  state             text        NOT NULL DEFAULT 'pending'
                    CHECK (state IN ('pending','ready','error')),
  error             text,

  metadata          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_by        text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Idempotent-pull contract: a dataset is pulled at most once per
-- notebook. The API maps duplicate inserts to "return the existing
-- row" instead of surfacing a 409.
CREATE UNIQUE INDEX IF NOT EXISTS idx_notebook_datasets_pair
  ON public.notebook_datasets(notebook_id, dataset_id);

CREATE INDEX IF NOT EXISTS idx_notebook_datasets_notebook
  ON public.notebook_datasets(notebook_id);

CREATE INDEX IF NOT EXISTS idx_notebook_datasets_dataset
  ON public.notebook_datasets(dataset_id);

CREATE INDEX IF NOT EXISTS idx_notebook_datasets_workspace
  ON public.notebook_datasets(workspace_id);

DROP TRIGGER IF EXISTS notebook_datasets_set_updated_at ON public.notebook_datasets;
CREATE TRIGGER notebook_datasets_set_updated_at
  BEFORE UPDATE ON public.notebook_datasets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.notebook_datasets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notebook_datasets_select ON public.notebook_datasets;
CREATE POLICY notebook_datasets_select
  ON public.notebook_datasets FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebook_datasets_insert ON public.notebook_datasets;
CREATE POLICY notebook_datasets_insert
  ON public.notebook_datasets FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebook_datasets_update ON public.notebook_datasets;
CREATE POLICY notebook_datasets_update
  ON public.notebook_datasets FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS notebook_datasets_delete ON public.notebook_datasets;
CREATE POLICY notebook_datasets_delete
  ON public.notebook_datasets FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: notebook_datasets
-- Workspace-scoped (RLS), notebook-scoped (FK), dataset-bound (FK).
-- Idempotent pull via UNIQUE(notebook_id, dataset_id).
-- Soft state machine for the pull pipeline (Phase 4+).
-- Idempotency: every statement uses IF [NOT] EXISTS — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
