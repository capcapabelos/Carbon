-- ═══════════════════════════════════════════════════════════════════
-- Workspaces — user_recents direct table (Milestone 1)
-- ═══════════════════════════════════════════════════════════════════
--
-- Migrates the "Recents" flyout backing table to the workspace
-- paradigm. Recents are PER-USER-PER-WORKSPACE — each user has their
-- own list scoped to the workspace they're currently in. A user that
-- belongs to both Workspace A and Workspace B sees a distinct recents
-- list in each, and admins of a workspace cannot see the recents of
-- other members (same privacy model as twin_view_config).
--
-- The table was never checked into migrations (auto-created by the
-- POST endpoint), so this migration is idempotent in two directions —
-- same pattern used on node_graphs (20260429):
--
--   A. CREATE TABLE IF NOT EXISTS  — target workspace-aware shape
--      from day one for fresh instances.
--
--   B. If a legacy instance already has the table with user_id only:
--      ADD workspace_id + backfill + swap the uniqueness constraint
--      from (user_id, key) to (workspace_id, user_id, key) + purge
--      orphans.
--
-- Backfill strategy:
--   Pass A (membership lookup):
--     user_recents has no FK to anything already-migrated, so the
--     only authoritative path is workspace_members. DISTINCT ON
--     (user_id) picks one row deterministically, preferring owner
--     role. Because the lookup returns the SAME workspace for every
--     row of a given user, we can't produce duplicates in the new
--     (workspace_id, user_id, key) unique constraint — every (user, key)
--     row lands in one specific workspace.
--
--   Pass B (orphan purge):
--     Rows whose user is no longer a member of any workspace (user
--     left the organisation, test data, etc.) are DELETEd. Recents
--     are ephemeral by design — loss here is expected and harmless.
--
-- This migration does NOT create RLS policies. Policy rewrite is the
-- sole responsibility of 20260502_workspaces_user_recents_rls.sql.
--
-- Downstream impact (read before applying):
--   · /api/recents route still uses user_id only. After this runs
--     the INSERT path will fail until M3 route refactor adds
--     workspace_id to the upsert payload.
--   · Apply M1 + M2 + M3 back-to-back.
--
-- Safety: BEGIN/COMMIT, IF NOT EXISTS, information_schema guards.
--
-- Rollback:
--   ALTER TABLE user_recents DROP COLUMN IF EXISTS workspace_id;
--   ALTER TABLE user_recents DROP CONSTRAINT IF EXISTS user_recents_workspace_user_key_key;
--   ALTER TABLE user_recents ADD CONSTRAINT user_recents_user_id_key_key UNIQUE (user_id, key);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- A. Create target-shape table if the instance never had it
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_recents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id       text NOT NULL,
  key           text NOT NULL,
  data          jsonb NOT NULL,
  accessed_at   timestamptz DEFAULT NOW()
);

-- ──────────────────────────────────────────────────────────────────
-- B. Migrate existing legacy columns if present
-- ──────────────────────────────────────────────────────────────────
DO $$ BEGIN
  -- Ensure workspace_id exists (no-op if A just created it).
  ALTER TABLE user_recents ADD COLUMN IF NOT EXISTS workspace_id uuid REFERENCES workspaces(id) ON DELETE CASCADE;
  CREATE INDEX IF NOT EXISTS user_recents_workspace_user_idx
    ON user_recents(workspace_id, user_id, accessed_at DESC);

  -- Pass A: backfill via workspace_members (only touches rows with NULL).
  UPDATE user_recents t
  SET workspace_id = wm.workspace_id
  FROM (
    SELECT DISTINCT ON (user_id) user_id, workspace_id
    FROM workspace_members
    ORDER BY user_id, (role = 'owner') DESC, joined_at ASC
  ) wm
  WHERE t.user_id = wm.user_id AND t.workspace_id IS NULL;

  -- Pass B: purge orphans + log count (recents are ephemeral,
  -- this is safe).
  DECLARE
    orphan_count int;
  BEGIN
    DELETE FROM user_recents WHERE workspace_id IS NULL;
    GET DIAGNOSTICS orphan_count = ROW_COUNT;
    IF orphan_count > 0 THEN
      RAISE NOTICE '[user_recents] purged % orphan rows (no workspace membership)', orphan_count;
    END IF;
  END;

  -- Now safe to enforce NOT NULL.
  ALTER TABLE user_recents ALTER COLUMN workspace_id SET NOT NULL;

  -- Swap the uniqueness constraint from (user_id, key) to
  -- (workspace_id, user_id, key) so the same user can have distinct
  -- recents per workspace. Handle all plausible legacy names.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname IN ('user_recents_user_id_key_key',
                      'user_recents_user_key_key',
                      'user_recents_user_id_key_unique')
  ) THEN
    EXECUTE (
      SELECT 'ALTER TABLE user_recents DROP CONSTRAINT ' || quote_ident(conname)
      FROM pg_constraint
      WHERE conname IN ('user_recents_user_id_key_key',
                        'user_recents_user_key_key',
                        'user_recents_user_id_key_unique')
      LIMIT 1
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_recents_workspace_user_key_key'
  ) THEN
    EXECUTE 'ALTER TABLE user_recents
             ADD CONSTRAINT user_recents_workspace_user_key_key
             UNIQUE (workspace_id, user_id, key)';
  END IF;
END $$;

COMMIT;

-- ═══════════════════════════════════════════════════════════════════
-- End state
-- ═══════════════════════════════════════════════════════════════════
-- user_recents schema:
--   id            uuid PK
--   workspace_id  uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE
--   user_id       text NOT NULL
--   key           text NOT NULL
--   data          jsonb NOT NULL
--   accessed_at   timestamptz
--
-- Unique:  (workspace_id, user_id, key)
-- Index:   (workspace_id, user_id, accessed_at DESC)
--
-- Next:
--   20260502_workspaces_user_recents_rls.sql — composite RLS:
--     USING (
--       workspace_id IN (SELECT user_workspace_ids())
--       AND user_id = (SELECT auth.jwt() ->> 'sub')
--     )
--   Same per-user-per-workspace privacy model as twin_view_config.
--
-- After RLS: M3 code — /api/recents refactor + WorkspaceShell
--   localStorage key scoped per workspace (ws_recents_<workspaceId>).
-- ═══════════════════════════════════════════════════════════════════
