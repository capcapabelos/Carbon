-- ═══════════════════════════════════════════════════════════════════
-- 20260920_ml_llm_usage.sql
--
-- LLM serving — usage ledger (Foundation-models PR1)
--
-- Every call through /api/sdk/v1/ml/llm/completions inserts a row
-- here async (after the response is sent to the caller). The table
-- serves three purposes during the Node-managed Phase 0 pilot:
--
--   1. **Spend telemetry** — sum cost_usd grouped by day to see how
--      close we are to the Anthropic console spend cap. Without this,
--      we'd only see the bill at the end of the billing period.
--   2. **Rate-limit forensics** — when a user hits 429, we can prove
--      from this table that they consumed N tokens in the last 24h
--      and the rejection was correct.
--   3. **Future billing migration** — when we add Node-managed Full
--      (Stripe + markup), this table is already the source-of-truth
--      for what to charge each workspace. No data migration needed.
--
-- Why a single ledger (not per-workspace partitioned tables):
--   · Volume during pilot is small (low thousands of rows / day max).
--   · Workspace queries hit the (workspace_id, occurred_at) index, so
--     partition pruning would buy us nothing at this scale.
--   · Partitioning is a future migration when daily inserts exceed
--     ~100K — defer until then.
--
-- Provider is text (not an enum) so adding the next provider (OpenAI,
-- xAI, Google) is a Node-side change only — no migration.
--
-- Insertion path: API route writes via supabaseAdmin (bypasses RLS) so
-- the async insert can fire-and-forget without depending on the request
-- context. Reads use workspace-scoped RLS (operators see their own
-- workspace's usage; service-role for cross-workspace dashboards).
--
-- Prerequisites:
--   - 20260418_workspaces.sql (workspaces, user_workspace_ids)
--
-- Idempotency: every statement guarded with IF [NOT] EXISTS.
-- Rollback:
--   DROP TABLE IF EXISTS public.ml_llm_usage CASCADE;
-- ═══════════════════════════════════════════════════════════════════


CREATE TABLE IF NOT EXISTS public.ml_llm_usage (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid        NOT NULL REFERENCES public.workspaces(id) ON DELETE CASCADE,

  -- Who called. Clerk user id (text — matches `created_by` convention
  -- across the rest of the schema). NULL only if the call was service-
  -- to-service (no human caller); kept nullable so we don't lose those
  -- rows to a NOT NULL violation.
  user_id              text,

  -- Model addressed at the SDK surface — e.g. "AnthropicClaude_Opus_4_7".
  -- Free-form text so adding a model is Node-side only. We keep this
  -- as the user-facing string (NOT the upstream provider's API id) so
  -- the table reads cleanly in dashboards.
  model_id             text        NOT NULL CHECK (length(model_id) BETWEEN 1 AND 128),

  -- The wire provider behind model_id at call time. Stored even though
  -- it's derivable from model_id because the registry might rebind
  -- (e.g. a model added later under a different provider).
  provider             text        NOT NULL CHECK (provider IN ('anthropic', 'openai', 'xai', 'google')),

  -- Token counts as reported by the upstream API. cached_tokens
  -- columns split out the prompt-caching savings (Anthropic only
  -- today; OpenAI implicit cache lands in a future migration).
  prompt_tokens        integer     NOT NULL CHECK (prompt_tokens >= 0),
  completion_tokens    integer     NOT NULL CHECK (completion_tokens >= 0),
  cache_read_tokens    integer     NOT NULL DEFAULT 0 CHECK (cache_read_tokens >= 0),
  cache_write_tokens   integer     NOT NULL DEFAULT 0 CHECK (cache_write_tokens >= 0),

  -- USD cost computed at insert time by lib/ml/llm/pricing.ts. Stored
  -- (not derived) so historical rows survive future pricing changes —
  -- if Anthropic cuts their rates next year, our December dashboards
  -- still show what we ACTUALLY paid that December.
  cost_usd             numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),

  -- Wall-clock duration of the call from the API route's POV. Includes
  -- the upstream round-trip + JSON parsing + DB insert. Useful for
  -- spotting upstream regressions.
  latency_ms           integer     NOT NULL CHECK (latency_ms >= 0),

  -- finish_reason as reported by the provider. Free-form text — each
  -- provider has its own vocabulary (stop / end_turn / length / etc.).
  finish_reason        text,

  -- Did the user hit an error? When non-null, prompt_tokens +
  -- completion_tokens may both be 0 (request rejected before billing).
  -- error_code mirrors the MLErrorCode the SDK saw — useful to spot
  -- "RATE_LIMITED" vs "PROVIDER_ERROR" patterns at scale.
  error_code           text,

  occurred_at          timestamptz NOT NULL DEFAULT now()
);


-- Hot read paths:
--   - "How many tokens did <user> use in the last 24h?" → (user_id, occurred_at)
--   - "What's <workspace>'s spend this month?"          → (workspace_id, occurred_at)
--   - "Per-model breakdown for a workspace"             → (workspace_id, model_id, occurred_at)
CREATE INDEX IF NOT EXISTS idx_ml_llm_usage_user_recent
  ON public.ml_llm_usage(user_id, occurred_at DESC)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ml_llm_usage_workspace_recent
  ON public.ml_llm_usage(workspace_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_ml_llm_usage_workspace_model
  ON public.ml_llm_usage(workspace_id, model_id, occurred_at DESC);

-- Errors-only partial index — operators inspecting failures want a
-- fast scan, and errors are <1% of rows in steady state. A partial
-- index keeps the bloat off the hot-path indexes above.
CREATE INDEX IF NOT EXISTS idx_ml_llm_usage_errors_recent
  ON public.ml_llm_usage(workspace_id, occurred_at DESC)
  WHERE error_code IS NOT NULL;


-- ── RLS ─────────────────────────────────────────────────────────
-- Read: workspace-scoped. Members of a workspace see their own usage.
-- Write: deny-all from RLS; insertions go through supabaseAdmin in
-- the API route (the route already verified the caller belongs to
-- the workspace via authenticateSdkRequest, so the explicit
-- workspace_id is trusted by the time we get here).

ALTER TABLE public.ml_llm_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ml_llm_usage_select ON public.ml_llm_usage;
CREATE POLICY ml_llm_usage_select
  ON public.ml_llm_usage FOR SELECT
  TO authenticated
  USING (workspace_id IN (SELECT user_workspace_ids()));

DROP POLICY IF EXISTS ml_llm_usage_deny_writes ON public.ml_llm_usage;
CREATE POLICY ml_llm_usage_deny_writes
  ON public.ml_llm_usage FOR ALL
  TO authenticated
  USING (false) WITH CHECK (false);


-- ═══════════════════════════════════════════════════════════════════
-- Summary
-- ═══════════════════════════════════════════════════════════════════
-- 1 table: ml_llm_usage
-- 4 indexes: user_recent, workspace_recent, workspace_model, errors_recent
-- RLS: workspace-scoped SELECT, writes denied (admin-only via API route)
-- ═══════════════════════════════════════════════════════════════════

NOTIFY pgrst, 'reload schema';
