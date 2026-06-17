-- ═══════════════════════════════════════════════════════════════════
-- Make `media_set` a first-class project_files artifact type.
--
-- A media set uploaded from Project & Files is a DELIBERATE, browse-visible
-- artifact (bytes in Storage now, a backing datasets row with the fixed
-- 4-column media-set schema, one manifest row per file) — the inverse of the
-- pipeline's intermediate/hidden/bytes-deferred media set. It lives in
-- projects/folders alongside datasets, pipelines, notebooks, etc., so the
-- project_files.type CHECK must accept the new kind.
--
-- Supersedes the type CHECK shape from 20261127_map_artifact.sql by dropping
-- and re-adding it with the full literal set + 'media_set'.
-- Rollback:
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (re-apply 20261127_map_artifact.sql to drop 'media_set')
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
      'media_set'::text
    ])
  );
