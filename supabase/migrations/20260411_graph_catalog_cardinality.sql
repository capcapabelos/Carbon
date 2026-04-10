-- Add cardinality column to graph_edge_labels.
-- Default N:M (most permissive) so existing rows don't break.
ALTER TABLE graph_edge_labels
  ADD COLUMN IF NOT EXISTS cardinality TEXT NOT NULL DEFAULT 'N:M'
  CHECK (cardinality IN ('1:1', '1:N', 'N:1', 'N:M'));
