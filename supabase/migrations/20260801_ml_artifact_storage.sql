-- ═══════════════════════════════════════════════════════════════════
-- 20260801_ml_artifact_storage.sql
--
-- Phase ML.1 — Artifact storage bucket for model binaries
--
-- Model artifacts (the .pkl, .joblib, .pt, etc. files) live in
-- Supabase Storage rather than as bytea columns on ml_model_versions.
-- The DB row's artifact_uri points to a path in this bucket; the
-- registration RPC + REST endpoint orchestrate the upload + INSERT
-- as one logical unit.
--
-- Path convention (enforced by SDK + handler, not by SQL):
--   <workspace_id>/<model_id>/<version_id>/model.bin
--   <workspace_id>/<model_id>/<version_id>/adapter.py        (optional)
--   <workspace_id>/<model_id>/<version_id>/requirements.txt  (optional)
--   <workspace_id>/<model_id>/<version_id>/card.md           (optional)
--
-- The first path segment is always the workspace_id — the RLS
-- policy below extracts it via storage.foldername() and gates
-- access by user_workspace_ids().
--
-- Design choices:
--   · Private bucket. Reads via signed URLs minted by the API
--     handler when the caller has SELECT on the corresponding
--     ml_model_versions row.
--   · Authenticated client INSERT/UPDATE/DELETE is denied
--     implicitly (no policy granted). Service-role uploads bypass
--     RLS — registration goes through /api/sdk/v1/ml/* which
--     uses supabaseAdmin.
--   · 10 GB per-file ceiling. PyTorch checkpoints can grow large;
--     this is generous without being absurd.
--
-- Prerequisites:
--   - 20260800_ml_models.sql
--   - Supabase Storage extension enabled (default on hosted)
--
-- Idempotency: ON CONFLICT on bucket id; DROP POLICY IF EXISTS.
-- Rollback:
--   DELETE FROM storage.buckets WHERE id = 'ml-artifacts';
--   (objects in the bucket cascade-delete via Supabase machinery)
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Create the bucket
-- ──────────────────────────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'ml-artifacts',
  'ml-artifacts',
  false,                         -- private; signed URLs only
  10737418240,                   -- 10 GB per file (sane upper bound)
  NULL                           -- no MIME restriction; pickled models are application/octet-stream
)
ON CONFLICT (id) DO NOTHING;


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace-scoped read access
-- ──────────────────────────────────────────────────────────────────
-- The policy reads the first path segment as the workspace_id and
-- compares against user_workspace_ids(). Service-role bypasses RLS
-- so uploads via the registration handler work without an extra
-- INSERT policy.

DROP POLICY IF EXISTS ml_artifacts_select ON storage.objects;
CREATE POLICY ml_artifacts_select
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'ml-artifacts'
    AND (storage.foldername(name))[1]::uuid IN (SELECT user_workspace_ids())
  );


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 bucket created: ml-artifacts (private, 10GB/file)
-- 1 RLS policy: SELECT scoped by first-path-segment workspace_id
-- Writes from authenticated clients implicitly denied (no INSERT/
--   UPDATE/DELETE policy); service-role uploads bypass RLS.
-- ═══════════════════════════════════════════════════════════════════
