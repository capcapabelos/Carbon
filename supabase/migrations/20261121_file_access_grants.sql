-- ═══════════════════════════════════════════════════════════════════
-- 20261121_file_access_grants.sql
--
-- Per-file role grants for Share ▸ Access ▸ Manage roles. A grant gives a
-- principal (a Clerk user, or the workspace org acting as a "group") a
-- role on a specific artifact: owner | editor | viewer.
--
-- SCOPE: this stores + audits the assignment (and drives the UI). It does
-- NOT yet change RLS enforcement — access is still workspace-level. These
-- rows are the source of truth a future per-file enforcement layer will
-- read; for now they're recorded and surfaced in the Access tab + Feed.
--
-- Audit: an AFTER trigger on this table logs to file_activity
--   access_granted / access_changed / access_revoked
-- so grants show up in Activity ▸ Feed alongside everything else. The
-- DELETE branch guards on the file still existing, so a cascade delete of
-- the file (which also cascades these grants) doesn't try to write a
-- file_activity row referencing the row being removed.
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.file_access_grants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id        uuid NOT NULL REFERENCES public.project_files(id) ON DELETE CASCADE,
  workspace_id   uuid,
  principal_type text NOT NULL,            -- 'user' | 'group'
  principal_id   text NOT NULL,            -- Clerk user id, or org id for a group
  principal_name text,                     -- display snapshot
  role           text NOT NULL,            -- 'owner' | 'editor' | 'viewer'
  granted_by     text,                     -- Clerk user id of the granter
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, principal_type, principal_id)
);

CREATE INDEX IF NOT EXISTS file_access_grants_file_idx
  ON public.file_access_grants (file_id);

-- ── RLS: manage grants on files you can see (defers to project_files) ──
ALTER TABLE public.file_access_grants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "file_access_grants_rw" ON public.file_access_grants;
CREATE POLICY "file_access_grants_rw" ON public.file_access_grants
  FOR ALL
  USING (EXISTS (SELECT 1 FROM public.project_files pf WHERE pf.id = file_access_grants.file_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.project_files pf WHERE pf.id = file_access_grants.file_id));

-- ── Audit trigger → file_activity ──
CREATE OR REPLACE FUNCTION public.log_access_grant_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor text;
BEGIN
  actor := NULLIF(auth.jwt() ->> 'sub', '');

  IF (TG_OP = 'INSERT') THEN
    INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
    VALUES (NEW.file_id, NEW.workspace_id, actor, 'access_granted',
            jsonb_build_object('principal_name', NEW.principal_name, 'role', NEW.role,
                               'principal_type', NEW.principal_type));
    RETURN NEW;

  ELSIF (TG_OP = 'UPDATE') THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
      VALUES (NEW.file_id, NEW.workspace_id, actor, 'access_changed',
              jsonb_build_object('principal_name', NEW.principal_name, 'role', NEW.role,
                                 'old_role', OLD.role, 'principal_type', NEW.principal_type));
    END IF;
    RETURN NEW;

  ELSIF (TG_OP = 'DELETE') THEN
    -- Skip when the parent file is being cascade-deleted (its file_activity
    -- rows go with it anyway, and the FK would reject this insert).
    IF EXISTS (SELECT 1 FROM public.project_files pf WHERE pf.id = OLD.file_id) THEN
      INSERT INTO public.file_activity (file_id, workspace_id, actor_id, action, details)
      VALUES (OLD.file_id, OLD.workspace_id, actor, 'access_revoked',
              jsonb_build_object('principal_name', OLD.principal_name, 'role', OLD.role,
                                 'principal_type', OLD.principal_type));
    END IF;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_access_grant_activity ON public.file_access_grants;
CREATE TRIGGER trg_access_grant_activity
  AFTER INSERT OR UPDATE OR DELETE ON public.file_access_grants
  FOR EACH ROW EXECUTE FUNCTION public.log_access_grant_activity();

NOTIFY pgrst, 'reload schema';
