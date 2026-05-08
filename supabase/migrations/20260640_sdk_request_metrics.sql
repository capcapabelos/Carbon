-- 20260640_sdk_request_metrics.sql
--
-- Phase 0 of the SDK hardening plan: telemetry foundation.
-- An append-only table that captures every /api/sdk/v1/* request:
-- the SDK version that issued it, the trace id, the resolved scope
-- (workspace + dataset when known), the outcome (HTTP status + SDK
-- error code), and wall time. Phase 4 builds the workspace-health
-- dashboard on top of this; phases 1–3 use it to verify their own
-- changes shipped without regressing latency or error rates.
--
-- Design notes:
--
--   · No partitioning yet. A simple table + retention DELETE keeps
--     the operational surface minimal. If volume crosses ~10M rows
--     we revisit and adopt pg_partman.
--
--   · request_id is text (not uuid) because the SDK accepts any
--     opaque identifier the caller wants to propagate; the server
--     mints a UUID fallback when missing. Indexed for trace lookup.
--
--   · workspace_id and dataset_id are nullable: an unauthenticated
--     request never resolves a workspace, and many endpoints don't
--     touch a dataset at all (whoami, healthz). Filtering on these
--     in dashboards uses partial indexes below.
--
--   · error_code mirrors SdkErrorCode from lib/sdk/types.ts. Stored
--     as text instead of an enum so adding a new code (always a
--     MINOR bump) doesn't require a migration.
--
--   · No foreign keys. Telemetry must survive dataset/workspace
--     deletion — that's exactly when we want the audit trail.

CREATE TABLE IF NOT EXISTS public.sdk_request_metrics (
  id            bigserial   PRIMARY KEY,
  recorded_at   timestamptz NOT NULL DEFAULT now(),

  request_id    text,
  sdk_version   text,

  -- Canonical endpoint label, e.g. "POST /datasets/:ref/transactions/:tx/commit".
  -- Set by the route handler via withSdkInstrumentation so dashboards
  -- can group by endpoint without parsing URLs.
  endpoint      text        NOT NULL,
  method        text        NOT NULL,

  status_code   integer     NOT NULL,
  -- Populated when status >= 400 and the response body is an
  -- SdkErrorResponse. Null for 2xx and for raw 5xx without an
  -- SDK error code.
  error_code    text,

  -- Resolved scope. Both nullable: pre-auth requests have neither,
  -- whoami / healthz only have workspace, dataset endpoints have both.
  workspace_id  uuid,
  dataset_id    uuid,

  duration_ms   integer     NOT NULL
);


-- ──────────────────────────────────────────────────────────────────
-- Indexes
-- ──────────────────────────────────────────────────────────────────

-- Workspace-scoped time-series — primary access pattern of the
-- forthcoming workspace-health dashboard.
CREATE INDEX IF NOT EXISTS idx_sdk_metrics_workspace_recorded
  ON public.sdk_request_metrics(workspace_id, recorded_at DESC)
  WHERE workspace_id IS NOT NULL;

-- Endpoint-level latency / error-rate panels.
CREATE INDEX IF NOT EXISTS idx_sdk_metrics_endpoint_recorded
  ON public.sdk_request_metrics(endpoint, recorded_at DESC);

-- Trace lookup by request id. Partial because the index is only
-- useful when a caller knows the id.
CREATE INDEX IF NOT EXISTS idx_sdk_metrics_request_id
  ON public.sdk_request_metrics(request_id)
  WHERE request_id IS NOT NULL;

-- Reaper / retention scan.
CREATE INDEX IF NOT EXISTS idx_sdk_metrics_recorded_at
  ON public.sdk_request_metrics(recorded_at);


-- ──────────────────────────────────────────────────────────────────
-- RLS — service-role only
-- ──────────────────────────────────────────────────────────────────
-- This table is written by the Next.js handler (service-role) and
-- read by the workspace-health dashboard endpoint (also service-role
-- — the dashboard joins workspace_id against the caller's claim
-- before exposing rows). No authenticated session has a legitimate
-- reason to touch it directly.

ALTER TABLE public.sdk_request_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sdk_request_metrics_deny ON public.sdk_request_metrics;
CREATE POLICY sdk_request_metrics_deny
  ON public.sdk_request_metrics
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- Retention — 30 days
-- ──────────────────────────────────────────────────────────────────
-- Same defensive pg_cron pattern used by 20260609_idempotency_ttl_cleanup.sql:
-- if pg_cron is unavailable on this Supabase project, we emit a NOTICE
-- and leave the cleanup function in place for manual / Vercel-cron
-- invocation. Dev / preview projects without pg_cron stay healthy.

CREATE OR REPLACE FUNCTION public.sdk_request_metrics_cleanup()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  WITH deleted AS (
    DELETE FROM public.sdk_request_metrics
     WHERE recorded_at < now() - interval '30 days'
     RETURNING 1
  )
  SELECT count(*)::integer INTO v_deleted FROM deleted;
  RETURN COALESCE(v_deleted, 0);
END;
$$;

GRANT EXECUTE ON FUNCTION public.sdk_request_metrics_cleanup() TO service_role;


DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available; sdk_request_metrics retention must run via an external scheduler.';
    RETURN;
  END IF;

  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Cannot CREATE EXTENSION pg_cron; metrics retention will not auto-schedule.';
    RETURN;
  END;

  -- Hourly. The cost is bounded by the 30-day cliff — the hourly job
  -- only deletes the leading edge.
  PERFORM cron.schedule(
    'sdk-request-metrics-cleanup',
    '0 * * * *',
    $cron$ SELECT public.sdk_request_metrics_cleanup(); $cron$
  );
  RAISE NOTICE 'Scheduled sdk_request_metrics retention hourly via pg_cron.';
END;
$$;


NOTIFY pgrst, 'reload schema';
