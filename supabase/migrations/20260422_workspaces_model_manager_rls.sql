-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — Model Manager RLS policies (Milestone 2)
-- ═══════════════════════════════════════════════════════════════════
--
-- Rewrites RLS on every Model Manager table so tenancy is enforced by
-- workspace membership, not by `user_id = auth.jwt() ->> 'sub'`.
--
-- Prerequisite: 20260421_workspaces_model_manager_direct.sql applied.
-- All direct tables now carry `workspace_id NOT NULL`.
--
-- Two policy shapes in use — same pattern already used in 20260419/20:
--
--   A. Direct tables (have workspace_id column):
--
--        USING      (workspace_id IN (SELECT user_workspace_ids()))
--        WITH CHECK (workspace_id IN (SELECT user_workspace_ids()))
--
--   B. Derived tables (have FK to a direct parent):
--
--        USING      (<fk_col> IN (SELECT id FROM <parent_table>))
--        WITH CHECK (<fk_col> IN (SELECT id FROM <parent_table>))
--
--      The parent's own RLS filters the subquery, so the caller only
--      sees rows whose parent is in a workspace they belong to.
--      Zero duplicated join logic; single source of truth.
--
-- Tables covered (12):
--
--   Direct (policy A) — 8:
--     1  link_types
--     2  object_pending_links
--     3  object_position_history
--     4  net
--     5  position_alerts
--     6  position_resolution_rules
--     7  object_links
--     8  twin_view_config
--
--   Derived (policy B) — 4:
--     9   object_type_properties   → object_types
--    10   object_type_actions      → object_types
--    11   object_extractions       → object_types
--    12   object_type_datasets     → object_types
--
-- The 4 derived children all pivot off `object_types`, which already
-- has workspace-aware RLS applied in 20260419. No further plumbing
-- needed.
--
-- Safety:
--   · ENABLE RLS is idempotent.
--   · Every CREATE POLICY is preceded by DROP POLICY IF EXISTS for
--     BOTH the new name (<t>_workspace) AND any legacy names
--     (<t>_own, <t>_user). Re-running is a no-op.
--   · BEGIN/COMMIT atomicity — all 12 or none.
--
-- Rollback (per table):
--   DROP POLICY IF EXISTS "<table>_workspace" ON <table>;
--   ALTER TABLE <table> DISABLE ROW LEVEL SECURITY;  -- if desired
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- A. DIRECT TABLES  (workspace_id column)
-- ──────────────────────────────────────────────────────────────────

-- 1/12  link_types
ALTER TABLE link_types ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "link_types_own"       ON link_types;
DROP POLICY IF EXISTS "link_types_user"      ON link_types;
DROP POLICY IF EXISTS "link_types_workspace" ON link_types;
CREATE POLICY "link_types_workspace" ON link_types
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 2/12  object_pending_links
ALTER TABLE object_pending_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "object_pending_links_own"       ON object_pending_links;
DROP POLICY IF EXISTS "object_pending_links_user"      ON object_pending_links;
DROP POLICY IF EXISTS "object_pending_links_workspace" ON object_pending_links;
CREATE POLICY "object_pending_links_workspace" ON object_pending_links
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 3/12  object_position_history
ALTER TABLE object_position_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "object_position_history_own"       ON object_position_history;
DROP POLICY IF EXISTS "object_position_history_user"      ON object_position_history;
DROP POLICY IF EXISTS "object_position_history_workspace" ON object_position_history;
CREATE POLICY "object_position_history_workspace" ON object_position_history
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 4/12  net
ALTER TABLE net ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "net_own"       ON net;
DROP POLICY IF EXISTS "net_user"      ON net;
DROP POLICY IF EXISTS "net_workspace" ON net;
CREATE POLICY "net_workspace" ON net
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 5/12  position_alerts
ALTER TABLE position_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "position_alerts_own"       ON position_alerts;
DROP POLICY IF EXISTS "position_alerts_user"      ON position_alerts;
DROP POLICY IF EXISTS "position_alerts_workspace" ON position_alerts;
CREATE POLICY "position_alerts_workspace" ON position_alerts
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 6/12  position_resolution_rules
ALTER TABLE position_resolution_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "position_resolution_rules_own"       ON position_resolution_rules;
DROP POLICY IF EXISTS "position_resolution_rules_user"      ON position_resolution_rules;
DROP POLICY IF EXISTS "position_resolution_rules_workspace" ON position_resolution_rules;
CREATE POLICY "position_resolution_rules_workspace" ON position_resolution_rules
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 7/12  object_links
ALTER TABLE object_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "object_links_own"       ON object_links;
DROP POLICY IF EXISTS "object_links_user"      ON object_links;
DROP POLICY IF EXISTS "object_links_workspace" ON object_links;
CREATE POLICY "object_links_workspace" ON object_links
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- 8/12  twin_view_config
ALTER TABLE twin_view_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "twin_view_config_own"       ON twin_view_config;
DROP POLICY IF EXISTS "twin_view_config_user"      ON twin_view_config;
DROP POLICY IF EXISTS "twin_view_config_workspace" ON twin_view_config;
-- Scoped to workspace AND user — it's a per-user-per-workspace preference.
CREATE POLICY "twin_view_config_workspace" ON twin_view_config
  FOR ALL TO authenticated
  USING (
    workspace_id IN (SELECT user_workspace_ids())
    AND user_id   = (SELECT auth.jwt() ->> 'sub')
  )
  WITH CHECK (
    workspace_id IN (SELECT user_workspace_ids())
    AND user_id   = (SELECT auth.jwt() ->> 'sub')
  );


-- ──────────────────────────────────────────────────────────────────
-- B. DERIVED TABLES  (no workspace_id — inherit via parent FK)
-- ──────────────────────────────────────────────────────────────────
-- All four pivot off `object_types`. That table already has
-- workspace-aware RLS applied in 20260419 — `SELECT id FROM
-- object_types` only returns ids in workspaces the caller belongs to,
-- so these children are transparently gated.

-- 9/12  object_type_properties
ALTER TABLE object_type_properties ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "object_type_properties_own"       ON object_type_properties;
DROP POLICY IF EXISTS "object_type_properties_user"      ON object_type_properties;
DROP POLICY IF EXISTS "object_type_properties_workspace" ON object_type_properties;
CREATE POLICY "object_type_properties_workspace" ON object_type_properties
  FOR ALL TO authenticated
  USING      (object_type_id IN (SELECT id FROM object_types))
  WITH CHECK (object_type_id IN (SELECT id FROM object_types));

CREATE INDEX IF NOT EXISTS object_type_properties_object_type_id_idx
  ON object_type_properties(object_type_id);


-- 10/12  object_type_actions
ALTER TABLE object_type_actions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "object_type_actions_own"       ON object_type_actions;
DROP POLICY IF EXISTS "object_type_actions_user"      ON object_type_actions;
DROP POLICY IF EXISTS "object_type_actions_workspace" ON object_type_actions;
CREATE POLICY "object_type_actions_workspace" ON object_type_actions
  FOR ALL TO authenticated
  USING      (object_type_id IN (SELECT id FROM object_types))
  WITH CHECK (object_type_id IN (SELECT id FROM object_types));

CREATE INDEX IF NOT EXISTS object_type_actions_object_type_id_idx
  ON object_type_actions(object_type_id);


-- 11/12  object_extractions
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='object_extractions') THEN

    EXECUTE 'ALTER TABLE object_extractions ENABLE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS "object_extractions_own"       ON object_extractions';
    EXECUTE 'DROP POLICY IF EXISTS "object_extractions_user"      ON object_extractions';
    EXECUTE 'DROP POLICY IF EXISTS "object_extractions_workspace" ON object_extractions';
    EXECUTE 'CREATE POLICY "object_extractions_workspace" ON object_extractions
             FOR ALL TO authenticated
             USING      (object_type_id IN (SELECT id FROM object_types))
             WITH CHECK (object_type_id IN (SELECT id FROM object_types))';
    EXECUTE 'CREATE INDEX IF NOT EXISTS object_extractions_object_type_id_idx
             ON object_extractions(object_type_id)';
  END IF;
END $$;


-- 12/12  object_type_datasets
ALTER TABLE object_type_datasets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "object_type_datasets_own"       ON object_type_datasets;
DROP POLICY IF EXISTS "object_type_datasets_user"      ON object_type_datasets;
DROP POLICY IF EXISTS "object_type_datasets_workspace" ON object_type_datasets;
CREATE POLICY "object_type_datasets_workspace" ON object_type_datasets
  FOR ALL TO authenticated
  USING      (object_type_id IN (SELECT id FROM object_types))
  WITH CHECK (object_type_id IN (SELECT id FROM object_types));

CREATE INDEX IF NOT EXISTS object_type_datasets_object_type_id_idx
  ON object_type_datasets(object_type_id);


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- Summary after this migration
-- ═══════════════════════════════════════════════════════════════════
-- Model Manager tables now under workspace-aware RLS: 12
--   · Direct (workspace_id):  8
--   · Derived (FK cascade):   4
--
-- All 12 follow the same pattern as graphs / datasets / data-paradigm
-- tables — one consistent tenancy model across the whole app.
--
-- Next milestone: iterate on the 12 Model Manager API routes and
-- replace raw userId extraction + manual .eq('user_id', ...) with
-- requirePermission() + supabaseRLS. That's application code only,
-- no further SQL work required.
-- ═══════════════════════════════════════════════════════════════════
