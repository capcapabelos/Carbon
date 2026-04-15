-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — Model Manager direct tables (Milestone 1)
-- ═══════════════════════════════════════════════════════════════════
--
-- Adds `workspace_id` + backfills + renames `user_id → created_by` on
-- the Model Manager tables that carry direct tenancy (have a `user_id`
-- column today).
--
-- Pattern mirrors 20260419_workspaces_direct_tables.sql exactly, so the
-- end state is homogeneous across the app:
--
--     ADD COLUMN workspace_id uuid FK → workspaces(id)
--     CREATE INDEX <t>_workspace_id_idx
--     UPDATE <t> SET workspace_id = wm.workspace_id
--       FROM workspace_members wm
--       WHERE <t>.user_id = wm.user_id AND wm.role = 'owner'
--     ALTER COLUMN workspace_id SET NOT NULL
--     (conditional) RENAME user_id → created_by
--
-- Tables processed in this milestone (8):
--
--   Standard (Clerk TEXT user_id → rename to created_by, backfill via
--   workspace_members):
--     1  link_types
--     2  object_pending_links
--
--   Legacy UUID user_id (pre-Clerk Supabase Auth artifact — cannot be
--   joined on workspace_members). Backfill via parent FK instead, and
--   leave user_id in place as a legacy column (no rename):
--     3  object_position_history   via object_id → objects
--     4  net                       via object_type_id → object_types
--     5  position_alerts           via object_type_id → object_types
--     6  position_resolution_rules via object_type_id → object_types
--
--   Special — keep both user_id and created_by (like `objects` in
--   20260419 v2): the `created_by` column here is a TEXT provenance
--   tag ('manual' | 'user-resolve' | 'auto-detected'), not a user id:
--     7  object_links
--
--   Per-user preference inside a workspace (keep user_id + add
--   workspace_id; one row per (user_id, workspace_id) pair):
--     8  twin_view_config
--
-- Tables NOT touched here — derived via FK, no workspace_id column:
--   object_type_properties, object_type_actions,
--   object_extractions,     object_type_datasets
-- Their RLS is rewritten in the next milestone (20260422_*).
--
-- This migration does NOT create or modify any RLS policies. Policy
-- rewrite is the sole responsibility of 20260422_workspaces_model_manager_rls.sql.
--
-- Safety
--   · Everything wrapped in BEGIN / COMMIT — all-or-nothing.
--   · Column adds use IF NOT EXISTS.
--   · Column renames are guarded by information_schema check.
--   · Backfill uses LEFT JOIN guard (workspace_id IS NULL) so re-running
--     the migration on a partially-migrated table is a no-op.
--   · Tables that don't exist in this instance are skipped via DO block.
--
-- Rollback (per table if needed):
--   ALTER TABLE <t> DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE <t> RENAME COLUMN created_by TO user_id;  -- only standard tables
-- ═══════════════════════════════════════════════════════════════════

BEGIN;


-- ══════════════════════════════════════════════════════════════════
-- 1/8  link_types   (standard)
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='link_types') THEN

    ALTER TABLE link_types ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS link_types_workspace_id_idx ON link_types(workspace_id);

    UPDATE link_types t
    SET workspace_id = wm.workspace_id
    FROM workspace_members wm
    WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

    ALTER TABLE link_types ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='link_types' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE link_types RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 2/8  object_pending_links   (standard)
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='object_pending_links') THEN

    ALTER TABLE object_pending_links ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS object_pending_links_workspace_id_idx ON object_pending_links(workspace_id);

    UPDATE object_pending_links t
    SET workspace_id = wm.workspace_id
    FROM workspace_members wm
    WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

    ALTER TABLE object_pending_links ALTER COLUMN workspace_id SET NOT NULL;

    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name='object_pending_links' AND column_name='user_id') THEN
      EXECUTE 'ALTER TABLE object_pending_links RENAME COLUMN user_id TO created_by';
    END IF;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 3/8  object_position_history   (child of objects — backfill via parent)
-- ══════════════════════════════════════════════════════════════════
-- NOTE: `user_id` here is a UUID (legacy from Supabase Auth days), NOT
-- a Clerk user id. We cannot join workspace_members on it. Tenancy is
-- derived from `object_id → objects.workspace_id`, which is already
-- populated from the 20260419 migration.
--
-- We ADD workspace_id but DO NOT rename user_id — its semantics are
-- ambiguous (legacy auth uid) and the app no longer reads from it.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='object_position_history') THEN

    ALTER TABLE object_position_history ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS object_position_history_workspace_id_idx ON object_position_history(workspace_id);

    UPDATE object_position_history t
    SET workspace_id = o.workspace_id
    FROM objects o
    WHERE t.object_id = o.id AND t.workspace_id IS NULL;

    -- Delete orphan rows that can't be backfilled (no matching object).
    -- They would block SET NOT NULL and their object is gone anyway.
    DELETE FROM object_position_history WHERE workspace_id IS NULL;

    ALTER TABLE object_position_history ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 4/8  net   (child of object_types — backfill via parent)
-- ══════════════════════════════════════════════════════════════════
-- Same story as object_position_history: `user_id` is UUID legacy.
-- Tenancy derived from `object_type_id → object_types.workspace_id`.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='net') THEN

    ALTER TABLE net ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS net_workspace_id_idx ON net(workspace_id);

    UPDATE net t
    SET workspace_id = ot.workspace_id
    FROM object_types ot
    WHERE t.object_type_id = ot.id AND t.workspace_id IS NULL;

    DELETE FROM net WHERE workspace_id IS NULL;

    ALTER TABLE net ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 5/8  position_alerts   (child of object_types — backfill via parent)
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='position_alerts') THEN

    ALTER TABLE position_alerts ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS position_alerts_workspace_id_idx ON position_alerts(workspace_id);

    UPDATE position_alerts t
    SET workspace_id = ot.workspace_id
    FROM object_types ot
    WHERE t.object_type_id = ot.id AND t.workspace_id IS NULL;

    DELETE FROM position_alerts WHERE workspace_id IS NULL;

    ALTER TABLE position_alerts ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 6/8  position_resolution_rules   (child of object_types — backfill via parent)
-- ══════════════════════════════════════════════════════════════════
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='position_resolution_rules') THEN

    ALTER TABLE position_resolution_rules ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS position_resolution_rules_workspace_id_idx ON position_resolution_rules(workspace_id);

    UPDATE position_resolution_rules t
    SET workspace_id = ot.workspace_id
    FROM object_types ot
    WHERE t.object_type_id = ot.id AND t.workspace_id IS NULL;

    DELETE FROM position_resolution_rules WHERE workspace_id IS NULL;

    ALTER TABLE position_resolution_rules ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 7/8  object_links   (SPECIAL: created_by already used as provenance
--                      tag — keep BOTH user_id and created_by)
-- ══════════════════════════════════════════════════════════════════
-- `created_by` stores 'manual' | 'user-resolve' | 'auto-detected'.
-- Following the same treatment as `objects` in 20260419 v2:
--   · add workspace_id backfilled from user_id → owner workspace
--   · leave user_id in place (legacy column — ignored by new RLS)
--   · leave created_by in place (provenance — untouched)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='object_links') THEN

    ALTER TABLE object_links ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS object_links_workspace_id_idx ON object_links(workspace_id);

    UPDATE object_links t
    SET workspace_id = wm.workspace_id
    FROM workspace_members wm
    WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

    ALTER TABLE object_links ALTER COLUMN workspace_id SET NOT NULL;
  END IF;
END $$;


-- ══════════════════════════════════════════════════════════════════
-- 8/8  twin_view_config   (per-user preference scoped to workspace)
-- ══════════════════════════════════════════════════════════════════
-- One row per (workspace_id, user_id). The same user sees a different
-- twin config in each workspace they belong to. We KEEP user_id (it IS
-- the per-user key) and ADD workspace_id (scopes the preference).
--
-- A unique constraint on (workspace_id, user_id) is added so the
-- existing UPSERTs (.upsert({ user_id, config })) keep working once
-- rewritten as .upsert({ workspace_id, user_id, config },
--                       { onConflict: 'workspace_id,user_id' }).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables
             WHERE table_schema='public' AND table_name='twin_view_config') THEN

    ALTER TABLE twin_view_config ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id);
    CREATE INDEX IF NOT EXISTS twin_view_config_workspace_id_idx ON twin_view_config(workspace_id);

    UPDATE twin_view_config t
    SET workspace_id = wm.workspace_id
    FROM workspace_members wm
    WHERE t.user_id = wm.user_id AND wm.role = 'owner' AND t.workspace_id IS NULL;

    ALTER TABLE twin_view_config ALTER COLUMN workspace_id SET NOT NULL;

    -- Replace any existing single-column unique on user_id with composite.
    IF EXISTS (SELECT 1 FROM pg_constraint
               WHERE conname = 'twin_view_config_user_id_key') THEN
      EXECUTE 'ALTER TABLE twin_view_config DROP CONSTRAINT twin_view_config_user_id_key';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'twin_view_config_workspace_user_key') THEN
      EXECUTE 'ALTER TABLE twin_view_config
               ADD CONSTRAINT twin_view_config_workspace_user_key
               UNIQUE (workspace_id, user_id)';
    END IF;
  END IF;
END $$;


COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state after this migration
-- ═══════════════════════════════════════════════════════════════════
-- Tables with workspace_id NOT NULL:
--   link_types, object_pending_links, object_position_history, net,
--   position_alerts, position_resolution_rules, object_links,
--   twin_view_config
--
-- Column renames (user_id → created_by):
--   link_types, object_pending_links
--
-- Legacy user_id columns kept as-is (UUID from old Supabase Auth):
--   object_position_history, net, position_alerts, position_resolution_rules
--
-- Tables untouched (intentionally — will be covered by Milestone 2 RLS
-- via parent-FK cascade):
--   object_type_properties, object_type_actions,
--   object_extractions,     object_type_datasets
-- ═══════════════════════════════════════════════════════════════════
