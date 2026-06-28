-- ═══════════════════════════════════════════════════════════════════
-- 20261222_restapi_webhooks.sql
--
-- Backing tables for the REST API source's webhook execution engine.
--
--   1. restapi_webhooks — one row per configured webhook (an outbound HTTP
--      request to one of the source's domains). The auth applied at execution
--      time comes from the matching domain in the credential's `domains` array,
--      so the webhook only stores method/path/headers/body + a denormalised
--      last_status/last_run_at for the list.
--
--   2. restapi_webhook_executions — execution history. One row per run
--      (synchronous /run or async worker). queued → running → succeeded/failed
--      with the response status/body + duration + structured error.
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS / DO blocks.
-- Rollback:
--   DROP TABLE IF EXISTS public.restapi_webhook_executions CASCADE;
--   DROP TABLE IF EXISTS public.restapi_webhooks CASCADE;
-- ═══════════════════════════════════════════════════════════════════

-- ──────────────────────────────────────────────────────────────────
-- 1. restapi_webhooks — webhook configs (per credential)
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restapi_webhooks (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,
  credential_id uuid        NOT NULL REFERENCES public.user_credentials(id) ON DELETE CASCADE,

  name        text NOT NULL,
  description text,
  method      text NOT NULL DEFAULT 'POST'
              CHECK (method IN ('GET','HEAD','POST','PUT','DELETE','OPTIONS','TRACE','PATCH')),
  domain_url  text NOT NULL,                          -- base host of one configured domain
  path        text NOT NULL DEFAULT '',
  headers     jsonb NOT NULL DEFAULT '{}'::jsonb,     -- extra request headers
  body        text,                                   -- request body (raw / JSON)

  -- Full wizard config (all calls, input parameters with nested types,
  -- execution-policy limits, storage opts) so the webhook round-trips exactly.
  -- The flat columns above mirror the first call for quick listing/execution.
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,

  -- Denormalised last-run snapshot for the list (avoids joining executions).
  last_status integer,
  last_run_at timestamptz,

  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Backfill columns when the table predates this revision (CREATE IF NOT EXISTS
-- won't add columns to an already-existing table).
ALTER TABLE public.restapi_webhooks
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS config      jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_restapi_webhooks_credential
  ON public.restapi_webhooks(credential_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_restapi_webhooks_workspace
  ON public.restapi_webhooks(workspace_id, created_at DESC);

DROP TRIGGER IF EXISTS restapi_webhooks_set_updated_at ON public.restapi_webhooks;
CREATE TRIGGER restapi_webhooks_set_updated_at
  BEFORE UPDATE ON public.restapi_webhooks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- UNIQUE(id, workspace_id) so executions can carry a composite FK (DB tenancy).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restapi_webhooks_id_workspace_key') THEN
    ALTER TABLE public.restapi_webhooks
      ADD CONSTRAINT restapi_webhooks_id_workspace_key UNIQUE (id, workspace_id);
  END IF;
END $$;

ALTER TABLE public.restapi_webhooks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS restapi_webhooks_select ON public.restapi_webhooks;
CREATE POLICY restapi_webhooks_select ON public.restapi_webhooks FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS restapi_webhooks_insert ON public.restapi_webhooks;
CREATE POLICY restapi_webhooks_insert ON public.restapi_webhooks FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS restapi_webhooks_update ON public.restapi_webhooks;
CREATE POLICY restapi_webhooks_update ON public.restapi_webhooks FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS restapi_webhooks_delete ON public.restapi_webhooks;
CREATE POLICY restapi_webhooks_delete ON public.restapi_webhooks FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));


-- ──────────────────────────────────────────────────────────────────
-- 2. restapi_webhook_executions — run history
-- ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.restapi_webhook_executions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id    uuid        NOT NULL REFERENCES public.restapi_webhooks(id) ON DELETE CASCADE,
  workspace_id  uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  status        text        NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued','running','succeeded','failed')),

  request_method  text,
  request_url     text,                               -- final URL (query secrets redacted)
  response_status integer,
  response_body   text,                               -- capped to ~10KB by the engine
  duration_ms     integer,
  error_message   text,

  triggered_by  text,
  started_at    timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_restapi_webhook_executions_webhook
  ON public.restapi_webhook_executions(webhook_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_restapi_webhook_executions_workspace
  ON public.restapi_webhook_executions(workspace_id, created_at DESC);

ALTER TABLE public.restapi_webhook_executions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS restapi_webhook_executions_select ON public.restapi_webhook_executions;
CREATE POLICY restapi_webhook_executions_select ON public.restapi_webhook_executions FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS restapi_webhook_executions_insert ON public.restapi_webhook_executions;
CREATE POLICY restapi_webhook_executions_insert ON public.restapi_webhook_executions FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS restapi_webhook_executions_update ON public.restapi_webhook_executions;
CREATE POLICY restapi_webhook_executions_update ON public.restapi_webhook_executions FOR UPDATE
  USING (workspace_id IN (SELECT user_workspace_ids()))
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS restapi_webhook_executions_delete ON public.restapi_webhook_executions;
CREATE POLICY restapi_webhook_executions_delete ON public.restapi_webhook_executions FOR DELETE
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- DB-level tenancy: an execution's webhook must belong to the same workspace.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'restapi_webhook_executions_webhook_workspace_fk') THEN
    ALTER TABLE public.restapi_webhook_executions
      ADD CONSTRAINT restapi_webhook_executions_webhook_workspace_fk
      FOREIGN KEY (webhook_id, workspace_id)
      REFERENCES public.restapi_webhooks(id, workspace_id) ON DELETE CASCADE;
  END IF;
END $$;


NOTIFY pgrst, 'reload schema';

-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- restapi_webhooks: webhook configs per credential (method/domain/path/headers/
--   body + denormalised last_status/last_run_at), RLS + UNIQUE(id, workspace_id).
-- restapi_webhook_executions: run history (queued→running→succeeded/failed with
--   response status/body/duration), RLS + composite FK → restapi_webhooks.
-- ═══════════════════════════════════════════════════════════════════
