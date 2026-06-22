-- ═══════════════════════════════════════════════════════════════════
-- 20261215_schedules.sql
--
-- Schedules — build automation/orchestration configs.
--
-- A schedule defines WHEN (event=resource update / time / manual) and HOW
-- (build type, scope) a set of TARGET data resources and their dependencies
-- are rebuilt. It is NOT a project_files
-- artifact: schedules are build-orchestration configs surfaced per-resource
-- in the graph's Schedules sidebar, not browsed in the Files tree.
--
-- Resource roles are stored as JSONB ref arrays ({id,type,name}) plus a
-- denormalised resource_ids text[] (GIN-indexed) so "which schedules touch
-- resource X?" is a cheap `resource_ids @> ARRAY[X]` lookup. `id` is the
-- canonical artifact id (datasets.id / project_files.id / …), not the
-- ephemeral canvas node id.
--
-- Workspace tenancy mirrors table_exports:
--   workspace_id → workspaces (RLS scope)
--   graph_file_id → project_files (optional: the canvas it was configured on)
--
-- Idempotent. Rollback: DROP TABLE IF EXISTS public.schedules CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.schedules (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  graph_file_id   uuid        REFERENCES public.project_files(id) ON DELETE SET NULL,

  name            text        NOT NULL,
  description     text,

  -- Build semantics
  build_type      text        NOT NULL DEFAULT 'selected'
                  CHECK (build_type IN ('selected', 'connecting')),
  trigger_type    text        NOT NULL DEFAULT 'update'
                  CHECK (trigger_type IN ('update', 'time', 'manual')),
  scope           text        NOT NULL DEFAULT 'user'
                  CHECK (scope IN ('user', 'project')),
  include_upstream  boolean   NOT NULL DEFAULT false,

  -- Resource role refs: [{ "id": "<artifactId>", "type": "...", "name": "..." }]
  targets         jsonb       NOT NULL DEFAULT '[]'::jsonb,
  triggers        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  excluded        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- Denormalised flat list of every artifact id this schedule references.
  resource_ids    text[]      NOT NULL DEFAULT '{}',

  -- Rich-metadata catch-all: time config ({every,unit,hour,minute,meridiem,
  -- timezone}), waitForAll, excludeSome, projectScope {included,excluded}, …
  config          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  state           text        NOT NULL DEFAULT 'active'
                  CHECK (state IN ('active', 'archived')),

  created_by      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_schedules_workspace_recent
  ON public.schedules(workspace_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_schedules_workspace_state
  ON public.schedules(workspace_id, state);

CREATE INDEX IF NOT EXISTS idx_schedules_graph_file
  ON public.schedules(graph_file_id);

-- Fast "schedules touching resource X" lookup.
CREATE INDEX IF NOT EXISTS idx_schedules_resource_ids
  ON public.schedules USING gin (resource_ids);

DROP TRIGGER IF EXISTS schedules_set_updated_at ON public.schedules;
CREATE TRIGGER schedules_set_updated_at
  BEFORE UPDATE ON public.schedules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── RLS — workspace tenancy ──
ALTER TABLE public.schedules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS schedules_select ON public.schedules;
CREATE POLICY schedules_select ON public.schedules FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS schedules_insert ON public.schedules;
CREATE POLICY schedules_insert ON public.schedules FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS schedules_update ON public.schedules;
CREATE POLICY schedules_update ON public.schedules FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS schedules_delete ON public.schedules;
CREATE POLICY schedules_delete ON public.schedules FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

NOTIFY pgrst, 'reload schema';
