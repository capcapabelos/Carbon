-- ═══════════════════════════════════════════════════════════════════
-- 20260526_action_type_executions_expression_trace.sql
--
-- Fase 5.2.2 — Trace de evaluación de expresiones por ejecución.
--
-- Propósito
-- ─────────
-- Por cada ejecución que tenga `computed` mappings (o conditions), el
-- pipeline escribe aquí QUÉ expresión se evaluó, CUÁNTO tardó, QUÉ
-- retornó (preview capado) y si hubo errores/timeouts.
--
-- Complementa `action_type_events` (Fase 0) que lleva los eventos
-- discretos `expression.evaluated`/`expression.failed`. La columna
-- aquí es el rollup agregado para UI/analytics rápido (KPI, top
-- slowest, error rate) sin reagregar events.
--
-- Shape
-- ─────
-- {
--   "capturedAt":   "2026-04-20T12:00:00Z",
--   "engine":       "jsonata",
--   "entries": [
--     {
--       "rowId":        "cm_xxx",
--       "scope":        "input" | "output" | "condition",
--       "expression":   "$sum(items.price)",
--       "status":       "success" | "error" | "timeout",
--       "evaluationMs": 23,
--       "valuePreview": 42.5,                    -- capado: strings >256 truncados
--       "outputType":   "number",
--       "coerced":      false,
--       "error":        null | "message"
--     }
--   ],
--   "totalMs":       N,
--   "evalCount":     N,
--   "successCount":  N,
--   "errorCount":    N,
--   "timeoutCount":  N
-- }
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Columna nueva (nullable — solo filas con exprs la tienen) ──
ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS expression_trace JSONB NULL;

-- ─── 2. CHECK mínima: si no-null, debe ser object ──
ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_expression_trace_shape_chk;

ALTER TABLE public.action_type_executions
  ADD CONSTRAINT action_type_executions_expression_trace_shape_chk
  CHECK (
    expression_trace IS NULL
    OR jsonb_typeof(expression_trace) = 'object'
  );

-- ─── 3. Índice parcial para "executions con errores/timeouts de exprs" ──
-- Query objetivo (health endpoint Fase 5.9):
--   SELECT ... FROM action_type_executions
--   WHERE (expression_trace->>'errorCount')::int > 0
--      OR (expression_trace->>'timeoutCount')::int > 0
CREATE INDEX IF NOT EXISTS idx_action_type_executions_expression_errors
  ON public.action_type_executions (workspace_id, created_at DESC)
  WHERE expression_trace IS NOT NULL
    AND (
         (expression_trace->>'errorCount')::int   > 0
      OR (expression_trace->>'timeoutCount')::int > 0
    );

-- ─── 4. Índice parcial para "total expr eval time" (slowest queries) ──
CREATE INDEX IF NOT EXISTS idx_action_type_executions_expression_totalms
  ON public.action_type_executions (workspace_id, ((expression_trace->>'totalMs')::int) DESC)
  WHERE expression_trace IS NOT NULL;

COMMENT ON COLUMN public.action_type_executions.expression_trace IS
  'Fase 5 — Per-row expression evaluation trace for this run. NULL if no expressions evaluated. Shape documented in migration 20260526.';
