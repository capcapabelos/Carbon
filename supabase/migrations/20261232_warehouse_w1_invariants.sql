-- ═══════════════════════════════════════════════════════════════════
-- 20261232_warehouse_w1_invariants.sql
--
-- Warehouse · Fase W1 — Invariantes del modelo (triggers) + schema 'default'.
-- Ver docs/architecture/warehouse-w1-approach.md (§3, §5).
--
-- W0 (20261231) creó catalogs/schemas/datasets.schema_id y sembró el estado
-- ACTUAL. Esta migración garantiza que TODO lo creado a partir de ahora se
-- auto-clasifica, sin parchear cada create-path de la app:
--   T1  AFTER INSERT ON workspaces      → crea catalog 'main' + schema 'default'
--   T2  AFTER INSERT ON user_projects   → crea un schema en 'main' (legacy_project_id)
--   T3  BEFORE INSERT/UPDATE ON datasets→ deriva schema_id de project_id (o 'default')
-- Más: schema 'default' por cada 'main' existente, catch-up de projects del gap,
-- y backfill de datasets huérfanos.
--
-- Type-agnostic (::text en legacy_project_id, como W0). Idempotente. INERT respecto
-- a la lógica de negocio (solo mantiene invariantes; el read viejo lo ignora).
-- Triggers SECURITY DEFINER: no dependen del contexto RLS del caller; scoping
-- SIEMPRE explícito por NEW.workspace_id.
--
-- Rollback:
--   DROP TRIGGER IF EXISTS datasets_derive_schema  ON public.datasets;
--   DROP TRIGGER IF EXISTS user_projects_to_schema ON public.user_projects;
--   DROP TRIGGER IF EXISTS workspaces_warehouse_seed ON public.workspaces;
--   DROP FUNCTION IF EXISTS warehouse_dataset_schema();
--   DROP FUNCTION IF EXISTS warehouse_project_to_schema();
--   DROP FUNCTION IF EXISTS warehouse_seed_workspace();
--   -- (schemas 'default' y backfill se quedan; inocuos)
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Seed: schema 'default' por cada catalog 'main' existente
-- ──────────────────────────────────────────────────────────────────
INSERT INTO public.schemas (catalog_id, workspace_id, name, comment)
SELECT c.id, c.workspace_id, 'default', 'Schema por defecto (siembra W1)'
FROM public.catalogs c
WHERE c.name = 'main'
ON CONFLICT (catalog_id, name) DO NOTHING;

-- ──────────────────────────────────────────────────────────────────
-- 2. Catch-up: user_projects creados en el gap W0→ahora, aún sin schema
-- ──────────────────────────────────────────────────────────────────
INSERT INTO public.schemas (catalog_id, workspace_id, name, legacy_project_id, comment)
SELECT
  c.id,
  p.workspace_id,
  CASE
    WHEN COUNT(*) OVER (PARTITION BY c.id, p.name) > 1
      THEN p.name || ' (' || left(p.id::text, 8) || ')'
    ELSE p.name
  END,
  p.id::text,
  'Migrado desde user_project (catch-up W1)'
FROM public.user_projects p
JOIN public.catalogs c
  ON c.workspace_id = p.workspace_id
 AND c.name = 'main'
WHERE NOT EXISTS (
  SELECT 1 FROM public.schemas s
  WHERE s.catalog_id = c.id AND s.legacy_project_id = p.id::text
)
ON CONFLICT (catalog_id, name) DO NOTHING;

-- ──────────────────────────────────────────────────────────────────
-- 3. Backfill datasets.schema_id por project (solo NULLs)
-- ──────────────────────────────────────────────────────────────────
UPDATE public.datasets d
SET schema_id = s.id
FROM public.schemas s
JOIN public.catalogs c ON c.id = s.catalog_id
WHERE s.legacy_project_id = d.project_id::text
  AND c.workspace_id = d.workspace_id
  AND d.project_id IS NOT NULL
  AND d.schema_id IS NULL;

-- ──────────────────────────────────────────────────────────────────
-- 4. Backfill huérfanos restantes → schema 'default' del 'main'
-- ──────────────────────────────────────────────────────────────────
UPDATE public.datasets d
SET schema_id = s.id
FROM public.schemas s
JOIN public.catalogs c ON c.id = s.catalog_id
WHERE c.workspace_id = d.workspace_id
  AND c.name = 'main'
  AND s.name = 'default'
  AND d.schema_id IS NULL;

-- ══════════════════════════════════════════════════════════════════
-- 5. Invariantes por trigger (futuro)
-- ══════════════════════════════════════════════════════════════════

-- T1 — workspace nuevo → catalog 'main' + schema 'default'
CREATE OR REPLACE FUNCTION warehouse_seed_workspace()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_catalog_id uuid;
BEGIN
  INSERT INTO public.catalogs (workspace_id, name, comment)
  VALUES (NEW.id, 'main', 'Catalog por defecto (auto)')
  ON CONFLICT (workspace_id, name) DO NOTHING;

  SELECT id INTO v_catalog_id
  FROM public.catalogs
  WHERE workspace_id = NEW.id AND name = 'main';

  INSERT INTO public.schemas (catalog_id, workspace_id, name, comment)
  VALUES (v_catalog_id, NEW.id, 'default', 'Schema por defecto (auto)')
  ON CONFLICT (catalog_id, name) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS workspaces_warehouse_seed ON public.workspaces;
CREATE TRIGGER workspaces_warehouse_seed
  AFTER INSERT ON public.workspaces
  FOR EACH ROW EXECUTE FUNCTION warehouse_seed_workspace();

-- T2 — user_project nuevo → schema en el 'main' de su workspace
CREATE OR REPLACE FUNCTION warehouse_project_to_schema()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_catalog_id uuid;
  v_name       text;
BEGIN
  -- garantiza 'main' (defensivo si el workspace precede a T1)
  INSERT INTO public.catalogs (workspace_id, name, comment)
  VALUES (NEW.workspace_id, 'main', 'Catalog por defecto (auto)')
  ON CONFLICT (workspace_id, name) DO NOTHING;

  SELECT id INTO v_catalog_id
  FROM public.catalogs
  WHERE workspace_id = NEW.workspace_id AND name = 'main';

  -- desambigua colisión de nombre dentro del catalog
  v_name := NEW.name;
  IF EXISTS (SELECT 1 FROM public.schemas WHERE catalog_id = v_catalog_id AND name = v_name) THEN
    v_name := NEW.name || ' (' || left(NEW.id::text, 8) || ')';
  END IF;

  INSERT INTO public.schemas (catalog_id, workspace_id, name, legacy_project_id, comment)
  VALUES (v_catalog_id, NEW.workspace_id, v_name, NEW.id::text, 'Migrado desde user_project (auto)')
  ON CONFLICT (catalog_id, name) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_projects_to_schema ON public.user_projects;
CREATE TRIGGER user_projects_to_schema
  AFTER INSERT ON public.user_projects
  FOR EACH ROW EXECUTE FUNCTION warehouse_project_to_schema();

-- T3 — dataset: deriva schema_id de project_id (o 'default') si viene NULL
CREATE OR REPLACE FUNCTION warehouse_dataset_schema()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_schema_id uuid;
BEGIN
  IF NEW.schema_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- 1) por project → schema (legacy_project_id), misma tenencia
  IF NEW.project_id IS NOT NULL THEN
    SELECT s.id INTO v_schema_id
    FROM public.schemas s
    JOIN public.catalogs c ON c.id = s.catalog_id
    WHERE s.legacy_project_id = NEW.project_id::text
      AND c.workspace_id = NEW.workspace_id
    LIMIT 1;
  END IF;

  -- 2) fallback → schema 'default' del 'main'
  IF v_schema_id IS NULL THEN
    SELECT s.id INTO v_schema_id
    FROM public.schemas s
    JOIN public.catalogs c ON c.id = s.catalog_id
    WHERE c.workspace_id = NEW.workspace_id
      AND c.name = 'main'
      AND s.name = 'default'
    LIMIT 1;
  END IF;

  NEW.schema_id := v_schema_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS datasets_derive_schema ON public.datasets;
CREATE TRIGGER datasets_derive_schema
  BEFORE INSERT OR UPDATE ON public.datasets
  FOR EACH ROW EXECUTE FUNCTION warehouse_dataset_schema();

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- schema 'default' por 'main' + catch-up projects + backfill huérfanos.
-- 3 triggers SECURITY DEFINER mantienen el invariante hacia adelante
-- (workspace→main+default, project→schema, dataset→schema_id).
-- Se retiran en W3 cuando el picker 'catalog.schema' setee schema_id explícito.
-- Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
