-- ═══════════════════════════════════════════════════════════════════
-- 20261110_ml_inference_log.sql
--
-- EH-1.3 (LI3) — Per-request audit log for /api/ml/predict calls.
--
-- Every call to /api/ml/predict/<name>@<alias> writes one row here
-- after the response is computed. Fire-and-forget from the route so
-- the caller's response is never blocked by the audit insert; if the
-- insert fails it's logged but the predict response is unaffected.
--
-- What the audit row enables enterprise-side:
--   • Forensics — "what call hit our endpoint at T?", "who triggered
--     the spike at 14:02?", "which version_id served at the time?"
--   • Billing / quotas — count predict calls per workspace per period
--   • Operator UI — the EndpointActivityPanel (today a placeholder)
--     reads this to render the time-series of recent activity per
--     alias.
--   • Compliance — immutable audit trail (no UPDATE / DELETE policies
--     are granted; only INSERT + SELECT).
--
-- Privacy: the request body is NEVER logged. Only `request_fingerprint`
-- (sha256 of the serialised body) is persisted, so retries can be
-- detected without surfacing the customer's prediction inputs in the
-- audit table.
--
-- Volume: predict is a hot path. The base BRIN index keeps range scans
-- on `called_at` cheap as the table grows; range partitioning on
-- `called_at` is an operational add-on we'll consider when the table
-- crosses ~100M rows. Workspace + model + alias B-tree indexes power
-- the per-model and per-alias views the UI consumes.
-- ═══════════════════════════════════════════════════════════════════


-- ──────────────────────────────────────────────────────────────────
-- Table
-- ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.ml_inference_log (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Tenant scoping. CASCADE matches workspace lifecycle — a workspace
  -- deletion zeros its audit trail too.
  workspace_id        uuid        NOT NULL
                      REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Registry context. model_id can cascade with the model; version_id
  -- uses RESTRICT so an immutable audit row keeps a hard pointer at
  -- the version that actually served the call.
  model_id            uuid        NOT NULL
                      REFERENCES public.ml_registered_models(id) ON DELETE CASCADE,
  version_id          uuid        NOT NULL
                      REFERENCES public.ml_model_versions(id)    ON DELETE RESTRICT,
  alias               text        NOT NULL,

  -- Caller identity. Exactly one is populated per row (Clerk human
  -- session OR API-key programmatic), but the schema leaves both
  -- nullable so a future system-actor flow (cron, webhook) can write
  -- rows with both NULL.
  caller_user_id      text,
  caller_api_key_id   uuid,

  -- Whether the call landed on the Python runner or the external proxy.
  -- Mirrors `ml_model_versions.source_type` at the time of the call.
  source_type         text        NOT NULL
                      CHECK (source_type IN ('external','upload')),

  -- Response shape — what the caller actually got.
  status_code         integer     NOT NULL,
  error_code          text,
  latency_ms          integer     NOT NULL CHECK (latency_ms >= 0),
  instance_count      integer     CHECK (instance_count IS NULL OR instance_count >= 0),

  -- sha256 of the request body, hex-encoded. Used for retry / replay
  -- detection without persisting the actual payload.
  request_fingerprint text,

  called_at           timestamptz NOT NULL DEFAULT now()
);


-- ──────────────────────────────────────────────────────────────────
-- Indexes
-- ──────────────────────────────────────────────────────────────────

-- Per-model timeline — the model overview's activity panel.
CREATE INDEX IF NOT EXISTS idx_ml_inference_log_model
  ON public.ml_inference_log (model_id, called_at DESC);

-- Per-alias timeline — the LiveDeployment + ExternalDetails panels.
CREATE INDEX IF NOT EXISTS idx_ml_inference_log_alias
  ON public.ml_inference_log (model_id, alias, called_at DESC);

-- Per-workspace timeline — workspace-wide observability + billing.
CREATE INDEX IF NOT EXISTS idx_ml_inference_log_workspace
  ON public.ml_inference_log (workspace_id, called_at DESC);

-- BRIN over called_at for cheap range scans on the full table. BRIN
-- is the right shape here because rows arrive in monotonic time
-- order; the index stays tiny even at 100M+ rows.
CREATE INDEX IF NOT EXISTS idx_ml_inference_log_brin_called_at
  ON public.ml_inference_log USING BRIN (called_at);


-- ──────────────────────────────────────────────────────────────────
-- RLS
-- ──────────────────────────────────────────────────────────────────

ALTER TABLE public.ml_inference_log ENABLE ROW LEVEL SECURITY;

-- Read — workspace members only.
DROP POLICY IF EXISTS ml_inference_log_select ON public.ml_inference_log;
CREATE POLICY ml_inference_log_select
  ON public.ml_inference_log FOR SELECT
  USING (workspace_id IN (SELECT user_workspace_ids()));

-- Write — workspace members only. The predict route runs under the
-- caller's session, so this RLS check matches the caller. The
-- service-role bypass is used for the dual-auth API-key path; that
-- path validates the workspace at the auth layer, so the explicit
-- workspace_id we send is already trustworthy.
DROP POLICY IF EXISTS ml_inference_log_insert ON public.ml_inference_log;
CREATE POLICY ml_inference_log_insert
  ON public.ml_inference_log FOR INSERT
  WITH CHECK (workspace_id IN (SELECT user_workspace_ids()));

-- No UPDATE / DELETE policies — audit rows are immutable. Workspace
-- cascade handles tenant offboarding.
