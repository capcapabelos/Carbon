-- Migration: 20260616_page_shares.sql
-- Description: Adds granular per-page sharing capabilities to Notepads.

CREATE TABLE IF NOT EXISTS page_shares (
  id                  UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  page_id             UUID NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  workspace_id        UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  
  -- WHO: specific user or "everyone in workspace"
  -- Clerk user IDs are strings (e.g., "user_2...")
  shared_with_user_id TEXT, 
  
  -- WHAT: permission level
  permission          TEXT NOT NULL DEFAULT 'view'
                      CHECK (permission IN ('view', 'comment', 'edit')),
  
  -- METADATA
  shared_by           TEXT NOT NULL,          -- Clerk user_id of the sharer
  created_at          TIMESTAMPTZ DEFAULT now(),
  
  -- A user/workspace can only have one share record per page
  -- If shared_with_user_id is NULL, it means shared with the entire workspace
  UNIQUE NULLS NOT DISTINCT (page_id, shared_with_user_id)
);

-- RLS: only workspace members can see shares
ALTER TABLE page_shares ENABLE ROW LEVEL SECURITY;

CREATE POLICY "workspace_members_read_shares" ON page_shares
  FOR SELECT USING (
    workspace_id IN (
      SELECT workspace_id 
      FROM workspace_members 
      WHERE user_id = current_setting('app.user_id', true)
    )
  );

-- Only editors and admins/owners can manage shares for a page
CREATE POLICY "editors_manage_shares" ON page_shares
  FOR ALL USING (
    shared_by = current_setting('app.user_id', true)
    OR workspace_id IN (
      SELECT workspace_id 
      FROM workspace_members 
      WHERE user_id = current_setting('app.user_id', true) 
      AND role IN ('owner', 'admin', 'editor')
    )
  );
