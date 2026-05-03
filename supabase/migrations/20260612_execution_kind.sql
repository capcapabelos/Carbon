-- ═══════════════════════════════════════════════════════════════════
-- 20260612_execution_kind.sql
--
-- EX.6 — `execution_kind` discriminator on action_type_executions.
--
-- Why
-- ───
-- Today every row in action_type_executions looks alike. Querying
-- "how many actual executions ran this week" requires parsing
-- error_code or report.serviceResponse.success — slow and brittle.
-- For billing/cost attribution we need a single column that
-- classifies the row's nature:
--
--   · 'fresh'   — full pipeline ran (success or failure during the
--                 handler/service work). The execution committed
--                 whatever side effects the action specifies.
--   · 'denied'  — the row exists because we audit denials, but the
--                 primary work did NOT run. Permission gate denied,
--                 wrapper/HTTP rate limit triggered, etc.
--   · 'partial' — streaming run aborted before completing. Some
--                 batches synced; the rest never ran. The OT has a
--                 partial view; downstream consumers should treat
--                 the data as best-effort, not authoritative.
--
-- Replay attempts (idempotency hits) do NOT create rows — the original
-- row is the single source of truth. They show up in
-- action_type_events as `idempotency.hit` events keyed to the
-- original execution_id. Don't conflate the row classifier with the
-- request classifier.
--
-- Default 'fresh'
-- ───────────────
-- Existing rows pre-EX.6 backfill to 'fresh'. Slight inaccuracy
-- (some were denials) but bounded — denials were minority pre-EX.6
-- and the audit goal is go-forward analytics, not historical replay.
-- The wrapper after this migration sets correct values on every new
-- row.
--
-- Rollback
-- ────────
--   ALTER TABLE public.action_type_executions
--     DROP CONSTRAINT IF EXISTS action_type_executions_kind_check,
--     DROP COLUMN IF EXISTS execution_kind;
--   DROP INDEX IF EXISTS action_type_executions_kind_idx;
-- ═══════════════════════════════════════════════════════════════════

BEGIN;

-- ──────────────────────────────────────────────────────────────────
-- Column + check constraint (text + CHECK preferred over enum so the
-- whitelist evolves without ALTER TYPE migrations down the road)
-- ──────────────────────────────────────────────────────────────────
ALTER TABLE public.action_type_executions
  ADD COLUMN IF NOT EXISTS execution_kind text NOT NULL DEFAULT 'fresh';

ALTER TABLE public.action_type_executions
  DROP CONSTRAINT IF EXISTS action_type_executions_kind_check;
ALTER TABLE public.action_type_executions
  ADD  CONSTRAINT action_type_executions_kind_check
       CHECK (execution_kind IN ('fresh', 'denied', 'partial'));

-- ──────────────────────────────────────────────────────────────────
-- Index for the common audit query: "show me last N runs by kind"
-- and the billing query: "count fresh successful runs this period"
-- ──────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS action_type_executions_kind_idx
  ON public.action_type_executions (workspace_id, execution_kind, created_at DESC);

-- ──────────────────────────────────────────────────────────────────
-- Comment
-- ──────────────────────────────────────────────────────────────────
COMMENT ON COLUMN public.action_type_executions.execution_kind IS
  'EX.6 — Row classifier: fresh = full pipeline ran; '
  'denied = audited denial (permission, rate limit) — primary work did not run; '
  'partial = streaming aborted before completion. Use this for billing '
  '(only fresh counts) and audit dashboards.';

COMMIT;
