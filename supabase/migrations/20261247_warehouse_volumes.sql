-- ═══════════════════════════════════════════════════════════════════
-- 20261247_warehouse_volumes.sql
--
-- Warehouse · Punto 1 · Delta D4 — Introducir el átomo VOLUME.
-- Ver docs/architecture/warehouse-object-model.md (A1 §1.5, delta D4).
--
-- Volume = el object type para datos NO tabulares (ficheros/media), paridad con
-- Unity Catalog / OneLake. Vive BAJO un Schema (comparte el namespace con
-- Table/View), tiene coordenada `catalog.schema.name`, y su respaldo son bytes en
-- un prefijo de R2 (`storage_prefix`) — SIN tabla Iceberg. Análogo estructural de
-- `schemas` (slug identifier-safe, RLS por workspace, unicidad dentro del schema).
--
-- Esta migración INTRODUCE la tabla (estructura). La MIGRACIÓN de los datasets
-- file-backed de hoy (`kind='media_set'|'unstructured_dataset'`) a `volumes`, y el
-- re-cableado de sus readers, es un follow-up (D4-b, territorio del Punto 3).
--
-- ADITIVA / INERTE: ninguna ruta de lectura/escritura existente cambia (nadie crea
-- volumes aún). Idempotente (IF [NOT] EXISTS / CREATE OR REPLACE).
-- Rollback:
--   DROP TRIGGER IF EXISTS volumes_set_slug       ON public.volumes;
--   DROP TRIGGER IF EXISTS volumes_set_updated_at ON public.volumes;
--   DROP FUNCTION IF EXISTS warehouse_set_volume_slug();
--   DROP TABLE IF EXISTS public.volumes CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Tabla volumes (átomo hoja bajo un Schema)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.volumes (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  schema_id      uuid        NOT NULL REFERENCES public.schemas(id)    ON DELETE RESTRICT,
  workspace_id   uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name           text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
  slug           text,       -- identifier-safe, generado por trigger
  comment        text,
  storage_prefix text        NOT NULL,   -- prefijo en R2 donde viven los bytes

  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),

  UNIQUE (schema_id, name)
);

CREATE INDEX        IF NOT EXISTS idx_volumes_schema        ON public.volumes(schema_id);
CREATE INDEX        IF NOT EXISTS idx_volumes_workspace     ON public.volumes(workspace_id);
-- Unicidad case-insensitive dentro del schema (espeja datasets_view_coordinate_unique)
CREATE UNIQUE INDEX IF NOT EXISTS volumes_schema_name_uidx  ON public.volumes(schema_id, lower(name));

COMMENT ON TABLE public.volumes IS
  'Átomo Volume del Warehouse (warehouse-object-model/v1): datos no tabulares '
  '(ficheros/media) bajo un Schema. Bytes en R2 (storage_prefix), sin tabla Iceberg. '
  'Coordenada catalog.schema.name compartida con Table/View (guarda cross-átomo en D6).';

-- ──────────────────────────────────────────────────────────────────
-- 2. updated_at (función global existente)
-- ──────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS volumes_set_updated_at ON public.volumes;
CREATE TRIGGER volumes_set_updated_at
  BEFORE UPDATE ON public.volumes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- 3. slug identifier-safe (reusa warehouse_slugify de 20261233; desambigua)
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION warehouse_set_volume_slug()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE base text; cand text; n int := 1;
BEGIN
  IF NEW.slug IS NOT NULL AND NEW.slug <> '' THEN RETURN NEW; END IF;
  base := warehouse_slugify(NEW.name);
  cand := base;
  WHILE EXISTS (SELECT 1 FROM public.volumes WHERE schema_id = NEW.schema_id AND slug = cand) LOOP
    n := n + 1;
    cand := left(base, 55) || '_' || n::text;
  END LOOP;
  NEW.slug := cand;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS volumes_set_slug ON public.volumes;
CREATE TRIGGER volumes_set_slug BEFORE INSERT ON public.volumes
  FOR EACH ROW EXECUTE FUNCTION warehouse_set_volume_slug();

-- slug NOT NULL (tabla nueva/vacía → el trigger lo rellena en todo INSERT)
ALTER TABLE public.volumes ALTER COLUMN slug SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS volumes_schema_slug_uidx ON public.volumes(schema_id, slug);

-- ──────────────────────────────────────────────────────────────────
-- 4. RLS — tenancy por workspace (espeja schemas, 20261231)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.volumes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS volumes_select ON public.volumes;
CREATE POLICY volumes_select ON public.volumes FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS volumes_insert ON public.volumes;
CREATE POLICY volumes_insert ON public.volumes FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS volumes_update ON public.volumes;
CREATE POLICY volumes_update ON public.volumes FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS volumes_delete ON public.volumes;
CREATE POLICY volumes_delete ON public.volumes FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- Tabla `volumes` (átomo Volume) bajo Schema: slug identifier-safe (trigger +
-- warehouse_slugify), unicidad (schema_id, lower(name)) y (schema_id, slug), RLS
-- por workspace, FK schema_id RESTRICT. Estructura only — la migración de datos
-- file-backed y sus readers es D4-b (Punto 3). Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
