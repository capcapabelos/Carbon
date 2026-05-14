-- ═══════════════════════════════════════════════════════════════════
-- 20260724_pipeline_splits.sql
--
-- Pipeline Splits MVP — adds the `output_branch` distinction to
-- transform_paths so a single SplitSpec fans out into two materialised
-- datasets (matched + unmatched) that share the spec.
--
-- Modeling choice (decisión cerrada, mayo 2026): a Split is persisted
-- as TWO sibling transform_paths rows. Each row points at its own
-- materialised dataset via `output_dataset_id`; both rows share the
-- same `widget_snapshot` (the SplitSpec JSON) and differ only by
-- `output_branch`. The runtime applies both rows atomically.
--
-- Existing single-source transforms and joins leave `output_branch`
-- NULL — the runtime branches on `widget_snapshot.kind` (or, for
-- joins, on `source_dataset_right IS NOT NULL`). The new column is
-- additive; no backfill needed.
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.transform_paths
  ADD COLUMN IF NOT EXISTS output_branch text
    CHECK (output_branch IS NULL OR output_branch IN ('matched', 'unmatched'));

COMMENT ON COLUMN public.transform_paths.output_branch IS
  'For Split transform_paths: ''matched'' (predicate IS TRUE) or ''unmatched'' (predicate IS NOT TRUE — covers FALSE + NULL). NULL for single-source transforms and joins.';

-- A given (pipeline, source, branch) triple is unique — at most one
-- matched row and one unmatched row per Split pair. Partial so it only
-- applies to Split-generated rows. The unique constraint lets the
-- runtime upsert idempotently: a re-apply finds the existing pair via
-- this index instead of spawning duplicates.
CREATE UNIQUE INDEX IF NOT EXISTS idx_transform_paths_split_unique
  ON public.transform_paths(pipeline_id, source_dataset_id, output_branch)
  WHERE output_branch IS NOT NULL;

-- Companion index for canvas-side queries: fetch both branches of a
-- Split pair given (pipeline, source) without filtering further.
CREATE INDEX IF NOT EXISTS idx_transform_paths_split_pair
  ON public.transform_paths(pipeline_id, source_dataset_id)
  WHERE output_branch IS NOT NULL;

COMMIT;

NOTIFY pgrst, 'reload schema';
