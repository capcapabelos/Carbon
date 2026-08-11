-- ═══════════════════════════════════════════════════════════════════
-- 20261272_file_items.sql
--
-- FILE ITEMS — persistencia real para el nuevo Files (Carbon).
-- Ref: components/workspace-carbon/files/FilesTab.tsx
--
-- Tabla nueva e independiente de `project_files`/`user_projects` (legacy).
-- No hereda su deuda (CHECK de tipo duplicado en 3 sitios, nombres
-- duplicados permitidos en la mayoría de tipos, RLS con idiomas mezclados)
-- pero SÍ copia sus patrones maduros, porque esos ya demostraron aguantar:
--
--   · workspace_id EN CADA FILA, no solo heredado del padre — así la RLS
--     es una sola policy plana y ningún índice necesita JOIN.
--   · Fila genérica (id/parent_id/name/kind) en vez de una tabla por tipo.
--     Cuando un `kind` necesite payload propio (p.ej. `dashboard` con sus
--     widgets), se añade una tabla satélite 1:1 vía
--     `file_id uuid UNIQUE REFERENCES file_items(id) ON DELETE CASCADE`
--     — exactamente como `graphs`/`pipelines`/`table_exports` hoy. No se
--     crean esas satélite aquí: no hay código todavía que las necesite.
--   · user_workspace_ids() ya existe (20260418_workspaces.sql) — se
--     reutiliza tal cual, no se reinventa.
--
-- ── POR QUÉ LA UNICIDAD DE NOMBRE SÍ VA EN LA BASE DE DATOS ──────────
-- El legacy la dejó fuera para casi todos los tipos («folder», «dataset»,
-- «source»…) y solo la añadió después, a base de parches, para los 5 tipos
-- que más dolieron. Aquí se pone desde el día uno, para TODO `kind` a la
-- vez — dos carpetas llamadas "Q1" en el mismo padre es un bug, no un caso
-- de uso, sea cual sea su tipo. Índice único parcial, y `COALESCE` para que
-- NULL (raíz) cuente como un valor comparable (Postgres trata NULL como
-- "distinto de sí mismo" en un índice único, así que sin el COALESCE la
-- raíz no tendría unicidad de nombre).
--
-- ── POR QUÉ `parent_id` NO TIENE ON DELETE CASCADE ────────────────────
-- Un CASCADE físico borraría un árbol entero de un golpe si alguien borra
-- la carpeta raíz sin querer. El legacy resuelve el borrado (blando y
-- permanente) a mano en la API, de arriba a abajo — aquí se deja el mismo
-- contrato: borrar una carpeta con hijos falla (RESTRICT, el default) hasta
-- que el llamador borra los hijos primero.
--
-- Idempotente. Rollback:
--   DROP TABLE IF EXISTS public.file_items CASCADE;
-- ═══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.file_items (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Tenencia — denormalizada aunque parent_id ya la implique, para que la
  -- policy de RLS sea una comparación plana sin JOIN.
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Nesting. NULL = raíz del workspace. Self-reference clásica; RESTRICT
  -- por default (ver rationale arriba).
  parent_id     uuid        REFERENCES public.file_items(id),
  CONSTRAINT file_items_parent_not_self CHECK (parent_id IS DISTINCT FROM id),

  created_by    text        NOT NULL,

  name          text        NOT NULL CHECK (btrim(name) <> ''),

  -- Taxonomía inicial = lo que FilesTab.tsx ya modela (FileKind). Se amplía
  -- con un DROP+ADD CONSTRAINT cuando un nuevo tipo lo necesite — igual que
  -- hizo project_files, pero con un solo lugar (este CHECK) como fuente de
  -- verdad en la base de datos.
  kind          text        NOT NULL DEFAULT 'file'
                  CHECK (kind IN ('folder', 'pipeline', 'experiment', 'dashboard', 'file')),

  -- Favorito del usuario / carpeta raíz por defecto del workspace — mismo
  -- doble uso que project_files.pinned.
  pinned        boolean     NOT NULL DEFAULT false,

  -- Payload liviano específico del tipo que no justifica una tabla satélite
  -- todavía (iconos/color override, etc.). Mismo rol que project_files.metadata.
  metadata      jsonb       NOT NULL DEFAULT '{}'::jsonb,

  -- Papelera — texto, no boolean, para poder añadir estados intermedios
  -- (p.ej. "pending_purge") sin migrar el tipo de columna.
  trash_status  text        NOT NULL DEFAULT 'active'
                  CHECK (trash_status IN ('active', 'trashed')),
  trashed_at    timestamptz,

  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS file_items_workspace_id_idx ON public.file_items (workspace_id);
CREATE INDEX IF NOT EXISTS file_items_parent_id_idx    ON public.file_items (parent_id);

-- Unicidad de nombre por carpeta, para TODO kind a la vez (ver rationale).
CREATE UNIQUE INDEX IF NOT EXISTS file_items_unique_name_per_folder
  ON public.file_items (
    workspace_id,
    COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(name)
  )
  WHERE trash_status = 'active';

DROP TRIGGER IF EXISTS file_items_set_updated_at ON public.file_items;
CREATE TRIGGER file_items_set_updated_at
  BEFORE UPDATE ON public.file_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ──────────────────────────────────────────────────────────────────
-- RLS — mismo idioma que el resto de la plataforma post-Clerk: la
-- tenencia (¿eres del workspace?) la resuelve user_workspace_ids();
-- el rol (¿puedes escribir?) lo resuelve la capa de API
-- (requirePermission), no esta policy. FOR ALL porque, a diferencia de
-- tenant_warehouses, aquí SÍ escribe el navegador directamente.
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.file_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS file_items_workspace ON public.file_items;
CREATE POLICY file_items_workspace ON public.file_items
  FOR ALL TO authenticated
  USING      (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

COMMENT ON TABLE public.file_items IS
  'Files (Carbon) — árbol de carpetas/items por workspace. Fila genérica con '
  'parent_id auto-referenciado; los kinds con payload propio se extienden vía '
  'tabla satélite 1:1 (file_id uuid UNIQUE REFERENCES file_items(id)), no '
  'añadiendo columnas aquí. Independiente de project_files/user_projects (legacy).';

-- ──────────────────────────────────────────────────────────────────
-- Auto-verificación
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF to_regclass('public.file_items') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta public.file_items';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE tablename = 'file_items' AND indexname = 'file_items_unique_name_per_folder'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta el índice único de nombre por carpeta';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'file_items_set_updated_at'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta el trigger de updated_at';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'file_items' AND policyname = 'file_items_workspace'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta la policy RLS';
  END IF;
  RAISE NOTICE 'file_items creada y verificada';
END;
$$;

NOTIFY pgrst, 'reload schema';
