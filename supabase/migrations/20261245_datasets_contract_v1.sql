-- ═══════════════════════════════════════════════════════════════════
-- 20261245_datasets_contract_v1.sql
--
-- Warehouse · Punto 1 · Delta D1 — Versionar el contrato de `datasets`.
-- Ver docs/architecture/warehouse-object-model.md (A1, delta D1) y
--     docs/architecture/warehouse-compact-unit.md.
--
-- `public.datasets` es el respaldo de los átomos **Table** y **View** del
-- Warehouse (warehouse-object-model/v1), pero su CREATE TABLE nunca se versionó
-- en el repo (su contrato era implícito). D1 lo hace EXPLÍCITO: documenta las
-- columnas canónicas vía COMMENT y marca los punteros legacy (project_id/file_id)
-- para su retiro (delta D5). Declarativo: **cero cambio de datos ni de forma**.
--
-- Table = fila con `view_definition IS NULL`; View = `view_definition IS NOT NULL`.
-- Coordenada = `catalog.schema.name` vía `schema_id`. Acceso = `loadItemForConsumption`.
--
-- Defensivo: la base no está versionada, así que cada COMMENT se aplica SOLO si
-- la columna existe (guard por information_schema). Idempotente (COMMENT es
-- overwrite). Rollback: los COMMENT son inocuos; no hace falta revertir.
-- ═══════════════════════════════════════════════════════════════════

-- Contrato del objeto (versión del modelo canónico).
COMMENT ON TABLE public.datasets IS
  'Respaldo de los átomos Table/View del Warehouse (warehouse-object-model/v1). '
  'Table = view_definition IS NULL; View = view_definition IS NOT NULL. '
  'Coordenada catalog.schema.name vía schema_id. Acceso: loadItemForConsumption (la puerta).';

-- Comentarios canónicos por columna, aplicados solo si la columna existe.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('id',                    'CANÓNICO. Clave estable del átomo (= datasetId, la llave de la facade loadItemForConsumption).'),
    ('workspace_id',          'CANÓNICO. Tenencia — el workspace dueño (gobernanza engine-agnostic).'),
    ('name',                  'CANÓNICO. Nombre del átomo (leaf) dentro de su schema; segmento hoja de la coordenada catalog.schema.name.'),
    ('display_name',          'CANÓNICO. Nombre de display (variante humana de name).'),
    ('service',               'CANÓNICO. Servicio/origen del dataset (procedencia — GovernanceBlock.service).'),
    ('schema',                'CANÓNICO. SSOT del esquema del átomo (jsonb: ItemSchemaColumn[]). El motor y el writer derivan de aquí.'),
    ('row_count',             'CANÓNICO. Nº de filas del snapshot actual.'),
    ('current_transaction_id','CANÓNICO. Última transacción committed (frescura).'),
    ('schema_id',             'CANÓNICO. Posición de catálogo (FK→schemas) = la coordenada catalog.schema. Autoritativo NOT NULL desde D2 (20261246).'),
    ('tier',                  'CANÓNICO. Medallion (bronze/silver/gold); NULL = untiered/normal.'),
    ('view_definition',       'CANÓNICO. SELECT almacenado. NOT NULL ⇒ el átomo es una VIEW (sin respaldo físico); NULL ⇒ TABLE.'),
    ('iceberg_namespace',     'CANÓNICO. Namespace físico de la tabla Iceberg. Objetivo {catalog.slug}.{schema.slug} (D3); NULL = legacy ''datasets''.'),
    ('description',           'CANÓNICO. Descripción libre del átomo.'),
    ('metadata',              'CANÓNICO. Metadata/gobernanza libre (jsonb).'),
    ('project_id',            'PUENTE/LEGACY. Puntero al user_project; sustituido por schema_id. Se retira en D5.'),
    ('file_id',               'PUENTE/LEGACY. Puntero a project_files; se retira en D5.')
  ) AS t(col, cmt)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'datasets' AND column_name = c.col
    ) THEN
      EXECUTE format('COMMENT ON COLUMN public.datasets.%I IS %L', c.col, c.cmt);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- Contrato de `datasets` versionado como respaldo de Table/View
-- (warehouse-object-model/v1). Solo COMMENTs (declarativo, cero cambio de
-- datos). Marca project_id/file_id como legacy (retiro en D5). Idempotente.
-- ═══════════════════════════════════════════════════════════════════
