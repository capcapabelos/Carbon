-- ═══════════════════════════════════════════════════════════════════
-- 20260902_ml_adapter_source.sql
--
-- Approach A — Phase 1/2 schema: persist user-supplied adapter source
-- code as a first-class artifact alongside the model bytes.
--
-- Today, ml_model_versions stores `artifact_uri` (model bytes) and
-- `algorithm` (one of the runner's built-in adapters). The runner has
-- the adapter CLASS baked-in by algorithm name and dispatches
-- predict(model, X) statelessly.
--
-- Approach A pivots: when a user publishes a notebook-developed
-- adapter via the SDK, the .py source ships to storage and is
-- exec'd by the runner on load. The user's class wraps the model
-- bytes and exposes its own predict(input). Both new columns are
-- nullable so legacy / built-in versions are unaffected.
--
-- Two columns:
--   adapter_source_path   — storage path to the .py file (sibling of
--                           artifact_uri in the ml-models bucket)
--   adapter_class_name    — the class name within that file the
--                           runner should resolve + instantiate
--
-- Invariant enforced by CHECK: both columns are NULL together (legacy
-- / built-in path) OR both NOT NULL (user-adapter path). Half-set
-- rows would leave the runner unable to load.
--
-- Idempotency: ADD COLUMN IF NOT EXISTS; CREATE INDEX IF NOT EXISTS;
-- the CHECK constraint wraps in DO block so re-runs are safe.
-- Rollback:
--   ALTER TABLE public.ml_model_versions
--     DROP CONSTRAINT IF EXISTS ml_model_versions_adapter_source_consistency,
--     DROP COLUMN IF EXISTS adapter_source_path,
--     DROP COLUMN IF EXISTS adapter_class_name;
--   DROP INDEX IF EXISTS idx_mlmv_adapter_source;
-- ═══════════════════════════════════════════════════════════════════


ALTER TABLE public.ml_model_versions
  ADD COLUMN IF NOT EXISTS adapter_source_path text,
  ADD COLUMN IF NOT EXISTS adapter_class_name  text;


-- Both-or-neither invariant. Wrapped in DO so re-running the migration
-- doesn't fail on duplicate constraint definition.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ml_model_versions_adapter_source_consistency'
  ) THEN
    ALTER TABLE public.ml_model_versions
      ADD CONSTRAINT ml_model_versions_adapter_source_consistency
      CHECK (
        (adapter_source_path IS NULL  AND adapter_class_name IS NULL)
        OR
        (adapter_source_path IS NOT NULL AND adapter_class_name IS NOT NULL)
      );
  END IF;
END $$;


-- Partial index — only the user-adapter rows are interesting for
-- "list models I published from notebook" style queries. Skipping
-- legacy/built-in rows keeps the index small.
CREATE INDEX IF NOT EXISTS idx_mlmv_adapter_source
  ON public.ml_model_versions(model_id)
  WHERE adapter_source_path IS NOT NULL;


COMMENT ON COLUMN public.ml_model_versions.adapter_source_path IS
  'Storage path (ml-models bucket) to the .py file containing the '
  'user-defined BaseAdapter subclass shipped via SDK publish(). '
  'NULL for versions backed by built-in algorithms.';

COMMENT ON COLUMN public.ml_model_versions.adapter_class_name IS
  'Class name within adapter_source_path. The ml-runner resolves '
  'this symbol after exec()ing the source. Required iff '
  'adapter_source_path is set (enforced by CHECK constraint).';
