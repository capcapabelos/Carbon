-- ═══════════════════════════════════════════════════════════════════
-- 20261261 · D·5 — las 4 funciones que quedaban tocando el plano, y la FK.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·5.
--
-- Son las que el inventario de D·3 NO catalogó, porque una función PL/pgSQL no
-- aparece en ningún fichero del repo: `check:dataset-rows-seam` puede estar a CERO
-- y el plano seguir teniendo escritores. Las encontró el censo de pre-vuelo, que
-- mira la BD.
--
-- Un veredicto por función, con la regla de §2 (🗑️ BORRAR · 🏛️ MUDAR A INDEX ·
-- ⛔ CERRAR). Ninguna se queda a medias y ninguna se degrada en silencio.
-- ═══════════════════════════════════════════════════════════════════


-- ═══ 1 · 🏛️ `sdk_commit_file_batch` — MUDAR A INDEX ════════════════
--
-- Escribía el manifiesto de ficheros de la SDK EN `dataset_rows`. D·2 ya dictaminó
-- que un manifiesto no es dato tabular sino punteros a bytes en Storage —control-plane,
-- o sea Index— y creó `dataset_file_manifest` (20261258); lo que faltó fue traerse
-- esta RPC, que siguió escribiendo el plano desde una ruta VIVA de la SDK.
--
-- La mudanza SIMPLIFICA, y merece decirse por qué: el original hacía un baile de
-- `row_index` —reusar el de las filas ya presentes, y para las nuevas `max+rn`—
-- únicamente porque en `dataset_rows` la fila se direccionaba por su índice. El
-- manifiesto nunca necesitó eso: **siempre se direccionó por la identidad REAL del
-- fichero**, y la tabla nueva lo declara (`UNIQUE (dataset_id, item_key)`). El
-- `ON CONFLICT` cae sobre la clave que de verdad identifica, no sobre una posición.
CREATE OR REPLACE FUNCTION public.sdk_commit_file_batch(
  p_batch_id uuid, p_workspace_id uuid, p_actor text DEFAULT NULL::text
)
RETURNS TABLE(ok boolean, reason text, dataset_id uuid, total_files integer,
              total_bytes bigint, converted boolean, schema_version_id uuid,
              schema_version_is_new boolean, committed_at timestamp with time zone)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_dataset_id        uuid;
  v_intent_convert    boolean;
  v_content_type      text;
  v_row_count         integer;
  v_committed_at      timestamptz;
  v_total_files       integer;
  v_total_bytes       bigint;
  v_converted         boolean := false;
  v_version_id        uuid;
  v_version_is_new    boolean := false;
BEGIN
  SELECT dataset_id, intent_convert_pristine
    INTO v_dataset_id, v_intent_convert
    FROM public.sdk_file_batches
   WHERE id = p_batch_id
     AND workspace_id = p_workspace_id
     AND status = 'open'
     FOR UPDATE;

  IF v_dataset_id IS NULL THEN
    RAISE EXCEPTION USING
      MESSAGE = format('TRANSACTION_CLOSED: %s', p_batch_id::text),
      ERRCODE = 'P0001';
  END IF;

  SELECT content_type, row_count
    INTO v_content_type, v_row_count
    FROM public.datasets
   WHERE id = v_dataset_id
     FOR UPDATE;

  v_committed_at := now();

  -- ── Manifest UPSERT, ahora contra Index ──────────────────────
  -- Idempotente por (dataset_id, item_key=filename). `position` sólo ordena la
  -- galería: se conserva la del fichero si ya estaba, y las nuevas se numeran a
  -- partir del máximo. Ya no evita colisiones — de eso se ocupa la clave.
  WITH ranked AS (
    SELECT filename, storage_path, size_bytes, mime_type, uploaded_at,
           row_number() OVER (ORDER BY uploaded_at, filename) AS rn
      FROM public.sdk_file_staging
     WHERE batch_id = p_batch_id
  ),
  max_pos AS (
    SELECT COALESCE(max(position), -1) AS max_existing
      FROM public.dataset_file_manifest
     WHERE dataset_id = v_dataset_id
  )
  INSERT INTO public.dataset_file_manifest
    (dataset_id, workspace_id, position, item_key, storage_path, size_bytes, mime_type, payload, created_at)
  SELECT
    v_dataset_id,
    p_workspace_id,
    COALESCE(existing.position, max_pos.max_existing + r.rn),
    r.filename,
    r.storage_path,
    r.size_bytes,
    r.mime_type,
    -- `payload` conserva la forma EXACTA que la SDK espera. Es lo que permite que
    -- la mudanza sea invisible: ningún consumidor cambia de vocabulario.
    jsonb_build_object(
      'filename',     r.filename,
      'size_bytes',   r.size_bytes,
      'mime_type',    r.mime_type,
      'storage_path', r.storage_path,
      'uploaded_at',  to_char(r.uploaded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    ),
    v_committed_at
  FROM ranked r
  CROSS JOIN max_pos
  LEFT JOIN public.dataset_file_manifest existing
    ON existing.dataset_id = v_dataset_id
   AND existing.item_key   = r.filename
  ON CONFLICT (dataset_id, item_key) DO UPDATE
    SET storage_path = EXCLUDED.storage_path,
        size_bytes   = EXCLUDED.size_bytes,
        mime_type    = EXCLUDED.mime_type,
        payload      = EXCLUDED.payload,
        created_at   = EXCLUDED.created_at;

  SELECT count(*)::integer, COALESCE(sum(size_bytes), 0)
    INTO v_total_files, v_total_bytes
    FROM public.dataset_file_manifest
   WHERE dataset_id = v_dataset_id;

  UPDATE public.datasets
     SET row_count         = v_total_files,
         last_committed_at = v_committed_at,
         updated_at        = v_committed_at
   WHERE id = v_dataset_id;

  UPDATE public.sdk_file_batches
     SET status = 'committed', committed_at = v_committed_at
   WHERE id = p_batch_id;

  DELETE FROM public.sdk_file_staging WHERE batch_id = p_batch_id;

  RETURN QUERY SELECT
    true, NULL::text, v_dataset_id,
    v_total_files, v_total_bytes, v_converted,
    v_version_id, v_version_is_new, v_committed_at;
END;
$function$;


-- ═══ 2 · 🏛️ El BACKFILL — los punteros que sólo vivían en el plano ═
--
-- `20261258` creó la tabla VACÍA y no arrastró lo que ya había. Estos punteros SÍ
-- están espejados en Iceberg, así que el censo de «¿hay espejo?» los daba por
-- salvados — **y no lo estaban**: un manifiesto en Parquet no es un manifiesto en
-- Index. Es la última lectura del plano que hace esta línea de trabajo.
INSERT INTO public.dataset_file_manifest
  (dataset_id, workspace_id, position, item_key, storage_path, size_bytes, mime_type, payload, created_at)
SELECT
  r.dataset_id,
  d.workspace_id,
  r.row_index,
  -- Los DOS vocabularios: un media set se identifica por `media_item_rid`, un
  -- fichero de la SDK por `filename`. Se toma el que traiga, y si no trae ninguno
  -- la posición sirve de clave (no hay identidad mejor que inventar).
  COALESCE(r.data->>'media_item_rid', r.data->>'filename', r.row_index::text),
  COALESCE(r.data->>'storage_path', r.data->>'path'),
  NULLIF(r.data->>'size_bytes', '')::bigint,
  r.data->>'mime_type',
  r.data,
  r.created_at
FROM public.dataset_rows r
JOIN public.datasets d ON d.id = r.dataset_id
WHERE d.content_type = 'file'
ON CONFLICT (dataset_id, item_key) DO NOTHING;

DO $$
DECLARE v_plano integer; v_index integer;
BEGIN
  SELECT count(*) INTO v_plano
    FROM public.dataset_rows r JOIN public.datasets d ON d.id = r.dataset_id
   WHERE d.content_type = 'file';
  SELECT count(*) INTO v_index FROM public.dataset_file_manifest;
  RAISE NOTICE 'manifiesto · punteros en el plano: % · ahora en Index: %', v_plano, v_index;
  IF v_plano > 0 AND v_index = 0 THEN
    RAISE EXCEPTION 'BACKFILL VACIO — habia % punteros y no aterrizo ninguno', v_plano;
  END IF;
END;
$$;


-- ═══ 3 · 🗑️ `reap_orphan_checkpoint_datasets` — borrar la rama PG ══
--
-- Barría los datasets de checkpoint viejos, liberando primero sus filas. Sin plano
-- no hay filas que liberar: el borrado del DATASET (que es Index) se queda, y el
-- contador de filas liberadas pasa a ser 0 honesto.
--
-- ⚠️ Igual que en `delete-dataset` (D·1): esto deja la tabla Iceberg HUÉRFANA en el
-- catálogo. El `DROP TABLE` de Iceberg es de la otra spec.
CREATE OR REPLACE FUNCTION public.reap_orphan_checkpoint_datasets(
  p_threshold interval DEFAULT '24:00:00'::interval,
  p_batch_size integer DEFAULT 100
)
-- NB: la columna se llama `reaped_datasets`, no `reaped`. Renombrar una columna del
-- `RETURNS TABLE` cuenta como cambio de TIPO DE RETORNO y `CREATE OR REPLACE` lo
-- rechaza — hay que respetar la firma viva al pie de la letra.
RETURNS TABLE(reaped_datasets integer, rows_freed integer)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_targets uuid[];
  v_reaped  integer;
BEGIN
  SELECT array_agg(id)
    INTO v_targets
    FROM (
      SELECT id
        FROM public.datasets
       WHERE kind = 'checkpoint'
         AND created_at < now() - p_threshold
       ORDER BY created_at
       LIMIT GREATEST(p_batch_size, 1)
    ) AS t;

  IF v_targets IS NULL OR array_length(v_targets, 1) IS NULL THEN
    RETURN QUERY SELECT 0, 0;
    RETURN;
  END IF;

  -- D·5 · aquí se liberaban primero las filas del plano («el grueso del
  -- almacenamiento»). Ya no hay plano: `rows_freed` es 0 y la firma se conserva
  -- para no tocar a los llamantes.
  WITH gone AS (
    DELETE FROM public.datasets
     WHERE id = ANY(v_targets)
       AND kind = 'checkpoint'  -- belt-and-suspenders against a re-tier race
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_reaped FROM gone;

  RETURN QUERY SELECT COALESCE(v_reaped, 0), 0;
END;
$function$;


-- ═══ 4 · 🗑️ `fn_sync_objects_after_ingest` — BORRAR (código muerto) ═
--
-- Re-vinculaba objetos de ontología a las filas recién ingeridas y creaba los que
-- faltaban, leyendo `dataset_rows` cuatro veces. No se cierra fail-loud porque
-- **no la llama NADIE**: ni Node, ni Python, ni otra función, ni un trigger. Cerrar
-- es para una capacidad viva; ésta es un resto.
--
-- Si el re-vinculado hiciera falta otra vez, su sitio NO es una función PL/pgSQL:
-- las filas están en Iceberg y Postgres no las lee. Tendría que consumir la puerta,
-- como el hydrator de kuzu-service (§7).
DROP FUNCTION IF EXISTS public.fn_sync_objects_after_ingest(uuid);
DROP FUNCTION IF EXISTS public.fn_sync_objects_after_ingest(uuid, uuid);
DO $$
DECLARE v_fn RECORD;
BEGIN
  FOR v_fn IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'fn_sync_objects_after_ingest'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I(%s)', v_fn.proname, v_fn.args);
  END LOOP;
END;
$$;


-- ═══ 5 · ⛔ La FK de la ontología ═══════════════════════════════════
--
-- `objects.dataset_row_id` apuntaba a una fila del plano. La COLUMNA se queda: es
-- PROCEDENCIA («este objeto nació de aquella fila»), y la procedencia es Index.
-- Lo que cae es la restricción, que ata Index al plano que se demuele.
--
-- Se hace aquí y no con un `DROP … CASCADE` a propósito: `CASCADE` lo habría
-- borrado en silencio, y una FK que desaparece sin que nadie lo decida es
-- exactamente lo que esta spec persigue.
ALTER TABLE public.objects
  DROP CONSTRAINT IF EXISTS objects_dataset_row_id_fkey;

COMMENT ON COLUMN public.objects.dataset_row_id IS
  'PROCEDENCIA: la fila de la que nació este objeto. Su FK a dataset_rows se soltó '
  'al demoler el plano de datos de Postgres (D·5); el valor se conserva como '
  'referencia histórica y NO se resuelve contra ninguna tabla. Las propiedades del '
  'objeto viven en base_properties desde 20261228.';


-- ═══ 6 · `sdk_healthz_strict` — retirar los asserts rancios ════════
--
-- Comprobaba la EXISTENCIA de siete cosas que esta spec ha borrado a propósito, así
-- que reportaría el sistema como enfermo por estar sano. Y una octava era peor: el
-- assert `fk-absent` resuelve `'public.dataset_rows'::regclass`, que **lanza** en
-- cuanto la tabla no exista — el healthz se caería entero con el DROP.
--
-- Se reescribe por sustitución de texto sobre la definición viva, no a mano: la
-- función tiene ~190 líneas de invariantes que NO son de esta spec y copiarlas
-- sería arriesgar una regresión por transcripción.
-- Se incrusta la definicion COMPLETA, con los 8 asserts rancios ya fuera (37 -> 29).
-- El primer intento la reescribia por regex desde dentro de Postgres y quito 30 en
-- vez de 8: en una ARE de PG, si el PRIMER cuantificador es greedy (`\s*`) **toda la
-- expresion se vuelve greedy** y el `.*?` deja de ser lazy — no se comporta como PCRE.
-- Lo canto la propia auto-verificacion de la migracion, que aborto antes de aplicar.
-- La sustitucion se hizo fuera, se conto (37 -> 29, cero colaterales) y lo que va aqui
-- es el RESULTADO literal: deterministico y revisable en el diff.

CREATE OR REPLACE FUNCTION public.sdk_healthz_strict()
 RETURNS TABLE(component text, ok boolean, detail text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
WITH checks AS (
  -- ── Phase 0–3 components (preserved) ───────────────────────────
  SELECT 'column:sdk_dataset_transactions.validation_mode'::text AS component,
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='validation_mode') AS ok
  UNION ALL
  SELECT 'column:sdk_dataset_transactions.expected_current_txn_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='expected_current_txn_id')
  UNION ALL
  SELECT 'column:sdk_dataset_transactions.branch_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='branch_id')
  UNION ALL
  SELECT 'column:datasets.current_transaction_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='current_transaction_id')
  UNION ALL
  SELECT 'column:datasets.last_committed_at',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='last_committed_at')
  UNION ALL
  SELECT 'column:datasets.content_type',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='content_type')
  UNION ALL
  SELECT 'column:notebooks.current_branch_id',
    EXISTS(SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='notebooks'
         AND column_name='current_branch_id')
  UNION ALL
  -- ── RPCs (Phase 0–3) ──────────────────────────────────────────
  SELECT 'rpc:record_dataset_schema_version',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='record_dataset_schema_version')
  UNION ALL
  SELECT 'rpc:sdk_reap_orphan_transactions',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_reap_orphan_transactions')
  UNION ALL
  SELECT 'rpc:sdk_stage_file_in_batch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_stage_file_in_batch')
  UNION ALL
  SELECT 'rpc:sdk_commit_file_batch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_file_batch')
  UNION ALL
  SELECT 'rpc:sdk_abort_file_batch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_file_batch')
  UNION ALL
  SELECT 'rpc:sdk_workspace_healthz_check',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_workspace_healthz_check')
  UNION ALL
  SELECT 'rpc:sdk_validate_staged_full',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_validate_staged_full')
  UNION ALL
  -- ── Branches RPCs (Phase A.6) ─────────────────────────────────
  SELECT 'rpc:create_workspace_branch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='create_workspace_branch')
  UNION ALL
  SELECT 'rpc:archive_workspace_branch',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='archive_workspace_branch')
  UNION ALL
  SELECT 'rpc:open_pull_request',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='open_pull_request')
  UNION ALL
  SELECT 'rpc:close_pull_request',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='close_pull_request')
  UNION ALL
  SELECT 'rpc:compute_pr_diff',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='compute_pr_diff')
  UNION ALL
  SELECT 'rpc:merge_pull_request',
    EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
       WHERE n.nspname='public' AND p.proname='merge_pull_request')
  UNION ALL
  -- ── Tables ────────────────────────────────────────────────────
  SELECT 'table:sdk_request_metrics',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_request_metrics')
  UNION ALL
  SELECT 'table:sdk_idempotency_keys',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_idempotency_keys')
  UNION ALL
  SELECT 'table:sdk_file_batches',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_file_batches')
  UNION ALL
  SELECT 'table:sdk_file_staging',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='sdk_file_staging')
  UNION ALL
  SELECT 'table:workspace_branches',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='workspace_branches')
  UNION ALL
  SELECT 'table:pull_requests',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='pull_requests')
  UNION ALL
  SELECT 'table:pull_request_comments',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='pull_request_comments')
  UNION ALL
  SELECT 'table:workspace_pr_counters',
    EXISTS(SELECT 1 FROM information_schema.tables
       WHERE table_schema='public' AND table_name='workspace_pr_counters')
  UNION ALL
  SELECT 'bucket:dataset-files',
    EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='dataset-files')
  UNION ALL
  -- ── Branch substrate invariants ───────────────────────────────
  -- Every workspace MUST have exactly one default branch — the
  -- new-workspace trigger guarantees this for new ones; this check
  -- catches drift for legacy workspaces.
  SELECT 'invariant:every_workspace_has_default_branch',
    NOT EXISTS(
      SELECT 1 FROM public.workspaces w
       WHERE NOT EXISTS (
         SELECT 1 FROM public.workspace_branches wb
          WHERE wb.workspace_id = w.id AND wb.is_default = true
       )
    )
)
SELECT
  c.component,
  c.ok,
  CASE WHEN c.ok THEN 'present' ELSE 'missing or misconfigured' END AS detail
FROM checks c
ORDER BY c.component;
$function$;


-- ═══ Cierre · el censo, dentro de la propia migración ══════════════
DO $$
DECLARE v_left text;
BEGIN
  SELECT string_agg(p.proname, ', ' ORDER BY p.proname) INTO v_left
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.prokind = 'f'
     AND regexp_replace(p.prosrc, '--[^\n]*', '', 'g') ~* '\mdataset_rows\M';

  IF v_left IS NOT NULL THEN
    RAISE WARNING 'D·5 · siguen tocando el plano: %', v_left;
  ELSE
    RAISE NOTICE 'D·5 · NINGUNA funcion de Postgres toca ya el plano de datos.';
  END IF;
END;
$$;
