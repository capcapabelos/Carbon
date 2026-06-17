-- ═══════════════════════════════════════════════════════════════════
-- Make `unstructured_dataset` a first-class project_files artifact type.
--
-- The second destination of the "Upload files" flow (alongside `media_set`):
-- a DELIBERATE, browse-visible dataset of arbitrary files — the `th` glyph in
-- intermediate grey (#8A9BA8). Like a media set it lives in projects/folders
-- (bytes in Storage + a backing service='unstructured_dataset' dataset whose
-- dataset_rows are the file manifest), so the project_files.type CHECK must
-- accept the new kind.
--
-- service='unstructured_dataset' is ALREADY in INTERMEDIATE_SERVICES
-- (lib/datasets/intermediate.ts) so the backing dataset stays hidden from the
-- tabular Datasets tab while the project_files row (no metadata.service) stays
-- visible in Files — identical to the media_set contract.
--
-- Supersedes the type CHECK shape from 20261211_media_set_artifact.sql by
-- dropping and re-adding it with the full literal set + 'unstructured_dataset'.
-- Rollback:
--   ALTER TABLE public.project_files DROP CONSTRAINT IF EXISTS project_files_type_check;
--   -- (re-apply 20261211_media_set_artifact.sql to drop 'unstructured_dataset')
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
      'unstructured_dataset'::text
    ])
  );

NOTIFY pgrst, 'reload schema';
