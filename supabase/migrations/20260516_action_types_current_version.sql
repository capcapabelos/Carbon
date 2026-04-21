-- ═══════════════════════════════════════════════════════════════════
-- 20260516_action_types_current_version.sql
--
-- Fase 1 — Extiende action_types con un puntero a la versión activa.
--
-- El record action_types se mantiene como "current state" (para UI,
-- listings, búsquedas rápidas), pero gana dos columnas que apuntan
-- a la fila correspondiente en action_type_versions:
--
--   · current_version_id     → uuid FK (nullable para compat durante
--                               backfill; se vuelve NOT NULL lógicamente
--                               tras 20260518).
--   · current_version_number → integer cache (evita JOIN para leer
--                               "¿en qué versión está este action?").
--
-- Patrón: el loader SIEMPRE resuelve la config via versions, no
-- directamente desde action_types.config. El JSONB en action_types
-- sigue escribiéndose como "espejo" de la versión actual para no
-- romper consumidores legacy mientras se migra el pipeline (Fase 1.3+).
--
-- Rollback
--   ALTER TABLE public.action_types
--     DROP COLUMN IF EXISTS current_version_number,
--     DROP COLUMN IF EXISTS current_version_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.action_types
  ADD COLUMN IF NOT EXISTS current_version_id     uuid
    REFERENCES public.action_type_versions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS current_version_number integer NOT NULL DEFAULT 0;

-- Integridad lógica: si hay version_id hay version_number, y viceversa
ALTER TABLE public.action_types
  DROP CONSTRAINT IF EXISTS action_types_version_ptr_consistent;
ALTER TABLE public.action_types
  ADD  CONSTRAINT action_types_version_ptr_consistent
       CHECK (
         (current_version_id IS NULL AND current_version_number = 0)
         OR
         (current_version_id IS NOT NULL AND current_version_number > 0)
       );

-- Lookup rápido: "dame todos los action_types con current_version_id
-- apuntando a X" (útil para diagnóstico e integridad referencial).
CREATE INDEX IF NOT EXISTS action_types_current_version_idx
  ON public.action_types (current_version_id)
  WHERE current_version_id IS NOT NULL;

COMMENT ON COLUMN public.action_types.current_version_id IS
  'FK a action_type_versions.id — versión activa que el loader debe cargar por defecto. Null = action_type sin snapshot (pre-backfill). Fase 1.';
COMMENT ON COLUMN public.action_types.current_version_number IS
  'Cache denormalizado del version_number actual. 0 = pre-backfill. Monotónico ascendente por action_type. Fase 1.';

COMMIT;
