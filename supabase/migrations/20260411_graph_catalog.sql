-- ============================================================================
-- Graph Schema Catalog
-- ============================================================================
-- Compiled representation of the graph canvas schema. The canvas state
-- (graphs.state JSONB) is the authoring surface; these tables are the
-- compiled artifact that a future query engine reads to translate graph
-- queries into SQL JOINs over dataset_rows.
--
-- Design follows the PuppyGraph model: no data copying — graph queries
-- execute as SQL against the existing dataset_rows table. Partial
-- indexes on dataset_rows.(data->>'column') WHERE dataset_id = ?
-- make the JOINs use index scans.
-- ============================================================================

-- ── graph_catalogs ──────────────────────────────────────────────────
-- One row per graph. Tracks compilation state and diagnostics.
CREATE TABLE IF NOT EXISTS graph_catalogs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  graph_id      UUID NOT NULL UNIQUE REFERENCES graphs(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  status        TEXT NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'valid', 'invalid', 'stale')),
  compiled_at   TIMESTAMPTZ,
  diagnostics   JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS graph_catalogs_graph_id_idx
  ON graph_catalogs(graph_id);
CREATE INDEX IF NOT EXISTS graph_catalogs_user_id_idx
  ON graph_catalogs(user_id);

-- ── graph_node_labels ───────────────────────────────────────────────
-- One row per node label. A "node label" is a canvas node bound to a
-- dataset, analogous to a PuppyGraph vertex label backed by a table.
CREATE TABLE IF NOT EXISTS graph_node_labels (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_id      UUID NOT NULL REFERENCES graph_catalogs(id) ON DELETE CASCADE,
  canvas_node_id  TEXT NOT NULL,
  label           TEXT NOT NULL,
  dataset_id      UUID NOT NULL REFERENCES datasets(id) ON DELETE RESTRICT,
  id_columns      TEXT[] NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (catalog_id, canvas_node_id)
);

CREATE INDEX IF NOT EXISTS graph_node_labels_catalog_idx
  ON graph_node_labels(catalog_id);
CREATE INDEX IF NOT EXISTS graph_node_labels_dataset_idx
  ON graph_node_labels(dataset_id);

-- ── graph_node_properties ───────────────────────────────────────────
-- Property mappings for each node label. Each property maps a display
-- name to a column in the backing dataset.
CREATE TABLE IF NOT EXISTS graph_node_properties (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  node_label_id   UUID NOT NULL REFERENCES graph_node_labels(id) ON DELETE CASCADE,
  property_name   TEXT NOT NULL,
  column_name     TEXT NOT NULL,
  data_type       TEXT NOT NULL DEFAULT 'string',
  is_id           BOOLEAN NOT NULL DEFAULT false,
  is_nullable     BOOLEAN NOT NULL DEFAULT true,
  is_indexed      BOOLEAN NOT NULL DEFAULT false,
  sort_order      INTEGER NOT NULL DEFAULT 0,

  UNIQUE (node_label_id, property_name)
);

CREATE INDEX IF NOT EXISTS graph_node_props_label_idx
  ON graph_node_properties(node_label_id);

-- ── graph_edge_labels ───────────────────────────────────────────────
-- One row per edge type. Edges are backed by a join-table dataset
-- whose from_column/to_column reference the source/target node IDs.
CREATE TABLE IF NOT EXISTS graph_edge_labels (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_id        UUID NOT NULL REFERENCES graph_catalogs(id) ON DELETE CASCADE,
  canvas_edge_id    TEXT NOT NULL,
  label             TEXT NOT NULL,
  dataset_id        UUID REFERENCES datasets(id) ON DELETE RESTRICT,
  source_label_id   UUID NOT NULL REFERENCES graph_node_labels(id) ON DELETE CASCADE,
  target_label_id   UUID NOT NULL REFERENCES graph_node_labels(id) ON DELETE CASCADE,
  from_column       TEXT,
  to_column         TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (catalog_id, canvas_edge_id)
);

CREATE INDEX IF NOT EXISTS graph_edge_labels_catalog_idx
  ON graph_edge_labels(catalog_id);
CREATE INDEX IF NOT EXISTS graph_edge_labels_source_idx
  ON graph_edge_labels(source_label_id);
CREATE INDEX IF NOT EXISTS graph_edge_labels_target_idx
  ON graph_edge_labels(target_label_id);

-- ── graph_edge_properties ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS graph_edge_properties (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edge_label_id   UUID NOT NULL REFERENCES graph_edge_labels(id) ON DELETE CASCADE,
  property_name   TEXT NOT NULL,
  column_name     TEXT NOT NULL,
  data_type       TEXT NOT NULL DEFAULT 'string',
  is_indexed      BOOLEAN NOT NULL DEFAULT false,
  sort_order      INTEGER NOT NULL DEFAULT 0,

  UNIQUE (edge_label_id, property_name)
);

CREATE INDEX IF NOT EXISTS graph_edge_props_label_idx
  ON graph_edge_properties(edge_label_id);

-- ── graph_managed_indexes ───────────────────────────────────────────
-- Tracks PostgreSQL indexes the compiler creates on dataset_rows so
-- they can be dropped/recreated on re-compile or graph deletion.
CREATE TABLE IF NOT EXISTS graph_managed_indexes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_id      UUID NOT NULL REFERENCES graph_catalogs(id) ON DELETE CASCADE,
  index_name      TEXT NOT NULL UNIQUE,
  dataset_id      UUID NOT NULL,
  expression      TEXT NOT NULL,
  purpose         TEXT NOT NULL CHECK (purpose IN ('node_id', 'edge_fk', 'property')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS graph_managed_indexes_catalog_idx
  ON graph_managed_indexes(catalog_id);

-- ── updated_at trigger ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION graph_catalogs_set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

CREATE TRIGGER graph_catalogs_updated_at_trigger
  BEFORE UPDATE ON graph_catalogs
  FOR EACH ROW EXECUTE FUNCTION graph_catalogs_set_updated_at();
