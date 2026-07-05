-- ═══════════════════════════════════════════════════════════════════
-- 20261231_warehouse_catalog_hierarchy.sql
--
-- Warehouse · Fase W0 — Modelo + siembra (jerarquía Unity-Catalog, aditiva/inerte).
-- Ver docs/architecture/warehouse-reorg.md (§7 linchpin, §8 fase W0).
--
-- Introduce las 2 tablas de ORGANIZACIÓN que le faltan al Warehouse para dejar
-- de re-proyectar el árbol de carpetas de project_files (hoy GROUP BY project_id
-- en /api/dataspace/catalog):
--   catalogs  — contenedor top, CREABLE, múltiple por workspace   (= UC Catalog)
--   schemas   — agrupación dentro de un catalog                    (= UC Schema / Iceberg namespace)
-- y le da a cada dataset su POSICIÓN de catálogo:
--   datasets.schema_id — FK nullable (bridge; project_id/file_id siguen de puntero legacy)
--
-- Siembra (BRIDGE, no big-bang):
--   1) 1 catalog 'main' por workspace
--   2) cada user_project → un schema dentro del 'main' de su workspace
--      (legacy_project_id mantiene el puntero estable; nombres duplicados se desambiguan)
--   3) backfill datasets.schema_id desde project_id
--
-- INERT: NO toca ningún read-path. El árbol del Warehouse sigue leyendo legacy
-- hasta W1 (re-enraizado). Cero cambios de código en esta fase.
--
-- Type-agnostic: legacy_project_id es text + casts ::text, así funciona tanto si
-- user_projects.id / datasets.project_id son uuid como text (la base no está
-- versionada en el repo). schemas.id / catalogs.id son uuid propios.
--
-- Nota (W1): schemas.name conserva el nombre HUMANO del project (puede llevar
-- espacios/mayúsculas). El identificador namespace-safe para Iceberg (catalog.schema)
-- se deriva en W1 cuando se re-enraíce el namespace; aquí es solo modelo PG.
--
-- RLS: tenancy por workspace vía user_workspace_ids() (mirrors 20261230_dataspace_tables).
--      schemas denormaliza workspace_id para RLS uniforme.
-- Idempotente (IF [NOT] EXISTS / ON CONFLICT DO NOTHING / guard NOT EXISTS / backfill solo NULLs).
-- Rollback:
--   ALTER TABLE public.datasets DROP COLUMN IF EXISTS schema_id;
--   DROP TABLE IF EXISTS public.schemas  CASCADE;
--   DROP TABLE IF EXISTS public.catalogs CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. catalogs — contenedor top (= Unity Catalog "Catalog")
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.catalogs (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name          text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
  comment       text,

  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, name)
);

CREATE INDEX IF NOT EXISTS idx_catalogs_workspace ON public.catalogs(workspace_id);

DROP TRIGGER IF EXISTS catalogs_set_updated_at ON public.catalogs;
CREATE TRIGGER catalogs_set_updated_at
  BEFORE UPDATE ON public.catalogs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- 2. schemas — agrupación dentro de un catalog (= UC Schema / Iceberg namespace)
--    workspace_id denormalizado (= catalogs.workspace_id) para RLS uniforme.
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.schemas (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  catalog_id         uuid        NOT NULL REFERENCES public.catalogs(id) ON DELETE CASCADE,
  workspace_id       uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  name               text        NOT NULL CHECK (length(name) BETWEEN 1 AND 128),
  comment            text,
  legacy_project_id  text,       -- puntero al user_project migrado (bridge; se drena en fases futuras)

  created_by         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),

  UNIQUE (catalog_id, name)
);

CREATE INDEX IF NOT EXISTS idx_schemas_catalog       ON public.schemas(catalog_id);
CREATE INDEX IF NOT EXISTS idx_schemas_workspace     ON public.schemas(workspace_id);
CREATE INDEX IF NOT EXISTS idx_schemas_legacy_project ON public.schemas(legacy_project_id);

DROP TRIGGER IF EXISTS schemas_set_updated_at ON public.schemas;
CREATE TRIGGER schemas_set_updated_at
  BEFORE UPDATE ON public.schemas
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- 3. datasets.schema_id — la posición de catálogo del dataset (bridge, nullable)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.datasets
  ADD COLUMN IF NOT EXISTS schema_id uuid REFERENCES public.schemas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_datasets_schema ON public.datasets(schema_id);

-- ──────────────────────────────────────────────────────────────────
-- 4. RLS — workspace tenancy (mirrors 20261230_dataspace_tables)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.catalogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schemas  ENABLE ROW LEVEL SECURITY;

-- catalogs
DROP POLICY IF EXISTS catalogs_select ON public.catalogs;
CREATE POLICY catalogs_select ON public.catalogs FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS catalogs_insert ON public.catalogs;
CREATE POLICY catalogs_insert ON public.catalogs FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS catalogs_update ON public.catalogs;
CREATE POLICY catalogs_update ON public.catalogs FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS catalogs_delete ON public.catalogs;
CREATE POLICY catalogs_delete ON public.catalogs FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- schemas
DROP POLICY IF EXISTS schemas_select ON public.schemas;
CREATE POLICY schemas_select ON public.schemas FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS schemas_insert ON public.schemas;
CREATE POLICY schemas_insert ON public.schemas FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS schemas_update ON public.schemas;
CREATE POLICY schemas_update ON public.schemas FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));
DROP POLICY IF EXISTS schemas_delete ON public.schemas;
CREATE POLICY schemas_delete ON public.schemas FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- ──────────────────────────────────────────────────────────────────
-- 5. Siembra (bridge). Corre como owner de la migración → salta RLS.
-- ──────────────────────────────────────────────────────────────────

-- 5a) 1 catalog 'main' por workspace vivo
INSERT INTO public.catalogs (workspace_id, name, comment)
SELECT id, 'main', 'Catalog por defecto (siembra W0)'
FROM public.workspaces
WHERE deleted_at IS NULL
ON CONFLICT (workspace_id, name) DO NOTHING;

-- 5b) cada user_project → un schema dentro del 'main' de su workspace.
--     legacy_project_id = puntero estable. Nombres duplicados dentro de un
--     mismo catalog se desambiguan con un sufijo del id (respeta UNIQUE).
--     El guard NOT EXISTS lo hace idempotente por legacy_project_id.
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
  'Migrado desde user_project (siembra W0)'
FROM public.user_projects p
JOIN public.catalogs c
  ON c.workspace_id = p.workspace_id
 AND c.name = 'main'
WHERE NOT EXISTS (
  SELECT 1 FROM public.schemas s
  WHERE s.catalog_id = c.id
    AND s.legacy_project_id = p.id::text
);

-- 5c) backfill datasets.schema_id desde project_id (solo filas sin asignar).
--     Match por legacy_project_id + misma tenencia (defensivo).
UPDATE public.datasets d
SET schema_id = s.id
FROM public.schemas s
JOIN public.catalogs c ON c.id = s.catalog_id
WHERE s.legacy_project_id = d.project_id::text
  AND c.workspace_id = d.workspace_id
  AND d.project_id IS NOT NULL
  AND d.schema_id IS NULL;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 2 tablas nuevas (catalogs, schemas) + datasets.schema_id (nullable).
-- Workspace scoping directo (FK) + RLS vía user_workspace_ids() (4 policies c/u).
-- Siembra: 'main' por workspace, user_projects→schemas (legacy_project_id),
--          backfill datasets.schema_id. Datasets huérfanos (project_id NULL)
--          quedan schema_id NULL — se resolverán en W1 (schema 'default').
-- INERT: ningún read-path cambia; el árbol sigue legacy hasta W1.
-- Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
