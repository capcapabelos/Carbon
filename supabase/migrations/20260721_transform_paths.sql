-- ═══════════════════════════════════════════════════════════════════
-- 20260721_transform_paths.sql
--
-- New artifact type: `transform_path` — the canvas-level "operation"
-- node produced when the user hits Apply on a Pipeline Transform
-- widget editor. It wraps an immutable (in update-in-place sense) set
-- of widget params, references its source dataset and the output
-- dataset materialised by the run, and carries the run state +
-- column/row counts so the canvas node can render its current shape
-- without round-tripping the actual rows.
--
-- Mental model:
--   source dataset → [transform_path] → output dataset
--                     │   widget snapshot (jsonb, the X transforms
--                     │   applied as one Apply unit)
--                     │   status, column_count, row_count, error_message
--                     └── 1:1 to a project_files row (Files-tab citizenship)
--
-- Re-Apply semantics: update-in-place. The same transform_path id and
-- its output_dataset_id are reused — `runTransformStack` truncates +
-- re-inserts dataset_rows so downstream canvas connections never need
-- to update their references.
--
-- Tables in this file:
--   transform_paths — operation metadata + run state
--
-- Side-effects:
--   • project_files.type CHECK constraint extended with 'transform_path'.
--
-- Prerequisites:
--   - 20260418_workspaces.sql       (workspaces, user_workspace_ids,
--                                    set_updated_at)
--   - 20260427_workspaces_user_projects_direct.sql (user_projects.workspace_id)
--   - 20260505_project_files_action_type.sql       (current type CHECK shape)
--   - 20260703_pipelines.sql        (pipelines table — extends type CHECK
--                                    with 'pipeline'; this migration extends it
--                                    again with 'transform_path')
--   - the `datasets` table (for source/output FKs).
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.transform_paths CASCADE;
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (and re-apply the previous type CHECK migration to drop 'transform_path')
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. project_files.type — extend CHECK to accept 'transform_path'
-- ──────────────────────────────────────────────────────────────────
-- Full literal list rewritten so this migration carries the complete
-- set; supersedes 20260703_pipelines.sql for the type CHECK shape.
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
      'pipeline'::text,
      'transform_path'::text
    ])
  );


-- ──────────────────────────────────────────────────────────────────
-- 2. transform_paths — the operation artifact
-- ──────────────────────────────────────────────────────────────────
-- One row per Apply operation that lives on the canvas. The
-- (`pipeline_id`, `source_dataset_id`) pair is the most common access
-- pattern (find all transform_paths feeding from a given dataset
-- inside a pipeline) — indexed below. The `widget_snapshot` is opaque
-- to the DB; the front-end / sqlCompiler own the shape (mirrors how
-- `pipelines.spec` is opaque jsonb).
--
-- `output_dataset_id` is nullable: a transform_path may exist in
-- 'pending' state before its first successful Apply, or in 'error'
-- state after a failed run. RLS on `datasets` already controls who
-- can see the materialised rows; this column is just a pointer.
CREATE TABLE IF NOT EXISTS public.transform_paths (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Tenancy / lineage --------------------------------------------------
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id)    ON DELETE CASCADE,
  project_id    uuid        NOT NULL REFERENCES public.user_projects(id) ON DELETE CASCADE,
  -- 1:1 with the Files-tab citizenship row.
  file_id       uuid        NOT NULL UNIQUE REFERENCES public.project_files(id) ON DELETE CASCADE,
  -- The pipeline this transform_path lives inside. Each pipeline DAG
  -- can have multiple transform_paths (the (2)/(3)/(4) siblings in
  -- the canvas screenshot).
  pipeline_id   uuid        NOT NULL REFERENCES public.pipelines(id)     ON DELETE CASCADE,

  -- The input dataset that feeds the chain. Cascade so deleting a
  -- source dataset removes the dependent transform_paths (and through
  -- them, their output datasets via the SET NULL below + the standard
  -- workspace cascade).
  source_dataset_id uuid    NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  -- The dataset materialised by the most recent successful Apply.
  -- NULL while the transform_path is pending or in error. ON DELETE
  -- SET NULL so an admin can force-delete the output without
  -- destroying the operation metadata (status flips back to 'pending'
  -- the next time the user opens the editor).
  output_dataset_id uuid    REFERENCES public.datasets(id) ON DELETE SET NULL,

  -- Visible identifier on the canvas. Uniqueness is per-pipeline so
  -- "Transform path (2)" can coexist across different pipelines.
  name          text        NOT NULL,

  -- Run payload --------------------------------------------------------
  -- The exact widget stack that produced the output. Persisted so a
  -- re-render of the editor pre-populates with the last applied state,
  -- and so a re-Apply (update in place) can diff the snapshot.
  widget_snapshot jsonb     NOT NULL DEFAULT '[]'::jsonb,

  -- Run state ----------------------------------------------------------
  status        text        NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending','running','success','error')),
  -- Cached output schema for canvas rendering ("19 columns" chip).
  -- Same shape as datasets.schema.
  output_schema jsonb,
  column_count  integer,
  row_count     bigint,
  -- Surface area for the canvas error chip ("Schema error" in the
  -- screenshot). Carries the first ProblemReport.message of the
  -- failed Apply.
  error_message text,

  -- Timestamps ---------------------------------------------------------
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- Last successful Apply — null while in pending/error. Distinct
  -- from updated_at (which moves on widget_snapshot saves too).
  applied_at    timestamptz,
  applied_by    text
);

-- Per-pipeline name uniqueness. Auto-numbering ("Transform path (2)")
-- happens in the API layer; the constraint here just enforces the
-- post-condition.
CREATE UNIQUE INDEX IF NOT EXISTS idx_transform_paths_pipeline_name
  ON public.transform_paths(pipeline_id, name);


-- ──────────────────────────────────────────────────────────────────
-- 3. Indexes — common access patterns
-- ──────────────────────────────────────────────────────────────────

-- "List all transform_paths feeding from this dataset" — used when the
-- user opens the dataset's widget editor and we surface its existing
-- transform_paths to choose from / continue editing.
CREATE INDEX IF NOT EXISTS idx_transform_paths_source_dataset
  ON public.transform_paths(source_dataset_id);

-- "List all transform_paths inside this pipeline" — used when the
-- canvas hydrates its DAG.
CREATE INDEX IF NOT EXISTS idx_transform_paths_pipeline_recent
  ON public.transform_paths(pipeline_id, updated_at DESC);

-- "Which transform_path produced this dataset?" — reverse-lookup for
-- lineage (dataset → upstream operation).
CREATE INDEX IF NOT EXISTS idx_transform_paths_output_dataset
  ON public.transform_paths(output_dataset_id)
  WHERE output_dataset_id IS NOT NULL;

-- "Show me running / errored transform_paths" — for an admin health
-- panel or a user's own "what's broken" surface.
CREATE INDEX IF NOT EXISTS idx_transform_paths_workspace_status
  ON public.transform_paths(workspace_id, status, updated_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- 4. Trigger — keep updated_at in sync
-- ──────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS transform_paths_set_updated_at ON public.transform_paths;
CREATE TRIGGER transform_paths_set_updated_at
  BEFORE UPDATE ON public.transform_paths
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- 5. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.transform_paths ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS transform_paths_select ON public.transform_paths;
CREATE POLICY transform_paths_select
  ON public.transform_paths FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS transform_paths_insert ON public.transform_paths;
CREATE POLICY transform_paths_insert
  ON public.transform_paths FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS transform_paths_update ON public.transform_paths;
CREATE POLICY transform_paths_update
  ON public.transform_paths FOR UPDATE
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS transform_paths_delete ON public.transform_paths;
CREATE POLICY transform_paths_delete
  ON public.transform_paths FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: transform_paths
-- 1 constraint rewritten: project_files_type_check (added 'transform_path')
-- 5 indexes: pipeline_name UNIQUE, source_dataset, pipeline_recent,
--   output_dataset (partial), workspace_status
-- 1 trigger: set_updated_at on UPDATE
-- 4 RLS policies: select/insert/update/delete via user_workspace_ids()
-- Lineage: source_dataset → transform_path → output_dataset
--   • source_dataset_id NOT NULL, ON DELETE CASCADE
--   • output_dataset_id NULLABLE, ON DELETE SET NULL
--   • pipeline_id NOT NULL, ON DELETE CASCADE
-- 1:1 satellite of project_files via file_id UNIQUE — same paradigm
--   as datasets / pipelines / notebooks, so the Files tab can render
--   transform_paths as siblings of the pipeline file.
-- Idempotency: every statement uses IF [NOT] EXISTS / DROP IF EXISTS.
-- ═══════════════════════════════════════════════════════════════════
