-- 20260606_page_backlinks.sql
-- Migration to support Notepads as the org's glue by enabling bidirectional linking.

CREATE TABLE page_backlinks (
  id            UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  page_file_id  UUID NOT NULL REFERENCES project_files(id) ON DELETE CASCADE,
  resource_id   TEXT NOT NULL,          -- ID of the referenced resource
  resource_type TEXT NOT NULL,          -- 'dataset', 'dashboard', 'graph', 'workflow', 'object', 'page', etc.
  resource_name TEXT NOT NULL,          -- Display name for quick lookup
  block_id      TEXT,                   -- The data-block-id in the notepad
  block_type    TEXT,                   -- 'resource-link', 'object-property', 'object-card', etc.
  workspace_id  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, -- For RLS
  created_at    TIMESTAMPTZ DEFAULT now(),
  
  UNIQUE(page_file_id, resource_id, block_type)
);

-- Index for fast "who links to this resource?" lookups
CREATE INDEX idx_backlinks_resource ON page_backlinks(resource_id, resource_type);
-- Index for fast "what does this page reference?" lookups
CREATE INDEX idx_backlinks_page ON page_backlinks(page_file_id);

-- Enable RLS
ALTER TABLE page_backlinks ENABLE ROW LEVEL SECURITY;

-- Policies
CREATE POLICY "Users can view backlinks in their workspaces"
  ON page_backlinks FOR SELECT
  USING (workspace_id IN (
    SELECT workspace_id FROM workspace_members WHERE user_id = auth.uid()
  ));

CREATE POLICY "Users can manage backlinks in their workspaces"
  ON page_backlinks FOR ALL
  USING (workspace_id IN (
    SELECT workspace_id FROM workspace_members WHERE user_id = auth.uid()
  ))
  WITH CHECK (workspace_id IN (
    SELECT workspace_id FROM workspace_members WHERE user_id = auth.uid()
  ));
