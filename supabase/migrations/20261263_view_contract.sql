-- ═══════════════════════════════════════════════════════════════════════════
-- M4 · G1 · EL CONTRATO DE VISTA — la forma del Iceberg View Spec, en Index.
--
-- Hasta hoy una vista era `datasets.view_definition`: una CADENA DESNUDA. Sin
-- decir en qué lengua está escrita, sin decir contra qué coordenada resolvía, y
-- MUTABLE (un `CREATE OR REPLACE` la machacaba sin dejar rastro).
--
-- Se adopta la forma del spec, campo por campo y con sus nombres, para que el día
-- que las vistas migren a objetos-vista de Iceberg de verdad —Lakekeeper ya los
-- implementa— sea un MOVIMIENTO DE SITIO y no una traducción:
--
--   representación SQL : sql · dialect                      (los dos requeridos)
--   versión            : version-id · default-namespace     (requeridos)
--                        default-catalog · summary          (opcionales)
--
-- Y dos decisiones que el spec deja al motor, tomadas aquí:
--
--   ① DEFINER (Trino, Databricks y Postgres por defecto). Las referencias del
--      cuerpo se ATAN al crear la vista (`view_bindings`: nombre lógico →
--      dataset_id) y NO se re-resuelven contra el catálogo de quien consulta. Una
--      vista significa lo que significaba cuando se creó.
--   ② Las versiones son INMUTABLES, y no de palabra: hay un trigger que lo impide.
--
-- Backfill: **1 fila** (censo del 2026-08-01: hay una sola vista en el sistema).
-- ═══════════════════════════════════════════════════════════════════════════

-- ── El contrato, junto al objeto ────────────────────────────────────────────
ALTER TABLE datasets
  ADD COLUMN IF NOT EXISTS view_dialect           text,
  ADD COLUMN IF NOT EXISTS view_default_catalog   text,
  -- LISTA de niveles, como el spec: nuestro namespace es multi-nivel de nacimiento
  -- (`main.default` es UNA coordenada de dos niveles, no una cadena con un punto).
  ADD COLUMN IF NOT EXISTS view_default_namespace text[],
  -- DEFINER: `{ "<nombre lógico>": "<dataset_id>" }`, atado al crear.
  ADD COLUMN IF NOT EXISTS view_bindings          jsonb,
  ADD COLUMN IF NOT EXISTS view_version_id        integer,
  ADD COLUMN IF NOT EXISTS view_summary           jsonb;

COMMENT ON COLUMN datasets.view_dialect IS
  'Iceberg View Spec · representación SQL: en qué lengua está el cuerpo. Requerido para toda vista.';
COMMENT ON COLUMN datasets.view_default_namespace IS
  'Iceberg View Spec · versión: coordenada contra la que resuelven las referencias sin cualificar. LISTA de niveles.';
COMMENT ON COLUMN datasets.view_bindings IS
  'DEFINER: nombre lógico → dataset_id, atado al CREAR. No se re-resuelve contra el catálogo del lector.';
COMMENT ON COLUMN datasets.view_version_id IS
  'Versión vigente. Un CREATE OR REPLACE INCREMENTA; nunca machaca (ver dataset_view_versions).';

-- ── El historial: versiones INMUTABLES ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS dataset_view_versions (
  dataset_id        uuid        NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  version_id        integer     NOT NULL,
  sql               text        NOT NULL,
  dialect           text        NOT NULL,
  default_catalog   text,
  default_namespace text[]      NOT NULL,
  bindings          jsonb,
  summary           jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  created_by        text,
  PRIMARY KEY (dataset_id, version_id)
);

COMMENT ON TABLE dataset_view_versions IS
  'Iceberg View Spec · «View versions are immutable. Once a version is created, it cannot be changed.» Aquí eso no es una promesa: lo impide un trigger.';

-- «Inmutable» que se puede desobedecer no es inmutable.
CREATE OR REPLACE FUNCTION dataset_view_versions_inmutables()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'las versiones de una vista son INMUTABLES (Iceberg View Spec): crea una versión nueva en vez de modificar la % de %',
    OLD.version_id, OLD.dataset_id;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS dataset_view_versions_no_update ON dataset_view_versions;
CREATE TRIGGER dataset_view_versions_no_update
  BEFORE UPDATE ON dataset_view_versions
  FOR EACH ROW EXECUTE FUNCTION dataset_view_versions_inmutables();

-- ── Backfill (1 fila) — se DERIVA la coordenada, no se adivina ──────────────
-- `view_bindings` se deja NULL a propósito: atar los nombres exige resolverlos
-- contra el catálogo del dueño, y eso no se hace en SQL. Lo hace G3, y lo que no
-- resuelva se MARCA en vez de adivinarse.
UPDATE datasets d
   SET view_dialect           = COALESCE(d.view_dialect, 'duckdb'),
       view_version_id        = COALESCE(d.view_version_id, 1),
       view_default_catalog   = COALESCE(d.view_default_catalog, c.name),
       view_default_namespace = COALESCE(d.view_default_namespace, ARRAY[c.name, s.name]),
       view_summary           = COALESCE(d.view_summary, jsonb_build_object('origen', 'backfill-m4-g1'))
  FROM schemas s
  JOIN catalogs c ON c.id = s.catalog_id
 WHERE d.schema_id = s.id
   AND d.view_definition IS NOT NULL
   AND (d.view_dialect IS NULL OR d.view_default_namespace IS NULL);

INSERT INTO dataset_view_versions
  (dataset_id, version_id, sql, dialect, default_catalog, default_namespace, summary, created_at, created_by)
SELECT d.id, d.view_version_id, d.view_definition, d.view_dialect,
       d.view_default_catalog, d.view_default_namespace,
       jsonb_build_object('origen', 'backfill-m4-g1'), d.created_at, d.created_by
  FROM datasets d
 WHERE d.view_definition IS NOT NULL
   AND d.view_version_id IS NOT NULL
ON CONFLICT (dataset_id, version_id) DO NOTHING;

-- ── El gate, en la propia base: cero vistas sin dialecto ────────────────────
ALTER TABLE datasets DROP CONSTRAINT IF EXISTS datasets_view_contract_ck;
ALTER TABLE datasets ADD CONSTRAINT datasets_view_contract_ck CHECK (
  view_definition IS NULL
  OR (view_dialect IS NOT NULL AND view_default_namespace IS NOT NULL AND view_version_id IS NOT NULL)
);

-- ── AUTO-VERIFICACIÓN ───────────────────────────────────────────────────────
-- Lección de la demolición del plano PG: «no basta con que el comando no falle,
-- hay que mirar el RESULTADO». Una migración que no se comprueba a sí misma es
-- una intención.
DO $$
DECLARE
  vistas int; con_contrato int; versiones int;
BEGIN
  SELECT count(*) INTO vistas FROM datasets WHERE view_definition IS NOT NULL;
  SELECT count(*) INTO con_contrato FROM datasets
   WHERE view_definition IS NOT NULL AND view_dialect IS NOT NULL AND view_default_namespace IS NOT NULL;
  SELECT count(DISTINCT dataset_id) INTO versiones FROM dataset_view_versions;

  IF vistas <> con_contrato THEN
    RAISE EXCEPTION 'M4·G1: % vistas y sólo % con contrato', vistas, con_contrato;
  END IF;
  IF vistas <> versiones THEN
    RAISE EXCEPTION 'M4·G1: % vistas y % con historial de versiones', vistas, versiones;
  END IF;
  RAISE NOTICE 'M4·G1 OK — % vistas, todas con dialecto, namespace y versión 1 en el historial', vistas;
END $$;
