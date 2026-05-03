-- ═══════════════════════════════════════════════════════════════════
-- 20260615_ml_models_bucket.sql
--
-- Provision the `ml-models` bucket declaratively so production deploys
-- don't depend on `lib/ml/storage/buckets.ts`'s runtime ensure path.
--
-- The bucket holds registry-owned model artifacts:
--   ml-models/<workspace_id>/<model_id>/v<version>/model.joblib
--
-- Lifecycle: written once by the registry orchestrator (PR5.2) via a
-- server-side cross-bucket copy from ml-artifacts. Read by the serving
-- layer (PR6) via signed download URLs minted from Node.
--
-- Why a dedicated bucket rather than a `registry/` subtree under
-- ml-artifacts:
--   - Decouples retention: any future cleanup that sweeps ml-artifacts
--     (orphan upload purge, GDPR delete-by-tenant) cannot touch a
--     registered model.
--   - Different size cap: 5 GB per object vs 1 GB on ml-artifacts.
--   - Cleaner Storage RLS surface: registry writes go through service-
--     role only; signed URLs cover reads. No authenticated/anon paths
--     need to write here.
--
-- Storage RLS: storage.objects has RLS enabled by default with no
-- baseline policy, so anon + authenticated cannot read or write
-- directly. Only the service-role bypasses this — which is exactly
-- the trust boundary the registry needs (Node mints signed URLs;
-- Python never holds Supabase credentials). No extra policy needed.
--
-- Prerequisites: none beyond Supabase Storage being enabled.
-- Rollback:
--   DELETE FROM storage.objects WHERE bucket_id = 'ml-models';
--   DELETE FROM storage.buckets WHERE id = 'ml-models';
-- ═══════════════════════════════════════════════════════════════════


INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('ml-models', 'ml-models', false, 5368709120)  -- 5 GB
ON CONFLICT (id) DO NOTHING;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + storage.buckets row for `ml-models` (private, 5 GB cap).
-- Idempotent via ON CONFLICT DO NOTHING — safe to re-run.
-- ═══════════════════════════════════════════════════════════════════
