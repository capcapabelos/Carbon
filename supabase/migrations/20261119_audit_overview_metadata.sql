-- ═══════════════════════════════════════════════════════════════════
-- 20261119_audit_overview_metadata.sql
--
-- Extend the file_activity trigger (20261118) to also audit the Share ▸
-- Overview editable fields that live in project_files.metadata:
--   · description    → description_changed / description_cleared
--   · documentation  → documentation_added / documentation_changed /
--                      documentation_removed
--
-- Same contract as before: actor = auth.jwt() ->> 'sub' (Clerk user id),
-- only the five first-class artifact types, fires from the single
-- AFTER trigger on project_files. CREATE OR REPLACE swaps the function
-- body in place — the existing trigger keeps pointing at it.
-- (Project point of contact will slot in here the same way when its UI
--  lands.)
-- ═══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.log_file_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor text;
BEGIN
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

      -- ── Overview metadata fields ──
      IF (NEW.metadata ->> 'description') IS DISTINCT FROM (OLD.metadata ->> 'description') THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor,
                CASE WHEN COALESCE(NEW.metadata ->> 'description', '') = ''
                     THEN 'description_cleared' ELSE 'description_changed' END,
                '{}'::jsonb);
      END IF;

      IF (NEW.metadata ->> 'documentation') IS DISTINCT FROM (OLD.metadata ->> 'documentation') THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor,
                CASE
                  WHEN COALESCE(NEW.metadata ->> 'documentation', '') = '' THEN 'documentation_removed'
                  WHEN COALESCE(OLD.metadata ->> 'documentation', '') = '' THEN 'documentation_added'
                  ELSE 'documentation_changed'
                END,
                '{}'::jsonb);
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

NOTIFY pgrst, 'reload schema';
