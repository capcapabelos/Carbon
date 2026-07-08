-- ═══════════════════════════════════════════════════════════════════
-- 20261248_warehouse_coordinate_namespace.sql
--
-- Warehouse · Punto 1 · Delta D6 — Namespace de coordenada compartido por átomos.
-- Ver docs/architecture/warehouse-object-model.md (A1 §4 invariante 1, delta D6).
--
-- Invariante: dentro de un Schema, el nombre es ÚNICO entre átomos hoja
-- (Table ∪ View ∪ Volume) — la coordenada `catalog.schema.name` direcciona UN átomo.
--
-- REALIDAD DEL CÓDIGO (cotejada): hoy la unicidad de `datasets` es PARCIAL —
--   · idx_datasets_source_coordinate (20261237): tablas source-fed (credential_id NOT NULL)
--   · datasets_view_coordinate_unique (20261243): vistas (view_definition NOT NULL)
--   · pipeline outputs / manual / ad-hoc (credential_id NULL, view NULL): SIN constraint,
--     reusan nombres por diseño ("Transform path (1)", "New dataset …").
-- Por eso D6 se PARTE:
--   D6a (esta migración, seguro): guarda CROSS-ÁTOMO Volume↔Table/View (el namespace
--       nuevo que introduce D4) + auditoría no-bloqueante de colisiones existentes.
--   D6b (diferido, requiere decisión): unicidad GLOBAL de `datasets` (Table∪View) —
--       exige dedup de los nombres ad-hoc duplicados + política de nombres única al
--       crear (pipeline outputs). No se fuerza aquí para no romper datos/flujos vivos.
--
-- El átomo Volume nace vacío → la guarda cross-átomo se instala solo en el lado
-- volumes (un Volume no puede colisionar con una Table/View). El lado datasets→volume
-- llega con D4-b (cuando se poblen volumes), para no tocar el hot path de datasets ahora.
--
-- Idempotente (CREATE OR REPLACE / DROP+CREATE TRIGGER). No cambia datos.
-- Rollback:
--   DROP TRIGGER IF EXISTS volumes_coordinate_guard ON public.volumes;
--   DROP FUNCTION IF EXISTS warehouse_volume_coordinate_guard();
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. D6a — guarda cross-átomo: un Volume no colisiona con una Table/View
--    en el mismo (workspace, schema, lower(name)).
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION warehouse_volume_coordinate_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.datasets d
    WHERE d.workspace_id = NEW.workspace_id
      AND d.schema_id   = NEW.schema_id
      AND lower(d.name) = lower(NEW.name)
  ) THEN
    RAISE EXCEPTION
      'volume "%" colisiona con una Table/View en el mismo schema — la coordenada catalog.schema.name debe direccionar UN átomo',
      NEW.name
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS volumes_coordinate_guard ON public.volumes;
CREATE TRIGGER volumes_coordinate_guard
  BEFORE INSERT OR UPDATE ON public.volumes
  FOR EACH ROW EXECUTE FUNCTION warehouse_volume_coordinate_guard();

-- ──────────────────────────────────────────────────────────────────
-- 2. Auditoría (no bloqueante): cuántas coordenadas de `datasets` tienen >1 átomo.
--    Cuantifica el dedup que D6b necesitará. Solo RAISE NOTICE — no falla.
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM (
    SELECT workspace_id, schema_id, lower(name)
    FROM public.datasets
    WHERE schema_id IS NOT NULL
    GROUP BY workspace_id, schema_id, lower(name)
    HAVING count(*) > 1
  ) q;
  RAISE NOTICE
    'D6 audit: % coordenada(s) catalog.schema.name con >1 dataset (Table/View). '
    'La unicidad global (D6b) requiere dedup de estos + política de nombres única. '
    'Ver docs/architecture/warehouse-object-model.md (delta D6).', n;
END $$;

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- D6a: guarda cross-átomo Volume↔Table/View (namespace de coordenada compartido).
-- Auditoría no-bloqueante de colisiones de datasets → cuantifica D6b (unicidad
-- global, diferida: necesita dedup + política de nombres). Idempotente.
-- ═══════════════════════════════════════════════════════════════════
