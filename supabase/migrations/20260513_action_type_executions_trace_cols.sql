-- ═══════════════════════════════════════════════════════════════════
-- 20260513_action_type_executions_trace_cols.sql
--
-- Fase 0 — Observabilidad: extiende action_type_executions con las
-- columnas de correlación W3C-compatible que enlazan cada ejecución
-- con su stream de eventos en action_type_events.
--
-- Columnas añadidas
-- ─────────────────
--   trace_id        char(32)   Identificador único de la ejecución.
--                              Todos los eventos de esta run comparten
--                              este valor. Compatible W3C (16 bytes
--                              hex).
--
--   root_trace_id   char(32)   Igual a trace_id cuando la ejecución es
--                              raíz. En Fase 6 (execution chains), una
--                              ejecución disparada por otra heredará el
--                              root_trace_id de su upstream para
--                              permitir agrupaciones por cadena
--                              completa.
--
--   event_count     integer    Denormalización del conteo de eventos
--                              emitidos. Permite queries baratas tipo
--                              "ejecuciones con >50 eventos" sin tocar
--                              la tabla de eventos. Mantenimiento:
--                              lo actualiza la capa de persistencia
--                              al cerrar la ejecución.
--
-- NOTA: las columnas se crean NULLABLE para convivir con el backfill
-- (migración 20260514). Después del backfill, la escritura nueva
-- SIEMPRE rellenará trace_id y root_trace_id (enforced en código).
-- No añadimos NOT NULL aquí para no romper ejecuciones históricas
-- que pudieran quedar fuera del backfill.
--
-- Rollback
--   ALTER TABLE public.action_type_executions
--     DROP COLUMN IF EXISTS event_count,
--     DROP COLUMN IF EXISTS root_trace_id,
--     DROP COLUMN IF EXISTS trace_id;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS trace_id       char(32),
  ADD COLUMN IF NOT EXISTS root_trace_id  char(32),
  ADD COLUMN IF NOT EXISTS event_count    integer NOT NULL DEFAULT 0;

-- Integridad de shape hex (sin forzar NOT NULL — backfill-friendly)
ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_trace_len;
ALTER TABLE public.action_type_executions
  ADD  CONSTRAINT action_type_executions_trace_len
       CHECK (trace_id IS NULL OR char_length(trace_id) = 32);

ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_root_trace_len;
ALTER TABLE public.action_type_executions
  ADD  CONSTRAINT action_type_executions_root_trace_len
       CHECK (root_trace_id IS NULL OR char_length(root_trace_id) = 32);

-- Lookups por trace: "dame la ejecución con este trace_id"
CREATE INDEX IF NOT EXISTS action_type_executions_trace_idx
  ON public.action_type_executions (trace_id)
  WHERE trace_id IS NOT NULL;

-- Lookups por cadena (Fase 6): "todas las ejecuciones de la misma cadena"
CREATE INDEX IF NOT EXISTS action_type_executions_root_trace_idx
  ON public.action_type_executions (root_trace_id)
  WHERE root_trace_id IS NOT NULL;

COMMENT ON COLUMN public.action_type_executions.trace_id IS
  'W3C-compatible trace id (32 hex). Enlaza esta ejecución con su stream en action_type_events.';
COMMENT ON COLUMN public.action_type_executions.root_trace_id IS
  'Trace id raíz de la cadena (== trace_id si la ejecución es raíz). Base para execution chains en Fase 6.';
COMMENT ON COLUMN public.action_type_executions.event_count IS
  'Contador denormalizado de eventos emitidos por esta ejecución. Mantenido por la capa de persistencia.';

COMMIT;
