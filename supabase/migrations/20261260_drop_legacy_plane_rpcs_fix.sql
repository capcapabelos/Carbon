-- ═══════════════════════════════════════════════════════════════════
-- 20261260 · D·3 (corrección) — las 3 RPC que `20261256` NO llegó a soltar.
--
-- Contexto: docs/architecture/legacy-plane-removal.md §D·3.
--
-- `20261256` declaró `DROP FUNCTION IF EXISTS` con firmas que NO existían:
--
--     intentó soltar                                   firma REAL viva
--     ─────────────────────────────────────────────    ─────────────────────────────────────
--     sdk_commit_branch_transaction(uuid, uuid)        (uuid, jsonb, boolean, text, text)
--     sdk_commit_dataset_transaction_v2(uuid,uuid,     (uuid, uuid, jsonb, boolean, text,
--                                       jsonb)          text)
--     sdk_open_branch_transaction(uuid,uuid,uuid,      (text, uuid, uuid, text, uuid, text)
--                                 text)
--
-- `IF EXISTS` con una firma que no casa **no falla: no hace nada**. La migración
-- reportó éxito y tres RPC que ESCRIBEN el plano siguieron vivas. Es el mismo modo
-- de fallo que esta spec persigue —el no-op silencioso— sólo que dentro del DDL.
--
-- Lo detectó el censo de pre-vuelo (`scripts/dataspaces/d5-preflight-census.ts` ⑦),
-- que mira la BD y no el fichero: la migración decía «aplicada» y el sistema decía
-- otra cosa.
--
-- Por eso aquí NO se vuelven a escribir firmas. Se sueltan por `oid`, recorriendo
-- `pg_proc` por NOMBRE: así el borrado es correcto sea cual sea la aridad, y una
-- sobrecarga futura no se queda atrás en silencio.
-- ═══════════════════════════════════════════════════════════════════

DO $$
DECLARE
  v_fn   RECORD;
  v_n    integer := 0;
BEGIN
  FOR v_fn IN
    SELECT p.oid,
           p.proname,
           pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
         -- La superficie TRANSACCIONAL de la SDK v1 sobre el plano de datos.
         -- En Node ya responde 410 (D·3); esto retira su mitad en Postgres.
         'sdk_append_dataset_rows',
         'sdk_commit_dataset_transaction',
         'sdk_commit_dataset_transaction_v2',
         'sdk_abort_dataset_transaction',
         -- El overlay Lazy-COW de filas por branch. NB: las branches y los PRs
         -- NO son una feature del plano de datos — versionan celdas de notebook
         -- y se QUEDAN (ver §D·3). Lo que se retira es sólo el overlay de FILAS.
         'sdk_open_branch_transaction',
         'sdk_commit_branch_transaction',
         'reap_archived_branch_overlays'
       )
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.%I(%s)', v_fn.proname, v_fn.args);
    RAISE NOTICE 'soltada: %(%)', v_fn.proname, v_fn.args;
    v_n := v_n + 1;
  END LOOP;

  RAISE NOTICE 'D·3 · funciones soltadas en esta pasada: %', v_n;
END;
$$;

-- Verificación DENTRO de la propia migración: si algo sobrevive, esto FALLA en voz
-- alta en vez de reportar un éxito que no es. Es la lección de `20261256`.
DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', ', ')
    INTO v_left
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'sdk_append_dataset_rows', 'sdk_commit_dataset_transaction',
       'sdk_commit_dataset_transaction_v2', 'sdk_abort_dataset_transaction',
       'sdk_open_branch_transaction', 'sdk_commit_branch_transaction',
       'reap_archived_branch_overlays'
     );

  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'D·3 INCOMPLETO — siguen vivas: %', v_left;
  END IF;
END;
$$;
