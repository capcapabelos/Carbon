-- ═══════════════════════════════════════════════════════════════════
-- 20261267_access_events.sql
--
-- C2·0 · El hecho de USO del Index Catalog — el registro que hoy no existe.
-- Approach: docs/architecture/index-catalog-c2-usage-approach.md
--
-- EL PROBLEMA QUE CIERRA. `lifecycle_audit` tiene 0 filas y no sabemos qué
-- tablas se leen, quién las lee, ni cuáles no toca nadie (debilidad D4 de
-- index-catalog-sota.md). Sin eso no hay popularity, ni tablas muertas, ni
-- coste por consumidor — ni forma de que un agente sepa qué Pod es el bueno.
--
-- DOS TABLAS, y la distinción es dura:
--   · `access_events` — EL HECHO. Append-only, mucho volumen, nunca se consulta
--     desde la UI.
--   · `usage_daily`   — LA PROYECCIÓN. Recomputable desde el hecho, nunca
--     autoritativa. Es lo que leen las pantallas.
-- Regla: si una pregunta se puede responder desde la proyección, no se toca el
-- hecho.
--
-- ⚠️ NACE INERTE. Nadie escribe aquí todavía: el emisor
-- (lib/governance/access-event.ts) está detrás de `ENABLE_ACCESS_EVENTS`, con
-- default OFF. Instrumentar la puerta es C2·1.
--
-- ── LAS CUATRO DECISIONES DE FORMA ─────────────────────────────────
--
-- ① PARTICIONADA POR MES, CON PARTICIÓN `DEFAULT`. Es la tabla que más va a
--    crecer del Index; retrofitear particiones sobre una tabla caliente es caro.
--    La partición `DEFAULT` no es pereza: es la regla **R1** del approach
--    (*emitir NUNCA puede romper la lectura*) hecha esquema — sin ella, el mes
--    en que nadie creara la partición siguiente, cada INSERT fallaría, y un
--    fallo de telemetría se convertiría en un fallo de producto.
--
-- ② PK = (id, occurred_at). Postgres exige que la clave de partición esté en
--    toda restricción única. No es decorativo: `id` a solas no se puede.
--
-- ③ ⭐ SIN CLAVES AJENAS, A PROPÓSITO. `policy_id` y `txn_id` son referencias
--    BLANDAS. Una FK obligaría a elegir entre dos males:
--      · `ON DELETE CASCADE` → borrar una política **borraría la evidencia de
--        que se aplicó**. Eso no es integridad referencial: es un mecanismo
--        para destruir pruebas.
--      · `ON DELETE SET NULL` → mutaría una tabla que es append-only.
--    Un evento de auditoría tiene que **sobrevivir** a la desaparición de lo que
--    referencia. Y de paso se ahorran dos comprobaciones por INSERT en el camino
--    caliente.
--
-- ④ `rows_returned` y `bytes_scanned` son NULL-ables y **NULL significa
--    «no se sabe», nunca cero**. Tres de nuestros cuatro motores no pueden
--    reportarlo (sólo Iceberg Java trae metrics reporter). Escribir 0 donde no
--    hay dato convierte «no medido» en «no leyó nada», que es la clase de
--    mentira que hace inútil un agregado.
--
-- Idempotente. Rollback:
--   DROP TABLE IF EXISTS public.usage_daily CASCADE;
--   DROP TABLE IF EXISTS public.access_events CASCADE;
--   DROP FUNCTION IF EXISTS public.ensure_access_events_partition(date) CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. access_events — el hecho
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.access_events (
  id             uuid        NOT NULL DEFAULT gen_random_uuid(),
  -- R3 del approach: el reloj es el del SERVIDOR DE BD, no el del cliente. Un
  -- `Date.now()` de cliente hace irreproducible cualquier agregado.
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  workspace_id   uuid        NOT NULL,

  -- QUIÉN
  actor_kind     text        NOT NULL CHECK (actor_kind IN ('user', 'service', 'agent', 'job')),
  actor_id       text,

  -- QUÉ — mismo vocabulario de securables que C1 (20261266), a propósito:
  -- es lo que permite cruzar uso con política sin tabla de traducción.
  securable_kind text        NOT NULL CHECK (securable_kind IN ('workspace', 'catalog', 'schema', 'dataset')),
  securable_id   uuid        NOT NULL,
  operation      text        NOT NULL CHECK (operation IN ('resolve', 'read', 'query', 'write', 'ddl', 'hydrate')),

  -- POR DÓNDE
  surface        text,                       -- sql_editor · pipeline · dashboard · pod · sdk · mcp…
  engine         text,                       -- duckdb · pyiceberg · karma · trino · node
  port           text,                       -- el puerto del PortRegistry, cuando aplique

  -- CÓMO FUE
  outcome        text        NOT NULL CHECK (outcome IN ('ok', 'denied', 'error')),
  denied_reason  text,                       -- R5: el intento denegado es el evento más valioso
  duration_ms    integer,
  rows_returned  bigint,                     -- ④ NULL = «no se sabe»
  bytes_scanned  bigint,                     -- ④ idem

  -- LOS ENGANCHES QUE LO HACEN VALER (referencias BLANDAS — ver ③)
  policy_id      uuid,                       -- ⭐ QUÉ decidió, no sólo qué pasó
  txn_id         uuid,                       -- cose la lectura con el ledger de intención
  query_hash     text,                       -- R4: la HUELLA del SQL, jamás el literal
  request_id     text,                       -- correlación e idempotencia

  PRIMARY KEY (id, occurred_at)              -- ②
) PARTITION BY RANGE (occurred_at);

COMMENT ON TABLE public.access_events IS
  'C2 · Hecho de uso del Index Catalog. APPEND-ONLY: no se UPDATE-a jamás — un hecho no cambia. '
  'policy_id/txn_id son referencias BLANDAS a propósito (un evento de auditoría sobrevive a lo que referencia). '
  'rows_returned/bytes_scanned NULL = "no se sabe", nunca 0.';

-- El camino de lectura de la proyección: por workspace y por securable, ambos
-- acotados por tiempo. Sólo dos índices: cada uno se paga en CADA insert.
CREATE INDEX IF NOT EXISTS idx_access_events_workspace_time
  ON public.access_events (workspace_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_events_securable_time
  ON public.access_events (securable_kind, securable_id, occurred_at DESC);

ALTER TABLE public.access_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "access_events_member_read" ON public.access_events;
CREATE POLICY "access_events_member_read" ON public.access_events
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));
-- Sin INSERT/UPDATE/DELETE → deny por defecto. Escribe el emisor por service_role.


-- ──────────────────────────────────────────────────────────────────
-- 2. Particiones: la del mes, las dos siguientes, y la DEFAULT
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ensure_access_events_partition(p_month date)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
  start_at date := date_trunc('month', p_month)::date;
  end_at   date := (date_trunc('month', p_month) + interval '1 month')::date;
  part     text := format('access_events_%s', to_char(start_at, 'YYYY_MM'));
BEGIN
  IF to_regclass('public.' || part) IS NOT NULL THEN
    RETURN part || ' (ya existía)';
  END IF;
  EXECUTE format(
    'CREATE TABLE public.%I PARTITION OF public.access_events FOR VALUES FROM (%L) TO (%L)',
    part, start_at, end_at);
  RETURN part || ' (creada)';
END;
$$;

DO $$
DECLARE m int;
BEGIN
  FOR m IN 0..2 LOOP
    PERFORM public.ensure_access_events_partition((now() + (m || ' month')::interval)::date);
  END LOOP;
END;
$$;

-- ⭐ La red de seguridad de ① — un INSERT nunca falla por falta de partición.
-- Que caigan filas aquí es una SEÑAL (nadie creó la partición del mes), no un
-- error: el dato se conserva y se puede reubicar.
--
-- ⚠️ TRAMPA OPERATIVA, dicha aquí para que no se descubra en caliente: con una
-- partición DEFAULT poblada, `CREATE TABLE … PARTITION OF` del mes que solapa
-- **FALLA** — Postgres tiene que escanear la DEFAULT y se niega si encuentra
-- filas que deberían haber ido a la nueva. Procedimiento correcto cuando eso
-- ocurra: mover las filas fuera de la DEFAULT, crear la partición, devolverlas.
-- Por eso `ensure_access_events_partition` se llama POR ADELANTADO (tres meses
-- de colchón), y la DEFAULT es una red, no el sitio donde se vive.
DO $$
BEGIN
  IF to_regclass('public.access_events_default') IS NULL THEN
    CREATE TABLE public.access_events_default PARTITION OF public.access_events DEFAULT;
  END IF;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 3. usage_daily — la proyección
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.usage_daily (
  workspace_id   uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  securable_kind text        NOT NULL,
  securable_id   uuid        NOT NULL,
  day            date        NOT NULL,
  operation      text        NOT NULL,
  actor_kind     text        NOT NULL,
  surface        text        NOT NULL DEFAULT '',   -- '' y no NULL: forma parte de la clave

  events          bigint     NOT NULL DEFAULT 0,
  ok_count        bigint     NOT NULL DEFAULT 0,
  denied_count    bigint     NOT NULL DEFAULT 0,
  rows_sum        bigint,                            -- NULL si ninguna fuente lo supo
  p95_duration_ms integer,
  distinct_actors integer    NOT NULL DEFAULT 0,

  computed_at    timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (workspace_id, securable_kind, securable_id, day, operation, actor_kind, surface)
);

COMMENT ON TABLE public.usage_daily IS
  'C2 · Proyección RECOMPUTABLE de access_events. Nunca es autoritativa: si diverge del hecho, '
  'el hecho gana y esto se recomputa. Es lo único que deberían leer la UI y OpenMetadata.';

CREATE INDEX IF NOT EXISTS idx_usage_daily_securable
  ON public.usage_daily (securable_kind, securable_id, day DESC);

ALTER TABLE public.usage_daily ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "usage_daily_member_read" ON public.usage_daily;
CREATE POLICY "usage_daily_member_read" ON public.usage_daily
  FOR SELECT TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ──────────────────────────────────────────────────────────────────
-- 4. Auto-verificación — una migración que no comprueba su resultado
--    puede correr sin fallar y no haber hecho nada.
-- ──────────────────────────────────────────────────────────────────
DO $$
DECLARE n_parts int;
BEGIN
  IF to_regclass('public.access_events') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta public.access_events';
  END IF;
  IF to_regclass('public.usage_daily') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta public.usage_daily';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_partitioned_table pt
                  WHERE pt.partrelid = 'public.access_events'::regclass) THEN
    RAISE EXCEPTION 'auto-verificación: access_events NO está particionada';
  END IF;
  SELECT count(*) INTO n_parts FROM pg_inherits WHERE inhparent = 'public.access_events'::regclass;
  IF n_parts < 4 THEN   -- 3 meses + default
    RAISE EXCEPTION 'auto-verificación: sólo % particiones, se esperaban >= 4', n_parts;
  END IF;
  IF to_regclass('public.access_events_default') IS NULL THEN
    RAISE EXCEPTION 'auto-verificación: falta la partición DEFAULT (la red de R1)';
  END IF;
  RAISE NOTICE 'C2·0 · access_events (% particiones) + usage_daily creadas y verificadas', n_parts;
END;
$$;

NOTIFY pgrst, 'reload schema';
