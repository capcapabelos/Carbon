-- Stage 1 · Fase 2 (WS4) — Iceberg row-identity capability flag.
--
-- Marks which succeeded Iceberg snapshots carry the reserved identity columns
-- (__row_index / __row_id). This is the capability gate: identity-needing readers
-- (keyset pagination / id resolution, e.g. objects.sync, the STRICT interactive
-- readers in Fase 3) only serve from Iceberg once a dataset's latest succeeded
-- snapshot has_identity = true. Until a dataset is re-snapshotted with identity
-- (scripts/backfill-iceberg.ts --identity), such readers stay on Postgres — the
-- read endpoint rejects ordered/keyset reads on an identity-less table, and the
-- read-router falls back to PG.
--
-- Backfill-safe: defaults false, so every PRE-Fase-2 snapshot is correctly marked
-- identity-less; the Fase-2 mirror + native writers set it true going forward.

ALTER TABLE public.iceberg_sync_log
  ADD COLUMN IF NOT EXISTS has_identity boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.iceberg_sync_log.has_identity IS
  'Fase 2: true when this snapshot carries the reserved __row_index/__row_id '
  'identity columns. Identity-needing readers gate on the latest succeeded '
  'snapshot having this set.';
