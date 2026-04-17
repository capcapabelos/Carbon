-- ═══════════════════════════════════════════════════════════════════
-- 20260508_action_type_executions.sql
--
-- Audit trail for every action_type execution.  Denormalises a few
-- aggregates (items, errors, duration) so "show me the last 50 runs
-- of this action_type" and "how many times was this OT touched today"
-- are cheap index scans rather than jsonb scans.
--
-- The full report lives in `report` (jsonb) for post-hoc debugging.
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.action_type_executions (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id            uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Links
  action_type_id          uuid NOT NULL REFERENCES public.action_types(id) ON DELETE CASCADE,
  target_object_type_id   uuid REFERENCES public.object_types(id) ON DELETE SET NULL,

  -- Execution context
  executed_by             text,           -- Clerk user id who triggered the run
  execution_id            text,           -- optional workflow/run id for cross-system tracing
  service                 text NOT NULL,  -- 'supabase', 'airtable', ...
  resource                text NOT NULL,
  operation               text NOT NULL,

  -- Outcome
  succeeded               boolean NOT NULL,
  error                   text,

  -- Denormalised counters (cheap aggregates — keep in sync with `report`)
  items_produced          integer NOT NULL DEFAULT 0,
  objects_upserted        integer NOT NULL DEFAULT 0,
  objects_updated         integer NOT NULL DEFAULT 0,
  objects_skipped         integer NOT NULL DEFAULT 0,
  error_count             integer NOT NULL DEFAULT 0,
  duration_ms             integer NOT NULL DEFAULT 0,

  -- Full audit payload (ActionTypeExecutionReport)
  report                  jsonb NOT NULL DEFAULT '{}'::jsonb,

  created_at              timestamptz NOT NULL DEFAULT now()
);

-- ── Indexes for common queries ────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_ate_workspace
  ON public.action_type_executions(workspace_id);

CREATE INDEX IF NOT EXISTS idx_ate_action_type
  ON public.action_type_executions(action_type_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ate_target_ot
  ON public.action_type_executions(target_object_type_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ate_succeeded
  ON public.action_type_executions(succeeded);

CREATE INDEX IF NOT EXISTS idx_ate_created_at
  ON public.action_type_executions(created_at DESC);

-- ── RLS ───────────────────────────────────────────────────────────
ALTER TABLE public.action_type_executions ENABLE ROW LEVEL SECURITY;

-- Read/write scoped to the user's workspaces (same pattern as other
-- direct-workspace tables introduced in 20260419).
DROP POLICY IF EXISTS action_type_executions_select ON public.action_type_executions;
CREATE POLICY action_type_executions_select
  ON public.action_type_executions FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS action_type_executions_insert ON public.action_type_executions;
CREATE POLICY action_type_executions_insert
  ON public.action_type_executions FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- No UPDATE / DELETE policies: execution records are append-only by design.
