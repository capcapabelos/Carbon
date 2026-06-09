-- ═══════════════════════════════════════════════════════════════════
-- 20261118_file_activity.sql
--
-- Artifact-level audit log for the Share ▸ Activity tab. Records the
-- operations done on a file AS A PROJECT & FILES ARTIFACT — created,
-- renamed, moved, trashed, restored (shared lands when sharing is real).
-- NOT app-internal edits (a pipeline node tweak, a notebook cell run);
-- only what happens to the item itself.
--
-- WHY A TRIGGER (not per-endpoint inserts)
-- ────────────────────────────────────────
-- The folder/name/trash state all live on the `project_files` row, and
-- pipeline/notebook renames + moves already write through to that row
-- (migrations 20261117 + the move endpoint). So ONE AFTER trigger on
-- project_files captures every artifact type uniformly and can't be
-- bypassed — no matter which endpoint made the change. The actor is read
-- from the request JWT (`auth.jwt() ->> 'sub'`, the Clerk user id), the
-- same claim every RLS policy already uses; service-role/worker writes
-- have no JWT → actor NULL (a system action).
--
-- RLS: read is deferred to project_files — you can see a file's activity
-- iff you can see the file. Inserts happen only through the SECURITY
-- DEFINER trigger, never directly.
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.file_activity (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id      uuid NOT NULL REFERENCES public.project_files(id) ON DELETE CASCADE,
  workspace_id uuid,
  actor_id     text,            -- Clerk user id; NULL = system / service-role action
  action       text NOT NULL,   -- created | renamed | moved | trashed | restored | shared
  details      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS file_activity_file_idx
  ON public.file_activity (file_id, created_at DESC);

-- ── RLS: read activity for files you can already see ──
ALTER TABLE public.file_activity ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "file_activity_read" ON public.file_activity;
CREATE POLICY "file_activity_read" ON public.file_activity
  FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.project_files pf WHERE pf.id = file_activity.file_id));

-- ── Trigger function ──
CREATE OR REPLACE FUNCTION public.log_file_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor text;
BEGIN
  -- Only the five first-class artifacts are audited; folders, datasets,
  -- sources, object_types, … keep out of the Activity feed.
  IF (TG_OP = 'INSERT') THEN
    IF NEW.type IN ('dashboard', 'page', 'graph', 'pipeline', 'notebook') THEN
      INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
      VALUES (NEW.id, NEW.workspace_id, NEW.created_by, 'created',
              jsonb_build_object('parent_id', NEW.parent_id));
    END IF;
    RETURN NEW;
  END IF;

  IF (TG_OP = 'UPDATE') THEN
    IF NEW.type IN ('dashboard', 'page', 'graph', 'pipeline', 'notebook') THEN
      actor := NULLIF(auth.jwt() ->> 'sub', '');

      IF NEW.name IS DISTINCT FROM OLD.name THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor, 'renamed',
                jsonb_build_object('old_name', OLD.name, 'new_name', NEW.name));
      END IF;

      IF (NEW.parent_id IS DISTINCT FROM OLD.parent_id
          OR NEW.project_id IS DISTINCT FROM OLD.project_id)
         AND NEW.trash_status = OLD.trash_status THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor, 'moved',
                jsonb_build_object('old_parent_id', OLD.parent_id, 'new_parent_id', NEW.parent_id,
                                   'old_project_id', OLD.project_id, 'new_project_id', NEW.project_id));
      END IF;

      IF OLD.trash_status = 'active' AND NEW.trash_status = 'trashed' THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor, 'trashed', '{}'::jsonb);
      ELSIF OLD.trash_status = 'trashed' AND NEW.trash_status = 'active' THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor, 'restored', '{}'::jsonb);
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_file_activity ON public.project_files;
CREATE TRIGGER trg_file_activity
  AFTER INSERT OR UPDATE ON public.project_files
  FOR EACH ROW EXECUTE FUNCTION public.log_file_activity();

-- ── Backfill a 'created' event for every existing artifact ──
-- Idempotent: skips files that already have any activity, so re-running
-- the migration never duplicates.
INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details, created_at)
SELECT pf.id, pf.workspace_id, pf.created_by, 'created',
       jsonb_build_object('parent_id', pf.parent_id), pf.created_at
FROM public.project_files pf
WHERE pf.type IN ('dashboard', 'page', 'graph', 'pipeline', 'notebook')
  AND NOT EXISTS (SELECT 1 FROM public.file_activity fa WHERE fa.file_id = pf.id);

NOTIFY pgrst, 'reload schema';
