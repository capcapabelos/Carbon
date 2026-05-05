-- ═══════════════════════════════════════════════════════════════════
-- Migration: graph_saved_views — persist query IR as reusable views
-- ═══════════════════════════════════════════════════════════════════
--
-- Stores the full GraphQueryIR (as jsonb) alongside result metadata
-- so users can save, name, and reload explorer queries without
-- rebuilding from chips. Each view belongs to a graph instance and
-- a user.
--
-- Run in Supabase SQL Editor (or via CLI: supabase db push)
-- ═══════════════════════════════════════════════════════════════════

-- ============================================================================
-- 1. Table
-- ============================================================================

CREATE TABLE IF NOT EXISTS graph_saved_views (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Ownership
  user_id     TEXT NOT NULL,
  graph_id    UUID NOT NULL REFERENCES graphs(id) ON DELETE CASCADE,

  -- View payload
  name        TEXT NOT NULL DEFAULT 'Untitled View',
  ir          JSONB NOT NULL,

  -- Snapshot of last execution result (lightweight — counts only,
  -- not the full node/edge arrays).
  result_meta JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Bookkeeping
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE  graph_saved_views IS
  'Persisted explorer queries. IR stored as jsonb for replay.';
COMMENT ON COLUMN graph_saved_views.ir IS
  'Full GraphQueryIR snapshot (version, nodes, edges, projection, etc).';
COMMENT ON COLUMN graph_saved_views.result_meta IS
  'Lightweight result stats: { nodeCount, edgeCount, route, elapsed }.';

-- ============================================================================
-- 2. Indexes
-- ============================================================================

CREATE INDEX IF NOT EXISTS graph_saved_views_user_idx
  ON graph_saved_views(user_id);

CREATE INDEX IF NOT EXISTS graph_saved_views_graph_idx
  ON graph_saved_views(graph_id);

-- ============================================================================
-- 3. updated_at trigger (reuse pattern from graphs table)
-- ============================================================================

CREATE OR REPLACE FUNCTION graph_saved_views_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS graph_saved_views_updated_at_trigger ON graph_saved_views;
CREATE TRIGGER graph_saved_views_updated_at_trigger
  BEFORE UPDATE ON graph_saved_views
  FOR EACH ROW
  EXECUTE FUNCTION graph_saved_views_set_updated_at();

-- ============================================================================
-- 4. RLS (mirrors graphs pattern — user can only access own views)
-- ============================================================================

ALTER TABLE graph_saved_views ENABLE ROW LEVEL SECURITY;

CREATE POLICY graph_saved_views_select_own ON graph_saved_views
  FOR SELECT USING (user_id = current_setting('app.user_id', true));

CREATE POLICY graph_saved_views_insert_own ON graph_saved_views
  FOR INSERT WITH CHECK (user_id = current_setting('app.user_id', true));

CREATE POLICY graph_saved_views_update_own ON graph_saved_views
  FOR UPDATE USING (user_id = current_setting('app.user_id', true));

CREATE POLICY graph_saved_views_delete_own ON graph_saved_views
  FOR DELETE USING (user_id = current_setting('app.user_id', true));
