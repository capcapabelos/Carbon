-- ═══════════════════════════════════════════════════════════════════
-- 20261250_datasets_coordinate_unique.sql
--
-- Warehouse · Punto 1 · Delta D6b — Unicidad GLOBAL de coordenada.
-- Ver docs/architecture/warehouse-object-model.md (A1 §4 invariante 1, delta D6b).
--
-- Cierra el sellado del PLANO DE CONTROL: dentro de un Schema, el nombre es
-- ÚNICO (case-insensitive) entre Table ∪ View — la coordenada catalog.schema.name
-- direcciona UN átomo (paridad Unity Catalog: no hay dos tablas homónimas en un
-- schema). D6a (20261248) ya instaló la guarda cross-átomo Volume↔Table/View.
--
-- REALIDAD MEDIDA (inspect-datasets, prod, 2026-07-08, 97 datasets):
--   · schema_id NULL = 0 (D2 aplica limpio) · source-fed dupes = 0
--   · 7 grupos / 23 filas ad-hoc en un workspace dev colisionan por coordenada
--     ("Transform path (N)", "New dataset <fecha>", "Manually entered table", "s").
--   Causa: los nombres auto-generados se calculaban por-pipeline, no por-coordenada
--   (lib/pipelines/transformPaths.ts:83), así que dos pipelines en el mismo schema
--   producían ambos "Transform path (1)".
--
-- Esta migración:
--   1) DEDUP de las filas ad-hoc duplicadas (credential_id NULL): conserva la más
--      antigua de cada grupo; sufija el resto con un fragmento del id. Determinista;
--      la clave estable (datasets.id = datasetId) NO se toca → ninguna referencia
--      se rompe (la facade direcciona por datasetId, no por name).
--   2) Guarda fail-loud: aborta si queda cualquier colisión lower(name) (incl.
--      source-fed — no renombramos una tabla sincronizada en silencio).
--   3) POLÍTICA DE NOMBRE en la capa de datos: trigger BEFORE INSERT/UPDATE que
--      resuelve un nombre colisionante al siguiente "base (N)" libre dentro de la
--      coordenada. Una sola puerta → cubre las ~10 rutas de INSERT sin tocarlas.
--      Corre DESPUÉS de datasets_derive_schema (orden alfabético de triggers) para
--      ver el schema_id ya derivado.
--   4) El índice UNIQUE global (backstop estructural del invariante).
--   5) Drop de los índices parciales subsumidos (global ⊇ source-fed ∪ view).
--
-- Idempotente (dedup solo grupos >1; CREATE OR REPLACE; IF NOT EXISTS; IF EXISTS).
-- Rollback:
--   DROP INDEX IF EXISTS public.datasets_coordinate_unique;
--   DROP TRIGGER IF EXISTS datasets_name_unique ON public.datasets;
--   DROP FUNCTION IF EXISTS warehouse_dataset_name_unique();
--   -- (los índices parciales se recrean desde 20261237 / 20261243 si se necesita)
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Dedup de las coordenadas ad-hoc duplicadas (credential_id NULL).
--    Conserva la más antigua (created_at ASC, id ASC); sufija el resto.
-- ──────────────────────────────────────────────────────────────────
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY workspace_id, schema_id, lower(name)
           ORDER BY created_at ASC NULLS LAST, id ASC
         ) AS rn
  FROM public.datasets
  WHERE credential_id IS NULL
    AND schema_id   IS NOT NULL
    AND workspace_id IS NOT NULL
)
UPDATE public.datasets d
SET name = d.name || ' (' || left(d.id::text, 8) || ')'
FROM ranked r
WHERE d.id = r.id
  AND r.rn > 1;

-- ──────────────────────────────────────────────────────────────────
-- 2. Guarda fail-loud: no debe quedar ninguna colisión de coordenada
--    (cubre source-fed: si existiese un par case-variant, abortar).
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM (
    SELECT 1
    FROM public.datasets
    WHERE schema_id IS NOT NULL AND workspace_id IS NOT NULL
    GROUP BY workspace_id, schema_id, lower(name)
    HAVING count(*) > 1
  ) q;
  IF n > 0 THEN
    RAISE EXCEPTION
      'D6b abort: % coordenada(s) con colisión tras el dedup ad-hoc (posible par source-fed case-variant). Revisar con scripts/inspect-datasets.ts antes de forzar el índice.', n;
  END IF;
END $$;

-- ──────────────────────────────────────────────────────────────────
-- 3. Política de nombre único al crear (capa de datos, una puerta).
--    Resuelve una colisión al siguiente "base (N)" libre en la coordenada.
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION warehouse_dataset_name_unique()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_base      text;
  n           int := 2;
  v_candidate text;
BEGIN
  -- Defensivo: sin coordenada no aplica (D2 garantiza schema_id NOT NULL post-sello;
  -- este trigger corre tras datasets_derive_schema, que ya lo derivó).
  IF NEW.schema_id IS NULL OR NEW.workspace_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Sin colisión con OTRA fila → nombre intacto (caso común).
  IF NOT EXISTS (
    SELECT 1 FROM public.datasets d
    WHERE d.workspace_id = NEW.workspace_id
      AND d.schema_id    = NEW.schema_id
      AND lower(d.name)  = lower(NEW.name)
      AND d.id <> NEW.id
  ) THEN
    RETURN NEW;
  END IF;

  -- Colisión → quita un " (N)" final y busca el próximo "base (n)" libre.
  v_base := regexp_replace(NEW.name, '\s*\(\d+\)\s*$', '');
  LOOP
    v_candidate := v_base || ' (' || n || ')';
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.datasets d
      WHERE d.workspace_id = NEW.workspace_id
        AND d.schema_id    = NEW.schema_id
        AND lower(d.name)  = lower(v_candidate)
        AND d.id <> NEW.id
    );
    n := n + 1;
  END LOOP;
  NEW.name := v_candidate;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS datasets_name_unique ON public.datasets;
CREATE TRIGGER datasets_name_unique
  BEFORE INSERT OR UPDATE OF name, schema_id, workspace_id ON public.datasets
  FOR EACH ROW EXECUTE FUNCTION warehouse_dataset_name_unique();

-- ──────────────────────────────────────────────────────────────────
-- 4. El invariante: coordenada global única (Table ∪ View, case-insensitive).
-- ──────────────────────────────────────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS datasets_coordinate_unique
  ON public.datasets (workspace_id, schema_id, lower(name))
  WHERE schema_id IS NOT NULL;

-- ──────────────────────────────────────────────────────────────────
-- 5. Retirar los índices parciales subsumidos (global ⊇ source-fed ∪ view).
-- ──────────────────────────────────────────────────────────────────
DROP INDEX IF EXISTS public.idx_datasets_source_coordinate;
DROP INDEX IF EXISTS public.datasets_view_coordinate_unique;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- Coordenada catalog.schema.name globalmente única (Table ∪ View). Dedup de las
-- 23 filas ad-hoc + trigger de nombre coordinate-scoped (una puerta) + índice
-- UNIQUE global + drop de parciales subsumidos. Sella el plano de control
-- (invariante 1). El plano físico (namespace Iceberg, D3) se aplica al registrar
-- en Lakekeeper (Punto 2). Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
