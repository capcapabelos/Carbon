-- ═══════════════════════════════════════════════════════════════════
-- 20261249_datasets_project_files_first_class.sql
--
-- Corrección de encuadre sobre D1 (20261245). `datasets.project_id` y
-- `datasets.file_id` **NO son legacy**: el paradigma **project & files** es una
-- FEATURE DE PRIMERA CLASE de la plataforma. D1 los comentó erróneamente como
-- "PUENTE/LEGACY … se retira en D5" — esta migración lo corrige. **No hay D5 para
-- estas columnas; no se retiran.** (La coordenada del Warehouse vía `schema_id` es
-- ORTOGONAL: convive con project/files, no lo reemplaza.)
--
-- Declarativo (solo COMMENT). Idempotente. Sin cambio de datos.
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('project_id', 'CANÓNICO. Puntero al project — paradigma project & files (FEATURE DE PRIMERA CLASE, no legacy). Ortogonal a schema_id (coordenada del Warehouse).'),
    ('file_id',    'CANÓNICO. Puntero al file — paradigma project & files (FEATURE DE PRIMERA CLASE, no legacy). Ortogonal a schema_id.')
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
-- project_id / file_id reetiquetados como first-class (paradigma project & files).
-- Corrige el comentario erróneo de D1. Solo COMMENT. Idempotente.
-- ═══════════════════════════════════════════════════════════════════
