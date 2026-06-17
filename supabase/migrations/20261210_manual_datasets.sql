-- ═══════════════════════════════════════════════════════════════════
-- 20261210_manual_datasets.sql
--
-- "Enter data manually" pipeline artifact (kind='manual' on the canvas)
-- → a DELIBERATE, first-class dataset authored by hand in the Pipeline
-- Builder. No new table is needed: the data plane already has every
-- primitive this requires, so this migration only documents the seam and
-- adds one supporting index. Specifically —
--
--   · datasets.service = 'manual' already denotes a deliberate, user-
--     authored dataset (the SDK `write_table` path stamps it; see
--     lib/datasets/intermediate.ts). It is NOT an intermediate service,
--     so a manual table is browse-pickable and reusable everywhere a
--     dataset is — exactly the "reglamentario a todos los efectos"
--     behaviour we want. The manual-table editor reuses this same value.
--
--   · The authored rows persist in `dataset_rows` (dataset_id,
--     transaction_id, row_index, data) — the same JSONB row store every
--     dataset uses. Written once at Apply by the manual-table endpoint
--     (app/api/pipelines/[id]/manual-table), keyed by column NAME so the
--     standard source CTE (`(data->>'col')::type`) reads them downstream.
--
--   · Provenance is a SNAPSHOT row in `pipeline_build_transactions`
--     (type already accepts SNAPSHOT|APPEND) so the dataset participates
--     in incremental computation like any built output — its rows carry a
--     committed transaction id, visible through dataset_transactions_all.
--
-- Idempotent. Non-destructive: only adds a COMMENT + a partial index.
-- ═══════════════════════════════════════════════════════════════════

-- Enumerate manual-authored datasets per workspace cheaply (Datasets tab
-- filters, lineage). Partial → only indexes the handful of manual rows,
-- not the whole table.
CREATE INDEX IF NOT EXISTS idx_datasets_service_manual
  ON public.datasets (workspace_id)
  WHERE service = 'manual';

COMMENT ON INDEX public.idx_datasets_service_manual IS
  'Hand-authored datasets (service=manual): SDK write_table + the pipeline "Enter data manually" artifact. Deliberate/first-class, NOT intermediate.';

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + Partial index idx_datasets_service_manual on datasets(workspace_id)
--   WHERE service='manual'. No table/column/constraint added — the manual
--   table reuses datasets + dataset_rows + pipeline_build_transactions.
-- Rollback: DROP INDEX IF EXISTS public.idx_datasets_service_manual;
-- ═══════════════════════════════════════════════════════════════════
