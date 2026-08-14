-- ═══════════════════════════════════════════════════════════════════
-- 20261277_file_items_lineage_exploration.sql
--
-- FILE ITEMS — añade 'lineage_exploration' a la taxonomía de kind.
-- Ref: supabase/migrations/20261272_file_items.sql,
--      supabase/migrations/20261273_file_items_sources.sql
--
-- El shell de Lineage migrado a Carbon (components/workspace-carbon/lineage/
-- LineageShellView.tsx) guarda su canvas como una fila de file_items vía el
-- mismo FolderPickerModal + POST /api/files que usa el paso 2 del wizard de
-- New Source (components/sources-carbon/newsource/NameLocationStep.tsx) —
-- mismo DROP+ADD del CHECK, exactamente como creció para 'source'/'sync'.
-- Un solo lugar (este CHECK) es la fuente de verdad; no hay un array
-- duplicado en la API — delega en el 23514 (check_violation) que ya
-- traduce app/api/files/route.ts.
--
-- Sin tabla satélite: como 'source'/'sync', el payload de la exploración de
-- lineage (el graph_data del canvas) vive en `metadata`, no en columnas
-- propias ni una tabla aparte — todavía no hay canvas real que persistir
-- (LineageShellView es solo el shell), así que no hace falta un índice de
-- expresión todavía; se añade cuando exista un patrón de lookup real.
--
-- Idempotente. Rollback:
--   ALTER TABLE public.file_items DROP CONSTRAINT IF EXISTS file_items_kind_check;
--   ALTER TABLE public.file_items ADD CONSTRAINT file_items_kind_check
--     CHECK (kind IN ('folder', 'pipeline', 'experiment', 'dashboard', 'file', 'source', 'sync'));
-- ═══════════════════════════════════════════════════════════════════

ALTER TABLE public.file_items DROP CONSTRAINT IF EXISTS file_items_kind_check;
ALTER TABLE public.file_items ADD CONSTRAINT file_items_kind_check
  CHECK (kind IN ('folder', 'pipeline', 'experiment', 'dashboard', 'file', 'source', 'sync', 'lineage_exploration'));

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
       AND pg_get_constraintdef(oid) ILIKE '%''lineage_exploration''%'
  ) THEN
    RAISE EXCEPTION 'auto-verificación: file_items_kind_check no incluye lineage_exploration';
  END IF;
  RAISE NOTICE 'file_items: lineage_exploration añadido y verificado';
END;
$$;

NOTIFY pgrst, 'reload schema';
