-- ═══════════════════════════════════════════════════════════════════
-- 20261213_table_export_artifact.sql
--
-- Make `table_export` a first-class project_files artifact type.
--
-- A table export pushes a platform dataset OUT to an external destination
-- (a table in a connected database source) following one of the six
-- Foundry export modes. It lives in projects/folders like any other
-- artifact — the `cloud-upload` glyph in source-grey (#8b949e), the same
-- grey family as the `source` artifact it writes to — so the
-- project_files.type CHECK must accept the new kind, and a 1:1 satellite
-- table (`table_exports`) holds the full export configuration.
--
-- Mirrors the dataset / pipeline / source paradigm:
--   workspace_id → workspaces           (RLS scope)
--   project_id   → user_projects        (owning project)
--   file_id      → project_files (1:1, UNIQUE — Files-tab citizenship)
--
-- Supersedes the type CHECK shape from
-- 20261212_unstructured_dataset_artifact.sql by dropping and re-adding it
-- with the full literal set + 'table_export'.
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.table_exports CASCADE;
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (re-apply 20261212_unstructured_dataset_artifact.sql to drop 'table_export')
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. project_files.type — extend CHECK to accept 'table_export'
-- ──────────────────────────────────────────────────────────────────
-- Full literal list rewritten so this migration carries the complete set;
-- it supersedes 20261212_unstructured_dataset_artifact.sql for the shape.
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
      'shared_property'::text,
      'knowledge'::text,
      'source'::text,
      'sync'::text,
      'pipeline'::text,
      'transform_path'::text,
      'map'::text,
      'media_set'::text,
      'unstructured_dataset'::text,
      'table_export'::text
    ])
  );


-- ──────────────────────────────────────────────────────────────────
-- 2. table_exports — table-export artifacts (1:1 satellite)
-- ──────────────────────────────────────────────────────────────────
-- One row per export. Holds the full export configuration so the
-- artifact survives independently of the in-memory create flow:
--   • the destination (service + credential + schema/table)
--   • the exported platform dataset (file_id + denormalised name)
--   • the export mode (the six Foundry modes, decomposed downstream)
--   • the column mapping (dataset column → destination column)
--   • batching settings
--   • a `config` JSONB catch-all for forward-compat (read/truncation
--     flags, transport, schedules, export kind, …)
--
-- `state` is soft-archive: archived rows drop out of browse but the row
-- + its file_id are preserved so lineage/audits stay consistent.
CREATE TABLE IF NOT EXISTS public.table_exports (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id)    ON DELETE CASCADE,
  project_id      uuid        NOT NULL REFERENCES public.user_projects(id) ON DELETE CASCADE,
  file_id         uuid        NOT NULL UNIQUE REFERENCES public.project_files(id) ON DELETE CASCADE,

  name            text        NOT NULL,
  description     text,

  export_rid      text,                                    -- ri.magritte..export.<uuid>

  -- Destination system (the connected source being written to)
  service         text,                                    -- 'postgresql', 'mysql', …
  credential_id   text,                                    -- source credential id

  -- Exported platform dataset (the data being pushed out)
  dataset_file_id uuid        REFERENCES public.project_files(id) ON DELETE SET NULL,
  dataset_name    text,

  -- Destination location within the external system
  destination_schema text,
  destination_table  text,

  -- Export semantics — the six Foundry modes
  export_mode     text        NOT NULL DEFAULT 'mirror'
                  CHECK (export_mode IN (
                    'mirror',
                    'full_no_truncate',
                    'full_truncate',
                    'incremental',
                    'incremental_truncate',
                    'incremental_fail_if_not_append'
                  )),

  -- Column mapping: [{ "dataset": "<col>", "dest": "<col>" }, …]
  column_mappings jsonb       NOT NULL DEFAULT '[]'::jsonb,

  -- Batching
  batching_enabled boolean    NOT NULL DEFAULT false,
  batch_size       integer,

  -- Forward-compat catch-all (kind, transport, read/truncation, schedules…)
  config          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  state           text        NOT NULL DEFAULT 'active'
                  CHECK (state IN ('active','archived')),

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_table_exports_workspace_recent
  ON public.table_exports(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_table_exports_workspace_state
  ON public.table_exports(workspace_id, state);

CREATE INDEX IF NOT EXISTS idx_table_exports_project
  ON public.table_exports(project_id);

CREATE INDEX IF NOT EXISTS idx_table_exports_file
  ON public.table_exports(file_id);

CREATE INDEX IF NOT EXISTS idx_table_exports_credential
  ON public.table_exports(credential_id);

DROP TRIGGER IF EXISTS table_exports_set_updated_at ON public.table_exports;
CREATE TRIGGER table_exports_set_updated_at
  BEFORE UPDATE ON public.table_exports
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 3. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.table_exports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS table_exports_select ON public.table_exports;
CREATE POLICY table_exports_select
  ON public.table_exports FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS table_exports_insert ON public.table_exports;
CREATE POLICY table_exports_insert
  ON public.table_exports FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS table_exports_update ON public.table_exports;
CREATE POLICY table_exports_update
  ON public.table_exports FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS table_exports_delete ON public.table_exports;
CREATE POLICY table_exports_delete
  ON public.table_exports FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: table_exports (1:1 satellite of project_files)
-- 1 constraint rewritten: project_files_type_check (added 'table_export')
-- Workspace scoping: workspaces → table_exports (direct FK) + RLS gate
--   on user_workspace_ids() (4 policies: select/insert/update/delete).
-- Soft archive via state='archived'.
-- Idempotency: every statement uses IF [NOT] EXISTS / DROP IF EXISTS.
-- ═══════════════════════════════════════════════════════════════════
