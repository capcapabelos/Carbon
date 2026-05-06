-- ═══════════════════════════════════════════════════════════════════
-- 20260630_dataset_files_bucket.sql
--
-- Provision the `dataset-files` Storage bucket for non-tabular
-- datasets uploaded from a notebook's "From computer" flow.
--
-- Layout: dataset-files/<workspace_id>/<dataset_id>/<filename>
--
-- A non-tabular upload becomes a regular row in `datasets` with
-- `content_type='file'` (existing column, already in use by the
-- polling worker for `'table' | 'page' | 'file'`). The dataset's
-- `schema` is a fixed manifest (filename, size_bytes, mime_type,
-- storage_path, uploaded_at) and `dataset_rows` carries one row per
-- uploaded file pointing at the bytes in this bucket.
--
-- Storage RLS: storage.objects has RLS enabled by default with no
-- baseline policy → anon/authenticated cannot read or write directly.
-- The upload endpoint runs as service-role; the kernel reads via
-- short-lived signed URLs minted server-side. Same trust boundary as
-- ml-models (20260615) — no public/authenticated policies needed.
--
-- 100 MB per object cap matches the 100 MB / file ceiling in the
-- "From computer" UX. Larger uploads should land via a different
-- pipeline (multipart resumable, future iteration).
--
-- Idempotent via ON CONFLICT DO NOTHING. Rollback:
--   DELETE FROM storage.objects WHERE bucket_id = 'dataset-files';
--   DELETE FROM storage.buckets WHERE id = 'dataset-files';
-- ═══════════════════════════════════════════════════════════════════


INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('dataset-files', 'dataset-files', false, 104857600)  -- 100 MB
ON CONFLICT (id) DO NOTHING;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + storage.buckets row for `dataset-files` (private, 100 MB cap).
-- Idempotent via ON CONFLICT DO NOTHING — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
