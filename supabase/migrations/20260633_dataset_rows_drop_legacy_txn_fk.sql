-- ═══════════════════════════════════════════════════════════════════
-- 20260633_dataset_rows_drop_legacy_txn_fk.sql
--
-- Bugfix: SDK `write_table` commits fail with
--   "insert or update on table 'dataset_rows' violates foreign key
--    constraint 'dataset_rows_transaction_id_fkey'"
--
-- Cause: `dataset_rows.transaction_id` carries a FK to the legacy
-- `dataset_transactions` table (polling paradigm). The SDK paradigm
-- (20260620) introduced a sibling table `sdk_dataset_transactions`
-- intentionally separate, so a successful SDK commit produces a
-- transaction id that does NOT exist in the legacy table — the FK
-- check rejects the insert.
--
-- Two writers, two transaction registries, one FK pointing at only
-- one of them = broken commits.
--
-- Fix: drop the FK. `dataset_rows.transaction_id` becomes a soft
-- reference with no DB-level integrity check. Both writers retain
-- their own atomicity guarantees:
--
--   · Polling worker — uses dataset_transactions; writes rows under
--     the same PG transaction as the txn row (DatasetWriter).
--   · SDK            — uses sdk_dataset_transactions; the commit
--     RPC (sdk_commit_dataset_transaction) holds FOR UPDATE locks
--     on both txn + dataset rows + does the row swap atomically.
--
-- Neither path deletes rows from its transaction registry, so the
-- ON DELETE CASCADE we lose is effectively unused.
--
-- Why not promote the FK to sdk_dataset_transactions instead: that
-- would break polling-worker writes the moment they land (their
-- ids live in dataset_transactions, not the SDK's). Polymorphic FKs
-- aren't a Postgres feature. Merging the two tables is a much
-- larger refactor.
--
-- Idempotent (DROP CONSTRAINT IF EXISTS). Rollback (only safe if
-- you have no SDK-committed rows; would fail otherwise):
--   ALTER TABLE public.dataset_rows
--     ADD CONSTRAINT dataset_rows_transaction_id_fkey
--       FOREIGN KEY (transaction_id)
--       REFERENCES public.dataset_transactions(id) ON DELETE CASCADE;
-- ═══════════════════════════════════════════════════════════════════


ALTER TABLE public.dataset_rows
  DROP CONSTRAINT IF EXISTS dataset_rows_transaction_id_fkey;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- ~ Removed FK dataset_rows.transaction_id → dataset_transactions(id).
--   The column stays; only the constraint goes. Both polling and SDK
--   writers continue to populate transaction_id; consumers that join
--   for audit can do so against either table by transaction_id alone.
-- ═══════════════════════════════════════════════════════════════════
