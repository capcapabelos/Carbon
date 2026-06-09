-- ═══════════════════════════════════════════════════════════════════
-- 20261123_map_shapes.sql
--
-- Persistence for shapes the user DRAWS on the Map app's globe (polygon,
-- lasso, rectangle, circle, line, point). Like map_layers, the Map is a
-- single workspace-global globe, so shapes are stored flat here — one row
-- per drawn shape, workspace-scoped — and reload on refresh exactly where
-- they were committed.
--
-- A shape is stored as a GeoJSON GEOMETRY (Polygon / LineString / Point),
-- which covers every kind:
--   · polygon / lasso / rectangle → Polygon
--   · line                        → LineString
--   · point                       → Point
--   · circle                      → Point (centre) + meta.radius_m
-- Kind-specific extras (circle radius, future styling) live in `meta`.
--
-- Prerequisites:
--   - user_workspace_ids() function (workspaces migrations)
--   - set_updated_at() trigger function (common migrations)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.map_shapes CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. map_shapes — one row per drawn shape, per workspace
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.map_shapes (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL,

  -- Which marker tool drew it. Constrained so the 6 known kinds are the
  -- only ones that can land here; widen the CHECK to add a tool.
  kind          text        NOT NULL DEFAULT 'polygon'
                  CHECK (kind IN ('polygon', 'lasso', 'rectangle', 'circle', 'line', 'point')),

  -- GeoJSON geometry object: { type: 'Polygon'|'LineString'|'Point',
  -- coordinates: [...] }. The single source of truth for where the shape sits.
  geometry      jsonb       NOT NULL,

  -- Kind-specific extras (circle radius_m, styling later). Never null so the
  -- client can read it without guarding.
  meta          jsonb       NOT NULL DEFAULT '{}'::jsonb,

  -- Optional label + colour override (defaults applied client-side).
  name          text,
  color         text,

  created_by    text        NOT NULL,                  -- Clerk user id
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- updated_at trigger — matches every other mutable table in the schema.
DROP TRIGGER IF EXISTS map_shapes_updated_at ON public.map_shapes;
CREATE TRIGGER map_shapes_updated_at
  BEFORE UPDATE ON public.map_shapes
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Hot read path: load every shape for the workspace, oldest first.
CREATE INDEX IF NOT EXISTS idx_map_shapes_workspace_created
  ON public.map_shapes(workspace_id, created_at);


-- ──────────────────────────────────────────────────────────────────
-- 2. RLS — workspace tenancy (identical shape to map_layers)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.map_shapes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS map_shapes_select ON public.map_shapes;
CREATE POLICY map_shapes_select
  ON public.map_shapes FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS map_shapes_insert ON public.map_shapes;
CREATE POLICY map_shapes_insert
  ON public.map_shapes FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS map_shapes_update ON public.map_shapes;
CREATE POLICY map_shapes_update
  ON public.map_shapes FOR UPDATE
  TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS map_shapes_delete ON public.map_shapes;
CREATE POLICY map_shapes_delete
  ON public.map_shapes FOR DELETE
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: map_shapes (one row per drawn shape per workspace)
-- 1 index: workspace_created
-- RLS: SELECT / INSERT / UPDATE / DELETE workspace-scoped
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
