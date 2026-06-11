-- ═══════════════════════════════════════════════════════════════════
-- 20261128_incremental_execution.sql
--
-- Substrate for incremental pipeline computation (Fase A).
--
-- Builds on primitives that already exist (`dataset_rows.transaction_id`
-- per-row provenance, the append write strategies, readMode.ts
-- propagation). Three pieces:
--
--   1. `pipeline_build_transactions` — a clean, owned registry for the
--      transactions a pipeline BUILD emits (one per materialised output
--      per build: SNAPSHOT for a full rebuild, APPEND for a delta).
--      Pipeline materialisation used to stamp `dataset_rows.transaction_id`
--      with a loose UUID and no registry row; now it writes a real row
--      here so DOWNSTREAM artifacts can read the build's output as a
--      delta. Owned schema (vs the dashboard-created legacy table) so
--      writes are safe + reproducible from git.
--
--   2. `dataset_transactions_all` — a writer-agnostic VIEW unifying the
--      THREE registries (legacy polling `dataset_transactions`, SDK
--      `sdk_dataset_transactions`, and `pipeline_build_transactions`).
--      The delta resolver reads committed_at + type through this view
--      and never cares which writer produced a row.
--
--   3. `datasets.source_watermark` — per produced dataset, the upper
--      bound (build-start time) of the last delta window consumed from
--      its source. The next incremental build reads transactions
--      committed in (source_watermark, now]. NULL = never built
--      incrementally → first incremental build reads everything (a full
--      append into the empty output), deltas thereafter. Lives WITH the
--      dataset it describes — no separate watermark table.
-- ═══════════════════════════════════════════════════════════════════

-- 1. Owned transaction registry for pipeline builds.
CREATE TABLE IF NOT EXISTS public.pipeline_build_transactions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id    uuid        NOT NULL REFERENCES public.datasets(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL,
  -- SNAPSHOT = the build fully replaced the output; APPEND = it added a
  -- delta on top. Mirrors the Foundry vocabulary the delta resolver speaks.
  type          text        NOT NULL CHECK (type IN ('SNAPSHOT', 'APPEND')),
  status        text        NOT NULL DEFAULT 'committed'
                            CHECK (status IN ('open', 'committed', 'aborted')),
  row_count     integer     NOT NULL DEFAULT 0,
  committed_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Hot path: "transactions on this dataset committed after watermark".
CREATE INDEX IF NOT EXISTS idx_pipeline_build_txn_dataset_committed
  ON public.pipeline_build_transactions (dataset_id, committed_at);

COMMENT ON TABLE public.pipeline_build_transactions IS
  'Transactions emitted by pipeline builds (one per materialised output per build). SNAPSHOT = full replace, APPEND = delta. Unioned into dataset_transactions_all so downstream artifacts can delta off a build output.';

-- 2. Per-produced-dataset delta watermark.
ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS source_watermark timestamptz;

COMMENT ON COLUMN public.datasets.source_watermark IS
  'Incremental computation watermark: the (build-start) upper bound of the last delta window consumed from this dataset''s source. NULL = full-snapshot baseline; next incremental build reads (source_watermark, now].';

-- 3. Unified, writer-agnostic transaction view.
--    type normalises to the Foundry vocabulary: the SDK kernel only does
--    whole-table replaces today (`mode = 'replace'`) → SNAPSHOT; the
--    legacy + pipeline tables already carry SNAPSHOT / APPEND. Only
--    `committed_at` matters to the delta window — open / aborted
--    transactions have a NULL committed_at and so fall out of every
--    `committed_at > low AND committed_at <= high` filter for free.
CREATE OR REPLACE VIEW public.dataset_transactions_all AS
  SELECT id AS transaction_id, dataset_id, type AS type, status, committed_at
    FROM public.dataset_transactions
  UNION ALL
  SELECT id AS transaction_id, dataset_id,
         CASE WHEN mode = 'replace' THEN 'SNAPSHOT' ELSE 'APPEND' END AS type,
         status, committed_at
    FROM public.sdk_dataset_transactions
  UNION ALL
  SELECT id AS transaction_id, dataset_id, type AS type, status, committed_at
    FROM public.pipeline_build_transactions;

COMMENT ON VIEW public.dataset_transactions_all IS
  'Writer-agnostic union of dataset_transactions (polling) + sdk_dataset_transactions (SDK) + pipeline_build_transactions (pipeline builds). Used by incremental computation to resolve committed_at/type for a dataset''s transactions regardless of writer.';
