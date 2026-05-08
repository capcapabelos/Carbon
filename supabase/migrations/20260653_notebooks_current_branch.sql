-- 20260653_notebooks_current_branch.sql
--
-- Branches & Pull Requests, Phase A.4 — notebook ↔ branch binding.
--
-- Each notebook now carries a `current_branch_id` pointing at the
-- branch its kernel reads from / writes to. The pre-spawn hook
-- (Phase C) reads this when minting the kernel JWT and propagates
-- the branch via NODE_BRANCH_ID env var. Switching branch in the
-- UI = update this column + respawn the kernel.
--
-- Backfill: every existing notebook lands on its workspace's `main`
-- — the only branch that existed before this migration.
--
-- Same shape as A.3:
--   1. Add NULLable column.
--   2. Backfill every notebook to main.
--   3. Promote to NOT NULL with defensive guard.
--
-- Idempotent throughout.
-- Rollback:
--   ALTER TABLE public.notebooks DROP COLUMN IF EXISTS current_branch_id;

-- ──────────────────────────────────────────────────────────────────
-- 1. Add the column
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.notebooks
  ADD COLUMN IF NOT EXISTS current_branch_id uuid
    REFERENCES public.workspace_branches(id);


-- ──────────────────────────────────────────────────────────────────
-- 2. Backfill: every notebook → main of its workspace
-- ──────────────────────────────────────────────────────────────────

UPDATE public.notebooks n
   SET current_branch_id = wb.id
  FROM public.workspace_branches wb
 WHERE wb.workspace_id = n.workspace_id
   AND wb.is_default   = true
   AND n.current_branch_id IS NULL;


-- ──────────────────────────────────────────────────────────────────
-- 3. Promote to NOT NULL with guard
-- ──────────────────────────────────────────────────────────────────

DO $$
DECLARE
  v_orphan_count integer;
BEGIN
  SELECT count(*) INTO v_orphan_count
    FROM public.notebooks
   WHERE current_branch_id IS NULL;

  IF v_orphan_count > 0 THEN
    RAISE EXCEPTION
      'Migration 20260653: % notebook(s) could not be backfilled '
      'with a current_branch_id. Their workspaces are missing a '
      'default branch — re-run 20260650 first.',
      v_orphan_count;
  END IF;
END $$;

ALTER TABLE public.notebooks
  ALTER COLUMN current_branch_id SET NOT NULL;


-- ──────────────────────────────────────────────────────────────────
-- 4. Index — branch view: "all notebooks currently on branch X"
-- ──────────────────────────────────────────────────────────────────
-- Used by the UI's "branch detail" panel ("3 notebooks live on this
-- branch") and by the delete-branch RPC's safety check ("can't
-- archive a branch that's still actively bound to notebooks").

CREATE INDEX IF NOT EXISTS idx_notebooks_current_branch
  ON public.notebooks(current_branch_id);


-- ──────────────────────────────────────────────────────────────────
-- 5. Trigger — new notebooks default to workspace main
-- ──────────────────────────────────────────────────────────────────
-- Insertion paths that don't supply current_branch_id explicitly
-- (e.g. legacy create-notebook handlers, scripts) get the workspace
-- main resolved automatically. Once Phase B's handlers wire branch
-- selection into notebook creation, this trigger becomes a safety
-- net rather than the primary path.

CREATE OR REPLACE FUNCTION public.notebooks_default_to_main_branch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.current_branch_id IS NULL THEN
    SELECT id INTO NEW.current_branch_id
      FROM public.workspace_branches
     WHERE workspace_id = NEW.workspace_id
       AND is_default   = true
     LIMIT 1;

    IF NEW.current_branch_id IS NULL THEN
      RAISE EXCEPTION
        'Cannot create notebook in workspace % — no default branch '
        '(main) exists. Workspace seeding is broken.',
        NEW.workspace_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notebooks_default_to_main_branch_trg ON public.notebooks;
CREATE TRIGGER notebooks_default_to_main_branch_trg
  BEFORE INSERT ON public.notebooks
  FOR EACH ROW EXECUTE FUNCTION public.notebooks_default_to_main_branch();


NOTIFY pgrst, 'reload schema';
