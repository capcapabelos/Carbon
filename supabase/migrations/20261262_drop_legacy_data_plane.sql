-- ═══════════════════════════════════════════════════════════════════
-- 20261262 · D·5 — EL DDL. Se suelta el plano de datos de Postgres.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·5.
--
-- Esta es la migración a la que apuntaba toda la spec. Lo que la autoriza no es el
-- plan: es el censo (`scripts/dataspaces/d5-preflight-census.ts`), que el 2026-07-31
-- dio VÍA LIBRE tras medir las dos mitades —el DATO y el ESTADO— contra la BD viva:
--
--     ① 6.039 filas · 73 datasets · 15 MB
--     ② 73/73 con espejo `succeeded` · datasets sólo en PG: 0 · filas que se pierden: 0
--     ③ ninguna fila posterior a su último espejo
--     ③bis los 11 punteros de manifiesto, 11/11 CUBIERTOS en Index
--     ⑤ ninguna FK entrante, ninguna vista
--     ⑥ las 7 migraciones previas aplicadas
--     ⑦ NINGUNA función de Postgres toca ya el plano
--
-- 33 migraciones mencionan esta tabla. Ninguna se reescribe: una migración es un
-- registro de lo que pasó, y lo que pasó es que existió.
-- ═══════════════════════════════════════════════════════════════════


-- ═══ 0 · El pre-vuelo, otra vez, DENTRO de la transacción ══════════
--
-- El censo corre desde fuera y puede haberse quedado rancio entre su medición y este
-- `DROP`. Estas comprobaciones se ejecutan en la MISMA transacción que el borrado: si
-- algo cambió, esto lanza y la tabla sigue en pie. Es barato y es irreversible lo que
-- viene detrás.
DO $$
DECLARE
  v_fns        text;
  v_fks        text;
  v_views      text;
  v_sin_cubrir integer;
BEGIN
  -- (a) ¿alguna función volvió a tocar el plano? (descontando comentarios)
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_fns
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prokind = 'f'
     AND regexp_replace(p.prosrc, '--[^\n]*', '', 'g') ~* '\mdataset_rows\M';
  IF v_fns IS NOT NULL THEN
    RAISE EXCEPTION 'PRE-VUELO: siguen tocando el plano: %', v_fns;
  END IF;

  -- (b) ¿alguna FK entrante?
  SELECT string_agg(con.conrelid::regclass::text || '.' || con.conname, ', ') INTO v_fks
    FROM pg_constraint con WHERE con.confrelid = 'public.dataset_rows'::regclass;
  IF v_fks IS NOT NULL THEN
    RAISE EXCEPTION 'PRE-VUELO: FK entrantes sin resolver: %', v_fks;
  END IF;

  -- (c) ¿alguna vista lo lee?
  SELECT string_agg(DISTINCT c.relname, ', ') INTO v_views
    FROM pg_depend d
    JOIN pg_rewrite rw ON rw.oid = d.objid
    JOIN pg_class c ON c.oid = rw.ev_class
   WHERE d.refobjid = 'public.dataset_rows'::regclass
     AND c.relkind IN ('v', 'm') AND c.relname <> 'dataset_rows';
  IF v_views IS NOT NULL THEN
    RAISE EXCEPTION 'PRE-VUELO: vistas que leen el plano: %', v_views;
  END IF;

  -- (d) el manifiesto: cada puntero del plano, CUBIERTO en Index por su identidad real
  SELECT count(*) INTO v_sin_cubrir
    FROM (
      SELECT r.dataset_id,
             COALESCE(r.data->>'media_item_rid', r.data->>'filename', r.row_index::text) AS item_key
        FROM public.dataset_rows r JOIN public.datasets d ON d.id = r.dataset_id
       WHERE d.content_type = 'file'
    ) p
   WHERE NOT EXISTS (
     SELECT 1 FROM public.dataset_file_manifest m
      WHERE m.dataset_id = p.dataset_id AND m.item_key = p.item_key
   );
  IF v_sin_cubrir > 0 THEN
    RAISE EXCEPTION 'PRE-VUELO: % puntero(s) de manifiesto sin cubrir en Index', v_sin_cubrir;
  END IF;

  RAISE NOTICE 'PRE-VUELO OK — se suelta el plano de datos.';
END;
$$;


-- ═══ 1 · El plano ══════════════════════════════════════════════════
--
-- Con él caen su policy RLS (`dataset_rows_workspace`) y sus índices. NO se usa
-- `CASCADE`: si algo dependiera todavía, queremos que ESTO FALLE en vez de arrastrarlo
-- en silencio. Que no haga falta CASCADE es, precisamente, el resultado de D·1..D·5.
DROP TABLE public.dataset_rows;


-- ═══ 2 · La satélite que SÍ era andamiaje ══════════════════════════
--
-- `dataset_row_staging` era el área de aterrizaje del protocolo transaccional de la
-- SDK v1 (append → commit). Ese protocolo está CERRADO (410, D·3), y su último lector
-- —el muestreo de pre-commit— se ha retirado con el cuerpo de la ruta: cerraba al
-- FINAL, después de leer esta tabla, así que soltarla habría convertido un 410 honesto
-- en un 500 opaco.
DROP TABLE IF EXISTS public.dataset_row_staging;


-- ═══ 3 · ⚠️ Las DOS que la spec clasificó mal, y NO se sueltan ═════
--
-- §3 listaba tres satélite «que se demuelen con el plano porque son su andamiaje».
-- Medido antes de soltarlas, **dos no lo son** — y es la tercera vez que pasa en esta
-- spec (ya ocurrió con `iceberg_sync_log`, que había cambiado de significado, y con
-- `iceberg_freshness()`, que conservaba un uso legítimo). Estar VACÍA no es estar SIN
-- USAR, y el censo sólo contaba filas:
--
--   · `sdk_file_staging`  → VIVA. Es el staging del flujo de subida de ficheros de la
--     SDK: la ruta `…/files/batches/[batchId]/upload` escribe en ella y
--     `sdk_commit_file_batch` la lee y la vacía. No es plano de datos — es exactamente
--     lo mismo que el manifiesto, control-plane, o sea 🏛️ INDEX.
--
--   · `lakehouse_sync_partitions` → VIVA. La usa `lib/workers/polling/base-polling-worker`
--     vía `sync-partition-manifest.ts`. Nació para el fan-out del espejo, pero el espejo
--     se borró y ella siguió sirviendo al polling.
--
-- Las dos SE QUEDAN. Retirarlas, si procede, es trabajo de otra línea con su propio
-- censo — no un daño colateral de éste.
COMMENT ON TABLE public.sdk_file_staging IS
  'Staging del flujo de subida de ficheros de la SDK: aterrizan aquí hasta que el batch '
  'commitea. Es INDEX (control-plane), NO plano de datos — por eso sobrevivió a D·5.';

COMMENT ON TABLE public.lakehouse_sync_partitions IS
  'Manifiesto de particiones del polling (una fila por partición). Nació para el fan-out '
  'del espejo PG→Iceberg; el espejo se borró en D·1c y esta tabla siguió sirviendo al '
  'polling worker. Sobrevive a D·5 por eso.';


-- ═══ 4 · El acta ═══════════════════════════════════════════════════
DO $$
BEGIN
  IF to_regclass('public.dataset_rows') IS NOT NULL THEN
    RAISE EXCEPTION 'dataset_rows SIGUE EXISTIENDO tras el DROP';
  END IF;
  RAISE NOTICE '═══ El plano de datos de Postgres ya no existe. ═══';
  RAISE NOTICE 'Postgres queda como INDEX: gobernanza. El dato vive en Iceberg + Parquet.';
END;
$$;
