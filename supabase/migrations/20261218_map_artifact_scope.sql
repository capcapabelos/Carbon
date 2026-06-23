-- ═══════════════════════════════════════════════════════════════════
-- 20261218_map_artifact_scope.sql
--
-- Scope the Map app's persisted state to a SAVED map artifact.
--
-- Until now map_layers / map_shapes were a single workspace-global globe
-- (see 20261122 / 20261123): every layer and shape was shared by every
-- map and by the unsaved scratch canvas. That made the scratch canvas
-- non-ephemeral — work done before "Save new…" survived a remount because
-- it had been written to the shared store and was re-hydrated on load.
--
-- The correct model: the unsaved canvas is in-memory only (never touches
-- these tables), and each saved map persists its OWN layers/shapes keyed
-- by its project_files id. `map_file_id` carries that key.
--
--   · map_file_id IS NULL  → legacy global rows (pre-this-migration). No
--     longer read by the app; left in place (non-destructive).
--   · map_file_id = <uuid> → the saved map artifact the row belongs to.
--
-- The unsaved canvas writes nothing, so it never produces NULL rows here.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS /
-- DROP CONSTRAINT IF EXISTS.
-- Rollback:
--   ALTER TABLE public.map_layers DROP COLUMN IF EXISTS map_file_id;
--   ALTER TABLE public.map_shapes DROP COLUMN IF EXISTS map_file_id;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. map_layers — add the artifact key + re-key uniqueness
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.map_layers
  ADD COLUMN IF NOT EXISTS map_file_id uuid;

-- The old rule was "one layer per object type per workspace". The new rule
-- is "one layer per object type per SAVED MAP", so the same type can live on
-- two different maps. Drop the workspace-wide uniqueness, add the map-scoped
-- one (a unique index so upsert's onConflict can target these columns).
ALTER TABLE public.map_layers
  DROP CONSTRAINT IF EXISTS map_layers_workspace_id_object_type_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS map_layers_ws_file_type_key
  ON public.map_layers(workspace_id, map_file_id, object_type_id);

-- Hot read path: load every layer for one saved map, oldest first.
CREATE INDEX IF NOT EXISTS idx_map_layers_file
  ON public.map_layers(workspace_id, map_file_id, created_at);


-- ──────────────────────────────────────────────────────────────────
-- 2. map_shapes — add the artifact key
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.map_shapes
  ADD COLUMN IF NOT EXISTS map_file_id uuid;

-- Hot read path: load every shape for one saved map, oldest first.
CREATE INDEX IF NOT EXISTS idx_map_shapes_file
  ON public.map_shapes(workspace_id, map_file_id, created_at);


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- map_layers: +map_file_id, uniqueness re-keyed to (ws, map_file_id, type)
-- map_shapes: +map_file_id
-- RLS unchanged (still workspace-scoped; map_file_id is an app-level filter)
-- Legacy global rows (map_file_id IS NULL) left intact, no longer read.
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
