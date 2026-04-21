-- ═══════════════════════════════════════════════════════════════════
-- 20260512_action_type_events.sql
--
-- Fase 0 — Observabilidad atómica de action_type executions.
--
-- Cada transición del pipeline (load → validate → map → delegate →
-- batch → sync → persist) emite un evento en esta tabla con shape
-- compatible W3C Trace Context (trace_id 32-hex, span_id 16-hex,
-- parent_span_id 16-hex). Fin de la era `console.log` disperso.
--
-- Decisiones de diseño
-- ────────────────────
-- 1) Workspace-scoped RLS idéntico a action_types / action_type_
--    executions. El workspace_id es el eje de todo el paradigma.
--
-- 2) Particionado por RANGE(created_at) mensual.
--    · Volumen esperado: ~200k eventos/día, ~6M/mes, ~20 GB/año.
--    · Retención hot: 90 días (3 particiones). Las particiones más
--      antiguas se podrán DETACH+archivar a frío (fuera de Fase 0).
--    · `id` + `created_at` forman la PK compuesta porque Postgres
--      exige que la partition key esté en todo unique constraint.
--
-- 3) Append-only. NO UPDATE, NO DELETE en policies. Auditoría pura.
--
-- 4) FK de salida: sólo `workspace_id` y `execution_id` (cascadeo
--    natural). `action_type_id` se guarda sin FK para sobrevivir
--    borrados del action type original — los eventos siguen siendo
--    históricos válidos.
--
-- 5) Trace shape: compatible con OpenTelemetry W3C, sin depender del
--    SDK. Exportable en el futuro con un adapter pequeño.
--
-- 6) Granularidad adaptativa: el insert rate se controla en la app
--    (no todos los batches emiten row-level events). El schema no
--    restringe granularidad.
--
-- Rollback
--   DROP TABLE IF EXISTS public.action_type_events CASCADE;
--   DROP FUNCTION IF EXISTS public.ensure_action_type_events_partition(date);
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- Parent table (partitioned by RANGE on created_at)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.action_type_events (
  id               bigint GENERATED ALWAYS AS IDENTITY,
  workspace_id     uuid NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- W3C Trace Context-compatible correlation
  trace_id         char(32) NOT NULL,
  span_id          char(16) NOT NULL,
  parent_span_id   char(16),
  root_trace_id    char(32) NOT NULL,   -- == trace_id en root; distinto en chained (Fase 6)

  -- Agrupación por ejecución
  execution_id     uuid NOT NULL REFERENCES public.action_type_executions(id) ON DELETE CASCADE,
  action_type_id   uuid NOT NULL,       -- sin FK a propósito: sobrevivimos a su borrado

  -- Evento
  phase            text NOT NULL,       -- 'validate.started', 'delegate.response', ...
  level            text NOT NULL CHECK (level IN ('debug', 'info', 'warn', 'error')),
  ts               timestamptz NOT NULL DEFAULT clock_timestamp(),
  duration_ms      integer,             -- null para eventos puntuales; valor para spans cerrados
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Origen del emisor (ayuda a diagnosticar propagación cross-process)
  source           text NOT NULL CHECK (source IN ('api', 'worker', 'canvas', 'background')),
  hostname         text,

  created_at       timestamptz NOT NULL DEFAULT now(),

  -- Integridad de longitud del trace shape (hex-only validado en app; aquí aseguramos length)
  CONSTRAINT action_type_events_trace_len CHECK (char_length(trace_id) = 32),
  CONSTRAINT action_type_events_span_len  CHECK (char_length(span_id) = 16),
  CONSTRAINT action_type_events_parent_span_len CHECK (parent_span_id IS NULL OR char_length(parent_span_id) = 16),
  CONSTRAINT action_type_events_root_trace_len CHECK (char_length(root_trace_id) = 32),

  -- PK compuesta obligatoria en tabla particionada por created_at
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

COMMENT ON TABLE public.action_type_events IS
  'Fase 0 observabilidad: eventos atómicos por execution. Append-only. Particionado mensual por created_at.';

-- ──────────────────────────────────────────────────────────────────
-- Índices (se heredan en cada partición hija automáticamente)
-- ──────────────────────────────────────────────────────────────────
-- Timeline de una ejecución: el acceso dominante es (execution_id, ts ASC)
CREATE INDEX IF NOT EXISTS action_type_events_execution_ts_idx
  ON public.action_type_events (execution_id, ts);

-- Lookup por trace (útil cuando un trace cruza múltiples executions en chains)
CREATE INDEX IF NOT EXISTS action_type_events_trace_ts_idx
  ON public.action_type_events (trace_id, ts);

-- Root trace queries para Fase 6 (execution chains)
CREATE INDEX IF NOT EXISTS action_type_events_root_trace_idx
  ON public.action_type_events (root_trace_id, ts);

-- Workspace-scoped listings con orden cronológico inverso (último primero)
CREATE INDEX IF NOT EXISTS action_type_events_workspace_ts_idx
  ON public.action_type_events (workspace_id, ts DESC);

-- Errores / warnings: partial index porque son una fracción del total
CREATE INDEX IF NOT EXISTS action_type_events_errors_idx
  ON public.action_type_events (workspace_id, ts DESC)
  WHERE level IN ('error', 'warn');

-- Análisis por phase (e.g. "show me all delegate.failed in the last 24h")
CREATE INDEX IF NOT EXISTS action_type_events_phase_ts_idx
  ON public.action_type_events (phase, ts DESC);

-- ──────────────────────────────────────────────────────────────────
-- Row-Level Security (paradigma workspace-scoped)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.action_type_events ENABLE ROW LEVEL SECURITY;

-- SELECT: cualquier miembro del workspace puede leer los eventos
DROP POLICY IF EXISTS action_type_events_select ON public.action_type_events;
CREATE POLICY action_type_events_select
  ON public.action_type_events FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- INSERT: emisores autenticados sólo pueden escribir dentro de sus workspaces
DROP POLICY IF EXISTS action_type_events_insert ON public.action_type_events;
CREATE POLICY action_type_events_insert
  ON public.action_type_events FOR INSERT
  TO authenticated
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- Sin policy de UPDATE ni DELETE: append-only por diseño.

-- ──────────────────────────────────────────────────────────────────
-- Helper: crear una partición mensual si no existe
-- ──────────────────────────────────────────────────────────────────
-- Uso:
--   SELECT public.ensure_action_type_events_partition(date '2026-05-01');
--
-- Idempotente. Pensada para:
--   · bootstrapping inicial (ver más abajo)
--   · un cron mensual (pg_cron o Supabase Scheduled Functions) que
--     crea la partición del mes siguiente con ~7 días de antelación
CREATE OR REPLACE FUNCTION public.ensure_action_type_events_partition(month_start date)
RETURNS text AS $$
DECLARE
  partition_name text;
  start_date     date;
  end_date       date;
BEGIN
  start_date := date_trunc('month', month_start)::date;
  end_date   := (start_date + interval '1 month')::date;
  partition_name := 'action_type_events_' || to_char(start_date, 'YYYY_MM');

  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS public.%I PARTITION OF public.action_type_events FOR VALUES FROM (%L) TO (%L)',
    partition_name, start_date, end_date
  );

  -- Asegurar que RLS está habilitado en la partición (Postgres lo hereda, pero sé explícito)
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', partition_name);

  RETURN partition_name;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION public.ensure_action_type_events_partition(date) IS
  'Crea la partición mensual de action_type_events para el mes que contiene month_start. Idempotente.';

-- ──────────────────────────────────────────────────────────────────
-- Bootstrap: crear la partición actual + las 3 siguientes
-- ──────────────────────────────────────────────────────────────────
-- Esto garantiza que los inserts tienen dónde caer desde el día 0.
-- Un cron mensual mantendrá el horizonte rodando (fuera de esta
-- migración; se instalará cuando montemos el scheduler de Fase 0).
SELECT public.ensure_action_type_events_partition(date_trunc('month', now())::date);
SELECT public.ensure_action_type_events_partition((date_trunc('month', now()) + interval '1 month')::date);
SELECT public.ensure_action_type_events_partition((date_trunc('month', now()) + interval '2 month')::date);
SELECT public.ensure_action_type_events_partition((date_trunc('month', now()) + interval '3 month')::date);

COMMIT;
