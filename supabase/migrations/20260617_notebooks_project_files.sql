-- ═══════════════════════════════════════════════════════════════════
-- 20260617_notebooks_project_files.sql
--
-- Wire `notebooks` into the project_files paradigm — same shape as
-- `datasets`, `graphs`, etc. Each notebook becomes a 1:1 satellite
-- of a `project_files(type='notebook')` row, so it shows up in the
-- Files tab, the global search, the file picker modals, and any
-- other code that already knows about project_files.
--
-- Adds:
--   notebooks.project_id  uuid FK → user_projects(id) ON DELETE CASCADE
--   notebooks.file_id     uuid FK → project_files(id) ON DELETE CASCADE  UNIQUE
--
-- ⚠ DESTRUCTIVE: any existing rows in `notebooks` are deleted before
-- the NOT NULL columns are added. `notebooks` was added 24h ago
-- (20260616) and only used for ad-hoc testing, so this is safe.
-- If you need to keep test rows, run them through a hand backfill
-- against project_files BEFORE applying this migration.
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DROP IF
-- EXISTS. Re-applying after a partial run is safe.
-- Rollback:
--   ALTER TABLE notebooks DROP COLUMN file_id;
--   ALTER TABLE notebooks DROP COLUMN project_id;
-- ═══════════════════════════════════════════════════════════════════


-- 1. Clear any test rows so the NOT NULL ADD COLUMN below succeeds.
--    Comment this out if you need to preserve existing rows and
--    backfill (project_id, file_id) by hand first.
DELETE FROM public.notebooks;


-- 2. project_id — owning project (same FK shape as datasets.project_id)
ALTER TABLE public.notebooks
  ADD COLUMN IF NOT EXISTS project_id uuid;

ALTER TABLE public.notebooks
  ALTER COLUMN project_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'notebooks'
      AND constraint_name = 'notebooks_project_id_fkey'
  ) THEN
    ALTER TABLE public.notebooks
      ADD CONSTRAINT notebooks_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.user_projects(id) ON DELETE CASCADE;
  END IF;
END$$;


-- 3. file_id — 1:1 satellite to project_files (same shape as datasets.file_id)
ALTER TABLE public.notebooks
  ADD COLUMN IF NOT EXISTS file_id uuid;

ALTER TABLE public.notebooks
  ALTER COLUMN file_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'notebooks'
      AND constraint_name = 'notebooks_file_id_fkey'
  ) THEN
    ALTER TABLE public.notebooks
      ADD CONSTRAINT notebooks_file_id_fkey
      FOREIGN KEY (file_id) REFERENCES public.project_files(id) ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public'
      AND table_name = 'notebooks'
      AND constraint_name = 'notebooks_file_id_key'
  ) THEN
    ALTER TABLE public.notebooks
      ADD CONSTRAINT notebooks_file_id_key UNIQUE (file_id);
  END IF;
END$$;


-- 4. Indexes for the common access patterns
CREATE INDEX IF NOT EXISTS idx_notebooks_project
  ON public.notebooks(project_id);

CREATE INDEX IF NOT EXISTS idx_notebooks_file
  ON public.notebooks(file_id);


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- notebooks now mirrors the dataset/graph paradigm:
--   workspace_id → workspaces
--   project_id   → user_projects
--   file_id      → project_files (1:1, UNIQUE)
-- The Files tab, global search, file picker, and any other code that
-- iterates project_files automatically pick notebooks up via the
-- type='notebook' filter (CHECK constraint already accepts that
-- literal — see 20260505_project_files_action_type.sql).
-- ═══════════════════════════════════════════════════════════════════
