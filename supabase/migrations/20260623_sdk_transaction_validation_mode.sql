-- ═══════════════════════════════════════════════════════════════════
-- 20260623_sdk_transaction_validation_mode.sql
--
-- Phase 4 of the schema-enforcement paradigm: SDK writes become
-- honest about the destination's declared shape.
--
-- Until now the SDK was the only major writer NOT plugged into the
-- canonicalize/version/impact pipeline. It wrote rows but didn't
-- check them against `datasets.schema`, so a notebook could
-- (silently) push columns that don't exist or types that contradict
-- the declared shape, leaving the rest of the platform talking to
-- a `datasets.schema` that lies about the data underneath.
--
-- This migration adds the per-transaction validation policy.
--
--   strict   (default)  — at commit time, the staged rows' inferred
--                         column shape MUST match `datasets.schema`
--                         within compatGroup tolerance. If not,
--                         commit fails with SCHEMA_MISMATCH and the
--                         dataset's data is unchanged. Bootstrap:
--                         when `datasets.schema` is empty (first
--                         write to a fresh dataset), strict still
--                         seeds it from inference once.
--
--   evolve              — at commit time, accept whatever shape the
--                         staged rows infer to, update
--                         `datasets.schema`, and emit a new
--                         dataset_schema_versions row with
--                         origin='sdk'. Phase 3e will surface a
--                         breaking-impact warning to operators if
--                         consumers are affected.
--
-- The mode is set on transaction open (via the `validation` field of
-- the open-transaction body) and persisted here so the commit
-- endpoint can read it without trusting body-side state. Callers
-- that don't specify get 'strict' by default.
--
-- Idempotency: every statement uses IF NOT EXISTS / OR REPLACE-ish.
--
-- Rollback:
--   ALTER TABLE public.sdk_dataset_transactions
--     DROP COLUMN IF EXISTS validation_mode;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.sdk_dataset_transactions
  ADD COLUMN IF NOT EXISTS validation_mode text NOT NULL DEFAULT 'strict';

-- Defer the CHECK constraint to a separate ALTER so the IF NOT
-- EXISTS pattern works cleanly. Postgres doesn't have IF NOT EXISTS
-- on ADD CONSTRAINT directly, so we drop-then-add (safe — no
-- existing rows can violate this since we just defaulted them all
-- to 'strict').
ALTER TABLE public.sdk_dataset_transactions
  DROP CONSTRAINT IF EXISTS sdk_dataset_transactions_validation_mode_check;
ALTER TABLE public.sdk_dataset_transactions
  ADD CONSTRAINT sdk_dataset_transactions_validation_mode_check
    CHECK (validation_mode IN ('strict', 'evolve'));


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 column on sdk_dataset_transactions: validation_mode
-- + 1 CHECK constraint enforcing the 2-element vocabulary
-- + Default 'strict' so existing rows + future opens without explicit
--   policy land safely on the consistent path.
-- ═══════════════════════════════════════════════════════════════════
