-- ═══════════════════════════════════════════════════════════════════
-- 20261233_warehouse_w1_5_slugs.sql
--
-- Warehouse · Fase W1.5-a — Naming identifier-safe + columna del namespace físico.
-- Ver docs/architecture/warehouse-w1_5-approach.md (§3, §4 W1.5-a).
--
-- Prerequisito del re-enraizado físico del namespace Iceberg (datasets.* →
-- catalog.schema.*). Añade:
--   catalogs.slug / schemas.slug  — identificador namespace-safe (name sigue humano)
--   datasets.iceberg_namespace    — dónde vive FÍSICAMENTE la tabla (NULL = legacy 'datasets')
-- El namespace 2-nivel objetivo = {catalog.slug}.{schema.slug}.
--
-- slug se genera por trigger BEFORE INSERT (cubre TODOS los paths: CRUD + T1/T2
-- de W1) y se backfillea para lo existente, con desambiguación.
--
-- ADITIVA / INERTE: no cambia ningún read/write path. El resolver que consume
-- iceberg_namespace y el born-in-place llegan en W1.5-b.
-- Idempotente (IF [NOT] EXISTS / CREATE OR REPLACE / índices únicos / backfill WHERE NULL).
-- Rollback:
--   DROP INDEX IF EXISTS idx_datasets_iceberg_namespace;
--   DROP INDEX IF EXISTS schemas_catalog_slug_uidx;
--   DROP INDEX IF EXISTS catalogs_workspace_slug_uidx;
--   DROP TRIGGER IF EXISTS schemas_set_slug  ON public.schemas;
--   DROP TRIGGER IF EXISTS catalogs_set_slug ON public.catalogs;
--   DROP FUNCTION IF EXISTS warehouse_set_schema_slug();
--   DROP FUNCTION IF EXISTS warehouse_set_catalog_slug();
--   DROP FUNCTION IF EXISTS warehouse_slugify(text);
--   ALTER TABLE public.datasets DROP COLUMN IF EXISTS iceberg_namespace;
--   ALTER TABLE public.schemas  DROP COLUMN IF EXISTS slug;
--   ALTER TABLE public.catalogs DROP COLUMN IF EXISTS slug;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Columnas nuevas (nullable de entrada)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.catalogs ADD COLUMN IF NOT EXISTS slug text;
ALTER TABLE public.schemas  ADD COLUMN IF NOT EXISTS slug text;
ALTER TABLE public.datasets ADD COLUMN IF NOT EXISTS iceberg_namespace text;

-- ──────────────────────────────────────────────────────────────────
-- 2. slugify — identifier-safe: ^[a-z0-9][a-z0-9_]*$, cap 60
--    (no-alnum → '_', trim de '_' en bordes, vacío → 'x')
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION warehouse_slugify(txt text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(
    NULLIF(
      regexp_replace(
        left(regexp_replace(lower(coalesce(txt, '')), '[^a-z0-9]+', '_', 'g'), 60),
        '^_+|_+$', '', 'g'
      ),
      ''
    ),
    'x'
  );
$$;

-- ──────────────────────────────────────────────────────────────────
-- 3. Triggers de slug (BEFORE INSERT) — generan + desambiguan si viene NULL.
--    SECURITY DEFINER: la desambiguación ve TODOS los hermanos (sin RLS).
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION warehouse_set_catalog_slug()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE base text; cand text; n int := 1;
BEGIN
  IF NEW.slug IS NOT NULL AND NEW.slug <> '' THEN RETURN NEW; END IF;
  base := warehouse_slugify(NEW.name);
  cand := base;
  WHILE EXISTS (SELECT 1 FROM public.catalogs WHERE workspace_id = NEW.workspace_id AND slug = cand) LOOP
    n := n + 1;
    cand := left(base, 55) || '_' || n::text;
  END LOOP;
  NEW.slug := cand;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS catalogs_set_slug ON public.catalogs;
CREATE TRIGGER catalogs_set_slug BEFORE INSERT ON public.catalogs
  FOR EACH ROW EXECUTE FUNCTION warehouse_set_catalog_slug();

CREATE OR REPLACE FUNCTION warehouse_set_schema_slug()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE base text; cand text; n int := 1;
BEGIN
  IF NEW.slug IS NOT NULL AND NEW.slug <> '' THEN RETURN NEW; END IF;
  base := warehouse_slugify(NEW.name);
  cand := base;
  WHILE EXISTS (SELECT 1 FROM public.schemas WHERE catalog_id = NEW.catalog_id AND slug = cand) LOOP
    n := n + 1;
    cand := left(base, 55) || '_' || n::text;
  END LOOP;
  NEW.slug := cand;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS schemas_set_slug ON public.schemas;
CREATE TRIGGER schemas_set_slug BEFORE INSERT ON public.schemas
  FOR EACH ROW EXECUTE FUNCTION warehouse_set_schema_slug();

-- ──────────────────────────────────────────────────────────────────
-- 4. Backfill de lo existente (desambiguado por window: base, base_2, base_3…)
-- ──────────────────────────────────────────────────────────────────
WITH s AS (
  SELECT id, CASE WHEN rn = 1 THEN base ELSE left(base, 55) || '_' || rn::text END AS slug
  FROM (
    SELECT id, warehouse_slugify(name) AS base,
           row_number() OVER (PARTITION BY workspace_id, warehouse_slugify(name) ORDER BY created_at, id) AS rn
    FROM public.catalogs WHERE slug IS NULL
  ) q
)
UPDATE public.catalogs c SET slug = s.slug FROM s WHERE c.id = s.id;

WITH s AS (
  SELECT id, CASE WHEN rn = 1 THEN base ELSE left(base, 55) || '_' || rn::text END AS slug
  FROM (
    SELECT id, warehouse_slugify(name) AS base,
           row_number() OVER (PARTITION BY catalog_id, warehouse_slugify(name) ORDER BY created_at, id) AS rn
    FROM public.schemas WHERE slug IS NULL
  ) q
)
UPDATE public.schemas sc SET slug = s.slug FROM s WHERE sc.id = s.id;

-- ──────────────────────────────────────────────────────────────────
-- 5. NOT NULL + unicidad (índice único = idempotente) + índice de namespace
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.catalogs ALTER COLUMN slug SET NOT NULL;
ALTER TABLE public.schemas  ALTER COLUMN slug SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS catalogs_workspace_slug_uidx ON public.catalogs(workspace_id, slug);
CREATE UNIQUE INDEX IF NOT EXISTS schemas_catalog_slug_uidx   ON public.schemas(catalog_id, slug);
CREATE INDEX        IF NOT EXISTS idx_datasets_iceberg_namespace ON public.datasets(iceberg_namespace);

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- catalogs.slug + schemas.slug (identifier-safe, UNIQUE por scope) vía trigger
-- BEFORE INSERT + backfill desambiguado. datasets.iceberg_namespace (NULL=legacy).
-- Namespace 2-nivel objetivo = {catalog.slug}.{schema.slug}. ADITIVA/INERTE.
-- El resolver + born-in-place + barrido llegan en W1.5-b / W1.5-c.
-- Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
