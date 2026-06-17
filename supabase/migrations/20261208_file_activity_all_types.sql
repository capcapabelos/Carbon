-- ═══════════════════════════════════════════════════════════════════
-- 20261208_file_activity_all_types.sql
--
-- Broaden the artifact audit trail to EVERY project_files type.
--
-- WHY
-- ───
-- 20261118 scoped log_file_activity() to the five shareable first-class
-- artifacts (dashboard/page/graph/pipeline/notebook) because Activity then
-- lived only inside the Share modal, which only shares those types.
--
-- Activity is now an INHERENT property of every item — surfaced in the
-- Project & Files Overview rail (ArtifactActivityPanel) for any selected
-- artifact: syncs, sources, datasets, object types, links, action types,
-- folders, … A user who creates a sync expects to see "created" in its
-- Activity feed; under the old allowlist nothing was ever recorded, so the
-- feed read empty.
--
-- This generalises the trigger to audit ALL types uniformly. The trigger
-- still only inserts on real artifact-level changes (create / rename /
-- move / trash / restore) — arbitrary updates (e.g. an autosave bumping
-- updated_at) write nothing, so there is no feed spam.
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
  -- Every artifact type is audited — Activity is a property of the item,
  -- not of whether it is shareable.
  IF (TG_OP = 'INSERT') THEN
    INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
    VALUES (NEW.id, NEW.workspace_id, NEW.created_by, 'created',
            jsonb_build_object('parent_id', NEW.parent_id));
    RETURN NEW;
  END IF;

  IF (TG_OP = 'UPDATE') THEN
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
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

-- Trigger definition is unchanged (still AFTER INSERT OR UPDATE on
-- project_files); only the function body broadened. Re-assert it to be safe.
DROP TRIGGER IF EXISTS trg_file_activity ON public.project_files;
CREATE TRIGGER trg_file_activity
  AFTER INSERT OR UPDATE ON public.project_files
  FOR EACH ROW EXECUTE FUNCTION public.log_file_activity();

-- ── Backfill a 'created' event for every existing artifact that has no
--    activity yet — i.e. all the types the old allowlist skipped (syncs,
--    sources, datasets, ontology types, folders, …). Idempotent: the
--    NOT EXISTS guard skips anything already audited (including the five
--    types backfilled by 20261118), so re-running never duplicates.
INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details, created_at)
SELECT pf.id, pf.workspace_id, pf.created_by, 'created',
       jsonb_build_object('parent_id', pf.parent_id), pf.created_at
FROM public.project_files pf
WHERE NOT EXISTS (SELECT 1 FROM public.file_activity fa WHERE fa.file_id = pf.id);

NOTIFY pgrst, 'reload schema';
