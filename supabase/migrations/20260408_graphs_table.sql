-- ═══════════════════════════════════════════════════════════════════
-- Migration: graphs table — per-graph canvas persistence
-- ═══════════════════════════════════════════════════════════════════
--
-- Adds a `graphs` table that extends a `project_files` row of
-- type='graph' with everything the canvas needs to persist:
--
--   • selected data source (credential_id)   ← used by the
--     GraphDataSourceSidebar to remember which source is bound to
--     this graph instance
--   • canvas paradigm config (force layout, onion decomposition,
--     click-to-add, view options, …)
--   • canvas state (nodes, edges, positions, viewport, collapsed
--     groups)
--
-- Mirrors the `datasets` table pattern: `project_files` is the
-- workspace-filesystem entry, this satellite table holds the
-- type-specific payload. 1:1 via UNIQUE FK to project_files(id).
--
-- Run in Supabase SQL Editor (or via CLI: supabase db push)
-- ═══════════════════════════════════════════════════════════════════

-- ============================================================================
-- 1. Table
-- ============================================================================

CREATE TABLE IF NOT EXISTS graphs (
  -- Identity
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Ownership / linkage. user_id is Clerk's text id (matches the rest
  -- of the schema — see datasets.user_id, project_files.user_id).
  user_id         TEXT NOT NULL,
  project_id      UUID,

  -- 1:1 link with the project_files row that represents this graph
  -- in the workspace tree. UNIQUE keeps the relationship strict;
  -- ON DELETE CASCADE means trashing the file removes its canvas
  -- payload too.
  file_id         UUID NOT NULL UNIQUE
                  REFERENCES project_files(id) ON DELETE CASCADE,

  -- Selected data source. SET NULL on disconnect so the user's
  -- graph survives a credential being removed — the sidebar will
  -- simply fall back to "select a data source" on next open.
  credential_id   UUID
                  REFERENCES user_credentials(id) ON DELETE SET NULL,
  -- Denormalised service tag (e.g. 'postgresql', 'shopify'). Cheap
  -- to keep, lets the canvas branch on source type without a join.
  service         TEXT,

  -- Canvas paradigm config. Low-frequency writes. Shape (extensible):
  --   {
  --     "force":          { gravity, scaling, edgeWeight, friction },
  --     "onion":          { enabled, minLayer },
  --     "view":           { clickToAdd, expandedTypes: [] },
  --     "selectedTables": ["public.animals", "public.caretakers"]
  --   }
  config          JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Canvas state. High-frequency writes (autosave on drag, zoom, …).
  -- Kept separate from `config` so a "reset configuration" doesn't
  -- destroy the user's graph, and so autosave traffic doesn't churn
  -- config diffs. Shape (extensible):
  --   {
  --     "nodes":    [{ id, x, y, type, label, attrs }],
  --     "edges":    [{ id, source, target, type, attrs }],
  --     "viewport": { x, y, zoom },
  --     "collapsedGroups": ["manufacturer", "supplier"]
  --   }
  state           JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Bookkeeping
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  graphs IS
  'Per-graph canvas payload. 1:1 satellite of project_files(type=graph).';
COMMENT ON COLUMN graphs.file_id IS
  'project_files.id of the workspace entry representing this graph.';
COMMENT ON COLUMN graphs.credential_id IS
  'user_credentials.id of the data source bound to this graph. NULL if unbound.';
COMMENT ON COLUMN graphs.config IS
  'Canvas paradigm config (force, onion, view, …). Low-frequency writes.';
COMMENT ON COLUMN graphs.state IS
  'Canvas content (nodes, edges, viewport, …). High-frequency autosaves.';

-- ============================================================================
-- 2. Indexes
-- ============================================================================

-- Hot path: list every graph for a user.
CREATE INDEX IF NOT EXISTS graphs_user_id_idx
  ON graphs(user_id);

-- "Which graphs use this data source?" — also speeds up the
-- ON DELETE SET NULL on user_credentials.
CREATE INDEX IF NOT EXISTS graphs_credential_id_idx
  ON graphs(credential_id);

-- Scope a user's graphs to a project (workspace tab filtering).
CREATE INDEX IF NOT EXISTS graphs_user_project_idx
  ON graphs(user_id, project_id);

-- ============================================================================
-- 3. updated_at trigger
-- ============================================================================

CREATE OR REPLACE FUNCTION graphs_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS graphs_updated_at_trigger ON graphs;
CREATE TRIGGER graphs_updated_at_trigger
  BEFORE UPDATE ON graphs
  FOR EACH ROW
  EXECUTE FUNCTION graphs_set_updated_at();

-- ============================================================================
-- DONE.
--
-- Next steps (NOT in this migration — handled in app code):
--   1. /api/graphs route: GET (load by file_id) + PATCH (upsert config/state)
--   2. GraphCanvas: load on mount via graphId, autosave state on change
--   3. GraphDataSourceSidebar: persist credential_id selection through PATCH
-- ============================================================================
