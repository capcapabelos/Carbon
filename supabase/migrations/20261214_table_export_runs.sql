-- ═══════════════════════════════════════════════════════════════════
-- 20261214_table_export_runs.sql
--
-- Build/run tracking for table exports — the canonical state machine for a
-- single "Run" of a table_export. Mirrors the deployed_pipelines pattern:
-- the API inserts a row (status='queued') + enqueues a BullMQ job; the
-- worker transitions queued → running → succeeded/failed and the UI's
-- Build tab polls GET /api/table-exports/runs/<id> for live status.
--
-- One row per Run. The worker writes the terminal status, the row count,
-- and a structured error (code + message + affected columns) so the Build
-- tab can surface the Foundry-style error types (type mismatch, missing
-- columns, column-name mismatch, unsupported type, file format, …).
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF EXISTS.
-- Rollback: DROP TABLE IF EXISTS public.table_export_runs CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.table_export_runs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  export_id     uuid        NOT NULL REFERENCES public.table_exports(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id)    ON DELETE CASCADE,

  -- Canonical state machine — values mirror the Build tab's BuildInfo.status
  status        text        NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','running','succeeded','failed','cancelled')),

  -- Denormalised snapshot of what was run (so the Build tab renders without
  -- re-joining table_exports, and so history survives config edits).
  export_mode   text,
  destination   text,                                  -- "schema"."table"
  dataset_name  text,

  rows_exported integer,

  -- Structured error (set on status='failed')
  error_code    text,                                  -- table_not_found | column_name_mismatch | type_mismatch | …
  error_message text,
  error_columns jsonb,                                 -- affected column names, when applicable

  started_at    timestamptz,
  finished_at   timestamptz,

  triggered_by  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_table_export_runs_export_recent
  ON public.table_export_runs(export_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_table_export_runs_workspace_recent
  ON public.table_export_runs(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_table_export_runs_status
  ON public.table_export_runs(workspace_id, status);

DROP TRIGGER IF EXISTS table_export_runs_set_updated_at ON public.table_export_runs;
CREATE TRIGGER table_export_runs_set_updated_at
  BEFORE UPDATE ON public.table_export_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();


-- ── RLS — workspace tenancy ──
ALTER TABLE public.table_export_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS table_export_runs_select ON public.table_export_runs;
CREATE POLICY table_export_runs_select
  ON public.table_export_runs FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS table_export_runs_insert ON public.table_export_runs;
CREATE POLICY table_export_runs_insert
  ON public.table_export_runs FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS table_export_runs_update ON public.table_export_runs;
CREATE POLICY table_export_runs_update
  ON public.table_export_runs FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS table_export_runs_delete ON public.table_export_runs;
CREATE POLICY table_export_runs_delete
  ON public.table_export_runs FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ── Tenancy hardening ──
-- Enforce at the DB level that a run's export belongs to the run's workspace
-- (defence-in-depth beyond the API/RLS check). Requires a UNIQUE(id,
-- workspace_id) target on table_exports for the composite FK.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'table_exports_id_workspace_key') THEN
    ALTER TABLE public.table_exports
      ADD CONSTRAINT table_exports_id_workspace_key UNIQUE (id, workspace_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'table_export_runs_export_workspace_fk') THEN
    ALTER TABLE public.table_export_runs
      ADD CONSTRAINT table_export_runs_export_workspace_fk
      FOREIGN KEY (export_id, workspace_id)
      REFERENCES public.table_exports(id, workspace_id) ON DELETE CASCADE;
  END IF;
END $$;


NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- 1 table created: table_export_runs (build/run tracking, 1 row per Run)
-- Workspace scoping via user_workspace_ids() (4 RLS policies) + composite
-- FK (export_id, workspace_id) → table_exports for DB-level tenancy.
-- ═══════════════════════════════════════════════════════════════════
