-- ═══════════════════════════════════════════════════════════════════
-- 20261220_cdc_syncs.sql
--
-- CDC syncs — Change Data Capture streams from a connected relational
-- source into an output dataset. A CDC sync is configured per source
-- (the "CDC syncs" tab of a Data Connection source) and captures one
-- table's changes into a streaming output dataset.
--
-- Unlike `table_export`, a CDC sync is NOT itself a project_files
-- artifact: it's a SOURCE-scoped config (listed by credential_id, like
-- the source's syncs), and what lands in Project & Files is the OUTPUT
-- DATASET it produces (referenced here via output_dataset_file_id, set
-- once the streaming engine materialises it — null until then).
--
-- This holds the full, rich config so the sync survives independently of
-- the in-memory create flow:
--   • the captured source table (schema/table + sync_resource_id)
--   • the inferred stream schema (system cols + columns, types, prec/scale)
--   • the primary keys (editable subset of the table's PK)
--   • the throughput tier (normal / very_high) + partition count
--   • the output dataset name + its target location
--   • a `config` JSONB catch-all for forward-compat
--
-- `state` is soft-archive (archived rows drop out of the list, row kept).
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF EXISTS.
-- Rollback: DROP TABLE IF EXISTS public.cdc_syncs CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.cdc_syncs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Source connection (the list in the source's "CDC syncs" tab is keyed on this)
  credential_id   text,
  service         text,                                    -- 'postgresql', 'mysql', 'oracle', …

  -- Captured source table
  table_schema    text,
  table_name      text,
  sync_resource_id text,                                   -- e.g. 'public.test10' (schema.table)

  -- Rich stream schema: [{ "name","type","precision","scale","system" }, …]
  -- Includes the CDC system columns (__is_deleted/__timestamp/__lsn) + the
  -- inferred source columns mapped to Foundry base types.
  schema_columns  jsonb       NOT NULL DEFAULT '[]'::jsonb,

  -- Primary keys: ["modelo_id", …] (editable subset of the table's PK)
  primary_keys    jsonb       NOT NULL DEFAULT '[]'::jsonb,

  -- Throughput tier + partitioning (≈5 MB/s per partition)
  throughput      text        NOT NULL DEFAULT 'normal'
                  CHECK (throughput IN ('normal','very_high')),
  partitions      integer     NOT NULL DEFAULT 1,

  -- Output dataset (materialised by the streaming engine — file_id null until then)
  output_dataset_name    text,
  output_dataset_file_id uuid REFERENCES public.project_files(id) ON DELETE SET NULL,
  output_project_id      uuid REFERENCES public.user_projects(id) ON DELETE SET NULL,
  output_folder_id       uuid,
  output_folder_path     text,

  -- Forward-compat catch-all
  config          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  state           text        NOT NULL DEFAULT 'active'
                  CHECK (state IN ('active','archived')),

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cdc_syncs_workspace_recent
  ON public.cdc_syncs(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cdc_syncs_workspace_state
  ON public.cdc_syncs(workspace_id, state);

CREATE INDEX IF NOT EXISTS idx_cdc_syncs_credential
  ON public.cdc_syncs(credential_id);

DROP TRIGGER IF EXISTS cdc_syncs_set_updated_at ON public.cdc_syncs;
CREATE TRIGGER cdc_syncs_set_updated_at
  BEFORE UPDATE ON public.cdc_syncs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ──────────────────────────────────────────────────────────────────
-- RLS — workspace tenancy (mirrors table_exports)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.cdc_syncs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cdc_syncs_select ON public.cdc_syncs;
CREATE POLICY cdc_syncs_select
  ON public.cdc_syncs FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_syncs_insert ON public.cdc_syncs;
CREATE POLICY cdc_syncs_insert
  ON public.cdc_syncs FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_syncs_update ON public.cdc_syncs;
CREATE POLICY cdc_syncs_update
  ON public.cdc_syncs FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_syncs_delete ON public.cdc_syncs;
CREATE POLICY cdc_syncs_delete
  ON public.cdc_syncs FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: cdc_syncs (source-scoped CDC stream config).
-- Workspace scoping: workspaces → cdc_syncs (direct FK) + RLS gate on
--   user_workspace_ids() (4 policies: select/insert/update/delete).
-- NOT a project_files artifact — the OUTPUT DATASET is (output_dataset_file_id).
-- Soft archive via state='archived'. Idempotent (IF [NOT] EXISTS).
-- ═══════════════════════════════════════════════════════════════════
