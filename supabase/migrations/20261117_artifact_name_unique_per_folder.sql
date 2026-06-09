-- ═══════════════════════════════════════════════════════════════════
-- 20261117_artifact_name_unique_per_folder.sql
--
-- Path-level (per-folder) name uniqueness for the five first-class
-- artifacts: dashboard · page (notepad) · graph · pipeline · notebook.
--
-- WHY
-- ───
-- Until now uniqueness was uneven:
--   · dashboards / notepads / graphs  → NONE (silent duplicates)
--   · pipelines / notebooks           → UNIQUE per WORKSPACE
--     (idx_pipelines_workspace_name / idx_notebooks_workspace_name)
--
-- The product rule we want is uniform and matches the inline-rename
-- UX (red-X when taken, tick when free): no two artifacts OF THE SAME
-- TYPE may share a name inside the SAME folder. Since the folder
-- (`parent_id`) lives on the `project_files` row — not on the
-- pipelines/notebooks satellites — uniqueness is enforced THERE for
-- every type, in one partial index. The per-workspace satellite
-- indexes are dropped: they're both too strict (block the same name
-- in two different folders) and in the wrong place (no folder column).
--
-- This is the "blindaje" the training_run migration (20261105)
-- anticipated for "folders, datasets, notebooks, etc." — generalised.
--
-- SCOPE of the key:  (project_id, parent_folder, type, lower(name))
--   · case-insensitive ("Sales" == "sales")
--   · parent_id NULL (project root) folded to the zero UUID so root
--     duplicates are caught (Postgres treats NULLs as distinct)
--   · `type` IS in the key → a dashboard "X" and a page "X" in the
--     same folder do NOT collide (different namespaces, by design)
--   · only ACTIVE rows (trashed siblings free the name)
--
-- ORDER (each step leaves a legal state for the next):
--   1. Heal pipeline/notebook file-row name drift (past renames only
--      touched the satellite table, leaving project_files.name stale).
--   2. Drop the per-workspace satellite indexes — BEFORE the dedup, so
--      its write-through satellite renames can't trip the old
--      (workspace_id, name) constraint on the way out.
--   3. Resolve legacy duplicates for ALL five types by suffixing the
--      newer rows (oldest keeps the name). This covers not just the
--      three unprotected types but also stray pipeline/notebook dups —
--      orphan file rows (satellite deleted) and legacy test data exist
--      in practice, so we can't assume zero. Pipeline/notebook renames
--      also write through to the satellite so the two never drift.
--   4. Build the unified partial unique index.
--
-- Idempotent + safe to re-run: every step is a no-op once converged, so
-- a partially-applied earlier attempt (e.g. step 3 committed, step 4
-- failed on a dup) heals on the next run.
--
-- ROLLBACK:
--   DROP INDEX IF EXISTS ux_project_files_artifact_path;
--   CREATE UNIQUE INDEX idx_pipelines_workspace_name ON public.pipelines(workspace_id, name);
--   CREATE UNIQUE INDEX idx_notebooks_workspace_name ON public.notebooks(workspace_id, name);
--   (renames from steps 1–2 are plain UPDATEs; restore from backup if needed)
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. Heal pipeline / notebook file-row name drift
-- ──────────────────────────────────────────────────────────────────
UPDATE public.project_files pf
SET name = p.name
FROM public.pipelines p
WHERE pf.id = p.file_id
  AND pf.name IS DISTINCT FROM p.name;

UPDATE public.project_files pf
SET name = n.name
FROM public.notebooks n
WHERE pf.id = n.file_id
  AND pf.name IS DISTINCT FROM n.name;


-- ──────────────────────────────────────────────────────────────────
-- 2. Drop the per-workspace satellite uniqueness (superseded) FIRST, so
--    the dedup's satellite write-through below is unconstrained.
-- ──────────────────────────────────────────────────────────────────
DROP INDEX IF EXISTS idx_pipelines_workspace_name;
DROP INDEX IF EXISTS idx_notebooks_workspace_name;


-- ──────────────────────────────────────────────────────────────────
-- 3. Resolve legacy duplicates across ALL five artifact types.
--    Pipeline/notebook renames write through to the satellite table.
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
      type AS type_key,
      lower(name) AS name_key
    FROM public.project_files
    WHERE type IN ('dashboard', 'page', 'graph', 'pipeline', 'notebook')
      AND trash_status = 'active'
    GROUP BY project_id, parent_key, type_key, name_key
    HAVING COUNT(*) > 1
  LOOP
    suffix := 1;
    base := NULL;

    FOR row_rec IN
      SELECT id, name, created_at
      FROM public.project_files
      WHERE type = grp.type_key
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

        WHILE EXISTS (
          SELECT 1 FROM public.project_files
          WHERE type = grp.type_key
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

        -- Keep the satellite name in lock-step so the Pipelines / Jupyter
        -- home lists agree with the Files tab. No-ops for the other types
        -- and for orphan file rows (satellite already gone).
        IF grp.type_key = 'pipeline' THEN
          UPDATE public.pipelines SET name = new_name WHERE file_id = row_rec.id;
        ELSIF grp.type_key = 'notebook' THEN
          UPDATE public.notebooks SET name = new_name WHERE file_id = row_rec.id;
        END IF;

        RAISE NOTICE 'renamed duplicate % %: % -> %',
          grp.type_key, row_rec.id, row_rec.name, new_name;
      END IF;
    END LOOP;
  END LOOP;
END
$$;


-- ──────────────────────────────────────────────────────────────────
-- 4. Unified per-folder, per-type partial unique index
-- ──────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS ux_project_files_artifact_path
  ON public.project_files (
    project_id,
    COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    type,
    lower(name)
  )
  WHERE type IN ('dashboard', 'page', 'graph', 'pipeline', 'notebook')
    AND trash_status = 'active';


NOTIFY pgrst, 'reload schema';
