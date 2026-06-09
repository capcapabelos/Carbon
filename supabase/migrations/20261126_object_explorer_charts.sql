-- ═══════════════════════════════════════════════════════════════════
-- 20261126_object_explorer_charts.sql
--
-- Persistence for the Object Explorer's per-object-type chart layout.
--
-- When a user analyses an object type in the Explore view, they author a
-- set of charts (Distribution / Timeline / Pie / Stats table / Grid plot /
-- Map …) each with an exact configuration. Hitting "Save" persists that
-- whole set here — ONE ROW PER CHART, ordered by `position`, scoped to the
-- object type being explored. Re-opening the type rehydrates the layout.
--
-- A row is a self-contained chart DEFINITION (the `chart` jsonb), not a
-- snapshot of data: the property reference + full config live in `chart`,
-- and the distributions are recomputed live from the sample at load time.
-- So the charts always reflect current object data.
--
-- Workspace-shared (not per-user): the analysis layout belongs to the
-- object type, like map_layers belongs to the type. `created_by` records
-- the last author.
--
-- Prerequisites:
--   - object_types table (ontology migrations)
--   - user_workspace_ids() function (workspaces migrations)
--   - set_updated_at() trigger function (common migrations)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.object_explorer_charts CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. object_explorer_charts — one row per chart, per object type
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.object_explorer_charts (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL,

  -- The object type being explored (the host of this analysis layout).
  -- ON DELETE CASCADE so trashing a type also removes its saved charts.
  object_type_id  uuid        NOT NULL REFERENCES public.object_types(id) ON DELETE CASCADE,

  -- Order of the chart in the collage.
  position        integer     NOT NULL DEFAULT 0,

  -- Self-contained chart definition (denormalised snapshot):
  --   { typeId, typeName, typeIcon, typeColor,
  --     prop:  { id, column_name, display_name, data_type, role, ... },
  --     config:{ chartType, displayAs, sortBy, yProperty, interval, binCount,
  --              bucket, rangeMin, rangeMax, dateStart, dateEnd,
  --              colorScale, xLimit, yLimit, showValueLabels } }
  -- `typeId` may differ from `object_type_id` (a chart on a LINKED type).
  chart           jsonb       NOT NULL DEFAULT '{}'::jsonb,

  created_by      text        NOT NULL,                  -- Clerk user id
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- updated_at trigger — matches every other mutable table in the schema.
DROP TRIGGER IF EXISTS object_explorer_charts_updated_at ON public.object_explorer_charts;
CREATE TRIGGER object_explorer_charts_updated_at
  BEFORE UPDATE ON public.object_explorer_charts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Hot read path: load every chart for a type, in display order.
CREATE INDEX IF NOT EXISTS idx_object_explorer_charts_type_position
  ON public.object_explorer_charts(object_type_id, position);


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.object_explorer_charts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS object_explorer_charts_select ON public.object_explorer_charts;
CREATE POLICY object_explorer_charts_select
  ON public.object_explorer_charts FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS object_explorer_charts_insert ON public.object_explorer_charts;
CREATE POLICY object_explorer_charts_insert
  ON public.object_explorer_charts FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS object_explorer_charts_update ON public.object_explorer_charts;
CREATE POLICY object_explorer_charts_update
  ON public.object_explorer_charts FOR UPDATE
  TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS object_explorer_charts_delete ON public.object_explorer_charts;
CREATE POLICY object_explorer_charts_delete
  ON public.object_explorer_charts FOR DELETE
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: object_explorer_charts (one row per chart per object type)
-- 1 index: (object_type_id, position)
-- RLS: SELECT / INSERT / UPDATE / DELETE workspace-scoped
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
