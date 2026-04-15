-- ═══════════════════════════════════════════════════════════════════
-- Workspaces Fase 1.2.A — Direct tenant tables migration (v2)
-- ═══════════════════════════════════════════════════════════════════
--
-- v2 changes vs v1 (rolled back):
--   1. api_connections had a legacy TEXT workspace_id column from an
--      earlier system. We drop it first, then add the proper UUID one.
--   2. objects has an existing `created_by` column with distinct data
--      from user_id (5178 rows, 100% non-matching values). Treating
--      them as distinct semantic fields:
--        - user_id   = Clerk tenant owner (source for workspace_id backfill)
--        - created_by = ingestion provenance / trigger (preserved as-is)
--      So for objects we DO NOT rename user_id → created_by. We keep
--      both columns: user_id becomes a legacy column (ignored by RLS),
--      created_by stays untouched.
--   3. Other 9 tables follow the standard flow (rename user_id → created_by
--      since created_by doesn't exist there).
--
-- Tables processed (11):
--    1  graphs              standard
--    2  graph_catalogs      standard
--    3  graph_explorer      standard
--    4  graph_import_runs   standard
--    5  explorer_config     standard
--    6  datasets            standard
--    7  user_credentials    standard
--    8  api_connections     SPECIAL: drop legacy workspace_id first
--    9  project_files       standard
--   10  objects             SPECIAL: no rename; user_id kept as legacy
--   11  object_types        standard
--
-- Safety: BEGIN/COMMIT atomicity. Failure in any table rolls back all.
-- ═══════════════════════════════════════════════════════════════════

BEGIN;


-- ══════════════════════════════════════════════════════════════════
-- 1/11  graphs   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE graphs ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS graphs_workspace_id_idx ON graphs(workspace_id);

UPDATE graphs g
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE g.user_id = wm.user_id AND wm.role = 'owner' AND g.workspace_id IS NULL;

ALTER TABLE graphs ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "graphs_own" ON graphs;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='graphs' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE graphs RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "graphs_workspace" ON graphs;
CREATE POLICY "graphs_workspace" ON graphs
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 2/11  graph_catalogs   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE graph_catalogs ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS graph_catalogs_workspace_id_idx ON graph_catalogs(workspace_id);

UPDATE graph_catalogs t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE graph_catalogs ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "graph_catalogs_own" ON graph_catalogs;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='graph_catalogs' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE graph_catalogs RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "graph_catalogs_workspace" ON graph_catalogs;
CREATE POLICY "graph_catalogs_workspace" ON graph_catalogs
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 3/11  graph_explorer   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE graph_explorer ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS graph_explorer_workspace_id_idx ON graph_explorer(workspace_id);

UPDATE graph_explorer t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE graph_explorer ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "graph_explorer_own" ON graph_explorer;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='graph_explorer' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE graph_explorer RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "graph_explorer_workspace" ON graph_explorer;
CREATE POLICY "graph_explorer_workspace" ON graph_explorer
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 4/11  graph_import_runs   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE graph_import_runs ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS graph_import_runs_workspace_id_idx ON graph_import_runs(workspace_id);

UPDATE graph_import_runs t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE graph_import_runs ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "graph_import_runs_own" ON graph_import_runs;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='graph_import_runs' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE graph_import_runs RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "graph_import_runs_workspace" ON graph_import_runs;
CREATE POLICY "graph_import_runs_workspace" ON graph_import_runs
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 5/11  explorer_config   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE explorer_config ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS explorer_config_workspace_id_idx ON explorer_config(workspace_id);

UPDATE explorer_config t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE explorer_config ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "explorer_config_own" ON explorer_config;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='explorer_config' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE explorer_config RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "explorer_config_workspace" ON explorer_config;
CREATE POLICY "explorer_config_workspace" ON explorer_config
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 6/11  datasets   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE datasets ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS datasets_workspace_id_idx ON datasets(workspace_id);

UPDATE datasets t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE datasets ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "datasets_own" ON datasets;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='datasets' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE datasets RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "datasets_workspace" ON datasets;
CREATE POLICY "datasets_workspace" ON datasets
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 7/11  user_credentials   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE user_credentials ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS user_credentials_workspace_id_idx ON user_credentials(workspace_id);

UPDATE user_credentials t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE user_credentials ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "user_credentials_own" ON user_credentials;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='user_credentials' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE user_credentials RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "user_credentials_workspace" ON user_credentials;
CREATE POLICY "user_credentials_workspace" ON user_credentials
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 8/11  api_connections   (SPECIAL: drop legacy TEXT workspace_id first)
-- ══════════════════════════════════════════════════════════════════
-- There was a pre-existing `workspace_id TEXT` column (value = NULL,
-- legacy placeholder). We drop it before adding the proper UUID FK.
ALTER TABLE api_connections DROP COLUMN IF EXISTS workspace_id;

ALTER TABLE api_connections ADD COLUMN workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS api_connections_workspace_id_idx ON api_connections(workspace_id);

UPDATE api_connections t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE api_connections ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "api_connections_own" ON api_connections;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='api_connections' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE api_connections RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "api_connections_workspace" ON api_connections;
CREATE POLICY "api_connections_workspace" ON api_connections
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 9/11  project_files   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE project_files ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS project_files_workspace_id_idx ON project_files(workspace_id);

UPDATE project_files t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE project_files ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "project_files_own" ON project_files;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='project_files' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE project_files RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "project_files_workspace" ON project_files;
CREATE POLICY "project_files_workspace" ON project_files
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 10/11  objects   (SPECIAL: user_id + created_by are distinct fields)
-- ══════════════════════════════════════════════════════════════════
-- Diagnostic showed: 5178 rows, 0 matching between user_id and created_by.
-- Meaning:
--   - user_id    = Clerk tenant owner (used for the backfill here)
--   - created_by = ingestion/provenance identifier (pre-existing, untouched)
--
-- DO NOT rename user_id → created_by. Keep both. user_id becomes a
-- legacy-reference column (not used by RLS anymore, but kept for any
-- code / analytics referencing it until we do a planned cleanup.).
ALTER TABLE objects ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS objects_workspace_id_idx ON objects(workspace_id);

UPDATE objects t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE objects ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "objects_own" ON objects;

-- NO RENAME HERE. Skip directly to policy creation.

DROP POLICY IF EXISTS "objects_workspace" ON objects;
CREATE POLICY "objects_workspace" ON objects
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


-- ══════════════════════════════════════════════════════════════════
-- 11/11  object_types   (standard)
-- ══════════════════════════════════════════════════════════════════
ALTER TABLE object_types ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
CREATE INDEX IF NOT EXISTS object_types_workspace_id_idx ON object_types(workspace_id);

UPDATE object_types t
SET workspace_id = wm.workspace_id
FROM workspace_members wm
WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

ALTER TABLE object_types ALTER COLUMN workspace_id SET NOT NULL;

DROP POLICY IF EXISTS "object_types_own" ON object_types;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name='object_types' AND column_name='user_id') THEN
    EXECUTE 'ALTER TABLE object_types RENAME COLUMN user_id TO created_by';
  END IF;
END $$;

DROP POLICY IF EXISTS "object_types_workspace" ON object_types;
CREATE POLICY "object_types_workspace" ON object_types
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- Post-migration verification — run these in SQL Editor after commit
-- ═══════════════════════════════════════════════════════════════════
--
-- 1. Cero rows huérfanos (todos deben decir 0):
--    SELECT 'graphs' AS t, count(*) FROM graphs WHERE workspace_id IS NULL
--    UNION ALL SELECT 'graph_catalogs', count(*) FROM graph_catalogs WHERE workspace_id IS NULL
--    UNION ALL SELECT 'graph_explorer', count(*) FROM graph_explorer WHERE workspace_id IS NULL
--    UNION ALL SELECT 'graph_import_runs', count(*) FROM graph_import_runs WHERE workspace_id IS NULL
--    UNION ALL SELECT 'explorer_config', count(*) FROM explorer_config WHERE workspace_id IS NULL
--    UNION ALL SELECT 'datasets', count(*) FROM datasets WHERE workspace_id IS NULL
--    UNION ALL SELECT 'user_credentials', count(*) FROM user_credentials WHERE workspace_id IS NULL
--    UNION ALL SELECT 'api_connections', count(*) FROM api_connections WHERE workspace_id IS NULL
--    UNION ALL SELECT 'project_files', count(*) FROM project_files WHERE workspace_id IS NULL
--    UNION ALL SELECT 'objects', count(*) FROM objects WHERE workspace_id IS NULL
--    UNION ALL SELECT 'object_types', count(*) FROM object_types WHERE workspace_id IS NULL
--    ORDER BY 1;
--
-- 2. Las 11 policies _workspace creadas:
--    SELECT tablename, policyname FROM pg_policies
--    WHERE policyname LIKE '%_workspace' AND tablename IN (
--      'graphs','graph_catalogs','graph_explorer','graph_import_runs',
--      'explorer_config','datasets','user_credentials','api_connections',
--      'project_files','objects','object_types'
--    ) ORDER BY tablename;
--    -- 11 rows exactas.
--
-- 3. user_id renombrado a created_by (salvo objects que mantiene ambos):
--    SELECT table_name, column_name FROM information_schema.columns
--    WHERE table_name IN (
--      'graphs','graph_catalogs','graph_explorer','graph_import_runs',
--      'explorer_config','datasets','user_credentials','api_connections',
--      'project_files','object_types'
--    ) AND column_name IN ('user_id','created_by')
--    ORDER BY table_name;
--    -- Debe mostrar created_by en todas, user_id EN NINGUNA.
--
--    -- objects conserva ambos:
--    SELECT column_name FROM information_schema.columns
--    WHERE table_name='objects' AND column_name IN ('user_id','created_by','workspace_id')
--    ORDER BY column_name;
--    -- Debe mostrar: created_by, user_id, workspace_id (tres filas).
-- ═══════════════════════════════════════════════════════════════════
