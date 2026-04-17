-- ══════════════════════════════════════════════════════════════════
-- Extend project_files.type CHECK constraint to include 'action_type'
-- ══════════════════════════════════════════════════════════════════
-- Actions are saved as first-class items inside a project (alongside
-- object_type, link_type, dataset, etc.). This migration rewrites the
-- existing CHECK to accept the new literal.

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
      'sync'::text
    ])
  );
