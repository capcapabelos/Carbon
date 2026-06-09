-- ═══════════════════════════════════════════════════════════════════
-- 20261122_map_layers.sql
--
-- Persistence for the Map app's imported layers.
--
-- The Map is a single workspace-global globe (not a per-project artifact
-- like graphs/dashboards), so a workspace has ONE implicit map and its
-- layers are stored flat here, one row per imported object type. The
-- UNIQUE (workspace_id, object_type_id) mirrors the in-memory rule:
-- every object of the same type lands in the SAME layer.
--
-- A layer is a SELECTION DEFINITION, not a snapshot of objects:
--   · all_objects = true  → the whole type is on the map; points are
--     resolved live from objects_resolved at load time.
--   · all_objects = false → only object_ids are on the map; those are
--     re-hydrated (by id) at load time.
-- So the map always reflects current object data. type_name/color/icon/
-- object_count are a denormalised DISPLAY snapshot (kept so the layers
-- panel renders without a join; refreshed whenever the layer is re-saved).
--
-- Prerequisites:
--   - object_types table (ontology migrations)
--   - user_workspace_ids() function (workspaces migrations)
--   - set_updated_at() trigger function (common migrations)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.map_layers CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. map_layers — one row per imported object type, per workspace
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.map_layers (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    uuid        NOT NULL,

  -- The imported object type. ON DELETE CASCADE so trashing a type also
  -- removes its layer (no orphan layers pointing at nothing).
  object_type_id  uuid        NOT NULL REFERENCES public.object_types(id) ON DELETE CASCADE,

  -- Selection definition. `all_objects` → whole type; else `object_ids`
  -- is the explicit pick (resolved live at load, never a stale snapshot).
  all_objects     boolean     NOT NULL DEFAULT true,
  object_ids      jsonb       NOT NULL DEFAULT '[]'::jsonb,

  visible         boolean     NOT NULL DEFAULT true,

  -- Denormalised display snapshot — lets the layers panel render the row
  -- (icon swatch + name + "N objects") without joining object_types.
  type_name       text,
  type_color      text,
  type_icon       text,
  object_count    integer     NOT NULL DEFAULT 0,

  created_by      text        NOT NULL,                  -- Clerk user id
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  -- One layer per object type per workspace (the "same type → same item"
  -- rule), so re-importing a type upserts its existing layer.
  UNIQUE (workspace_id, object_type_id)
);

-- updated_at trigger — matches every other mutable table in the schema.
DROP TRIGGER IF EXISTS map_layers_updated_at ON public.map_layers;
CREATE TRIGGER map_layers_updated_at
  BEFORE UPDATE ON public.map_layers
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Hot read path: load every layer for the workspace, oldest first.
CREATE INDEX IF NOT EXISTS idx_map_layers_workspace_created
  ON public.map_layers(workspace_id, created_at);


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.map_layers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS map_layers_select ON public.map_layers;
CREATE POLICY map_layers_select
  ON public.map_layers FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS map_layers_insert ON public.map_layers;
CREATE POLICY map_layers_insert
  ON public.map_layers FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS map_layers_update ON public.map_layers;
CREATE POLICY map_layers_update
  ON public.map_layers FOR UPDATE
  TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS map_layers_delete ON public.map_layers;
CREATE POLICY map_layers_delete
  ON public.map_layers FOR DELETE
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: map_layers (one row per object type per workspace)
-- 1 index: workspace_created
-- RLS: SELECT / INSERT / UPDATE / DELETE workspace-scoped
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
