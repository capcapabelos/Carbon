-- ═══════════════════════════════════════════════════════════════════
-- Migration: graphs.start_mode — persist the empty-state choice
-- ═══════════════════════════════════════════════════════════════════
--
-- GraphEmptyState shows a "How do you want to start?" picker with
-- three modes: manual / schema / ai. Without persistence, the
-- picker re-shows on every reopen of the graph because `started`
-- is local React state. This column lets the empty state remember
-- the user's choice per-graph and route them straight to the canvas
-- on the next open.
--
-- Promoted to a real column (instead of buried in graphs.config
-- JSONB) because:
--   1. It's a categorical with strong semantic meaning, not a knob.
--   2. CHECK constraint enforces the enum at the DB level.
--   3. No JSONB merge problem on upsert — config writes from the
--      canvas can't accidentally clobber it.
--   4. Indexable for future "show me all schema-mode graphs" queries.
--
-- Run in Supabase SQL Editor (or via CLI: supabase db push)
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE graphs
  ADD COLUMN IF NOT EXISTS start_mode TEXT;

-- Enforce the three valid modes. NULL is allowed and means
-- "user hasn't picked yet → show the empty state picker".
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'graphs_start_mode_check'
  ) THEN
    ALTER TABLE graphs
      ADD CONSTRAINT graphs_start_mode_check
      CHECK (start_mode IS NULL OR start_mode IN ('manual', 'schema', 'ai'));
  END IF;
END $$;

COMMENT ON COLUMN graphs.start_mode IS
  'Empty-state bootstrapping choice: manual | schema | ai. NULL = picker not yet completed.';
