-- ═══════════════════════════════════════════════════════════════════
-- 20260517_action_type_executions_version_link.sql
--
-- Fase 1 — Enlaza cada ejecución con la versión EXACTA de action_type
-- con la que corrió. Base para Fase 2 (idempotencia) — el hash del
-- idempotency key se compone con `action_type_version_id`.
--
-- Columnas añadidas
-- ─────────────────
--   action_type_version_id  uuid   Versión snapshotted en el momento
--                                  de enqueue/execute. Nullable para:
--                                  (a) compat con ejecuciones históricas
--                                      antes del backfill 20260518;
--                                  (b) fallback si la versión se borró
--                                      (ON DELETE SET NULL mantiene la
--                                      trazabilidad de la ejecución
--                                      aunque la versión desaparezca).
--
--   action_type_version_number  integer  Cache denormalizado. Permite
--                                        renderizar "v3" en la UI sin
--                                        JOIN. Null antes del backfill.
--
-- Política de borrado
-- ───────────────────
-- · ON DELETE SET NULL en la FK de version_id — la historia de la
--   ejecución sobrevive aunque la versión se elimine (p.ej. hard
--   delete de un action_type corrupto).
-- · action_type_events.execution_id tiene ON DELETE CASCADE: si la
--   ejecución se borra, sus eventos también. Pero no cascadeamos
--   desde version → execution → events, para preservar auditoría.
--
-- Rollback
--   ALTER TABLE public.action_type_executions
--     DROP COLUMN IF EXISTS action_type_version_number,
--     DROP COLUMN IF EXISTS action_type_version_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS action_type_version_id     uuid
    REFERENCES public.action_type_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS action_type_version_number integer;

-- Consistencia: si conocemos el id, conocemos el number (y viceversa).
-- Nullable por compat pre-backfill.
ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_version_link_consistent;
ALTER TABLE public.action_type_executions
  ADD  CONSTRAINT action_type_executions_version_link_consistent
       CHECK (
         (action_type_version_id IS NULL AND action_type_version_number IS NULL)
         OR
         (action_type_version_id IS NOT NULL AND action_type_version_number IS NOT NULL AND action_type_version_number > 0)
       );

-- Lookup: "todas las ejecuciones de la versión X" — para analítica
-- post-mortem de una versión específica (¿qué cambió? ¿qué se rompió?).
CREATE INDEX IF NOT EXISTS action_type_executions_version_idx
  ON public.action_type_executions (action_type_version_id, created_at DESC)
  WHERE action_type_version_id IS NOT NULL;

COMMENT ON COLUMN public.action_type_executions.action_type_version_id IS
  'FK a action_type_versions.id — versión snapshotted en enqueue/execute. Base del idempotency key (Fase 2). Null = pre-backfill. Fase 1.';
COMMENT ON COLUMN public.action_type_executions.action_type_version_number IS
  'Cache del version_number asociado. Null antes del backfill. Fase 1.';

COMMIT;
