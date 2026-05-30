-- ═══════════════════════════════════════════════════════════════════
-- 20261111_ml_external_mode.sql
--
-- Splits source_type='external' into two serving modes:
--
--   external_mode = 'proxy'   →  declarative endpoint. Node proxies the
--                                predict body directly to external_config.url
--                                (the path shipped in 20260825). No adapter
--                                code; adapter_source_path IS NULL.
--
--   external_mode = 'runner'  →  executable ExternalAdapter. The user ships
--                                a .py (adapter_source_path / adapter_class_name)
--                                that runs in the ml-runner; its outbound
--                                calls are mediated by POST /api/ml/egress so
--                                the SSRF guard, circuit breaker, output
--                                validator and server-side credential
--                                injection stay in Node. adapter_source_path
--                                IS NOT NULL.
--
-- Upload rows have external_mode NULL.
--
-- Backfill: every existing external row is declarative, so it backfills to
-- 'proxy'; upload rows stay NULL. The consistency CHECK is added AFTER the
-- backfill so it validates cleanly.
--
-- Composes with (unchanged):
--   • version_source_consistency (20260825): external ⇒ external_config set,
--     artifact_uri NULL.
--   • ml_model_versions_adapter_source_consistency (20260902): adapter_source_path
--     + adapter_class_name both-or-neither. This migration only pins WHEN
--     adapter_source_path may be set on an external row.
--
-- Rollback:
--   ALTER TABLE public.ml_model_versions
--     DROP CONSTRAINT IF EXISTS version_external_mode_consistency,
--     DROP COLUMN IF EXISTS external_mode;
--   DROP INDEX IF EXISTS idx_mlmv_external_runner;
-- ═══════════════════════════════════════════════════════════════════

-- 1. Column. Loose value CHECK inline; the cross-column invariant is the
--    separate named constraint below so it can be dropped independently.
ALTER TABLE public.ml_model_versions
  ADD COLUMN IF NOT EXISTS external_mode text
    CHECK (external_mode IS NULL OR external_mode IN ('proxy', 'runner'));

-- 2. Backfill existing external rows (all declarative today) to 'proxy'.
UPDATE public.ml_model_versions
   SET external_mode = 'proxy'
 WHERE source_type = 'external'
   AND external_mode IS NULL;

-- 3. Cross-column consistency. Drop-then-add idempotent shape.
ALTER TABLE public.ml_model_versions
  DROP CONSTRAINT IF EXISTS version_external_mode_consistency;
ALTER TABLE public.ml_model_versions
  ADD CONSTRAINT version_external_mode_consistency CHECK (
    (source_type = 'upload'   AND external_mode IS NULL)
    OR
    (source_type = 'external' AND external_mode = 'proxy'  AND adapter_source_path IS NULL)
    OR
    (source_type = 'external' AND external_mode = 'runner' AND adapter_source_path IS NOT NULL)
  );

-- 4. Partial index for the executable-external sweep ("which versions run
--    in the runner via egress"). Tiny — most external rows stay 'proxy'.
CREATE INDEX IF NOT EXISTS idx_mlmv_external_runner
  ON public.ml_model_versions(model_id, version)
  WHERE source_type = 'external' AND external_mode = 'runner';
