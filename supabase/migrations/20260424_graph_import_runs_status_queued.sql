-- Allow 'queued' in graph_import_runs.status.
--
-- The POST /api/graphs/import route creates the run row with
-- status='queued' the moment the job hits BullMQ, so the UI can show
-- the import in progress before the worker has picked it up. The
-- pre-existing CHECK constraint only covered the worker-side states
-- ('running', 'success', 'failed') and rejected the insert with 23514.

BEGIN;

ALTER TABLE graph_import_runs
  DROP CONSTRAINT IF EXISTS graph_import_runs_status_check;

-- 'pending' kept for any legacy rows written before the code switched
-- to 'queued'. The worker only emits 'queued' now.
ALTER TABLE graph_import_runs
  ADD CONSTRAINT graph_import_runs_status_check
  CHECK (status IN ('queued', 'pending', 'running', 'success', 'failed'));

COMMIT;
