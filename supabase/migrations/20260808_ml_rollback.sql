-- ═══════════════════════════════════════════════════════════════════
-- 20260808_ml_rollback.sql
--
-- Limpieza completa del subsistema ML (migraciones 20260800..20260807).
--
-- Propósito: dejar la base en el estado anterior a esas 8 migraciones
-- para volver a aplicarlas a mano y limpio desde el SQL editor de
-- Supabase.
--
-- NO toca supabase_migrations.schema_migrations — el operador ejecuta
-- las 8 .sql manualmente, no via `supabase db push`.
--
-- Lo que NO se elimina (compartido / pre-existente):
--   · función public.set_updated_at()
--   · tablas workspaces, workspace_branches, notebooks, datasets,
--     sdk_dataset_transactions
--   · cualquier otra migración del repo
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ─── 20260807_ml_reapers ────────────────────────────────────────────
-- Cron schedules (envuelto: pg_cron puede no existir en local).
DO $$
BEGIN
  PERFORM cron.unschedule('ml_reap_unpublished_runs');
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'unschedule ml_reap_unpublished_runs skipped: % (%)', SQLERRM, SQLSTATE;
END $$;

DO $$
BEGIN
  PERFORM cron.unschedule('ml_kill_stale_running_runs');
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'unschedule ml_kill_stale_running_runs skipped: % (%)', SQLERRM, SQLSTATE;
END $$;

DROP FUNCTION IF EXISTS public.ml_reap_unpublished_runs();
DROP FUNCTION IF EXISTS public.ml_kill_stale_running_runs();

-- ─── 20260806_ml_healthz ────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.healthz_ml_invariants();

-- ─── 20260805_ml_rpcs ───────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.ml_record_evaluation(uuid, text, double precision, uuid, uuid, jsonb, text);
DROP FUNCTION IF EXISTS public.ml_link_training_data(uuid, uuid, text, uuid, uuid, jsonb, text);
DROP FUNCTION IF EXISTS public.ml_archive_version(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.ml_promote_alias(uuid, uuid, text, uuid, text);
DROP FUNCTION IF EXISTS public.ml_register_version(uuid, text, text, text, bigint, text, jsonb, jsonb, text, jsonb, text, uuid, text);
DROP FUNCTION IF EXISTS public.ml_record_run_metric(uuid, text, double precision, integer, text);
DROP FUNCTION IF EXISTS public.ml_set_run_params(uuid, jsonb, text);
DROP FUNCTION IF EXISTS public.ml_finalize_run(uuid, text, text);
DROP FUNCTION IF EXISTS public.ml_start_run(uuid, uuid, uuid, uuid, text, text, jsonb, jsonb, text);

-- ─── 20260804_ml_evaluations ────────────────────────────────────────
DROP TABLE IF EXISTS public.ml_evaluations CASCADE;

-- ─── 20260803_ml_lineage ────────────────────────────────────────────
DROP TABLE IF EXISTS public.ml_model_training_data CASCADE;

-- ─── 20260802_ml_runs ───────────────────────────────────────────────
-- CASCADE limpia índices, policies y trigger ml_experiments_set_updated_at.
DROP TABLE IF EXISTS public.ml_run_tags     CASCADE;
DROP TABLE IF EXISTS public.ml_run_metrics  CASCADE;
DROP TABLE IF EXISTS public.ml_run_params   CASCADE;
DROP TABLE IF EXISTS public.ml_runs         CASCADE;
DROP TABLE IF EXISTS public.ml_experiments  CASCADE;

-- ─── 20260801_ml_artifact_storage ───────────────────────────────────
-- La policy es DDL y se puede borrar normal.
DROP POLICY IF EXISTS ml_artifacts_select ON storage.objects;

-- Bucket `ml-artifacts`: Supabase protege storage.objects/buckets con
-- un trigger (storage.protect_delete) que prohíbe DELETE directo desde
-- SQL — hay que usar el Storage API o el Dashboard. NO se borra aquí.
-- Es seguro dejarlo: 20260801 usa INSERT ... ON CONFLICT DO NOTHING al
-- re-aplicarse. Si quieres limpieza total, borra manualmente desde
-- Dashboard → Storage → ml-artifacts → Delete bucket antes de re-correr
-- las 8 migraciones.

-- ─── 20260800_ml_models ─────────────────────────────────────────────
-- CASCADE limpia índices, policies y trigger ml_models_set_updated_at.
DROP TABLE IF EXISTS public.ml_model_aliases  CASCADE;
DROP TABLE IF EXISTS public.ml_model_versions CASCADE;
DROP TABLE IF EXISTS public.ml_models         CASCADE;

COMMIT;

NOTIFY pgrst, 'reload schema';
