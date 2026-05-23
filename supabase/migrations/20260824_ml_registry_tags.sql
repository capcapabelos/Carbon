-- ═══════════════════════════════════════════════════════════════════
-- 20260824_ml_registry_tags.sql
--
-- MLflow-style tag system for the model registry. Adapted from
-- mlflow/store/model_registry/dbmodels/models.py (SqlRegisteredModelTag
-- + SqlModelVersionTag) with three deltas vs upstream:
--
--   1. UUIDs as natural key (vs MLflow's composite workspace+name).
--   2. Cascade DELETE on parent removal (MLflow uses cascade on UPDATE
--      only because they edit the parent's name; we don't rename).
--   3. created_at + updated_at columns (cheap audit, useful for the
--      Activity timeline in Tier 2).
--
-- Tags are one row per (parent, key) instead of a JSONB blob on the
-- parent row. This shape:
--   - Enables the search expression language (`tags.team = 'risk'`)
--     without JSON path operators
--   - Lets RLS scope by parent without de-JSON-ing
--   - Allows cheap indexing per key for high-cardinality filters
--
-- Value length: 5KB for model-level (descriptive metadata) vs 64KB
-- for version-level (longer notes, config snippets, links).
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_registered_model_tags
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ml_registered_model_tags (
  model_id   uuid        NOT NULL
              REFERENCES public.ml_registered_models(id) ON DELETE CASCADE,
  key        text        NOT NULL,
  value      text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (model_id, key),
  CONSTRAINT model_tag_key_format CHECK (
    key ~ '^[A-Za-z0-9_.\-:/]+$' AND char_length(key) BETWEEN 1 AND 250
  ),
  CONSTRAINT model_tag_value_size CHECK (
    value IS NULL OR char_length(value) <= 5000
  )
);

CREATE INDEX IF NOT EXISTS idx_mlrmt_model
  ON public.ml_registered_model_tags(model_id);

CREATE INDEX IF NOT EXISTS idx_mlrmt_key
  ON public.ml_registered_model_tags(key);

DROP TRIGGER IF EXISTS ml_registered_model_tags_set_updated_at
  ON public.ml_registered_model_tags;
CREATE TRIGGER ml_registered_model_tags_set_updated_at
  BEFORE UPDATE ON public.ml_registered_model_tags
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_registered_model_tags ENABLE ROW LEVEL SECURITY;

-- RLS chains through the parent model: a tag is visible iff the
-- caller can already see its model row.
DROP POLICY IF EXISTS ml_registered_model_tags_select
  ON public.ml_registered_model_tags;
CREATE POLICY ml_registered_model_tags_select
  ON public.ml_registered_model_tags FOR SELECT
  USING (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_registered_model_tags_insert
  ON public.ml_registered_model_tags;
CREATE POLICY ml_registered_model_tags_insert
  ON public.ml_registered_model_tags FOR INSERT
  WITH CHECK (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_registered_model_tags_update
  ON public.ml_registered_model_tags;
CREATE POLICY ml_registered_model_tags_update
  ON public.ml_registered_model_tags FOR UPDATE
  USING      (model_id IN (SELECT id FROM public.ml_registered_models))
  WITH CHECK (model_id IN (SELECT id FROM public.ml_registered_models));

DROP POLICY IF EXISTS ml_registered_model_tags_delete
  ON public.ml_registered_model_tags;
CREATE POLICY ml_registered_model_tags_delete
  ON public.ml_registered_model_tags FOR DELETE
  USING (model_id IN (SELECT id FROM public.ml_registered_models));


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_model_version_tags
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ml_model_version_tags (
  version_id uuid        NOT NULL
              REFERENCES public.ml_model_versions(id) ON DELETE CASCADE,
  key        text        NOT NULL,
  value      text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (version_id, key),
  CONSTRAINT version_tag_key_format CHECK (
    key ~ '^[A-Za-z0-9_.\-:/]+$' AND char_length(key) BETWEEN 1 AND 250
  ),
  CONSTRAINT version_tag_value_size CHECK (
    value IS NULL OR char_length(value) <= 65536
  )
);

CREATE INDEX IF NOT EXISTS idx_mlmvt_version
  ON public.ml_model_version_tags(version_id);

CREATE INDEX IF NOT EXISTS idx_mlmvt_key
  ON public.ml_model_version_tags(key);

DROP TRIGGER IF EXISTS ml_model_version_tags_set_updated_at
  ON public.ml_model_version_tags;
CREATE TRIGGER ml_model_version_tags_set_updated_at
  BEFORE UPDATE ON public.ml_model_version_tags
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.ml_model_version_tags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_model_version_tags_select
  ON public.ml_model_version_tags;
CREATE POLICY ml_model_version_tags_select
  ON public.ml_model_version_tags FOR SELECT
  USING (version_id IN (SELECT id FROM public.ml_model_versions));

DROP POLICY IF EXISTS ml_model_version_tags_insert
  ON public.ml_model_version_tags;
CREATE POLICY ml_model_version_tags_insert
  ON public.ml_model_version_tags FOR INSERT
  WITH CHECK (version_id IN (SELECT id FROM public.ml_model_versions));

DROP POLICY IF EXISTS ml_model_version_tags_update
  ON public.ml_model_version_tags;
CREATE POLICY ml_model_version_tags_update
  ON public.ml_model_version_tags FOR UPDATE
  USING      (version_id IN (SELECT id FROM public.ml_model_versions))
  WITH CHECK (version_id IN (SELECT id FROM public.ml_model_versions));

DROP POLICY IF EXISTS ml_model_version_tags_delete
  ON public.ml_model_version_tags;
CREATE POLICY ml_model_version_tags_delete
  ON public.ml_model_version_tags FOR DELETE
  USING (version_id IN (SELECT id FROM public.ml_model_versions));
