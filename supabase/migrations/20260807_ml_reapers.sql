-- ═══════════════════════════════════════════════════════════════════
-- 20260807_ml_reapers.sql
--
-- Phase ML.7 — Background sweepers for the ML registry
--
-- Two periodic jobs scheduled via pg_cron:
--
--   1. ml_reap_unpublished_runs — DELETEs ml_runs (and cascades
--      params/metrics/tags) for runs that:
--        · ended in a terminal status (finished/failed/killed)
--        · were never published (published_version_id IS NULL)
--        · ended more than 30 days ago
--
--      Rationale: data scientists make many exploratory runs;
--      keeping them all forever bloats the table without useful
--      signal. Published runs are kept indefinitely — they are
--      part of the model's lineage. The 30-day window matches
--      the branches reaper for consistency.
--
--   2. ml_kill_stale_running_runs — UPDATEs ml_runs.status to
--      'killed' for runs where:
--        · status='running'
--        · started_at older than 48 hours
--
--      Rationale: a kernel that died mid-fit leaves a 'running'
--      row forever. The healthz invariant (20260806) flags any
--      run > 24h, but it doesn't auto-resolve. This reaper closes
--      the loop: at 48h we declare the run dead. The 24h gap
--      gives ops a chance to investigate before the auto-kill.
--
-- pg_cron is available on Supabase by default. If the cron
-- schema is missing (rare local-dev setup), the schedule calls
-- below NOTICE-skip rather than aborting deployment.
--
-- Idempotent: the cron schedules are upserted via cron.schedule
-- with the same job_name, replacing the previous entry.
--
-- Rollback:
--   SELECT cron.unschedule('ml_reap_unpublished_runs');
--   SELECT cron.unschedule('ml_kill_stale_running_runs');
--   DROP FUNCTION IF EXISTS public.ml_reap_unpublished_runs();
--   DROP FUNCTION IF EXISTS public.ml_kill_stale_running_runs();
--
-- Prerequisites:
--   - 20260802_ml_runs.sql
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- 1. ml_reap_unpublished_runs — delete stale exploratory runs
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ml_reap_unpublished_runs()
RETURNS integer                 -- number of runs deleted
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  WITH d AS (
    DELETE FROM public.ml_runs
     WHERE status IN ('finished', 'failed', 'killed')
       AND published_version_id IS NULL
       AND ended_at < now() - interval '30 days'
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_deleted FROM d;

  RETURN v_deleted;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 2. ml_kill_stale_running_runs — auto-finalize zombie runs
-- ──────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.ml_kill_stale_running_runs()
RETURNS integer                 -- number of runs killed
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_killed integer;
BEGIN
  WITH k AS (
    UPDATE public.ml_runs
       SET status   = 'killed',
           ended_at = now()
     WHERE status = 'running'
       AND started_at < now() - interval '48 hours'
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_killed FROM k;

  RETURN v_killed;
END;
$$;


-- ──────────────────────────────────────────────────────────────────
-- 3. Schedules — pg_cron (best-effort)
-- ──────────────────────────────────────────────────────────────────
-- Wrapped in EXCEPTION handlers because the cron schema may not
-- exist on local dev installs — we don't want the migration to fail
-- there. On Supabase hosted, pg_cron is enabled by default.
DO $$
BEGIN
  -- Reaper: daily at 03:00 UTC (low-traffic window)
  PERFORM cron.schedule(
    'ml_reap_unpublished_runs',
    '0 3 * * *',
    $cron$ SELECT public.ml_reap_unpublished_runs(); $cron$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'ml_reap_unpublished_runs schedule skipped: % (%)', SQLERRM, SQLSTATE;
END
$$;

DO $$
BEGIN
  -- Zombie killer: every 6 hours
  PERFORM cron.schedule(
    'ml_kill_stale_running_runs',
    '0 */6 * * *',
    $cron$ SELECT public.ml_kill_stale_running_runs(); $cron$
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'ml_kill_stale_running_runs schedule skipped: % (%)', SQLERRM, SQLSTATE;
END
$$;


-- ──────────────────────────────────────────────────────────────────
-- 4. Grants — service_role only; reapers are privileged ops
-- ──────────────────────────────────────────────────────────────────
GRANT EXECUTE ON FUNCTION public.ml_reap_unpublished_runs()         TO service_role;
GRANT EXECUTE ON FUNCTION public.ml_kill_stale_running_runs()       TO service_role;


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 2 functions: ml_reap_unpublished_runs, ml_kill_stale_running_runs
-- 2 cron schedules: daily reap, 6-hourly zombie killer
-- TTLs: 30 days (unpublished runs), 48 hours (zombie running runs)
-- pg_cron unavailability handled gracefully (NOTICE, no abort)
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
