-- ═══════════════════════════════════════════════════════════════════
-- 20261234_warehouse_decouple_projects.sql
--
-- Warehouse · Desacople del eje de proyectos.
-- Ver docs/architecture/warehouse-reorg.md (dos planos: Files=autoría, Warehouse=datos).
--
-- W1 usó un PUENTE que mapeaba cada user_project → un schema (trigger T2) y
-- derivaba el schema_id de los datasets desde su project_id (trigger T3). Eso
-- hacía que el árbol del Warehouse ESPEJARA las carpetas de Files. Decisión
-- (2026-07-04): desacoplar del todo.
--
--   - RETIRA T2  (user_projects ya NO crea schemas automáticamente).
--   - T3 se simplifica: los datasets nuevos SIN schema caen en el schema 'default'
--     del catalog 'main' (NO heredan el proyecto), hasta que el picker catalog.schema
--     de W3 permita elegir explícitamente.
--
-- Los schemas de proyecto ya sembrados (con `legacy_project_id`) SE QUEDAN — siguen
-- siendo el hogar de los datasets existentes. El read path oculta los que están
-- VACÍOS; el usuario puede renombrar/curar el resto (o mover datasets en W1.1).
--
-- Idempotente. Aditiva salvo el DROP de T2 (reversible).
-- Rollback: re-aplicar las definiciones de T2 y del T3 original de 20261232.
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Retirar T2 — user_projects deja de crear schemas
-- ──────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS user_projects_to_schema ON public.user_projects;
DROP FUNCTION IF EXISTS warehouse_project_to_schema();

-- ──────────────────────────────────────────────────────────────────
-- 2. T3 desacoplado — dataset nuevo sin schema → 'default' del 'main'
--    (ya NO deriva del project_id). El trigger `datasets_derive_schema`
--    sigue apuntando a esta función (CREATE OR REPLACE).
-- ──────────────────────────────────────────────────────────────────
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

  -- Desacoplado: sin herencia de proyecto. Cae en 'default' del 'main' del workspace.
  SELECT s.id INTO v_schema_id
  FROM public.schemas s
  JOIN public.catalogs c ON c.id = s.catalog_id
  WHERE c.workspace_id = NEW.workspace_id
    AND c.name = 'main'
    AND s.name = 'default'
  LIMIT 1;

  NEW.schema_id := v_schema_id;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- T2 retirado (projects ya no crean schemas). T3 → 'default' (sin herencia de
-- proyecto). Los schemas de proyecto existentes se quedan; el read path oculta
-- los vacíos. El Warehouse queda desacoplado del eje de proyectos.
-- ═══════════════════════════════════════════════════════════════════
