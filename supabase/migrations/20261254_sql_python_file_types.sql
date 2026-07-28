-- ═══════════════════════════════════════════════════════════════════
-- 20261254_sql_python_file_types.sql
--
-- Make `sql` and `python` first-class project_files artifact types.
--
-- The Project & Files "New" menu now offers "SQL file" and "Python file"
-- so users can author the code files that matter in a data environment
-- (.sql / .py). They live in projects/folders like any other artifact —
-- their own type kind, rendered with the brand SVGs (/icons/sql.svg,
-- /icons/python.svg) by the FileTypeIcon SSOT resolver.
--
-- Unlike dataset/pipeline/source these have NO 1:1 satellite table — the
-- code lives in the file row itself (content store is a later phase); this
-- migration only widens the project_files.type CHECK.
--
-- Supersedes the type CHECK shape from 20261213_table_export_artifact.sql
-- by dropping and re-adding it with the full literal set + 'sql' + 'python'.
--
-- Idempotency: DROP IF EXISTS + ADD.
-- Rollback:
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (re-apply 20261213_table_export_artifact.sql to drop 'sql'/'python')
-- ═══════════════════════════════════════════════════════════════════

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
      'table_export'::text,
      'sql'::text,
      'python'::text
    ])
  );

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 constraint rewritten: project_files_type_check (+ 'sql', 'python').
-- No satellite tables. Idempotent (DROP IF EXISTS + ADD).
-- ═══════════════════════════════════════════════════════════════════
