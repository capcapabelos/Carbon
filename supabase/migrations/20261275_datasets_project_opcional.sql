-- ═══════════════════════════════════════════════════════════════════
-- 20261275 · W4·1 — un dataset puede nacer SIN PROYECTO
-- Spec: docs/architecture/w4-create-table.md §3·bis (H2)
--
-- ── POR QUÉ ────────────────────────────────────────────────────────
--
-- Un `CREATE TABLE` desde el SQL Editor **no tiene proyecto ni carpeta**: su casa
-- es la coordenada del Warehouse (`catalog › schema › table`), no un árbol de
-- ficheros. Hoy `datasets.project_id` es NOT NULL, así que la única forma de
-- crearlo sería inventar un `project_id` de relleno — y eso es fabricar deriva,
-- que es justo lo que W4·3 existe para evitar.
--
-- Es además un paso real del desacople `datasets` ↔ `project_files` que el
-- paradigma Warehouse ya venía pidiendo: el satélite de Files lleva siendo
-- opcional desde I·2a.2 (`file_id` es nullable y **5 datasets ya lo tienen NULL**),
-- pero el proyecto seguía siendo obligatorio, lo que ataba el objeto a un árbol
-- del que ya no depende.
--
-- ── ⭐ POR QUÉ ES SEGURO, MEDIDO ANTES DE ESCRIBIRLO ───────────────
--
-- `datasets` es una tabla central, así que los cuatro sitios donde un NULL podría
-- morder se comprobaron uno a uno contra la base de datos real:
--
--   1. **RLS** — la única política es `datasets_workspace`, y filtra por
--      `workspace_id IN (user_workspace_ids())`. **No menciona `project_id`**, así
--      que un NULL no abre ni cierra visibilidad a nadie.
--   2. **`datasets_derive_schema`** — ya trata el caso: `IF NEW.project_id IS NOT
--      NULL THEN … END IF;` y cae al `main`/`default` del workspace. El trigger
--      estaba preparado antes que la columna.
--   3. **`datasets_name_unique`** — resuelve por `(workspace_id, schema_id,
--      lower(name))`. **Tampoco toca `project_id`**, así que la unicidad de la
--      coordenada del Warehouse se mantiene intacta.
--   4. **Índices y constraints** — los dos índices que citan `project_id`
--      (`idx_datasets_project`, `idx_datasets_user_service_name_project`) son
--      btree, que indexa NULLs sin problema; **no hay ninguna constraint** sobre la
--      columna, ni FK (nunca la tuvo).
--
-- ⇒ El cambio es de NULABILIDAD y nada más: ni datos, ni política, ni unicidad.
--
-- ── ⚠️ LO QUE ESTA MIGRACIÓN NO HACE ──────────────────────────────
--
-- **No convierte ninguna fila.** Los 109 datasets de hoy tienen su `project_id` y
-- lo conservan; sólo se permite que los NUEVOS nazcan sin él. Una migración que
-- además moviera datos mezclaría dos decisiones en un mismo paso irreversible.
--
-- El cerrojo pasa al código: `createDatasetArtifact` **exige `projectId` cuando
-- crea satélite** — un satélite vive en `project_files`, que sí necesita proyecto.
-- Sin proyecto sólo se puede nacer sin satélite, y eso se comprueba arriba, donde
-- el error puede decir por qué.
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.datasets ALTER COLUMN project_id DROP NOT NULL;

COMMENT ON COLUMN public.datasets.project_id IS
  'Proyecto de Files al que pertenece el satélite, si lo tiene. NULL = el dataset '
  'vive sólo en su coordenada del Warehouse (catalog›schema›table), que es el caso '
  'de los creados por SQL desde el editor (W4). La casa canónica es `schema_id`, '
  'NOT NULL desde D2.';

-- ── VERIFICACIÓN AUTO-APLICADA ────────────────────────────────────
-- Una migración que «no falla» no ha hecho nada necesariamente: `ALTER … DROP NOT
-- NULL` sobre una columna que ya lo tenía quitado es un no-op silencioso, y una
-- que apunte a otra columna también. Se comprueba el ESTADO resultante y se aborta
-- si no es el esperado.
DO $$
DECLARE
  v_nullable text;
BEGIN
  SELECT is_nullable INTO v_nullable
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'datasets' AND column_name = 'project_id';

  IF v_nullable IS NULL THEN
    RAISE EXCEPTION '20261275: no existe datasets.project_id — la migración apuntaba a otra columna';
  END IF;
  IF v_nullable <> 'YES' THEN
    RAISE EXCEPTION '20261275: datasets.project_id sigue siendo NOT NULL (is_nullable=%)', v_nullable;
  END IF;

  RAISE NOTICE '20261275 OK · datasets.project_id es nullable';
END $$;
