-- ═══════════════════════════════════════════════════════════════════
-- 20260825_ml_versions_external_source.sql
--
-- Adds a second source of model versions: external HTTP endpoints.
-- Until now every ml_model_versions row was an artifact stored in
-- ml-models bucket (either run-derived or upload-derived). This
-- migration lets a row instead represent an external prediction
-- endpoint that our serving layer proxies through.
--
-- Two source types now coexist in the same table:
--
--   source_type = 'upload'   →  artifact_uri set, external_config NULL
--                                serving loads via adapter (PR6) +
--                                algorithm detection (Phase 5.5).
--
--   source_type = 'external' →  external_config set, artifact_uri NULL
--                                serving proxies to external_config.url
--                                with auth headers attached.
--
-- The CHECK constraint enforces the XOR so we never end up with an
-- ambiguous row that has both or neither.
--
-- external_config schema (loose JSONB so we can iterate without
-- migrations during MVP):
--   {
--     "url":       string (required) — full HTTPS URL
--     "method":    "POST" | "GET"    — default POST
--     "headers":   Record<string,string> — static request headers
--     "authType":  "none" | "bearer" | "basic"
--     "authToken": string             — for bearer / basic; stored
--                                       in DB (encrypted-at-rest by
--                                       Supabase). Pre-prod: move to
--                                       a dedicated secrets table.
--   }
--
-- Backfill: every existing row defaults to source_type='upload', so
-- the previous code paths (registerVersionFromRun, upload-init/commit,
-- validate-artifact worker) continue working without changes. The new
-- CHECK passes because existing rows already have artifact_uri.
--
-- Rollback: ALTER TABLE public.ml_model_versions
--             DROP CONSTRAINT IF EXISTS version_source_consistency,
--             DROP COLUMN IF EXISTS external_config,
--             DROP COLUMN IF EXISTS source_type,
--             ALTER COLUMN artifact_uri SET NOT NULL;
-- ═══════════════════════════════════════════════════════════════════

-- 1. New columns. source_type defaults to 'upload' to backfill cleanly.
ALTER TABLE public.ml_model_versions
  ADD COLUMN IF NOT EXISTS source_type     text NOT NULL DEFAULT 'upload'
    CHECK (source_type IN ('upload', 'external')),
  ADD COLUMN IF NOT EXISTS external_config jsonb;

-- 2. Make artifact_uri nullable — required only for 'upload' rows.
--    The new CHECK below enforces the per-type invariants.
ALTER TABLE public.ml_model_versions
  ALTER COLUMN artifact_uri DROP NOT NULL;

-- 3. XOR consistency constraint. Drop-then-add idempotent shape so
--    re-running this migration doesn't choke on the constraint name.
ALTER TABLE public.ml_model_versions
  DROP CONSTRAINT IF EXISTS version_source_consistency;
ALTER TABLE public.ml_model_versions
  ADD CONSTRAINT version_source_consistency CHECK (
    (source_type = 'upload'   AND artifact_uri    IS NOT NULL AND external_config IS NULL)
    OR
    (source_type = 'external' AND external_config IS NOT NULL AND artifact_uri    IS NULL)
  );

-- 4. Index for the rare "all external versions" sweep — partial so
--    it only stores rows that actually need it (vast majority will
--    remain 'upload' in practice).
CREATE INDEX IF NOT EXISTS idx_mlmv_source_external
  ON public.ml_model_versions(model_id, version)
  WHERE source_type = 'external';
