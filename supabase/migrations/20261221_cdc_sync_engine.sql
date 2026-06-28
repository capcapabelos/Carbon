-- ═══════════════════════════════════════════════════════════════════
-- 20261221_cdc_sync_engine.sql
--
-- Backing tables for the CDC streaming ENGINE (the layer the config UI of
-- 20261220_cdc_syncs.sql was greenfielded for). Three pieces:
--
--   1. cdc_syncs engine-state columns — the per-sync replication slot +
--      publication the engine resolves, the materialised output dataset id,
--      and a denormalised stream lifecycle state for the source's CDC syncs
--      tab (so the list renders without joining cdc_sync_runs).
--
--   2. cdc_sync_runs — activation history (clone of table_export_runs). One
--      row per activation attempt of a sync: the snapshot phase + the live
--      stream tail. The worker transitions queued → snapshotting → streaming
--      → failed/stopped and the UI polls for status. Structured error
--      (code + message) mirrors the Build-tab pattern.
--
--   3. cdc_source_settings — the source-level "CDC settings" card (Postgres
--      logical-replication: slot name, publication name, auto-create
--      publication, compute profile). One row per (workspace, credential).
--      Today the card's Save is a stub toast; this gives those settings a
--      home so the engine can read them (slot/publication names, auto-create).
--
-- The replication slot pins the source WAL until consumed, so a sync's slot
-- MUST be dropped on delete (the API teardown path) — this schema only holds
-- the names + cursor; the drop is the engine's job.
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DO blocks.
-- Rollback:
--   DROP TABLE IF EXISTS public.cdc_sync_runs CASCADE;
--   DROP TABLE IF EXISTS public.cdc_source_settings CASCADE;
--   ALTER TABLE public.cdc_syncs
--     DROP COLUMN IF EXISTS output_dataset_id, DROP COLUMN IF EXISTS slot_name,
--     DROP COLUMN IF EXISTS publication_name, DROP COLUMN IF EXISTS stream_state,
--     DROP COLUMN IF EXISTS confirmed_lsn, DROP COLUMN IF EXISTS snapshot_completed,
--     DROP COLUMN IF EXISTS last_error, DROP COLUMN IF EXISTS activated_at,
--     DROP COLUMN IF EXISTS last_event_at;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. cdc_syncs — engine-state columns
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.cdc_syncs
  ADD COLUMN IF NOT EXISTS output_dataset_id  uuid REFERENCES public.datasets(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS slot_name          text,
  ADD COLUMN IF NOT EXISTS publication_name   text,
  ADD COLUMN IF NOT EXISTS stream_state       text NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS confirmed_lsn      text,
  ADD COLUMN IF NOT EXISTS snapshot_completed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_error         text,
  ADD COLUMN IF NOT EXISTS activated_at       timestamptz,
  ADD COLUMN IF NOT EXISTS last_event_at      timestamptz;

-- stream_state lifecycle: inactive (config only, no slot) → snapshotting
-- (initial SELECT in flight) → streaming (tailing WAL) → failed / stopped.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cdc_syncs_stream_state_check') THEN
    ALTER TABLE public.cdc_syncs
      ADD CONSTRAINT cdc_syncs_stream_state_check
      CHECK (stream_state IN ('inactive','snapshotting','streaming','failed','stopped'));
  END IF;
  -- UNIQUE(id, workspace_id) target so cdc_sync_runs can carry a composite FK.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cdc_syncs_id_workspace_key') THEN
    ALTER TABLE public.cdc_syncs
      ADD CONSTRAINT cdc_syncs_id_workspace_key UNIQUE (id, workspace_id);
  END IF;
END $$;


-- ──────────────────────────────────────────────────────────────────
-- 2. cdc_sync_runs — activation history (mirrors table_export_runs)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cdc_sync_runs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  cdc_sync_id   uuid        NOT NULL REFERENCES public.cdc_syncs(id)  ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Canonical state machine for one activation (snapshot + stream tail).
  status        text        NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','snapshotting','streaming','failed','stopped','cancelled')),

  -- Denormalised snapshot of what was activated (survives config edits).
  slot_name        text,
  publication_name text,
  dataset_name     text,

  rows_snapshotted integer,                              -- initial SELECT row count
  events_streamed  bigint  NOT NULL DEFAULT 0,           -- WAL change events applied since activation
  last_lsn         text,                                 -- last LSN durably written + acked

  -- Structured error (set on status='failed')
  error_code    text,                                    -- prerequisite_failed | slot_conflict | connection_failed | …
  error_message text,

  started_at    timestamptz,
  finished_at   timestamptz,
  heartbeat_at  timestamptz,                             -- liveness for the subscription manager

  triggered_by  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cdc_sync_runs_sync_recent
  ON public.cdc_sync_runs(cdc_sync_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cdc_sync_runs_workspace_recent
  ON public.cdc_sync_runs(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cdc_sync_runs_status
  ON public.cdc_sync_runs(workspace_id, status);

-- Live activations (one per sync at a time) — fast lookup for the manager.
CREATE INDEX IF NOT EXISTS idx_cdc_sync_runs_live
  ON public.cdc_sync_runs(cdc_sync_id, status)
  WHERE status IN ('queued','snapshotting','streaming');

DROP TRIGGER IF EXISTS cdc_sync_runs_set_updated_at ON public.cdc_sync_runs;
CREATE TRIGGER cdc_sync_runs_set_updated_at
  BEFORE UPDATE ON public.cdc_sync_runs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.cdc_sync_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cdc_sync_runs_select ON public.cdc_sync_runs;
CREATE POLICY cdc_sync_runs_select
  ON public.cdc_sync_runs FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_sync_runs_insert ON public.cdc_sync_runs;
CREATE POLICY cdc_sync_runs_insert
  ON public.cdc_sync_runs FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_sync_runs_update ON public.cdc_sync_runs;
CREATE POLICY cdc_sync_runs_update
  ON public.cdc_sync_runs FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_sync_runs_delete ON public.cdc_sync_runs;
CREATE POLICY cdc_sync_runs_delete
  ON public.cdc_sync_runs FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- DB-level tenancy: a run's sync must belong to the run's workspace.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cdc_sync_runs_sync_workspace_fk') THEN
    ALTER TABLE public.cdc_sync_runs
      ADD CONSTRAINT cdc_sync_runs_sync_workspace_fk
      FOREIGN KEY (cdc_sync_id, workspace_id)
      REFERENCES public.cdc_syncs(id, workspace_id) ON DELETE CASCADE;
  END IF;
END $$;


-- ──────────────────────────────────────────────────────────────────
-- 3. cdc_source_settings — source-level CDC settings card (per credential)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cdc_source_settings (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  credential_id text        NOT NULL,

  -- Postgres logical-replication knobs (defaults the engine applies per sync).
  slot_name               text,
  publication_name        text,
  auto_create_publication boolean NOT NULL DEFAULT false,
  compute_profile         text,

  config        jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT cdc_source_settings_ws_cred_key UNIQUE (workspace_id, credential_id)
);

CREATE INDEX IF NOT EXISTS idx_cdc_source_settings_credential
  ON public.cdc_source_settings(credential_id);

DROP TRIGGER IF EXISTS cdc_source_settings_set_updated_at ON public.cdc_source_settings;
CREATE TRIGGER cdc_source_settings_set_updated_at
  BEFORE UPDATE ON public.cdc_source_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.cdc_source_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cdc_source_settings_select ON public.cdc_source_settings;
CREATE POLICY cdc_source_settings_select
  ON public.cdc_source_settings FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_source_settings_insert ON public.cdc_source_settings;
CREATE POLICY cdc_source_settings_insert
  ON public.cdc_source_settings FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_source_settings_update ON public.cdc_source_settings;
CREATE POLICY cdc_source_settings_update
  ON public.cdc_source_settings FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS cdc_source_settings_delete ON public.cdc_source_settings;
CREATE POLICY cdc_source_settings_delete
  ON public.cdc_source_settings FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- cdc_syncs: +9 engine-state columns (slot/publication/output dataset id/
--   stream_state lifecycle/confirmed_lsn/snapshot_completed/last_error/
--   activated_at/last_event_at) + UNIQUE(id, workspace_id).
-- cdc_sync_runs: activation state machine (1 row per activation), RLS +
--   composite FK → cdc_syncs (DB-level tenancy). Mirrors table_export_runs.
-- cdc_source_settings: source-level CDC settings card (per workspace+credential),
--   RLS. Makes the previously-stubbed Save real.
-- ═══════════════════════════════════════════════════════════════════
