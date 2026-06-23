-- ═══════════════════════════════════════════════════════════════════
-- 20261219_table_export_merge_mode.sql
--
-- Add the 'merge' export mode (FK-safe upsert by primary key) to the
-- table_exports.export_mode CHECK. Without this, saving an export with
-- export_mode='merge' violates the original 6-mode CHECK (20261213) and the
-- POST/PUT fails.
--
-- 'merge' = read the current snapshot and INSERT … ON CONFLICT (pk) DO UPDATE —
-- never truncates/deletes, so it never breaks foreign keys. The FK-safe way to
-- keep a referenced (dimension) table in sync. (Semantics live in the worker:
-- lib/workers/table-export/modes.ts.)
--
-- Idempotent: DROP CONSTRAINT IF EXISTS + ADD with the full literal set.
-- Rollback: re-add the constraint without 'merge' (and first repoint any
--   export_mode='merge' rows to a supported mode).
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.table_exports
  DROP CONSTRAINT IF EXISTS table_exports_export_mode_check;

ALTER TABLE public.table_exports
  ADD CONSTRAINT table_exports_export_mode_check CHECK (
    export_mode IN (
      'mirror',
      'full_no_truncate',
      'full_truncate',
      'incremental',
      'incremental_truncate',
      'incremental_fail_if_not_append',
      'merge'
    )
  );

NOTIFY pgrst, 'reload schema';
