-- Enable pg_trgm for efficient ILIKE / substring search on JSONB text fields.
-- Used by graph_managed_indexes (purpose='property') to accelerate
-- ExplorerSearch filters on dataset_rows.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
