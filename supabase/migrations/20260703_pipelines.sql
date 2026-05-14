-- ═══════════════════════════════════════════════════════════════════
-- 20260703_pipelines.sql
--
-- Pipelines as first-class workspace artifacts.
--
-- Mirrors the dataset / notebook / graph paradigm:
--   workspace_id → workspaces           (RLS scope)
--   project_id   → user_projects        (owning project)
--   file_id      → project_files (1:1, UNIQUE — Files-tab citizenship)
--
-- Tables in this file:
--   pipelines — pipeline artifact metadata + DAG spec
--
-- Side-effects:
--   • project_files.type CHECK constraint extended with the literal
--     'pipeline' so a row in project_files can carry that type.
--
-- Prerequisites:
--   - 20260418_workspaces.sql       (workspaces, user_workspace_ids, set_updated_at)
--   - 20260427_workspaces_user_projects_direct.sql (user_projects.workspace_id)
--   - 20260505_project_files_action_type.sql       (current type CHECK shape)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.pipelines CASCADE;
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (and re-apply 20260505_project_files_action_type.sql to restore the prior literal set)
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. project_files.type — extend CHECK to accept 'pipeline'
-- ──────────────────────────────────────────────────────────────────
-- Full literal list rewritten so this migration carries the complete
-- set; it supersedes 20260505_project_files_action_type.sql for the
-- type CHECK shape.
ALTER TABLE public.project_files
  DROP CONSTRAINT IF EXISTS project_files_type_check;

ALTER TABLE public.project_files
  ADD CONSTRAINT project_files_type_check CHECK (
    type = ANY (ARRAY[
      'folder'::text,
      'file'::text,
      'dataset'::text,
      'page'::text,
      'link'::text,
      'notebook'::text,
      'object_type'::text,
      'object'::text,
      'graph'::text,
      'lineage'::text,
      'training_run'::text,
      'trained_model'::text,
      'workflow'::text,
      'dashboard'::text,
      'link_type'::text,
      'action_type'::text,
      'knowledge'::text,
      'source'::text,
      'sync'::text,
      'pipeline'::text
    ])
  );


-- ──────────────────────────────────────────────────────────────────
-- 2. pipelines — pipeline artifacts
-- ──────────────────────────────────────────────────────────────────
-- One row per pipeline. `kind` is batch vs streaming, `compute` is the
-- chosen runtime backend (Spark / DataFusion / external). `spec` is
-- the DAG / transforms blob — opaque to the DB; the front-end and the
-- pipeline executor own the shape.
--
-- `state` is soft-archive: archived rows drop out of the home grid
-- but the row + its file_id are preserved so audits stay consistent.
--
-- (workspace_id, name) is UNIQUE per workspace; mirrors notebooks /
-- datasets so the Files tab can rely on a stable (path, name) key.
CREATE TABLE IF NOT EXISTS public.pipelines (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id)    ON DELETE CASCADE,
  project_id    uuid        NOT NULL REFERENCES public.user_projects(id) ON DELETE CASCADE,
  file_id       uuid        NOT NULL UNIQUE REFERENCES public.project_files(id) ON DELETE CASCADE,

  name          text        NOT NULL,
  description   text,

  kind          text        NOT NULL
                CHECK (kind IN ('batch','streaming')),
  compute       text        NOT NULL
                CHECK (compute IN ('standard','faster','external')),

  state         text        NOT NULL DEFAULT 'active'
                CHECK (state IN ('active','archived')),

  spec          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pipelines_workspace_name
  ON public.pipelines(workspace_id, name);

CREATE INDEX IF NOT EXISTS idx_pipelines_workspace_recent
  ON public.pipelines(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pipelines_workspace_state
  ON public.pipelines(workspace_id, state);

CREATE INDEX IF NOT EXISTS idx_pipelines_project
  ON public.pipelines(project_id);

CREATE INDEX IF NOT EXISTS idx_pipelines_file
  ON public.pipelines(file_id);

DROP TRIGGER IF EXISTS pipelines_set_updated_at ON public.pipelines;
CREATE TRIGGER pipelines_set_updated_at
  BEFORE UPDATE ON public.pipelines
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.pipelines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pipelines_select ON public.pipelines;
CREATE POLICY pipelines_select
  ON public.pipelines FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pipelines_insert ON public.pipelines;
CREATE POLICY pipelines_insert
  ON public.pipelines FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pipelines_update ON public.pipelines;
CREATE POLICY pipelines_update
  ON public.pipelines FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS pipelines_delete ON public.pipelines;
CREATE POLICY pipelines_delete
  ON public.pipelines FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: pipelines
-- 1 constraint rewritten: project_files_type_check (added 'pipeline')
-- Workspace scoping: workspaces → pipelines (direct FK) + RLS gate
--   on user_workspace_ids() (4 policies: select/insert/update/delete).
-- 1:1 satellite of project_files via file_id UNIQUE (Files-tab
--   citizenship — same shape as datasets / notebooks).
-- Soft archive via state='archived'.
-- Idempotency: every statement uses IF [NOT] EXISTS / DROP IF EXISTS.
-- ═══════════════════════════════════════════════════════════════════
