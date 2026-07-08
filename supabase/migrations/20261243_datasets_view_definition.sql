-- ═══════════════════════════════════════════════════════════════════════════
-- 20261243_datasets_view_definition.sql
--
-- Purpose · Vistas SQL como OBJETO DEL CATÁLOGO (Bloque 2 · punto A).
--
-- Una fila de `datasets` ES una vista sii `view_definition IS NOT NULL` — la
-- SELECT almacenada. Modelamos la vista como fila de `datasets` (no tabla
-- propia) para reutilizar la ÚNICA costura de resolución (`buildCatalog`): así
-- una vista hereda gratis la coordenada `catalog.schema.nombre`, la tenencia
-- (`created_by` + RLS por `workspace_id`), la colocación en el árbol del
-- Warehouse, y `SHOW`/`DESCRIBE`. El motor de query es el único que la
-- especializa: expande la vista a una CTE en vez de hidratar filas.
--
-- Es durable: Karma la hereda como una VIEW nativa de Iceberg (el direccionamiento
-- y la definición sobreviven; solo cambia el ejecutor).
--
-- Rollback (inline):
--   DROP INDEX IF EXISTS datasets_view_coordinate_unique;
--   ALTER TABLE datasets DROP COLUMN IF EXISTS view_definition;
-- ═══════════════════════════════════════════════════════════════════════════

-- 1) La definición SQL de la vista. NULL en toda tabla base (la inmensa mayoría
--    de filas) → columna barata y no intrusiva.
ALTER TABLE datasets ADD COLUMN IF NOT EXISTS view_definition text;

-- 2) Unicidad de la coordenada de una vista (workspace, schema, nombre),
--    case-insensitive. Parcial a vistas para no colisionar con el índice de
--    tablas por fuente (`20261237`, que filtra `credential_id IS NOT NULL`).
--    OJO: con `schema_id NULL` los NULL son DISTINTOS en un índice único de PG,
--    así que el CREATE VIEW hace además un chequeo de colisión a nivel app
--    (como `handleRenameDataset`) — este índice es el backstop para schema no-NULL.
CREATE UNIQUE INDEX IF NOT EXISTS datasets_view_coordinate_unique
  ON datasets (workspace_id, schema_id, lower(name))
  WHERE view_definition IS NOT NULL;

-- 3) PostgREST cachea el esquema; recárgalo para que los `.select('… , view_definition')`
--    de Supabase vean la columna nueva de inmediato.
NOTIFY pgrst, 'reload schema';
