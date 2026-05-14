-- ═══════════════════════════════════════════════════════════════════
-- 20260803_ml_lineage.sql
--
-- Phase ML.3 — Provenance: which data trained which model
--
-- Single table that captures the data → model edge: every model
-- version is linked to one or more dataset snapshots, each tagged
-- with a role (training / validation / test / reference).
--
-- Why a normalized table instead of JSONB on ml_model_versions:
--   · Reverse queries: "which models were trained on this dataset?"
--     becomes WHERE dataset_id = X — indexable.
--   · Branch-scoped queries: "which models came from branch X?"
--     becomes WHERE branch_id = X — also indexable.
--   · Compliance: the dataset_txn_id pins the EXACT snapshot of
--     the data at training time. With branches and overlays in
--     play, "I trained on customers" is ambiguous; "I trained on
--     customers @ txn d4f9..." is reproducible.
--   · Multi-dataset training: a model can pull from N datasets
--     (features from one, labels from another). One row per edge.
--
-- Branch awareness: branch_id is captured at link time from the
-- JWT claim `br`. Even if the branch is later archived/reaped,
-- this row keeps the breadcrumb (ON DELETE SET NULL on branch FK).
--
-- Tables:
--   ml_model_training_data — one row per (version, dataset, role)
--
-- Prerequisites:
--   - 20260800_ml_models.sql                    (ml_model_versions)
--   - 20260650_workspace_branches.sql           (workspace_branches)
--   - dataset tables (datasets, sdk_dataset_transactions)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.ml_model_training_data CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_model_training_data — provenance edges
-- ──────────────────────────────────────────────────────────────────
-- PK = (model_version_id, dataset_id, role) so a single dataset
-- can play multiple roles for one version (training + validation
-- splits from the same source) without duplicating storage.
--
-- dataset_txn_id pins the snapshot. NULL is allowed because not
-- every dataset has SDK transactions yet (older datasets) and
-- because branch reads can resolve to multiple txns; the SDK
-- captures the most-recent committed txn at training time when
-- it's available.
CREATE TABLE IF NOT EXISTS public.ml_model_training_data (
  model_version_id  uuid        NOT NULL REFERENCES public.ml_model_versions(id)         ON DELETE CASCADE,
  dataset_id        uuid        NOT NULL REFERENCES public.datasets(id)                  ON DELETE CASCADE,
  role              text        NOT NULL CHECK (role IN ('training', 'validation', 'test', 'reference')),

  workspace_id      uuid        NOT NULL,                                                -- denormalized for RLS

  -- The exact transaction the data was at when training started.
  -- ON DELETE SET NULL so we keep the lineage edge even if the txn
  -- row is later cleaned up (rare; mostly forensic resilience).
  dataset_txn_id    uuid        REFERENCES public.sdk_dataset_transactions(id)           ON DELETE SET NULL,

  -- Branch context. SET NULL preserves the breadcrumb past archive.
  branch_id         uuid        REFERENCES public.workspace_branches(id)                 ON DELETE SET NULL,

  -- Free-form provenance metadata (e.g. row filter applied, sample
  -- ratio, column subset). Adapter-specific.
  metadata          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  recorded_at       timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (model_version_id, dataset_id, role)
);

-- Reverse lookup: "which models used this dataset?"
CREATE INDEX IF NOT EXISTS idx_ml_lineage_dataset
  ON public.ml_model_training_data(dataset_id, recorded_at DESC);

-- Branch-scoped lookup: "which models came from this branch?"
CREATE INDEX IF NOT EXISTS idx_ml_lineage_branch
  ON public.ml_model_training_data(branch_id, recorded_at DESC)
  WHERE branch_id IS NOT NULL;

-- Workspace-wide lineage explorer (graph view, etc.).
CREATE INDEX IF NOT EXISTS idx_ml_lineage_workspace_recent
  ON public.ml_model_training_data(workspace_id, recorded_at DESC);

-- Snapshot-level lookup: "what did this txn produce in terms of models?"
CREATE INDEX IF NOT EXISTS idx_ml_lineage_txn
  ON public.ml_model_training_data(dataset_txn_id)
  WHERE dataset_txn_id IS NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy (deny-all writes; mutations via RPC)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.ml_model_training_data ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_lineage_select ON public.ml_model_training_data;
CREATE POLICY ml_lineage_select
  ON public.ml_model_training_data FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_lineage_deny_writes ON public.ml_model_training_data;
CREATE POLICY ml_lineage_deny_writes
  ON public.ml_model_training_data FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: ml_model_training_data
-- 4 indexes: dataset, branch (partial), workspace_recent, txn (partial)
-- RLS: SELECT workspace-scoped, writes denied (mutations via RPC
--   ml_link_training_data in 20260805)
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
