-- ═══════════════════════════════════════════════════════════════════
-- 20261273_file_items_sources.sql
--
-- FILE ITEMS — añade 'source' y 'sync' a la taxonomía de kind.
-- Ref: supabase/migrations/20261272_file_items.sql
--
-- El nuevo Explore Source (components/sources-carbon/explore/) sigue
-- creando su fila navegable de "source" y sus filas de "sync" contra
-- project_files (legacy) — este cambio es el primer paso para moverlas a
-- file_items: DROP+ADD del mismo CHECK, exactamente como creció
-- project_files.type migración a migración (20260505, 20260703, ...,
-- 20261254). Un solo lugar (este CHECK) es la fuente de verdad; no hay un
-- array duplicado en la API para 'source'/'sync' — la API delega en el
-- 23514 (check_violation) que ya traduce app/api/files/route.ts.
--
-- ── POR QUÉ NO HAY TABLA SATÉLITE PARA 'source'/'sync' ────────────────
-- Porque project_files tampoco la tiene: source/sync son punteros
-- polimórficos con TODO su payload en `metadata` (credentialId,
-- selectedTables, syncConfig, schedule, lastSyncStats...), no en columnas
-- ni en una tabla aparte. Se copia el mismo patrón aquí para 'source' y
-- 'sync' — file_items no tiene columna `source_id` (project_files sí);
-- el equivalente es `metadata->>'credentialId'`, consultable con un índice
-- normal sobre la expresión (ver abajo) igual que
-- idx_project_files_metadata_service en el legacy.
--
-- Idempotente. Rollback:
--   ALTER TABLE public.file_items DROP CONSTRAINT IF EXISTS file_items_kind_check;
--   ALTER TABLE public.file_items ADD CONSTRAINT file_items_kind_check
--     CHECK (kind IN ('folder', 'pipeline', 'experiment', 'dashboard', 'file'));
--   DROP INDEX IF EXISTS file_items_metadata_credential_id_idx;
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.file_items DROP CONSTRAINT IF EXISTS file_items_kind_check;
ALTER TABLE public.file_items ADD CONSTRAINT file_items_kind_check
  CHECK (kind IN ('folder', 'pipeline', 'experiment', 'dashboard', 'file', 'source', 'sync'));

-- Lookup por credencial — source_by_credential / syncs_by_credential
-- consultan `metadata->>'credentialId' = X` en cada carga de
-- SourceDetailView; sin este índice cada llamada es un seq scan sobre
-- todo file_items del workspace.
CREATE INDEX IF NOT EXISTS file_items_metadata_credential_id_idx
  ON public.file_items ((metadata ->> 'credentialId'))
  WHERE kind IN ('source', 'sync');

COMMENT ON CONSTRAINT file_items_kind_check ON public.file_items IS
  'Taxonomía de file_items.kind. Fuente de única verdad — la API traduce su '
  'violación (23514) a un 400 amigable en vez de duplicar esta lista.';

-- ──────────────────────────────────────────────────────────────────
-- Auto-verificación
-- ──────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'file_items_kind_check'
       AND pg_get_constraintdef(oid) ILIKE '%''source''%'
       AND pg_get_constraintdef(oid) ILIKE '%''sync''%'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: file_items_kind_check no incluye source/sync';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE tablename = 'file_items' AND indexname = 'file_items_metadata_credential_id_idx'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: falta el índice de metadata.credentialId';
  END IF;
  RAISE NOTICE 'file_items: source/sync añadidos y verificados';
END;
$$;

NOTIFY pgrst, 'reload schema';
