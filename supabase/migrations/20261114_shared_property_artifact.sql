-- ═══════════════════════════════════════════════════════════════════
-- 20261114_shared_property_artifact.sql
-- Make `shared_property` a first-class project_files artifact type.
--
-- Shared properties are reusable, ontology-wide property definitions
-- (base type + visibility + require-values, etc.) that live in projects
-- and folders alongside object_types / link_types / action_types. This
-- migration extends the project_files.type CHECK to accept the new kind.
--
-- Idempotent: the CHECK is dropped + re-added with the full literal set,
-- superseding 20260721_transform_paths.sql for the type CHECK shape.
-- Rollback:
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (re-apply 20260721_transform_paths.sql to drop 'shared_property')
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
      'transform_path'::text
    ])
  );
