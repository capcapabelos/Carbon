-- ═══════════════════════════════════════════════════════════════════
-- 20261226_lakehouse_write_router.sql
--
-- Stage 0c · P1 — the write-router control plane (doc 04 §6).
--
-- Stage 0c inverts the source of truth: the sync writer stops landing rows in
-- hot Postgres (`dataset_rows`) and writes a snapshot straight to the Iceberg
-- lakehouse, behind one seam (lib/lakehouse/write-router.ts) that routes
-- per-writer and per-dataset to Postgres or Iceberg, flippable by a DB UPDATE.
-- This migration adds the one piece that seam needs:
--
--   lakehouse_write_flags — per-writer runtime override of the SINK mode
--     (pg / dual / iceberg_native), scoped global | workspace | dataset. A flip
--     or rollback is a one-row UPDATE, not a deploy. The compile-time default
--     and the per-writer capability ceiling (maxMode) live in
--     lib/lakehouse/writer-flags.ts; this table only carries operational
--     overrides.
--
-- Symmetric with lakehouse_read_flags (20261225). The parity evidence table for
-- the write side (full-table checksum, doc 04 §6 P2) lands with P2, not here —
-- P1 is the seam only and ships inert (every writer defaults to `pg`).
--
-- Tenancy / security:
--   Internal control-plane table, reached by the seam through the service role
--   (supabaseAdmin), which bypasses RLS. We enable RLS with deny-by-default for
--   `authenticated` so a UI session can never touch it — matching
--   lakehouse_read_flags (20261225) and iceberg_sync_log (20261223).
--
-- Prerequisites:
--   - pgcrypto for gen_random_uuid (baseline)
--
-- Rollback:
--   DROP TABLE IF EXISTS public.lakehouse_write_flags;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- lakehouse_write_flags — per-writer runtime sink-mode override
-- ──────────────────────────────────────────────────────────────────
-- Resolution (in lib/lakehouse/write-router.ts): most specific scope wins —
-- dataset override > workspace override > global override > the compile-time
-- default in lib/lakehouse/writer-flags.ts. The resolved mode is then CLAMPED
-- down to the writer's maxMode ceiling (so an oleada-2 writer can never be
-- flipped past 'pg' by a stray flag). The partial unique indexes below enforce
-- at most one row per (writer_id, scope-level).

CREATE TABLE IF NOT EXISTS public.lakehouse_write_flags (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  writer_id           text        NOT NULL,
  mode                text        NOT NULL DEFAULT 'pg'
                                  CHECK (mode IN ('pg', 'dual', 'iceberg_native')),
  -- Scope: both NULL = global; workspace set = per-workspace; dataset set =
  -- per-dataset (the most specific).
  scope_workspace_id  uuid,
  scope_dataset_id    uuid,
  note                text,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  updated_by          text
);

-- One override per scope level per writer.
CREATE UNIQUE INDEX IF NOT EXISTS lakehouse_write_flags_global_uq
  ON public.lakehouse_write_flags (writer_id)
  WHERE scope_workspace_id IS NULL AND scope_dataset_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS lakehouse_write_flags_workspace_uq
  ON public.lakehouse_write_flags (writer_id, scope_workspace_id)
  WHERE scope_workspace_id IS NOT NULL AND scope_dataset_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS lakehouse_write_flags_dataset_uq
  ON public.lakehouse_write_flags (writer_id, scope_dataset_id)
  WHERE scope_dataset_id IS NOT NULL;

-- Fast "is this dataset inverted?" lookup for the poller skip-guard (P3): any
-- non-pg flag scoped to a dataset means the async mirror must not touch it.
CREATE INDEX IF NOT EXISTS lakehouse_write_flags_dataset_mode_idx
  ON public.lakehouse_write_flags (scope_dataset_id, mode)
  WHERE scope_dataset_id IS NOT NULL;

ALTER TABLE public.lakehouse_write_flags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lakehouse_write_flags_deny ON public.lakehouse_write_flags;
CREATE POLICY lakehouse_write_flags_deny
  ON public.lakehouse_write_flags
  FOR ALL
  TO authenticated
  USING      (false)
  WITH CHECK (false);


-- Let PostgREST (supabaseAdmin) discover the new table.
NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + lakehouse_write_flags  (+ 3 partial unique idx + 1 dataset-mode idx)  + deny RLS
-- Idempotent: IF NOT EXISTS throughout.
-- ═══════════════════════════════════════════════════════════════════
