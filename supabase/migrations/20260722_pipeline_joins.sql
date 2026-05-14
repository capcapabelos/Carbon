-- ═══════════════════════════════════════════════════════════════════
-- 20260722_pipeline_joins.sql
--
-- Phase 1 of Pipeline Joins MVP. Extends the `transform_paths` artifact
-- introduced in 20260721 so a single row can also represent a join
-- between two input datasets, not just a single-source transform stack.
--
-- Mental model:
--   single transform_path:  source_dataset_id (L) → output_dataset
--   join transform_path:    source_dataset_id (L) + source_dataset_right (R) → output_dataset
--
-- Discriminator: nullability. `source_dataset_right IS NOT NULL` ⇒
-- the widget_snapshot carries a JoinSpec (`{ kind: 'join', joinType,
-- conditions, ... }`) and is materialised by `lib/pipelines/compilers/
-- join.ts` instead of the regular transform stack compiler. No explicit
-- `kind` column — nullability is unambiguous and avoids the two-source-
-- of-truth problem.
--
-- Re-Apply semantics: identical to single-source transform_paths.
-- Update-in-place against the same output_dataset_id; downstream canvas
-- connections keep their references.
--
-- Scope (MVP, 6 join types): Inner, Left, Outer, Anti, Semi, Cross.
-- Right join is intentionally omitted — `A RIGHT B ≡ B LEFT A`, the
-- Join builder UI's Swap button covers the case.
--
-- Side-effects: none — additive ALTER on transform_paths only.
--
-- Prerequisites:
--   - 20260721_transform_paths.sql (creates transform_paths + indexes
--                                    + RLS we extend here)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_transform_paths_source_dataset_right;
--   ALTER TABLE public.transform_paths DROP COLUMN IF EXISTS source_dataset_right;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. transform_paths.source_dataset_right — second input (joins only)
-- ──────────────────────────────────────────────────────────────────
-- Nullable: a regular single-source transform_path leaves it NULL. ON
-- DELETE CASCADE matches the left-side semantics from 20260721 — if
-- either input dataset is deleted the dependent join artifact goes
-- with it (its output_dataset is then SET NULL via the existing FK).
ALTER TABLE public.transform_paths
  ADD COLUMN IF NOT EXISTS source_dataset_right uuid
    REFERENCES public.datasets(id) ON DELETE CASCADE;


-- ──────────────────────────────────────────────────────────────────
-- 2. Index — "list transform_paths fed by this dataset on the right"
-- ──────────────────────────────────────────────────────────────────
-- Mirrors the existing idx_transform_paths_source_dataset on the left
-- side. Partial because the column is null on the majority of rows
-- (regular transforms vastly outnumber joins) — keeps the index small
-- and only useful entries indexed.
CREATE INDEX IF NOT EXISTS idx_transform_paths_source_dataset_right
  ON public.transform_paths(source_dataset_right)
  WHERE source_dataset_right IS NOT NULL;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 column added:  transform_paths.source_dataset_right (uuid, nullable,
--                  FK → datasets ON DELETE CASCADE)
-- 1 index added:   idx_transform_paths_source_dataset_right (partial)
-- 0 RLS changes:   existing workspace_id-based policies already cover
--                  rows with a non-null right source.
-- 0 trigger changes.
-- 0 CHECK constraints: a `source_dataset_right = source_dataset_id`
--   self-join is permissible (a dataset CAN be joined to itself, e.g.
--   parent-child hierarchies). The compiler aliases the two sides
--   distinctly to avoid SQL ambiguity.
-- Idempotency: ADD COLUMN IF NOT EXISTS + CREATE INDEX IF NOT EXISTS.
-- ═══════════════════════════════════════════════════════════════════
