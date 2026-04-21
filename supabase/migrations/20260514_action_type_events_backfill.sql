-- ═══════════════════════════════════════════════════════════════════
-- 20260514_action_type_events_backfill.sql
--
-- Fase 0 — Backfill forward-only de ejecuciones históricas.
--
-- Objetivo: que CUALQUIER ejecución (pre-observabilidad o nueva) tenga
-- al menos un evento en action_type_events. De ese modo la UI de
-- timeline NUNCA muestra vacío y las queries de observabilidad no
-- tienen que preocuparse por "la tabla vieja vs la nueva".
--
-- Estrategia
-- ──────────
-- 1) Rellenar trace_id y root_trace_id en cada ejecución histórica
--    de forma DETERMINISTA: usamos los 32 hex chars del UUID de la
--    ejecución (sin dashes). Ventajas:
--      · determinista (reejecutar el backfill da los mismos ids)
--      · colisión-free (uuid ya lo es)
--      · reversible (siempre podemos volver al execution.id)
--
-- 2) Asegurar que existen particiones mensuales en action_type_events
--    para todo el rango histórico de created_at. Idempotente vía
--    ensure_action_type_events_partition().
--
-- 3) Insertar un único evento sintético 'legacy.summary' por cada
--    ejecución histórica. Incluye:
--      · level: 'info' si succeeded, 'error' si no
--      · duration_ms: el total real de la ejecución
--      · payload: summary completo (service/resource/operation,
--                 counters, report original)
--      · source: 'api' (no podemos saber el origen real retroactivo)
--
-- 4) Skipping inteligente: no re-inserta eventos si ya existen para
--    una ejecución dada (WHERE NOT EXISTS). Esto hace la migración
--    segura de reejecutar.
--
-- Notas de operación
-- ──────────────────
-- · El backfill corre en una sola transacción. Para workspaces con
--   >100k ejecuciones históricas, considerar un job por lotes en
--   lugar de esta migración. Para el scale actual (<10k esperado)
--   una sola tx es apropiada y atómica.
--
-- · span_id del evento legacy: derivado de los primeros 16 hex chars
--   del execution.id. Determinista y único por ejecución.
--
-- Rollback
--   DELETE FROM public.action_type_events
--     WHERE phase = 'legacy.summary';
--   UPDATE public.action_type_executions
--     SET trace_id = NULL, root_trace_id = NULL
--     WHERE ... (selector específico si hace falta);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- 1) Backfill trace_id + root_trace_id en executions
-- ──────────────────────────────────────────────────────────────────
-- UUID sin dashes = 32 caracteres hex exactos → perfect fit con W3C.
UPDATE public.action_type_executions
SET trace_id      = replace(id::text, '-', ''),
    root_trace_id = replace(id::text, '-', '')
WHERE trace_id IS NULL
   OR root_trace_id IS NULL;

-- ──────────────────────────────────────────────────────────────────
-- 2) Asegurar particiones para todo el rango histórico
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE
  month_cursor date;
BEGIN
  -- Para cada mes distinto que contenga al menos una ejecución,
  -- crear la partición correspondiente si no existe.
  FOR month_cursor IN
    SELECT DISTINCT date_trunc('month', created_at)::date
    FROM public.action_type_executions
    ORDER BY 1
  LOOP
    PERFORM public.ensure_action_type_events_partition(month_cursor);
  END LOOP;
END
$$;

-- ──────────────────────────────────────────────────────────────────
-- 3) Insertar un evento legacy.summary por ejecución histórica
-- ──────────────────────────────────────────────────────────────────
-- Un evento por ejecución, idempotente (NOT EXISTS guard).
INSERT INTO public.action_type_events (
  workspace_id,
  trace_id,
  span_id,
  parent_span_id,
  root_trace_id,
  execution_id,
  action_type_id,
  phase,
  level,
  ts,
  duration_ms,
  payload,
  source,
  created_at
)
SELECT
  e.workspace_id,
  e.trace_id,
  substring(replace(e.id::text, '-', ''), 1, 16) AS span_id,
  NULL                                           AS parent_span_id,  -- root, sin padre
  e.root_trace_id,
  e.id                                           AS execution_id,
  e.action_type_id,
  'legacy.summary'                               AS phase,
  CASE WHEN e.succeeded THEN 'info' ELSE 'error' END AS level,
  e.created_at                                   AS ts,
  NULLIF(e.duration_ms, 0)                       AS duration_ms,
  jsonb_build_object(
    'legacy',            true,
    'backfilled',        true,
    'service',           e.service,
    'resource',          e.resource,
    'operation',         e.operation,
    'succeeded',         e.succeeded,
    'error',             e.error,
    'items_produced',    e.items_produced,
    'objects_upserted',  e.objects_upserted,
    'objects_updated',   e.objects_updated,
    'objects_skipped',   e.objects_skipped,
    'error_count',       e.error_count,
    'executed_by',       e.executed_by,
    'execution_id_ext',  e.execution_id,
    'report_summary',    e.report
  ) AS payload,
  'api'                                          AS source,
  e.created_at                                   AS created_at  -- preservar el mes para partitioning
FROM public.action_type_executions e
WHERE NOT EXISTS (
  SELECT 1
  FROM public.action_type_events ev
  WHERE ev.execution_id = e.id
);

-- ──────────────────────────────────────────────────────────────────
-- 4) Denormalizar event_count para las ejecuciones afectadas
-- ──────────────────────────────────────────────────────────────────
UPDATE public.action_type_executions e
SET event_count = sub.cnt
FROM (
  SELECT execution_id, count(*) AS cnt
  FROM public.action_type_events
  GROUP BY execution_id
) sub
WHERE e.id = sub.execution_id
  AND e.event_count <> sub.cnt;

COMMIT;
