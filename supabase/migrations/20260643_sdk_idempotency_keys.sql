-- 20260643_sdk_idempotency_keys.sql
--
-- Phase 2.1 of the SDK hardening plan.
--
-- Server-side dedup table for non-idempotent SDK writes
-- (POST .../transactions/:tx/rows and POST .../files/upload).
-- The SDK currently refuses to retry these endpoints because a
-- network blip mid-flight could double-write — there's no way for
-- the client to know whether the server received the request. This
-- table closes that gap: callers send `Idempotency-Key: <uuid>` and
-- the server caches the response; a retried request with the same
-- key returns the cached response instead of re-executing.
--
-- Scope discriminator: writes target either an open transaction
-- (rows append) or a dataset (file upload), so the unique constraint
-- includes a `scope` discriminator. A key collision across scopes
-- would otherwise misroute a retry from one endpoint to another.
--
-- Fingerprint: a sha256 of the request body. If a caller reuses an
-- Idempotency-Key for a DIFFERENT request body (caller bug), we
-- return IDEMPOTENCY_CONFLICT instead of pretending the cached
-- response applies. Stripe's exact contract.
--
-- TTL: 24h, matching the kernel JWT TTL. After a session expires,
-- a stale key from that session can be reused by a fresh kernel —
-- not a problem because the new kernel has a different
-- workspace/dataset scope anyway.

CREATE TABLE IF NOT EXISTS public.sdk_idempotency_keys (
  -- Discriminator + scope id form half of the natural key.
  -- For 'append'  : scope_id = transaction id (sdk_dataset_transactions.id)
  -- For 'upload'  : scope_id = dataset id (datasets.id)
  -- Future scopes (e.g. 'batch-upload') extend the enum here.
  scope         text        NOT NULL CHECK (scope IN ('append', 'upload', 'batch-upload')),
  scope_id      uuid        NOT NULL,
  -- Caller-supplied opaque identifier. Up to 128 chars to stay
  -- within reasonable header sizes; the SDK uses uuid4 (36 chars).
  key           text        NOT NULL CHECK (char_length(key) BETWEEN 8 AND 128),
  -- Workspace tag for tenancy queries + cleanup partitioning. The
  -- SDK route handler always checks this against the kernel JWT's
  -- ws claim before serving a cached response.
  workspace_id  uuid        NOT NULL,

  -- sha256(canonical request body) hex string. Detects "same key,
  -- different request" — that's a client bug we surface as 409.
  request_fingerprint  text  NOT NULL,

  -- Cached response. status_code is the HTTP status we returned;
  -- response_body is the JSON body the handler wrote. Together they
  -- let a replay reconstruct the original 200 OR the original 409
  -- (e.g. SCHEMA_MISMATCH on commit-time validation — replay returns
  -- the same 409 instead of re-running validation).
  response_status      integer NOT NULL,
  response_body        jsonb   NOT NULL,

  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL DEFAULT now() + interval '24 hours',

  PRIMARY KEY (scope, scope_id, key)
);

CREATE INDEX IF NOT EXISTS idx_sdk_idempotency_workspace
  ON public.sdk_idempotency_keys(workspace_id);
-- Partial cleanup-scan index — a tiny fraction of rows are expired
-- at any moment, so the partial form keeps the index small.
CREATE INDEX IF NOT EXISTS idx_sdk_idempotency_expires_at
  ON public.sdk_idempotency_keys(expires_at);


-- ──────────────────────────────────────────────────────────────────
-- RLS — service-role only
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.sdk_idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sdk_idempotency_keys_deny ON public.sdk_idempotency_keys;
CREATE POLICY sdk_idempotency_keys_deny
  ON public.sdk_idempotency_keys
  FOR ALL
  TO authenticated
  USING       (false)
  WITH CHECK  (false);


-- ──────────────────────────────────────────────────────────────────
-- Cleanup — expired keys
-- ──────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.sdk_idempotency_cleanup(
  p_batch_size integer DEFAULT 5000
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted integer;
BEGIN
  WITH targets AS (
    SELECT scope, scope_id, key
      FROM public.sdk_idempotency_keys
     WHERE expires_at < now()
     LIMIT GREATEST(p_batch_size, 1)
  ), deleted AS (
    DELETE FROM public.sdk_idempotency_keys k
     USING targets t
     WHERE k.scope = t.scope
       AND k.scope_id = t.scope_id
       AND k.key = t.key
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_deleted FROM deleted;
  RETURN COALESCE(v_deleted, 0);
END;
$$;

GRANT EXECUTE ON FUNCTION public.sdk_idempotency_cleanup(integer)
  TO service_role;


DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available; sdk_idempotency_cleanup must be invoked via an external scheduler.';
    RETURN;
  END IF;

  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Cannot CREATE EXTENSION pg_cron; idempotency cleanup will not auto-schedule.';
    RETURN;
  END;

  PERFORM cron.schedule(
    'sdk-idempotency-cleanup',
    '*/15 * * * *',
    $cron$ SELECT public.sdk_idempotency_cleanup(); $cron$
  );
  RAISE NOTICE 'Scheduled sdk_idempotency_cleanup every 15 minutes via pg_cron.';
END;
$$;


NOTIFY pgrst, 'reload schema';
