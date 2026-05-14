-- ═══════════════════════════════════════════════════════════════════
-- 20260723_pipeline_joins_unique.sql
--
-- Phase 1 hardening — make the join-artifact uniqueness contract
-- atomic at the database level. The POST endpoint already de-dupes
-- on (pipeline_id, source_dataset_id, source_dataset_right) before
-- inserting, but the lookup-then-insert pattern is racy: two
-- concurrent clients can both miss the lookup and both insert,
-- producing silent duplicates that only surface on canvas reload.
--
-- This migration:
--   1. Backfills any pre-existing duplicate join rows by keeping the
--      most recent and deleting the others (cascaded through
--      `project_files` so satellite Files-tab entries go with them).
--   2. Adds a UNIQUE partial index on the join discriminator tuple.
--      Subsequent inserts hit the constraint and return Postgres
--      error 23505, which the API handler catches and converts into
--      a "return the winner" response — keeping the endpoint
--      idempotent without leaning on application-level coordination.
--
-- Scope: joins only — single-source transforms are intentionally
-- allowed to coexist multiply against the same source_dataset_id
-- (different chains, different outputs). The WHERE clause keeps the
-- index small (sparse: 1 row per join, none for transforms).
--
-- Idempotency: every statement guarded with IF NOT EXISTS / safe
-- DELETEs. Re-runs are no-ops once the index is in place.
--
-- Prerequisites:
--   - 20260722_pipeline_joins.sql (adds source_dataset_right column)
--
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_transform_paths_join_unique;
--   -- the dedup deletes are not reversible; restore from backup if
--   -- needed (orphan output datasets survive via ON DELETE SET NULL
--   -- so the materialised rows themselves aren't lost).
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Backfill — collapse pre-existing duplicates to a single row
-- ──────────────────────────────────────────────────────────────────
-- Partition rows by the join tuple, keep the most recent (newest
-- created_at; id as a stable tiebreaker), delete the rest through
-- their project_files satellite so the cascade tears down the
-- transform_paths entry cleanly.
-- output_dataset_id on the deleted rows is SET NULL'd by the
-- existing FK — those materialised datasets become unowned but
-- survive in the Files tab. Operators can clean them up via the
-- usual dataset delete flow if needed.
WITH ranked_joins AS (
  SELECT
    tp.id,
    tp.file_id,
    ROW_NUMBER() OVER (
      PARTITION BY tp.pipeline_id, tp.source_dataset_id, tp.source_dataset_right
      ORDER BY tp.created_at DESC NULLS LAST, tp.id DESC
    ) AS rn
  FROM public.transform_paths tp
  WHERE tp.source_dataset_right IS NOT NULL
),
duplicates AS (
  SELECT file_id FROM ranked_joins WHERE rn > 1
)
DELETE FROM public.project_files
 WHERE id IN (SELECT file_id FROM duplicates);


-- ──────────────────────────────────────────────────────────────────
-- 2. UNIQUE partial index — atomic dedup at the DB level
-- ──────────────────────────────────────────────────────────────────
-- Joins only (WHERE source_dataset_right IS NOT NULL). Single-source
-- transforms leave source_dataset_right NULL and therefore don't
-- enter the index — they can coexist multiply against the same
-- source_dataset_id by design.
CREATE UNIQUE INDEX IF NOT EXISTS idx_transform_paths_join_unique
  ON public.transform_paths(pipeline_id, source_dataset_id, source_dataset_right)
  WHERE source_dataset_right IS NOT NULL;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- Pre-existing duplicate join rows collapsed (most recent kept).
-- 1 UNIQUE partial index added: idx_transform_paths_join_unique on
--   (pipeline_id, source_dataset_id, source_dataset_right)
--   WHERE source_dataset_right IS NOT NULL.
-- Effect: concurrent inserts for the same join tuple now serialise
--   at the constraint — the loser receives error 23505 and the API
--   handler returns the winner's row, preserving POST idempotency.
-- ═══════════════════════════════════════════════════════════════════
