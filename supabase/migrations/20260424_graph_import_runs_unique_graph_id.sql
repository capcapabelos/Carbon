-- Add UNIQUE(graph_id) to graph_import_runs.
--
-- The app treats graph_import_runs as a one-row-per-graph table: the
-- POST /api/graphs/import route and the worker fallback both use
-- INSERT ... ON CONFLICT (graph_id) DO UPDATE. Without the constraint
-- Postgres rejects the upsert with error 42P10.
--
-- Historical rows (before this change) may contain multiple runs per
-- graph_id; we dedupe first, keeping the most recent run per graph.

BEGIN;

-- Keep the most recent run per graph_id; drop older duplicates.
-- "Most recent" = MAX(COALESCE(completed_at, started_at, created_at)).
-- Ties resolved by id (stable).
DELETE FROM graph_import_runs a
USING graph_import_runs b
WHERE a.graph_id = b.graph_id
  AND (
    COALESCE(a.completed_at, a.started_at, a.created_at)
      < COALESCE(b.completed_at, b.started_at, b.created_at)
    OR (
      COALESCE(a.completed_at, a.started_at, a.created_at)
        = COALESCE(b.completed_at, b.started_at, b.created_at)
      AND a.id < b.id
    )
  );

ALTER TABLE graph_import_runs
  ADD CONSTRAINT graph_import_runs_graph_id_key UNIQUE (graph_id);

COMMIT;
