-- ═══════════════════════════════════════════════════════════════════
-- 20261105_project_files_training_run_unique.sql
--
-- Enforce path-level uniqueness for ML training-run items.
--
-- Each ML model in the studio is a `project_files` row with
-- `type = 'training_run'`. The wizard ("CreateMLModelModal") posts
-- via /api/projects which inserts that row. Until today nothing
-- stopped two callers (or two tabs) from inserting two
-- training_run rows with the same name inside the same folder —
-- they would silently produce duplicate artifacts, each with its
-- own configurations chain, each landing in the runs table with
-- the same name, leaving the UI ambiguous.
--
-- This migration creates a partial unique index that scopes
-- uniqueness to:
--   - the same project
--   - the same parent folder (NULL = project root)
--   - the same name (case-insensitive — "Forecast" and "forecast"
--     collide)
--   - only ACTIVE rows (trashed siblings don't block re-use of
--     the name after delete)
--   - only TRAINING_RUN rows (folders, datasets, notebooks, etc.
--     keep their separate name spaces — they get their own
--     blindaje when their respective wizards roll out)
--
-- NULL handling: `parent_id` is nullable (root level). PostgreSQL
-- treats NULLs as distinct in unique indexes by default, so
-- COALESCE to the zero UUID so the constraint also catches
-- duplicates at the project root.
--
-- ── Pre-flight: resolve legacy duplicates ──
-- The first attempt at this migration failed on 2026-05-27 because
-- four `training_run` rows named "yes" existed in the same project
-- root (test data from May). We can't create a unique index over
-- data that already violates it, so the DO block below renames
-- duplicates (oldest keeps the name, the rest get `-2`, `-3`, …
-- suffixes) before the index is built. The block is idempotent —
-- on a clean DB it does nothing; on a dirty DB it converges to a
-- legal state then the CREATE UNIQUE INDEX succeeds.
--
-- Rollback: DROP INDEX IF EXISTS ux_project_files_training_run_path;
--           Renames are not auto-undone (they're plain UPDATEs);
--           if you need the old names back, restore from a backup..
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Resolve legacy duplicates by suffixing newer rows
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  grp RECORD;
  row_rec RECORD;
  suffix INT;
  base TEXT;
  new_name TEXT;
BEGIN
  FOR grp IN
    SELECT
      project_id,
      COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) AS parent_key,
      lower(name) AS name_key
    FROM public.project_files
    WHERE type = 'training_run' AND trash_status = 'active'
    GROUP BY project_id, parent_key, name_key
    HAVING COUNT(*) > 1
  LOOP
    suffix := 1;
    base := NULL;

    -- Walk the duplicate group in creation order. The first
    -- (oldest) row keeps its name; we capture it as `base` and use
    -- it as the prefix for the suffix renames below. Tie-breaker
    -- on `id` so the order is deterministic across re-runs.
    FOR row_rec IN
      SELECT id, name, created_at
      FROM public.project_files
      WHERE type = 'training_run'
        AND trash_status = 'active'
        AND project_id = grp.project_id
        AND COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = grp.parent_key
        AND lower(name) = grp.name_key
      ORDER BY created_at ASC, id ASC
    LOOP
      IF base IS NULL THEN
        base := row_rec.name;
      ELSE
        suffix := suffix + 1;
        new_name := base || '-' || suffix;

        -- Defensive: if a sibling row (outside this group) already
        -- owns the candidate suffix, keep bumping until we land on
        -- something free. Bounded by the size of the namespace —
        -- in practice resolves in one or two hops.
        WHILE EXISTS (
          SELECT 1 FROM public.project_files
          WHERE type = 'training_run'
            AND trash_status = 'active'
            AND project_id = grp.project_id
            AND COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = grp.parent_key
            AND lower(name) = lower(new_name)
            AND id <> row_rec.id
        ) LOOP
          suffix := suffix + 1;
          new_name := base || '-' || suffix;
        END LOOP;

        UPDATE public.project_files
        SET name = new_name
        WHERE id = row_rec.id;

        RAISE NOTICE 'renamed duplicate training_run %: % -> %',
          row_rec.id, row_rec.name, new_name;
      END IF;
    END LOOP;
  END LOOP;
END
$$;


-- ──────────────────────────────────────────────────────────────────
-- 2. Create the partial unique index
-- ──────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS ux_project_files_training_run_path
  ON public.project_files (
    project_id,
    COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(name)
  )
  WHERE type = 'training_run' AND trash_status = 'active';


NOTIFY pgrst, 'reload schema';
