-- ═══════════════════════════════════════════════════════════════════
-- 20260820_deployed_pipelines.sql
--
-- Pipeline Deploy — Phase A
--
-- Single table that tracks each deployment run end-to-end. The Deploy
-- panel in the right rail POSTs to /api/pipelines/<id>/deploy which
-- inserts a row here + enqueues a BullMQ job; the worker progresses
-- the `tasks` JSONB in-place and publishes updates to Redis, which a
-- per-deployment SSE endpoint streams to the frontend's DeployingView.
--
-- Shape decisions:
--   · `selected_output_ids` is a snapshot of which outputs the user
--     ticked at submit time — re-toggling on the canvas after a
--     deploy starts must NOT change what's being built.
--   · `tasks` mirrors the frontend's state machine so the SSE updates
--     can stream the full task list verbatim — no shape translation,
--     no nested polling for sub-state.
--   · `triggered_by` records the Clerk user id for audit + the future
--     "deployment history" view.
--   · `started_at` is set when the worker picks up the job (not at
--     insert time) so queue wait shows separately from execution time.
--
-- Tables:
--   deployed_pipelines — one row per deploy attempt
--
-- Prerequisites:
--   - pipelines table (any prior pipelines migration)
--   - user_workspace_ids() function (workspaces migrations)
--   - set_updated_at() trigger function (common migrations)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.deployed_pipelines CASCADE;
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. deployed_pipelines — one row per deploy attempt
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.deployed_pipelines (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id          uuid        NOT NULL REFERENCES public.pipelines(id) ON DELETE CASCADE,
  workspace_id         uuid        NOT NULL,

  status               text        NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'success', 'failed', 'cancelled')),

  -- Snapshot of the user's selection at submit time. Frozen for the
  -- lifetime of the deployment — canvas edits after this point don't
  -- mutate it.
  selected_output_ids  jsonb       NOT NULL DEFAULT '[]'::jsonb,

  -- Per-task state matching the frontend's `DeployTask` shape:
  --   [{ id, label, state, progress? }]
  -- Worker mutates via UPDATE + JSONB ops; SSE streams full snapshots.
  tasks                jsonb       NOT NULL DEFAULT '[]'::jsonb,

  started_at           timestamptz,                             -- set when worker picks up
  finished_at          timestamptz,                             -- set on success/failed/cancelled
  error_message        text,

  triggered_by         text        NOT NULL,                    -- Clerk user id
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

-- updated_at trigger — matches every other mutable table in the schema.
DROP TRIGGER IF EXISTS deployed_pipelines_updated_at ON public.deployed_pipelines;
CREATE TRIGGER deployed_pipelines_updated_at
  BEFORE UPDATE ON public.deployed_pipelines
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Hot read paths:
--   · "show me this pipeline's deployment history" → (pipeline_id, created_at DESC)
--   · workspace-wide dashboards → (workspace_id, status, created_at DESC)
--   · cancel-on-status guard inside the worker → (id, status)
CREATE INDEX IF NOT EXISTS idx_deployed_pipelines_pipeline_recent
  ON public.deployed_pipelines(pipeline_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deployed_pipelines_workspace_status_recent
  ON public.deployed_pipelines(workspace_id, status, created_at DESC);


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
-- SELECT is workspace-scoped (the panel reads history + the SSE
-- endpoint resubscribes after reconnect). Writes go through the API
-- route which inserts via supabaseRLS with the caller's context, so
-- the INSERT policy mirrors SELECT. The worker writes via the admin
-- pool (no RLS); UPDATE is allowed for the same workspace so users
-- can soft-cancel from the frontend.
ALTER TABLE public.deployed_pipelines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deployed_pipelines_select ON public.deployed_pipelines;
CREATE POLICY deployed_pipelines_select
  ON public.deployed_pipelines FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS deployed_pipelines_insert ON public.deployed_pipelines;
CREATE POLICY deployed_pipelines_insert
  ON public.deployed_pipelines FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS deployed_pipelines_update ON public.deployed_pipelines;
CREATE POLICY deployed_pipelines_update
  ON public.deployed_pipelines FOR UPDATE
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: deployed_pipelines
-- 2 indexes: pipeline_recent, workspace_status_recent
-- RLS: SELECT / INSERT / UPDATE workspace-scoped; worker uses admin
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
