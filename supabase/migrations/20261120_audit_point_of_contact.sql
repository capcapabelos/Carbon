-- ═══════════════════════════════════════════════════════════════════
-- 20261120_audit_point_of_contact.sql
--
-- Extend log_file_activity (20261118/19) to audit the Share ▸ Overview
-- "Project point of contact" field, stored as a jsonb array in
-- project_files.metadata.point_of_contact (each entry { type, id, name }).
--
--   contact_added    — first contact(s) set on a file that had none
--   contact_changed  — the set changed (added/removed/replaced)
--   contact_removed  — the last contact removed
--
-- Same contract: single AFTER trigger on project_files, actor from the
-- request JWT, five first-class types only. CREATE OR REPLACE swaps the
-- body; the trigger keeps pointing at it.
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

      IF (NEW.metadata -> 'point_of_contact') IS DISTINCT FROM (OLD.metadata -> 'point_of_contact') THEN
        INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
        VALUES (NEW.id, NEW.workspace_id, actor,
                CASE
                  WHEN COALESCE(jsonb_array_length(NEW.metadata -> 'point_of_contact'), 0) = 0 THEN 'contact_removed'
                  WHEN COALESCE(jsonb_array_length(OLD.metadata -> 'point_of_contact'), 0) = 0 THEN 'contact_added'
                  ELSE 'contact_changed'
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
