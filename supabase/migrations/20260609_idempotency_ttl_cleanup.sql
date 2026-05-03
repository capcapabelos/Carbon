-- ═══════════════════════════════════════════════════════════════════
-- 20260609_idempotency_ttl_cleanup.sql
--
-- EX.1 — TTL cleanup para `action_type_executions.idempotency_key`.
--
-- Problema que resolvemos
-- ───────────────────────
-- Migración 20260519 creó la columna `ttl_expires_at` y dejó el cleanup
-- "para una fase posterior". Sin cleanup, las filas dentro del UNIQUE
-- index parcial nunca expiran: pasada la ventana de dedupe, una request
-- con el mismo key ya NO debería deduplicarse — pero el UNIQUE seguía
-- firme y devolvía unique_violation eternamente.
--
-- Approach: NULL-out, no DELETE
-- ─────────────────────────────
-- En lugar de borrar la fila (perdería forensics), el cleanup pone
-- `idempotency_key = NULL` para filas con `ttl_expires_at < now()`.
-- El UNIQUE es PARCIAL (`WHERE idempotency_key IS NOT NULL`) — al
-- nullificar, la fila sale del index y libera el slot. La fila queda
-- intacta para audit/forensics; sólo pierde su capacidad de dedupe.
--
-- Tres entregables
-- ────────────────
-- 1. Función `public.cleanup_expired_idempotency_keys()` — idempotente,
--    retorna el número de filas afectadas. Operadores la pueden invocar
--    manualmente o vía cualquier scheduler (pg_cron, Vercel Cron,
--    Supabase Edge Function on schedule).
--
-- 2. Schedule vía pg_cron si está disponible. Graceful fallback si
--    pg_cron no está habilitado en este proyecto Supabase: emite
--    NOTICE y deja la función disponible. Operadores la pueden
--    schedularizar de otra forma.
--
-- 3. GRANT EXECUTE para que el rol postgres (Supabase service role)
--    pueda invocarla desde Edge Functions sin tener que usar SECURITY
--    DEFINER en escenarios donde pg_cron no esté.
--
-- Rollback
-- ────────
--   SELECT cron.unschedule('idempotency_ttl_cleanup');  -- si está scheduled
--   DROP FUNCTION IF EXISTS public.cleanup_expired_idempotency_keys();
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- 1) Función cleanup
-- ──────────────────────────────────────────────────────────────────
-- SECURITY DEFINER porque update directo cruza RLS — la función vive
-- dentro del schema public (owner postgres) y los rowsets son audit;
-- no exponemos data sensible nueva, sólo pasamos un campo de NOT NULL
-- a NULL. Volátil porque modifica datos.
CREATE OR REPLACE FUNCTION public.cleanup_expired_idempotency_keys()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  affected integer;
BEGIN
  UPDATE public.action_type_executions
  SET idempotency_key = NULL
  WHERE ttl_expires_at < now()
    AND idempotency_key IS NOT NULL;

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;

COMMENT ON FUNCTION public.cleanup_expired_idempotency_keys() IS
  'EX.1 — Nullifica idempotency_key de filas cuya TTL expiró. '
  'Preserva el resto de la fila para forensics; libera slot del UNIQUE '
  'partial index para que callers puedan ejecutar nuevamente con el mismo key. '
  'Idempotente. Retorna el conteo de filas afectadas.';

-- Service role + authenticated pueden invocar (Supabase project default
-- roles). Anon NO — esta función no es para clientes finales.
GRANT EXECUTE ON FUNCTION public.cleanup_expired_idempotency_keys() TO postgres;
GRANT EXECUTE ON FUNCTION public.cleanup_expired_idempotency_keys() TO service_role;

-- ──────────────────────────────────────────────────────────────────
-- 2) Schedule vía pg_cron — graceful fallback
-- ──────────────────────────────────────────────────────────────────
-- Si pg_cron está disponible en este Supabase project (no está garantizado
-- en todos los planes), schedularizamos cada hora en el minuto :15 para
-- evitar concurrencia con el batch ML horario que vive en :00.
--
-- El bloque entero es defensivo: si pg_cron no se puede crear o
-- cron.schedule no existe, emitimos un NOTICE y continuamos. La función
-- sigue disponible para schedule externo.
DO $$
BEGIN
  -- pg_cron disponibilidad
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available in this database. '
                 'Schedule cleanup_expired_idempotency_keys() externally '
                 '(Supabase Edge Function, Vercel Cron, etc.).';
    RETURN;
  END IF;

  -- Activación idempotente. CREATE EXTENSION IF NOT EXISTS no falla
  -- si ya está activa.
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Cannot CREATE EXTENSION pg_cron (insufficient privilege). '
                 'A superuser must enable it once; this migration will then '
                 'schedule the cleanup on next apply.';
    RETURN;
  END;

  -- Si ya existe un job con este nombre (re-aplicación de la migración
  -- en dev), lo desschedularizamos para reemplazarlo limpio.
  PERFORM cron.unschedule('idempotency_ttl_cleanup')
  WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'idempotency_ttl_cleanup');

  PERFORM cron.schedule(
    'idempotency_ttl_cleanup',
    '15 * * * *',                                 -- cada hora, minuto :15
    'SELECT public.cleanup_expired_idempotency_keys();'
  );

  RAISE NOTICE 'Scheduled idempotency TTL cleanup hourly via pg_cron.';
END;
$$;

COMMIT;
