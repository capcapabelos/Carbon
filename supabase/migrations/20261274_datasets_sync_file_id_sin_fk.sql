-- ═══════════════════════════════════════════════════════════════════
-- 20261274_datasets_sync_file_id_sin_fk.sql
--
-- `datasets.sync_file_id` deja de ser una FK — pasa a ser un puntero
-- BLANDO que puede direccionar los dos planos de ficheros.
-- Ref: supabase/migrations/20261272_file_items.sql (+ 20261273)
--
-- ── EL FALLO QUE CIERRA ────────────────────────────────────────────
-- Desde 20261272 un sync nace en `file_items` (kind='sync'), pero la FK
-- seguía apuntando al plano legacy:
--
--   datasets_sync_file_id_fkey
--     FOREIGN KEY (sync_file_id) REFERENCES project_files(id) ON DELETE CASCADE
--
-- Resultado medido en prod: TODO nacimiento de dataset desde un sync
-- nuevo moría con un 23503.
--
--   ❌ [DatasetWriter] Write failed — Dataset creation failed: insert or
--      update on table "datasets" violates foreign key constraint
--      "datasets_sync_file_id_fkey"
--
-- ── POR QUÉ SE QUITA EN VEZ DE REPUNTARLA ──────────────────────────
-- Porque hoy la columna direcciona DOS tablas y ninguna FK puede hacer
-- eso. Censo previo a esta migración:
--
--   datasets con sync_file_id .................. 52
--   de esos, existentes en file_items ......... 0
--   de esos, existentes en project_files ...... 52
--
-- Repuntarla a `file_items` y validarla fallaría con los 52 históricos;
-- dejarla donde está bloquea todo sync nuevo. Mientras conviven los dos
-- planos, el puntero se valida en código (DatasetWriter), no en el
-- esquema.
--
-- ── LO QUE SE PIERDE (a sabiendas) ─────────────────────────────────
-- El ON DELETE CASCADE. Borrar un sync ya no arrastra sus datasets, así
-- que la limpieza pasa a ser responsabilidad del código que borra el
-- sync. Es exactamente el hueco que persigue el retiro del paradigma
-- "orphaned dataset" — queda anotado en el COMMENT de la columna para
-- que no se descubra por accidente.
--
-- Idempotente. Rollback (sólo válido si los 52 históricos siguen en
-- project_files):
--   ALTER TABLE public.datasets ADD CONSTRAINT datasets_sync_file_id_fkey
--     FOREIGN KEY (sync_file_id) REFERENCES public.project_files(id) ON DELETE CASCADE;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.datasets
  DROP CONSTRAINT IF EXISTS datasets_sync_file_id_fkey;

COMMENT ON COLUMN public.datasets.sync_file_id IS
  'Puntero BLANDO al sync que produjo el dataset. Sin FK a propósito: '
  'direcciona file_items(id) (kind=''sync'', plano vigente) o '
  'project_files(id) (type=''sync'', legacy) — ver 20261274. Sin FK no '
  'hay ON DELETE CASCADE: quien borre el sync debe limpiar sus datasets.';

-- ──────────────────────────────────────────────────────────────────
-- Auto-verificación
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_fk integer;
BEGIN
  SELECT count(*) INTO v_fk
    FROM pg_constraint
   WHERE conrelid = 'public.datasets'::regclass
     AND contype  = 'f'
     AND conname  = 'datasets_sync_file_id_fkey';

  IF v_fk <> 0 THEN
    RAISE EXCEPTION 'auto-verificación: datasets_sync_file_id_fkey sigue viva';
  END IF;

  -- Que no quede NINGUNA otra FK de datasets colgando del plano legacy.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.datasets'::regclass
       AND contype = 'f'
       AND confrelid = 'public.project_files'::regclass
  ) THEN
    RAISE EXCEPTION 'auto-verificación: datasets aún tiene FKs contra project_files';
  END IF;

  RAISE NOTICE 'datasets.sync_file_id: puntero blando, verificado';
END;
$$;

NOTIFY pgrst, 'reload schema';
