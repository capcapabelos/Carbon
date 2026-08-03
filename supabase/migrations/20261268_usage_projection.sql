-- ═══════════════════════════════════════════════════════════════════
-- 20261268_usage_projection.sql
--
-- C2·2 · La PROYECCIÓN y las tres preguntas.
-- Approach: docs/architecture/index-catalog-c2-usage-approach.md
--
-- `usage_daily` existía vacía desde C2·0. Aquí se le pone (a) quién la calcula y
-- (b) para qué — las tres preguntas que el Index Catalog no ha podido contestar
-- nunca:
--     1 · ¿qué tablas no toca nadie?          → `usage_dead_datasets`
--     2 · ¿las más leídas, y por qué puerta?  → `usage_top_datasets`
--     3 · ¿qué consumidor genera más carga?   → `usage_by_consumer`
--
-- ── POR QUÉ VISTAS Y NO CONSULTAS EN TYPESCRIPT ────────────────────
-- Porque la pregunta ES el entregable. Escrita en el esquema, la contestan por
-- igual la UI, un script, OpenMetadata o un `psql`, y no hay dos versiones de
-- «tabla muerta» compitiendo. Todas con `security_invoker = true`: la RLS de las
-- tablas de abajo se aplica a quien consulta, no al que definió la vista — sin
-- eso, una vista sobre una tabla con RLS es un agujero de tenencia.
--
-- ── POR QUÉ EL AGREGADO SE HACE EN SQL ─────────────────────────────
-- Un `percentile_cont` y un `count(distinct)` sobre millones de filas no se
-- traen a Node para agregarlos en memoria. La proyección es un UPSERT idempotente
-- que se puede correr mil veces con el mismo resultado.
--
-- Idempotente. Rollback:
--   DROP VIEW IF EXISTS public.usage_by_consumer, public.usage_top_datasets, public.usage_dead_datasets;
--   DROP FUNCTION IF EXISTS public.rebuild_usage_daily(date, date);
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. rebuild_usage_daily — el barrido
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rebuild_usage_daily(
  p_from date DEFAULT (current_date - 1),
  p_to   date DEFAULT current_date
)
RETURNS TABLE (days_processed int, rows_upserted int)
LANGUAGE plpgsql
AS $$
DECLARE
  n int;
BEGIN
  -- UPSERT y no DELETE+INSERT: `access_events` es append-only, así que el
  -- conjunto de claves de un día sólo puede CRECER. Recomputar sin borrar
  -- deja la proyección correcta y no abre una ventana en la que la UI vería
  -- ceros a media pasada.
  INSERT INTO public.usage_daily AS u (
    workspace_id, securable_kind, securable_id, day, operation, actor_kind, surface,
    events, ok_count, denied_count, rows_sum, p95_duration_ms, distinct_actors, computed_at
  )
  SELECT
    e.workspace_id,
    e.securable_kind,
    e.securable_id,
    (e.occurred_at AT TIME ZONE 'UTC')::date        AS day,
    e.operation,
    e.actor_kind,
    COALESCE(e.surface, '')                          AS surface,
    count(*)::bigint                                 AS events,
    count(*) FILTER (WHERE e.outcome = 'ok')::bigint AS ok_count,
    count(*) FILTER (WHERE e.outcome = 'denied')::bigint AS denied_count,
    -- `sum` devuelve NULL si TODAS las entradas son NULL, que es justo lo que
    -- queremos: «nadie supo contar filas» ≠ «se leyeron 0 filas».
    sum(e.rows_returned)                             AS rows_sum,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY e.duration_ms)::int AS p95_duration_ms,
    count(DISTINCT e.actor_id)::int                  AS distinct_actors,
    now()
  FROM public.access_events e
  WHERE e.occurred_at >= p_from::timestamptz
    AND e.occurred_at <  (p_to + 1)::timestamptz
  GROUP BY 1, 2, 3, 4, 5, 6, 7
  ON CONFLICT (workspace_id, securable_kind, securable_id, day, operation, actor_kind, surface)
  DO UPDATE SET
    events          = EXCLUDED.events,
    ok_count        = EXCLUDED.ok_count,
    denied_count    = EXCLUDED.denied_count,
    rows_sum        = EXCLUDED.rows_sum,
    p95_duration_ms = EXCLUDED.p95_duration_ms,
    distinct_actors = EXCLUDED.distinct_actors,
    computed_at     = now();

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN QUERY SELECT (p_to - p_from + 1)::int, n;
END;
$$;

COMMENT ON FUNCTION public.rebuild_usage_daily(date, date) IS
  'C2·2 · Recomputa usage_daily desde access_events. IDEMPOTENTE: correrla mil veces da el mismo '
  'resultado. La proyección NUNCA es autoritativa — si diverge del hecho, el hecho gana.';


-- ──────────────────────────────────────────────────────────────────
-- 2. Pregunta 1 · ¿qué tablas no toca nadie?
-- ──────────────────────────────────────────────────────────────────
-- Ventana fija de 30 días a propósito: una vista sin parámetros es una
-- pregunta con una respuesta, y «no usada» necesita un plazo acordado para
-- significar algo. Quien quiera otro plazo consulta `usage_daily` directamente.
DROP VIEW IF EXISTS public.usage_dead_datasets;
CREATE VIEW public.usage_dead_datasets
WITH (security_invoker = true) AS
SELECT
  d.id            AS dataset_id,
  d.workspace_id,
  d.name,
  d.tier,
  d.created_at,
  u.last_seen
FROM public.datasets d
LEFT JOIN LATERAL (
  SELECT max(x.day) AS last_seen
    FROM public.usage_daily x
   WHERE x.securable_kind = 'dataset'
     AND x.securable_id = d.id
     AND x.day >= current_date - 30
) u ON true
WHERE u.last_seen IS NULL;

COMMENT ON VIEW public.usage_dead_datasets IS
  'C2·2 · Datasets sin UN SOLO acceso registrado en 30 días. ⚠️ Leer con la cabeza: un camino que '
  'no pase por la puerta no se registra, y su ausencia se ve IGUAL que "no se usa". Candidatas a '
  'revisar, no a borrar.';


-- ──────────────────────────────────────────────────────────────────
-- 3. Pregunta 2 · ¿las más leídas, y por qué superficie?
-- ──────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS public.usage_top_datasets;
CREATE VIEW public.usage_top_datasets
WITH (security_invoker = true) AS
SELECT
  u.securable_id                        AS dataset_id,
  u.workspace_id,
  d.name,
  d.tier,
  sum(u.events)::bigint                 AS events,
  sum(u.ok_count)::bigint               AS ok_count,
  sum(u.denied_count)::bigint           AS denied_count,
  max(u.distinct_actors)                AS peak_daily_actors,
  max(u.p95_duration_ms)                AS worst_p95_ms,
  -- Qué puertas la tocan, de más a menos. Es la mitad «por qué superficie» de la
  -- pregunta, y sin ella el ranking no dice qué hacer con la tabla.
  (array_agg(DISTINCT u.surface ORDER BY u.surface)
     FILTER (WHERE u.surface <> ''))    AS surfaces,
  max(u.day)                            AS last_seen
FROM public.usage_daily u
JOIN public.datasets d ON d.id = u.securable_id
WHERE u.securable_kind = 'dataset'
  AND u.day >= current_date - 30
GROUP BY 1, 2, 3, 4
ORDER BY events DESC;

COMMENT ON VIEW public.usage_top_datasets IS
  'C2·2 · Datasets más accedidos en 30 días, con las superficies que los tocan.';


-- ──────────────────────────────────────────────────────────────────
-- 4. Pregunta 3 · ¿qué consumidor genera más carga?
-- ──────────────────────────────────────────────────────────────────
DROP VIEW IF EXISTS public.usage_by_consumer;
CREATE VIEW public.usage_by_consumer
WITH (security_invoker = true) AS
SELECT
  u.workspace_id,
  u.actor_kind,
  u.surface,
  sum(u.events)::bigint       AS events,
  sum(u.ok_count)::bigint     AS ok_count,
  sum(u.denied_count)::bigint AS denied_count,
  sum(u.rows_sum)             AS rows_sum,
  max(u.p95_duration_ms)      AS worst_p95_ms,
  count(DISTINCT u.securable_id)::int AS distinct_securables,
  max(u.day)                  AS last_seen
FROM public.usage_daily u
WHERE u.day >= current_date - 30
GROUP BY 1, 2, 3
ORDER BY events DESC;

COMMENT ON VIEW public.usage_by_consumer IS
  'C2·2 · Carga por consumidor (tipo de actor × superficie) en 30 días. `denied_count` aquí es la '
  'señal barata de un consumidor mal configurado o de un intento de cruzar tenencia.';


-- ──────────────────────────────────────────────────────────────────
-- 5. Auto-verificación
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE v text;
BEGIN
  IF to_regprocedure('public.rebuild_usage_daily(date,date)') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta rebuild_usage_daily';
  END IF;
  FOREACH v IN ARRAY ARRAY['usage_dead_datasets','usage_top_datasets','usage_by_consumer'] LOOP
    IF to_regclass('public.' || v) IS NULL THEN
      RAISE EXCEPTION 'auto-verificación: falta la vista %', v;
    END IF;
    -- Una vista sobre tablas con RLS y SIN security_invoker es un agujero de
    -- tenencia silencioso. Se comprueba, no se confía.
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c
       WHERE c.oid = ('public.' || v)::regclass
         AND 'security_invoker=true' = ANY (c.reloptions)
    ) THEN
      RAISE EXCEPTION 'auto-verificación: la vista % NO tiene security_invoker', v;
    END IF;
  END LOOP;
  RAISE NOTICE 'C2·2 · barrido + 3 vistas creadas y verificadas (con security_invoker)';
END;
$$;

NOTIFY pgrst, 'reload schema';
