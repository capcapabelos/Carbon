-- 20260644_sdk_file_batches.sql
--
-- Phase 2.2 of the SDK hardening plan. Cross-file atomicity for the
-- file-upload path.
--
-- Today, `Files.upload(directory)` POSTs each file to /files/upload
-- one by one. A network blip on file K leaves files 1..K-1 in the
-- manifest and files K..N missing — partial state with no rollback.
-- Audit gap L.
--
-- Mechanism — mirrors the dataset transaction pattern:
--
--   POST /files/batches             → opens a batch, returns batchId
--   POST /files/batches/{id}/upload → multipart, stages metadata
--   POST /files/batches/{id}/commit → atomic UPSERT into manifest +
--                                     pristine-conversion if applicable
--   POST /files/batches/{id}/abort  → marks batch aborted; cleanup
--                                     worker reaps storage objects
--
-- Storage strategy: bytes upload to their FINAL location during
-- staging (cheaper than copy-on-commit). The manifest stays
-- unchanged until commit; on abort, the cleanup worker collects the
-- staged storage paths and deletes them best-effort. This trades
-- "perfect zero-orphan-bytes" for simpler atomicity at the manifest
-- layer, which is what consumers actually observe.

-- ──────────────────────────────────────────────────────────────────
-- 1. sdk_file_batches — batch lifecycle
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sdk_file_batches (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id    uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL,

  status        text        NOT NULL DEFAULT 'open'
                            CHECK (status IN ('open', 'committed', 'aborted')),

  -- When true, committing a batch over a pristine tabular dataset
  -- (content_type='table', row_count=0) flips it to 'file' and
  -- seeds the manifest schema. Mirrors the legacy /files/upload
  -- pristine-conversion path. Captured at open time so the kernel
  -- declares its intent up-front.
  intent_convert_pristine boolean NOT NULL DEFAULT false,

  -- Cumulative count of staged files for cheap progress reads.
  -- Updated atomically by the upload RPC.
  file_count    integer     NOT NULL DEFAULT 0,
  -- Cumulative bytes; same write pattern.
  total_bytes   bigint      NOT NULL DEFAULT 0,

  created_at    timestamptz NOT NULL DEFAULT now(),
  committed_at  timestamptz,
  aborted_at    timestamptz,

  created_by    text  -- clerk user_id from the kernel JWT
);

CREATE INDEX IF NOT EXISTS idx_sdk_file_batches_dataset_status
  ON public.sdk_file_batches(dataset_id, status);
CREATE INDEX IF NOT EXISTS idx_sdk_file_batches_workspace
  ON public.sdk_file_batches(workspace_id);
CREATE INDEX IF NOT EXISTS idx_sdk_file_batches_open_age
  ON public.sdk_file_batches(created_at)
  WHERE status = 'open';

ALTER TABLE public.sdk_file_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sdk_file_batches_deny ON public.sdk_file_batches;
CREATE POLICY sdk_file_batches_deny
  ON public.sdk_file_batches
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- 2. sdk_file_staging — staged file metadata
-- ──────────────────────────────────────────────────────────────────
-- Composite PK on (batch_id, filename) makes a re-uploaded filename
-- within the same batch an UPSERT (last write wins per filename
-- within the batch) — same idempotency posture as the legacy
-- /files/upload endpoint, which is UPSERT on filename across the
-- whole dataset.
--
-- ON DELETE CASCADE from sdk_file_batches: aborts and reaper sweeps
-- collapse to a single DELETE on the parent.

CREATE TABLE IF NOT EXISTS public.sdk_file_staging (
  batch_id      uuid        NOT NULL REFERENCES public.sdk_file_batches(id) ON DELETE CASCADE,
  filename      text        NOT NULL,
  storage_path  text        NOT NULL,
  size_bytes    bigint      NOT NULL,
  mime_type     text,
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, filename)
);

ALTER TABLE public.sdk_file_staging ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sdk_file_staging_deny ON public.sdk_file_staging;
CREATE POLICY sdk_file_staging_deny
  ON public.sdk_file_staging
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- 3. RPC: sdk_stage_file_in_batch
-- ──────────────────────────────────────────────────────────────────
-- Called by the upload handler after the bytes have been written to
-- Storage. Atomically UPSERTs the staging row + bumps the batch's
-- file_count / total_bytes counters. The previous storage_path
-- (when overwriting a filename within the batch) is RETURNed so the
-- handler can delete the orphan from Storage.

CREATE OR REPLACE FUNCTION public.sdk_stage_file_in_batch(
  p_batch_id      uuid,
  p_workspace_id  uuid,
  p_filename      text,
  p_storage_path  text,
  p_size_bytes    bigint,
  p_mime_type     text
)
RETURNS TABLE (
  is_new            boolean,
  previous_path     text,
  previous_bytes    bigint,
  total_files       integer,
  total_bytes       bigint
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_dataset_id uuid;
  v_prev_path  text;
  v_prev_bytes bigint;
  v_is_new     boolean;
  v_total_f    integer;
  v_total_b    bigint;
BEGIN
  -- Lock the batch row; verify it's open and in this workspace.
  SELECT dataset_id INTO v_dataset_id
    FROM public.sdk_file_batches
   WHERE id = p_batch_id
     AND workspace_id = p_workspace_id
     AND status = 'open'
     FOR UPDATE;

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_batch_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Capture the previous storage_path for the same filename, if any.
  -- The handler uses it to delete the orphan blob — keeping the
  -- bytes side of staging in sync with the metadata side.
  SELECT storage_path, size_bytes
    INTO v_prev_path, v_prev_bytes
    FROM public.sdk_file_staging
   WHERE batch_id = p_batch_id
     AND filename = p_filename;

  v_is_new := v_prev_path IS NULL;

  INSERT INTO public.sdk_file_staging
    (batch_id, filename, storage_path, size_bytes, mime_type, uploaded_at)
  VALUES
    (p_batch_id, p_filename, p_storage_path, p_size_bytes, p_mime_type, now())
  ON CONFLICT (batch_id, filename) DO UPDATE
    SET storage_path = EXCLUDED.storage_path,
        size_bytes   = EXCLUDED.size_bytes,
        mime_type    = EXCLUDED.mime_type,
        uploaded_at  = EXCLUDED.uploaded_at;

  -- Recompute totals from staging — single source of truth, robust
  -- to retried uploads and concurrent calls (the FOR UPDATE on the
  -- batch serialises them).
  SELECT count(*)::integer, COALESCE(sum(size_bytes), 0)
    INTO v_total_f, v_total_b
    FROM public.sdk_file_staging
   WHERE batch_id = p_batch_id;

  UPDATE public.sdk_file_batches
     SET file_count  = v_total_f,
         total_bytes = v_total_b
   WHERE id = p_batch_id;

  RETURN QUERY SELECT
    v_is_new,
    v_prev_path,
    COALESCE(v_prev_bytes, 0::bigint),
    v_total_f,
    v_total_b;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 4. RPC: sdk_commit_file_batch
-- ──────────────────────────────────────────────────────────────────
-- Atomically:
--   · verifies the batch is open + workspace-correct;
--   · pristine conversion: if intent_convert_pristine AND the
--     dataset is content_type='table' with row_count=0, flip it to
--     'file', seed the manifest schema, emit a schema-version row;
--   · UPSERTs each staged file into dataset_rows (manifest);
--   · updates dataset row_count + last_committed_at;
--   · marks batch committed.
--
-- Returns the post-commit summary so the handler can echo the
-- canonical manifest counts back to the SDK without an extra read.
--
-- The manifest row uses the same shape the legacy /files/upload
-- handler writes:
--     { filename, size_bytes, mime_type, storage_path, uploaded_at }
-- so consumers (Files.list / UI) work uniformly.

CREATE OR REPLACE FUNCTION public.sdk_commit_file_batch(
  p_batch_id      uuid,
  p_workspace_id  uuid,
  p_actor         text DEFAULT NULL
)
RETURNS TABLE (
  ok                  boolean,
  reason              text,         -- 'NOT_A_FILE_DATASET' on rejection, NULL on ok
  dataset_id          uuid,
  total_files         integer,
  total_bytes         bigint,
  converted           boolean,
  schema_version_id   uuid,
  schema_version_is_new boolean,
  committed_at        timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_dataset_id        uuid;
  v_intent_convert    boolean;
  v_content_type      text;
  v_row_count         integer;
  v_committed_at      timestamptz;
  v_total_files       integer;
  v_total_bytes       bigint;
  v_converted         boolean := false;
  v_version_id        uuid;
  v_version_is_new    boolean := false;
  v_manifest_schema   jsonb;
BEGIN
  -- Lock batch + verify scope.
  SELECT dataset_id, intent_convert_pristine
    INTO v_dataset_id, v_intent_convert
    FROM public.sdk_file_batches
   WHERE id = p_batch_id
     AND workspace_id = p_workspace_id
     AND status = 'open'
     FOR UPDATE;

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_batch_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Lock dataset to coordinate with concurrent commits / SDK txns.
  SELECT content_type, row_count
    INTO v_content_type, v_row_count
    FROM public.datasets
   WHERE id = v_dataset_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING
      MESSAGE = format('DATASET_NOT_FOUND: %s', v_dataset_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Check whether this dataset can accept a file batch:
  --   · content_type='file'                          → always OK
  --   · content_type='table' + row_count=0 + intent  → pristine convert
  --   · content_type='table' + row_count>0           → reject
  --   · content_type='page'                          → reject
  IF v_content_type = 'file' THEN
    -- ok, no conversion needed
    NULL;
  ELSIF v_content_type = 'table'
        AND COALESCE(v_row_count, 0) = 0
        AND v_intent_convert
  THEN
    v_converted := true;
  ELSE
    -- Surface as a regular ok=false result so the handler can map
    -- to 400 NOT_A_FILE_DATASET without raising. The batch stays
    -- 'open' so the caller can abort + cleanup.
    RETURN QUERY SELECT
      false, 'NOT_A_FILE_DATASET', v_dataset_id,
      0, 0::bigint, false, NULL::uuid, false, NULL::timestamptz;
    RETURN;
  END IF;

  -- ── Pristine conversion (when applicable) ────────────────────
  IF v_converted THEN
    v_manifest_schema := jsonb_build_array(
      jsonb_build_object('name', 'filename',     'type', 'String',    'nullable', false),
      jsonb_build_object('name', 'size_bytes',   'type', 'Long',      'nullable', false),
      jsonb_build_object('name', 'mime_type',    'type', 'String',    'nullable', true),
      jsonb_build_object('name', 'storage_path', 'type', 'String',    'nullable', false),
      jsonb_build_object('name', 'uploaded_at',  'type', 'Timestamp', 'nullable', false)
    );

    UPDATE public.datasets
       SET content_type = 'file',
           schema       = v_manifest_schema,
           column_count = jsonb_array_length(v_manifest_schema)
     WHERE id = v_dataset_id;

    SELECT version_id, is_new
      INTO v_version_id, v_version_is_new
      FROM public.record_dataset_schema_version(
             v_dataset_id,
             p_workspace_id,
             v_manifest_schema,
             'sdk',
             p_actor
           );
  END IF;

  v_committed_at := now();

  -- ── Manifest UPSERT ──────────────────────────────────────────
  -- For each staged file, write a manifest row in dataset_rows.
  -- Idempotent on (dataset_id, filename): replaces previous row
  -- with the new storage_path / size / mime / uploaded_at.
  --
  -- row_index strategy: use the file's position in the staged set
  -- ordered by uploaded_at, OFFSET by the existing manifest size
  -- so we don't collide with already-present filenames that aren't
  -- in this batch. Since the legacy single-file path also writes
  -- to dataset_rows, we have to coexist.
  WITH ranked AS (
    SELECT
      filename,
      storage_path,
      size_bytes,
      mime_type,
      uploaded_at,
      row_number() OVER (ORDER BY uploaded_at, filename) AS rn
    FROM public.sdk_file_staging
    WHERE batch_id = p_batch_id
  ),
  base AS (
    -- For filenames already in the manifest, reuse their row_index
    -- to keep the UPSERT in place. For new ones, allocate from the
    -- max existing row_index + rn.
    SELECT
      r.filename, r.storage_path, r.size_bytes, r.mime_type, r.uploaded_at, r.rn,
      existing.row_index AS existing_row_index
    FROM ranked r
    LEFT JOIN public.dataset_rows existing
      ON existing.dataset_id = v_dataset_id
     AND existing.data->>'filename' = r.filename
  ),
  max_idx AS (
    SELECT COALESCE(max(row_index), -1) AS max_existing
      FROM public.dataset_rows
     WHERE dataset_id = v_dataset_id
  )
  INSERT INTO public.dataset_rows (dataset_id, transaction_id, row_index, data, created_at)
  SELECT
    v_dataset_id,
    p_batch_id,
    COALESCE(b.existing_row_index, max_idx.max_existing + b.rn),
    jsonb_build_object(
      'filename',     b.filename,
      'size_bytes',   b.size_bytes,
      'mime_type',    b.mime_type,
      'storage_path', b.storage_path,
      'uploaded_at',  to_char(b.uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    ),
    v_committed_at
  FROM base b CROSS JOIN max_idx
  ON CONFLICT (dataset_id, row_index) DO UPDATE
    SET data           = EXCLUDED.data,
        transaction_id = EXCLUDED.transaction_id,
        created_at     = EXCLUDED.created_at;

  -- Recompute manifest totals from dataset_rows (post-UPSERT truth).
  SELECT count(*)::integer,
         COALESCE(sum((data->>'size_bytes')::bigint), 0)
    INTO v_total_files, v_total_bytes
    FROM public.dataset_rows
   WHERE dataset_id = v_dataset_id;

  UPDATE public.datasets
     SET row_count         = v_total_files,
         last_committed_at = v_committed_at,
         updated_at        = v_committed_at
   WHERE id = v_dataset_id;

  UPDATE public.sdk_file_batches
     SET status       = 'committed',
         committed_at = v_committed_at
   WHERE id = p_batch_id;

  -- Staging metadata is no longer needed; storage objects live
  -- under their canonical paths from the moment of upload, so
  -- there's nothing to move. Just clear the staging table.
  DELETE FROM public.sdk_file_staging
   WHERE batch_id = p_batch_id;

  RETURN QUERY SELECT
    true, NULL::text, v_dataset_id,
    v_total_files, v_total_bytes, v_converted,
    v_version_id, v_version_is_new, v_committed_at;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 5. RPC: sdk_abort_file_batch
-- ──────────────────────────────────────────────────────────────────
-- Idempotent. Returns the list of storage paths the caller should
-- delete from Storage so the handler can sweep orphan blobs.

CREATE OR REPLACE FUNCTION public.sdk_abort_file_batch(
  p_batch_id      uuid,
  p_workspace_id  uuid
)
RETURNS TABLE (
  storage_path text
)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT status INTO v_status
    FROM public.sdk_file_batches
   WHERE id = p_batch_id
     AND workspace_id = p_workspace_id
     FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_NOT_FOUND: %s', p_batch_id::text),
      ERRCODE = 'P0001';
  END IF;

  IF v_status = 'committed' THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_batch_id::text),
      ERRCODE = 'P0001';
  END IF;

  -- Capture the staged paths so the caller can delete bytes.
  RETURN QUERY
    SELECT s.storage_path
      FROM public.sdk_file_staging s
     WHERE s.batch_id = p_batch_id;

  DELETE FROM public.sdk_file_staging
   WHERE batch_id = p_batch_id;

  UPDATE public.sdk_file_batches
     SET status     = 'aborted',
         aborted_at = COALESCE(aborted_at, now())
   WHERE id = p_batch_id;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 6. RPC: sdk_reap_orphan_file_batches
-- ──────────────────────────────────────────────────────────────────
-- Same pattern as sdk_reap_orphan_transactions. Returns the list of
-- storage paths to delete so an external sweeper (the cron-attached
-- Edge Function or a Vercel cron) can clean Storage. Without it,
-- aborted-batch storage objects would accumulate forever.
--
-- For the steady-state v1 (dev/early prod), we do NOT register a
-- pg_cron job here because the actual byte-deletion needs to call
-- Supabase Storage, which pg_cron can't do directly. Triggering
-- this RPC is a follow-up worker concern. The metadata side of the
-- reaper still makes sense to schedule.

CREATE OR REPLACE FUNCTION public.sdk_reap_orphan_file_batches(
  p_threshold  interval DEFAULT interval '24 hours',
  p_batch_size integer  DEFAULT 200
)
RETURNS TABLE (
  reaped_count   integer,
  staged_freed   integer,
  storage_paths  text[]
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_targets uuid[];
  v_reaped  integer;
  v_freed   integer;
  v_paths   text[];
BEGIN
  SELECT array_agg(id)
    INTO v_targets
    FROM (
      SELECT id
        FROM public.sdk_file_batches
       WHERE status = 'open'
         AND created_at < now() - p_threshold
       ORDER BY created_at
       LIMIT GREATEST(p_batch_size, 1)
    ) AS t;

  IF v_targets IS NULL OR array_length(v_targets, 1) IS NULL THEN
    RETURN QUERY SELECT 0, 0, ARRAY[]::text[];
    RETURN;
  END IF;

  -- Collect storage paths so the worker can sweep Storage.
  SELECT array_agg(storage_path) INTO v_paths
    FROM public.sdk_file_staging
   WHERE batch_id = ANY(v_targets);

  WITH freed AS (
    DELETE FROM public.sdk_file_staging
     WHERE batch_id = ANY(v_targets)
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_freed FROM freed;

  WITH aborted AS (
    UPDATE public.sdk_file_batches
       SET status     = 'aborted',
           aborted_at = COALESCE(aborted_at, now())
     WHERE id = ANY(v_targets)
       AND status = 'open'
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_reaped FROM aborted;

  RETURN QUERY SELECT
    COALESCE(v_reaped, 0),
    COALESCE(v_freed, 0),
    COALESCE(v_paths, ARRAY[]::text[]);
END;
$$;


GRANT EXECUTE ON FUNCTION public.sdk_stage_file_in_batch(uuid, uuid, text, text, bigint, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_commit_file_batch(uuid, uuid, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_abort_file_batch(uuid, uuid)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sdk_reap_orphan_file_batches(interval, integer)
  TO service_role;


NOTIFY pgrst, 'reload schema';
