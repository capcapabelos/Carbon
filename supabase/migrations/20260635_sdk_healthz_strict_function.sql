-- ═══════════════════════════════════════════════════════════════════
-- 20260635_sdk_healthz_strict_function.sql
--
-- Crea la función `sdk_healthz_strict()` que el endpoint
-- /api/sdk/v1/healthz/strict invoca para validar invariantes de
-- despliegue antes de que un kernel haga cualquier operación SDK.
--
-- Frente A del plan de hardening — pre-flight self-check. Captura
-- la clase de bugs "validation_mode column missing" / "FK legacy
-- aún apunta a la tabla incorrecta" / "bucket dataset-files no
-- existe" que vimos durante la sesión de debugging.
--
-- La función devuelve una fila por componente verificado; cada fila
-- es {component, ok, detail}. La SDK Python interpreta `ok=false`
-- como deployment-incomplete y aborta con NodeDeploymentError
-- listando los componentes que fallan, en vez de dejar que el
-- usuario se ahogue en 500s opacos.
--
-- Componentes verificados:
--   1. Columnas: sdk_dataset_transactions.validation_mode,
--      datasets.{current_transaction_id, last_committed_at,
--      content_type}.
--   2. RPCs SDK: sdk_commit/append/abort_dataset_transaction.
--   3. Storage buckets: dataset-files.
--   4. FK ausentes: dataset_rows.transaction_id NO debe apuntar al
--      legacy dataset_transactions (lo dropeamos en 20260633).
--
-- LANGUAGE sql (no plpgsql) para evitar el bug-class de OUT-param
-- shadowing que precisamente esta función está blindando contra.
-- SECURITY DEFINER para leer information_schema y pg_catalog
-- independientemente de los privilegios del caller.
--
-- Idempotente vía CREATE OR REPLACE. Rollback:
--   DROP FUNCTION IF EXISTS public.sdk_healthz_strict();
-- ═══════════════════════════════════════════════════════════════════


CREATE OR REPLACE FUNCTION public.sdk_healthz_strict()
RETURNS TABLE (
  component text,
  ok        boolean,
  detail    text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_catalog
AS $$
WITH checks AS (
  -- ── 1. Required columns ────────────────────────────────────────
  SELECT 'column:sdk_dataset_transactions.validation_mode'::text AS component,
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='sdk_dataset_transactions'
         AND column_name='validation_mode'
    ) AS ok
  UNION ALL
  SELECT 'column:datasets.current_transaction_id',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='current_transaction_id'
    )
  UNION ALL
  SELECT 'column:datasets.last_committed_at',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='last_committed_at'
    )
  UNION ALL
  SELECT 'column:datasets.content_type',
    EXISTS(
      SELECT 1 FROM information_schema.columns
       WHERE table_schema='public' AND table_name='datasets'
         AND column_name='content_type'
    )
  UNION ALL
  -- ── 2. Required RPCs ───────────────────────────────────────────
  SELECT 'rpc:sdk_commit_dataset_transaction',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_commit_dataset_transaction'
    )
  UNION ALL
  SELECT 'rpc:sdk_append_dataset_rows',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_append_dataset_rows'
    )
  UNION ALL
  SELECT 'rpc:sdk_abort_dataset_transaction',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='sdk_abort_dataset_transaction'
    )
  UNION ALL
  SELECT 'rpc:record_dataset_schema_version',
    EXISTS(
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname='public' AND p.proname='record_dataset_schema_version'
    )
  UNION ALL
  -- ── 3. Storage buckets ─────────────────────────────────────────
  SELECT 'bucket:dataset-files',
    EXISTS(SELECT 1 FROM storage.buckets b WHERE b.id='dataset-files')
  UNION ALL
  -- ── 4. Legacy FK absence ───────────────────────────────────────
  -- The legacy FK on dataset_rows.transaction_id → dataset_transactions
  -- breaks SDK commits because SDK txn IDs live in sdk_dataset_transactions.
  -- We dropped it in 20260633; re-introduction here would silently
  -- break write_table again.
  SELECT 'fk-absent:dataset_rows_transaction_id_fkey',
    NOT EXISTS(
      SELECT 1 FROM pg_constraint c
       WHERE c.conrelid = 'public.dataset_rows'::regclass
         AND c.conname  = 'dataset_rows_transaction_id_fkey'
    )
)
SELECT
  c.component,
  c.ok,
  CASE WHEN c.ok THEN 'present' ELSE 'missing or misconfigured' END AS detail
FROM checks c
ORDER BY c.component;
$$;

GRANT EXECUTE ON FUNCTION public.sdk_healthz_strict() TO authenticated, service_role;


NOTIFY pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- + 1 SQL function: sdk_healthz_strict() returning a per-component
--   health table (column, ok, detail). LANGUAGE sql + SECURITY
--   DEFINER + STABLE; reads information_schema + pg_catalog +
--   storage.buckets in one round trip.
-- + GRANT EXECUTE to authenticated + service_role; the SDK route
--   calls this via supabaseAdmin (service_role) but parity with the
--   rest of the SDK RPCs keeps the surface uniform.
-- ═══════════════════════════════════════════════════════════════════
