-- ═══════════════════════════════════════════════════════════════════
-- 20261246_datasets_schema_id_not_null.sql
--
-- Warehouse · Punto 1 · Delta D2 — `datasets.schema_id` AUTORITATIVO (NOT NULL).
-- Ver docs/architecture/warehouse-object-model.md (A1, delta D2).
--
-- Invariante 1 del modelo compacto: TODO átomo tiene coordenada (catalog.schema.name);
-- por tanto `schema_id` no puede ser NULL. El estado ya está casi ahí:
--   · 20261232 (W1) sembró 'default' por 'main', hizo backfill de huérfanos, e
--     instaló el trigger BEFORE INSERT/UPDATE `datasets_derive_schema` que asigna
--     schema_id a toda fila nueva.
--   · 20261235 consolidó los datasets legacy en 'default'.
-- D2 lo CIERRA con amplitud, defensivamente:
--   1) Re-seed 'main'/'default' (por si algún workspace con datasets no lo tiene).
--   2) Endurece el trigger `warehouse_dataset_schema` para que NUNCA deje NULL
--      (último recurso: crea 'main'/'default' del workspace y lo usa).
--   3) Re-backfill de cualquier schema_id NULL → 'default'.
--   4) Guarda fail-loud: aborta si queda algún NULL (p.ej. dataset sin workspace_id).
--   5) FK `ON DELETE SET NULL` → `ON DELETE RESTRICT` (incompatible con NOT NULL:
--      borrar un schema con datasets debe fallar claro, no intentar poner NULL).
--   6) `ALTER COLUMN schema_id SET NOT NULL`.
--
-- Efecto de código: ninguno rompe. Los readers reciben siempre una coordenada
-- (la resolución catalog.schema deja de devolver null). Borrar un schema no vacío
-- ahora da error explícito (RESTRICT) — la app debe mover/borrar sus datasets antes.
--
-- Idempotente (seed ON CONFLICT; backfill solo NULLs; SET NOT NULL no-op si ya lo es;
-- FK drop dinámico + re-add). SECURITY DEFINER en el trigger (scoping por NEW.workspace_id).
--
-- Rollback:
--   ALTER TABLE public.datasets ALTER COLUMN schema_id DROP NOT NULL;
--   ALTER TABLE public.datasets DROP CONSTRAINT IF EXISTS datasets_schema_id_fkey;
--   ALTER TABLE public.datasets ADD CONSTRAINT datasets_schema_id_fkey
--     FOREIGN KEY (schema_id) REFERENCES public.schemas(id) ON DELETE SET NULL;
--   -- (el trigger endurecido y el re-seed son inocuos; se quedan)
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. Re-seed defensivo: 'main' + 'default' para todo workspace con datasets
-- ──────────────────────────────────────────────────────────────────
INSERT INTO public.catalogs (workspace_id, name, comment)
SELECT DISTINCT d.workspace_id, 'main', 'Catalog por defecto (D2 defensivo)'
FROM public.datasets d
WHERE d.workspace_id IS NOT NULL
ON CONFLICT (workspace_id, name) DO NOTHING;

INSERT INTO public.schemas (catalog_id, workspace_id, name, comment)
SELECT c.id, c.workspace_id, 'default', 'Schema por defecto (D2 defensivo)'
FROM public.catalogs c
WHERE c.name = 'main'
ON CONFLICT (catalog_id, name) DO NOTHING;

-- ──────────────────────────────────────────────────────────────────
-- 2. Endurecer el trigger: nunca dejar schema_id NULL (garantiza NOT NULL)
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION warehouse_dataset_schema()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_schema_id  uuid;
  v_catalog_id uuid;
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

  -- 3) último recurso: garantiza 'main'/'default' del workspace y úsalo (NUNCA NULL)
  IF v_schema_id IS NULL AND NEW.workspace_id IS NOT NULL THEN
    INSERT INTO public.catalogs (workspace_id, name, comment)
    VALUES (NEW.workspace_id, 'main', 'Catalog por defecto (auto D2)')
    ON CONFLICT (workspace_id, name) DO NOTHING;

    SELECT id INTO v_catalog_id
    FROM public.catalogs
    WHERE workspace_id = NEW.workspace_id AND name = 'main';

    INSERT INTO public.schemas (catalog_id, workspace_id, name, comment)
    VALUES (v_catalog_id, NEW.workspace_id, 'default', 'Schema por defecto (auto D2)')
    ON CONFLICT (catalog_id, name) DO NOTHING;

    SELECT id INTO v_schema_id
    FROM public.schemas
    WHERE catalog_id = v_catalog_id AND name = 'default'
    LIMIT 1;
  END IF;

  NEW.schema_id := v_schema_id;
  RETURN NEW;
END;
$$;

-- (el trigger `datasets_derive_schema` de 20261232 ya apunta a esta función)

-- ──────────────────────────────────────────────────────────────────
-- 3. Re-backfill: cualquier schema_id NULL restante → 'default' del 'main'
-- ──────────────────────────────────────────────────────────────────
UPDATE public.datasets d
SET schema_id = s.id
FROM public.schemas s
JOIN public.catalogs c ON c.id = s.catalog_id
WHERE c.workspace_id = d.workspace_id
  AND c.name = 'main'
  AND s.name = 'default'
  AND d.schema_id IS NULL;

-- ──────────────────────────────────────────────────────────────────
-- 4. Guarda fail-loud: no debe quedar ningún schema_id NULL
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM public.datasets WHERE schema_id IS NULL;
  IF n > 0 THEN
    RAISE EXCEPTION
      'D2 abort: % dataset(s) con schema_id NULL tras seed+backfill (causa probable: workspace_id NULL). Resuelve antes de aplicar SET NOT NULL.', n;
  END IF;
END $$;

-- ──────────────────────────────────────────────────────────────────
-- 5. FK ON DELETE SET NULL → RESTRICT (drop dinámico de cualquier FK sobre schema_id)
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute a
      ON a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)
    WHERE con.conrelid = 'public.datasets'::regclass
      AND con.contype = 'f'
      AND a.attname = 'schema_id'
  LOOP
    EXECUTE format('ALTER TABLE public.datasets DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.datasets
  ADD CONSTRAINT datasets_schema_id_fkey
  FOREIGN KEY (schema_id) REFERENCES public.schemas(id) ON DELETE RESTRICT;

-- ──────────────────────────────────────────────────────────────────
-- 6. La constraint: schema_id NOT NULL (la coordenada es autoritativa)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.datasets
  ALTER COLUMN schema_id SET NOT NULL;

NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- schema_id AUTORITATIVO (NOT NULL). Re-seed main/default defensivo + trigger
-- endurecido (nunca NULL) + re-backfill + guarda fail-loud + FK RESTRICT.
-- Todo átomo tiene coordenada (invariante 1). Idempotente. Rollback en el header.
-- ═══════════════════════════════════════════════════════════════════
