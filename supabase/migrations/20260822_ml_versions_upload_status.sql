-- ═══════════════════════════════════════════════════════════════════
-- 20260822_ml_versions_upload_status.sql
--
-- Adds upload lifecycle tracking to ml_model_versions.
--
-- Until now ml_model_versions held a single concept ─ `stage` ─ which
-- governs promotion (none/staging/production/archived). That conflates
-- "is this artifact validated and serveable?" with "is this the active
-- production version?". With user-uploaded artifacts (vs. registry
-- copies from succeeded training runs) we need a separate axis for the
-- pre-promotion lifecycle:
--
--   uploading   row created, signed URL minted, bytes not yet PUT
--   validating  bytes uploaded + checksummed, smoke-test enqueued
--   ready       smoke-test passed, eligible for alias assignment
--   failed      smoke-test failed (see failure_reason)
--
-- `stage` stays untouched. A version flows status uploading → validating
-- → ready; only THEN can it be promoted stage none → staging → production.
-- The serving layer (AliasResolver) already only resolves versions an
-- alias points at, and we won't create an alias for a non-ready version,
-- so no read-path change is required. A defensive `status='ready'` filter
-- in the resolver query is intentionally NOT added here to keep this
-- migration purely additive.
--
-- Backfill: every existing row was created by `registerVersionFromRun`
-- which only promotes already-succeeded training runs, so all current
-- rows are de-facto `ready`. Column DEFAULT 'ready' + NOT NULL covers
-- both backfill and any future inserts that don't set status explicitly
-- (e.g. the existing run→registry path keeps working unchanged).
--
-- Rollback: ALTER TABLE public.ml_model_versions
--             DROP COLUMN IF EXISTS failure_reason,
--             DROP COLUMN IF EXISTS status;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.ml_model_versions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ready'
    CHECK (status IN ('uploading','validating','ready','failed'));

ALTER TABLE public.ml_model_versions
  ADD COLUMN IF NOT EXISTS failure_reason text;

-- Partial index for the GC sweeper that will later evict stale
-- `uploading` rows (and their staged blobs in ml-artifacts/_uploads).
-- Cheap to maintain because almost all rows live in `ready`.
CREATE INDEX IF NOT EXISTS idx_mlmv_status_uploading
  ON public.ml_model_versions(created_at)
  WHERE status = 'uploading';
