-- ═══════════════════════════════════════════════════════════════════
-- 20261209_project_cover_pages.sql
--
-- Cover page for a project — a free-text document shown on the project's
-- "Cover page" tab in Project & Files. One row per project (1:1).
--
-- Separate from user_projects.documentation: the cover page is the rich
-- "write something about this project" surface, edited from its own
-- full-height editor; documentation stays a short metadata field.
--
-- RLS mirrors file_access_grants: you can read/write a project's cover iff
-- you can see the project (delegated to user_projects' own RLS). Writes go
-- through /api/projects/cover under the Clerk-scoped RLS client.
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.project_cover_pages (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL UNIQUE REFERENCES public.user_projects(id) ON DELETE CASCADE,
  workspace_id uuid,
  content      text NOT NULL DEFAULT '',
  updated_by   text,                                  -- Clerk user id of last editor
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.project_cover_pages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "project_cover_pages_rw" ON public.project_cover_pages;
CREATE POLICY "project_cover_pages_rw" ON public.project_cover_pages
  FOR ALL
  USING (EXISTS (SELECT 1 FROM public.user_projects up WHERE up.id = project_cover_pages.project_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.user_projects up WHERE up.id = project_cover_pages.project_id));

NOTIFY pgrst, 'reload schema';
