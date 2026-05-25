// app/api/sdk/v1/ml/llm/completions/route.ts
//
// LLM serving — Foundation-models PR1, blocking completions.
//
// POST /api/sdk/v1/ml/llm/completions
//   body: { model: string, prompt?: string, messages?: Message[],
//           system?: string, max_tokens?: number, temperature?: number }
//   → 200 { text, finish_reason, usage }
//
// Auth: Kernel JWT via authenticateSdkRequest (same pattern as the
// other /api/sdk/v1/ml routes). Workspace + user pulled from claims.
//
// Pipeline:
//   1. Validate request shape + resolve model from the registry.
//   2. Rate-limit reserve (Redis token-bucket per user + workspace).
//   3. Call Anthropic via the adapter.
//   4. Patch the reservation with the actual usage.
//   5. Insert usage row async (fire-and-forget).
//   6. Return the response.
//
// Errors map to MLErrorCode for SDK symmetry — anthropic-specific
// codes (RATE_LIMITED, OVERLOAD, AUTH_FAILED) collapse into the
// shared vocabulary the Python SDK already understands.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { getLLMModelEntry } from '@/lib/ml/llm/registry';
import { callAnthropic, AnthropicError, type AnthropicMessage } from '@/lib/ml/llm/anthropic';
import { callOpenAICompatible, OpenAIError } from '@/lib/ml/llm/openai-compatible';
import { callGoogle, GoogleError } from '@/lib/ml/llm/google';
import type { LLMCallResult } from '@/lib/ml/llm/types';
import { computeCostUsd } from '@/lib/ml/llm/pricing';
import { reserve, commit } from '@/lib/ml/llm/rate-limit';


/** Default max_tokens when the caller doesn't pass one. Generous
 *  enough for chat completions, capped by the model's registry entry
 *  in any case. */
const DEFAULT_MAX_TOKENS = 4_096;


export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  const workspaceId = auth.claims.ws;
  const userId = auth.claims.sub;
  const startedAt = Date.now();

  try {
    // ── 1. Parse + validate body ────────────────────────────
    const body = await parseBody(req);
    const entry = getLLMModelEntry(body.model);
    if (!entry) {
      throw new MLError('MODEL_NOT_FOUND', `unknown LLM model: "${body.model}"`);
    }
    // Pick the upstream API key by provider. Each provider has its own
    // env var on the server; absent ones fail with a clear MLError so
    // operators see the misconfig rather than a 500 from the upstream.
    const apiKey = apiKeyFor(entry.provider);
    if (!apiKey) {
      throw new MLError(
        'RUNNER_UNAVAILABLE',
        `${envVarFor(entry.provider)} is not configured on the server`,
      );
    }

    const messages = buildMessages(body);
    const maxTokens = clampMaxTokens(body.max_tokens, entry.maxOutputTokens);
    const promptCharCount = messages.reduce(
      (acc, m) => acc + (m.content?.length ?? 0),
      0,
    ) + (body.system?.length ?? 0);

    // ── 2. Rate-limit reserve ───────────────────────────────
    const reservation = await reserve({
      userId,
      workspaceId,
      maxOutputTokens: maxTokens,
      promptCharCount,
    });

    if (!reservation.allowed) {
      // We didn't call Anthropic, so usage row gets prompt=0/completion=0
      // with error_code set — visible in dashboards but billed as $0.
      const errorCode = reservation.reason === 'USER_LIMIT'
        ? 'RATE_LIMITED_USER'
        : 'RATE_LIMITED_WORKSPACE';
      void persistUsage({
        workspaceId, userId, modelId: entry.id, provider: entry.provider,
        promptTokens: 0, completionTokens: 0,
        cacheReadTokens: 0, cacheWriteTokens: 0,
        costUsd: 0,
        latencyMs: Date.now() - startedAt,
        finishReason: null,
        errorCode,
      });
      return NextResponse.json(
        {
          error: 'INVALID_INPUT',  // Closest stable MLErrorCode; sub-detail via message
          message: reservation.reason === 'USER_LIMIT'
            ? `per-user daily token limit reached; retry in ${humanDelay(reservation.retryAfterSec)}`
            : `workspace daily token limit reached; retry in ${humanDelay(reservation.retryAfterSec)}`,
          details: {
            reason: errorCode,
            retry_after_seconds: reservation.retryAfterSec,
          },
        },
        { status: 429, headers: { 'Retry-After': String(reservation.retryAfterSec) } },
      );
    }

    // ── 3. Dispatch to the right provider adapter ───────────
    // Each adapter returns the shared LLMCallResult shape so the rest
    // of the pipeline (rate-limit commit + usage persist) doesn't
    // care which upstream answered.
    let result: LLMCallResult;
    try {
      if (entry.provider === 'anthropic') {
        result = await callAnthropic({
          model: entry.providerModelId,
          messages,
          system: body.system,
          maxTokens,
          temperature: body.temperature,
          apiKey,
          // Default ON: in Node-managed Phase 0 we eat the bill, so we
          // always want caching when feasible. The adapter silently skips
          // cache_control when the block is below Anthropic's min size.
          cacheSystem: body.cache_system ?? true,
          cacheContext: body.cache_context,
        });
      } else if (entry.provider === 'openai' || entry.provider === 'xai') {
        // OpenAI-shaped path covers both providers — only baseURL +
        // env var differ. cache_system / cache_context are SDK-level
        // contract fields with no Anthropic-equivalent here; OpenAI
        // auto-caches implicitly so the wire shape is identical.
        result = await callOpenAICompatible({
          provider: entry.provider,
          model: entry.providerModelId,
          messages,
          system: body.system,
          maxTokens,
          temperature: body.temperature,
          apiKey,
        });
      } else if (entry.provider === 'google') {
        // Gemini's wire format is fully distinct (roles, parts,
        // systemInstruction). The adapter handles the translation;
        // caching fields are silent no-ops here because Gemini's
        // caching uses a separate cachedContents resource API
        // (deferred to a future PR).
        result = await callGoogle({
          model: entry.providerModelId,
          messages,
          system: body.system,
          maxTokens,
          temperature: body.temperature,
          apiKey,
        });
      } else {
        throw new MLError(
          'INVALID_INPUT',
          `provider ${entry.provider} not yet implemented`,
        );
      }
    } catch (err) {
      // Refund the reservation — no tokens were actually consumed.
      // We don't await commit() here; the API returns the error to
      // the caller without blocking on Redis.
      void commit(reservation.reservationKey, 0);
      void persistUsage({
        workspaceId, userId, modelId: entry.id, provider: entry.provider,
        promptTokens: 0, completionTokens: 0,
        cacheReadTokens: 0, cacheWriteTokens: 0,
        costUsd: 0,
        latencyMs: Date.now() - startedAt,
        finishReason: null,
        errorCode:
          err instanceof AnthropicError ? err.kind
          : err instanceof OpenAIError    ? err.kind
          : err instanceof GoogleError    ? err.kind
          : 'UNKNOWN_UPSTREAM',
      });
      throw err;  // Mapped to MLError below in the catch
    }

    // ── 4. Commit actual usage ──────────────────────────────
    const actualTokens = result.usage.promptTokens + result.usage.completionTokens;
    void commit(reservation.reservationKey, actualTokens);

    // ── 5. Persist usage row ────────────────────────────────
    const costUsd = computeCostUsd(entry.provider, entry.providerModelId, {
      promptTokens:     result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      cacheReadTokens:  result.usage.cacheReadTokens,
      cacheWriteTokens: result.usage.cacheWriteTokens,
    });
    void persistUsage({
      workspaceId, userId, modelId: entry.id, provider: entry.provider,
      promptTokens:     result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      cacheReadTokens:  result.usage.cacheReadTokens,
      cacheWriteTokens: result.usage.cacheWriteTokens,
      costUsd,
      latencyMs: Date.now() - startedAt,
      finishReason: result.finishReason,
      errorCode: null,
    });

    // ── 6. Respond ──────────────────────────────────────────
    return NextResponse.json({
      text: result.text,
      finish_reason: result.finishReason,
      model: entry.id,
      usage: {
        prompt_tokens:      result.usage.promptTokens,
        completion_tokens:  result.usage.completionTokens,
        cache_read_tokens:  result.usage.cacheReadTokens,
        cache_write_tokens: result.usage.cacheWriteTokens,
        cost_usd: costUsd,
      },
    });
  } catch (err) {
    if (err instanceof AnthropicError) return providerErrorResponse(err.kind, err.message, err.status);
    if (err instanceof OpenAIError)    return providerErrorResponse(err.kind, err.message, err.status);
    if (err instanceof GoogleError)    return providerErrorResponse(err.kind, err.message, err.status);
    return mlErrorResponse(err);
  }
}


/** Map each provider to its env var. Centralised so adding a 4th
 *  provider is a one-line addition rather than touching the route. */
function envVarFor(provider: string): string {
  switch (provider) {
    case 'anthropic': return 'ANTHROPIC_API_KEY';
    case 'openai':    return 'OPENAI_API_KEY';
    case 'xai':       return 'XAI_API_KEY';
    case 'google':    return 'GOOGLE_API_KEY';
    default:          return `${provider.toUpperCase()}_API_KEY`;
  }
}

function apiKeyFor(provider: string): string | undefined {
  return process.env[envVarFor(provider)];
}


// ──────────────────────────────────────────────────────────────────
// Body parsing + validation
// ──────────────────────────────────────────────────────────────────


interface RequestBody {
  model: string;
  prompt?: string;
  messages?: AnthropicMessage[];
  system?: string;
  max_tokens?: number;
  temperature?: number;
  /** Defaults to true at this layer when omitted. Pass false to opt out
   *  of caching the system prompt (e.g. when system varies every call). */
  cache_system?: boolean;
  /** Optional extra cacheable block; counts as a separate breakpoint. */
  cache_context?: string;
}

async function parseBody(req: NextRequest): Promise<RequestBody> {
  let raw: unknown;
  try { raw = await req.json(); } catch {
    throw new MLError('INVALID_INPUT', 'request body must be JSON');
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MLError('INVALID_INPUT', 'request body must be a JSON object');
  }
  const b = raw as Record<string, unknown>;
  if (typeof b.model !== 'string' || !b.model) {
    throw new MLError('INVALID_INPUT', 'model is required (string)');
  }
  if (b.prompt !== undefined && typeof b.prompt !== 'string') {
    throw new MLError('INVALID_INPUT', 'prompt must be a string');
  }
  if (b.system !== undefined && typeof b.system !== 'string') {
    throw new MLError('INVALID_INPUT', 'system must be a string');
  }
  if (b.max_tokens !== undefined && (typeof b.max_tokens !== 'number' || b.max_tokens < 1)) {
    throw new MLError('INVALID_INPUT', 'max_tokens must be a positive integer');
  }
  if (b.temperature !== undefined && (typeof b.temperature !== 'number' || b.temperature < 0 || b.temperature > 2)) {
    throw new MLError('INVALID_INPUT', 'temperature must be a number in [0, 2]');
  }
  if (b.cache_system !== undefined && typeof b.cache_system !== 'boolean') {
    throw new MLError('INVALID_INPUT', 'cache_system must be a boolean');
  }
  if (b.cache_context !== undefined && typeof b.cache_context !== 'string') {
    throw new MLError('INVALID_INPUT', 'cache_context must be a string');
  }
  if (b.messages !== undefined) {
    if (!Array.isArray(b.messages) || b.messages.length === 0) {
      throw new MLError('INVALID_INPUT', 'messages must be a non-empty array');
    }
    for (let i = 0; i < b.messages.length; i += 1) {
      const m = b.messages[i] as Record<string, unknown>;
      if (!m || typeof m !== 'object'
          || (m.role !== 'user' && m.role !== 'assistant')
          || typeof m.content !== 'string') {
        throw new MLError(
          'INVALID_INPUT',
          `messages[${i}] must be { role: "user" | "assistant", content: string }`,
        );
      }
    }
  }
  if (b.prompt === undefined && b.messages === undefined) {
    throw new MLError('INVALID_INPUT', 'provide either `prompt` or `messages`');
  }
  return b as unknown as RequestBody;
}


/** Convert the request body into the messages[] array Anthropic
 *  expects. `prompt` (single-turn convenience) becomes a single user
 *  message; `messages` (multi-turn) passes through. */
function buildMessages(body: RequestBody): AnthropicMessage[] {
  if (body.messages) return body.messages;
  return [{ role: 'user', content: body.prompt! }];
}


function clampMaxTokens(requested: number | undefined, ceiling: number): number {
  const want = requested ?? DEFAULT_MAX_TOKENS;
  return Math.min(Math.max(1, Math.floor(want)), ceiling);
}


// ──────────────────────────────────────────────────────────────────
// Async usage persistence (fire-and-forget)
// ──────────────────────────────────────────────────────────────────


interface PersistUsageArgs {
  workspaceId: string;
  userId: string | null;
  modelId: string;
  provider: string;
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  latencyMs: number;
  finishReason: string | null;
  errorCode: string | null;
}

/** Insert via admin client (RLS denies writes; we trust the route's
 *  auth check). Awaitable, but callers void-call it so the response
 *  doesn't wait on the DB write. */
async function persistUsage(args: PersistUsageArgs): Promise<void> {
  try {
    await supabaseAdmin.from('ml_llm_usage').insert({
      workspace_id:        args.workspaceId,
      user_id:             args.userId,
      model_id:            args.modelId,
      provider:            args.provider,
      prompt_tokens:       args.promptTokens,
      completion_tokens:   args.completionTokens,
      cache_read_tokens:   args.cacheReadTokens,
      cache_write_tokens:  args.cacheWriteTokens,
      cost_usd:            args.costUsd,
      latency_ms:          args.latencyMs,
      finish_reason:       args.finishReason,
      error_code:          args.errorCode,
    });
  } catch (err) {
    // Don't crash the request on a usage-insert failure. The Anthropic
    // call already happened (or didn't); the user shouldn't see a 500
    // because our ledger is briefly unavailable.
    // eslint-disable-next-line no-console
    console.error('[llm:usage] insert failed', err);
  }
}


// ──────────────────────────────────────────────────────────────────
// Error response mapping
// ──────────────────────────────────────────────────────────────────


function providerErrorResponse(
  kind: string,
  message: string,
  upstreamStatus: number,
): NextResponse {
  // Map either AnthropicError.kind or OpenAIError.kind → HTTP status
  // + MLErrorCode. The two error vocabularies overlap heavily (both
  // borrow from the OpenAI-style HTTP semantics), so a single table
  // covers both. Provider-specific kinds (OVERLOAD for Anthropic
  // only) just don't appear for the other provider.
  const map: Record<string, { status: number; code: string; message?: string }> = {
    INVALID_REQUEST:  { status: 400, code: 'INVALID_INPUT' },
    AUTH_FAILED:      { status: 503, code: 'RUNNER_UNAVAILABLE', message: 'upstream auth failure (server config issue)' },
    FORBIDDEN:        { status: 503, code: 'RUNNER_UNAVAILABLE', message: 'server does not have access to this model' },
    RATE_LIMITED:     { status: 503, code: 'RUNNER_UNAVAILABLE', message: 'upstream rate-limited; retry after a moment' },
    OVERLOAD:         { status: 503, code: 'RUNNER_UNAVAILABLE', message: 'upstream is currently overloaded; retry shortly' },
    UPSTREAM_ERROR:   { status: 502, code: 'INTERNAL_ERROR' },
    TIMEOUT:          { status: 504, code: 'INTERNAL_ERROR', message: 'upstream timed out' },
    NETWORK:          { status: 502, code: 'INTERNAL_ERROR' },
    INVALID_RESPONSE: { status: 502, code: 'INTERNAL_ERROR' },
    // Gemini-specific: prompt was blocked for safety / recitation
    // reasons. Surface as INVALID_INPUT (caller has to change the
    // prompt) rather than RUNNER_UNAVAILABLE — it's not a transient
    // failure they can retry.
    BLOCKED:          { status: 400, code: 'INVALID_INPUT', message: 'prompt was blocked by upstream safety filters' },
  };
  const m = map[kind] ?? { status: 500, code: 'INTERNAL_ERROR' };
  return NextResponse.json(
    {
      error: m.code,
      message: m.message ?? message,
      details: { upstream_kind: kind, upstream_status: upstreamStatus },
    },
    { status: m.status },
  );
}


function humanDelay(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.ceil(seconds / 60)}m`;
  return `${Math.ceil(seconds / 3600)}h`;
}
