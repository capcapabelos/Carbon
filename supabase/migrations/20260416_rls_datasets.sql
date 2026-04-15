-- ═══════════════════════════════════════════════════════════════════
-- RLS for datasets + dataset_rows
-- ═══════════════════════════════════════════════════════════════════
--
-- ⚠ CROSS-MODULE IMPACT — apply deliberately
--
-- These two tables are consumed by the graphs paradigm AND by the
-- datasets/sync/ingestion pipeline. Turning on RLS here affects:
--   - every /api/datasets/* route
--   - the data-ingestion-worker
--   - the polling workers (excel, azure, hubspot, …)
--   - any place that reads dataset_rows
--
-- Workers use service_role (supabaseAdmin / workerDb pool) → they
-- bypass RLS automatically, no change needed.
--
-- User-facing routes that read datasets via `supabaseAdmin` today
-- will continue to work because service_role bypasses RLS. Only once
-- those routes migrate to `supabaseRLS` will the policies take effect
-- for them.
--
-- Recommendation: apply this migration AFTER the graphs migration
-- has been verified in production, and only once you're ready to
-- shoulder the broader surface. Until then the graphs migration
-- alone already isolates the explorer / query / import surface.
--
-- Rollback (if something breaks):
--   ALTER TABLE datasets      DISABLE ROW LEVEL SECURITY;
--   ALTER TABLE dataset_rows  DISABLE ROW LEVEL SECURITY;
-- ═══════════════════════════════════════════════════════════════════

-- ── datasets (direct user_id) ─────────────────────────────────────
ALTER TABLE datasets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "datasets_own" ON datasets;
CREATE POLICY "datasets_own" ON datasets
  FOR ALL
  TO authenticated
  USING       (user_id = (SELECT auth.jwt() ->> 'sub'))
  WITH CHECK  (user_id = (SELECT auth.jwt() ->> 'sub'));

CREATE INDEX IF NOT EXISTS datasets_user_id_idx
  ON datasets(user_id);


-- ── dataset_rows (derived via dataset_id) ─────────────────────────
-- Perf-critical: this table can hold millions of rows. Without an
-- indexed lookup on dataset_id the policy becomes a seq scan over
-- every query. We ensure the index exists.

ALTER TABLE dataset_rows ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dataset_rows_own" ON dataset_rows;
CREATE POLICY "dataset_rows_own" ON dataset_rows
  FOR ALL
  TO authenticated
  USING (
    dataset_id IN (
      SELECT id FROM datasets
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  )
  WITH CHECK (
    dataset_id IN (
      SELECT id FROM datasets
      WHERE user_id = (SELECT auth.jwt() ->> 'sub')
    )
  );

CREATE INDEX IF NOT EXISTS dataset_rows_dataset_id_idx
  ON dataset_rows(dataset_id);

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 2 tables protected: datasets, dataset_rows.
-- 2 policies created.
-- 2 supporting indexes (IF NOT EXISTS) on user_id / dataset_id.
-- ═══════════════════════════════════════════════════════════════════
