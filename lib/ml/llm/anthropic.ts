// lib/ml/llm/anthropic.ts
//
// Thin httpx-like adapter over Anthropic's Messages API v1. PR1 ships
// blocking-only (no streaming) — POST /v1/messages → JSON response.
// Streaming lands in PR2.
//
// Why we don't use Anthropic's official SDK:
//   - It pulls in heavy deps (zod, formdata-node, etc.) we don't need.
//   - We want full control over the wire shape so we can swap providers
//     without changing call sites.
//   - We only use ~3 fields of the API today (model, messages, max_tokens).
//     A 50-line adapter is cheaper than a vendored SDK.
//
// The exported `callAnthropic` is the one function the route handler
// touches. Errors translate to typed `AnthropicError` subclasses so the
// route can map them to MLError codes uniformly.

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

/** Default wall-clock budget for a single completion. Long enough for
 *  a 32K-token Opus response on a slow upstream day, short enough that
 *  a stuck upstream gives a deterministic timeout instead of hanging
 *  the Vercel function. */
const DEFAULT_TIMEOUT_MS = 120_000;


// ──────────────────────────────────────────────────────────────────
// Public wire types
// ──────────────────────────────────────────────────────────────────


import type { LLMCallResult, LLMMessage } from './types';

/** Back-compat alias for the shared shape. New code should import
 *  ``LLMMessage`` from ``./types`` directly. */
export type AnthropicMessage = LLMMessage;


export interface AnthropicCallInput {
  /** Provider model id, e.g. 'claude-opus-4-7'. The user-facing id
   *  ('AnthropicClaude_Opus_4_7') is resolved by the registry before
   *  reaching here. */
  model: string;
  /** Conversation history. PR1: text-only. Multimodal lands in PR3. */
  messages: AnthropicMessage[];
  /** System prompt — Anthropic carries it on a top-level field, not
   *  inside `messages[]`. Falls through unchanged. */
  system?: string;
  /** Maximum output tokens. Clamped by the registry's
   *  `maxOutputTokens` before the call lands here. */
  maxTokens: number;
  /** 0..1 inclusive. Anthropic clips silently outside that range; we
   *  pass through. */
  temperature?: number;
  /** Caller-supplied API key. We don't read process.env in this
   *  module so it stays testable + the route can swap to a per-
   *  workspace key in the future without changes here. */
  apiKey: string;
  /** Mark the system block as cacheable. Silently no-op when system
   *  is below Anthropic's minimum cacheable size (see MIN_CACHE_CHARS).
   *  Defaults to true at the endpoint layer; this struct mirrors what
   *  the endpoint passes verbatim. */
  cacheSystem?: boolean;
  /** Extra cacheable block appended after the system prompt. Useful for
   *  long static contexts (tool descriptions, doc dumps, few-shot
   *  examples) the user wants reused across many calls. Counts as a
   *  separate cache breakpoint — Anthropic allows up to 4 per request. */
  cacheContext?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}


/** Minimum content size below which we skip the cache_control marker.
 *  Anthropic's Opus 4.7 cache breakpoint requires 2048 tokens minimum;
 *  the API errors otherwise. ~4 chars/token in English → 8192 chars
 *  as a safety floor (smaller threshold = more frequent silent
 *  rejections; larger = misses caching on borderline prompts). */
const MIN_CACHE_CHARS = 8192;


/** Back-compat alias. The shared shape lives in ./types now. */
export type AnthropicCallResult = LLMCallResult;


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


export type AnthropicErrorKind =
  | 'INVALID_REQUEST'         // 400 — our request was malformed
  | 'AUTH_FAILED'             // 401 — bad / revoked key (Node-managed: server config bug)
  | 'FORBIDDEN'               // 403 — key lacks access to this model
  | 'RATE_LIMITED'            // 429 — upstream throttle (separate from our own rate limit)
  | 'UPSTREAM_ERROR'          // 5xx
  | 'OVERLOAD'                // Anthropic-specific 529 — system overload
  | 'TIMEOUT'                 // Our wall-clock budget elapsed
  | 'NETWORK'                 // Connection refused, DNS, etc.
  | 'INVALID_RESPONSE';       // 2xx but body isn't what we expected


export class AnthropicError extends Error {
  readonly kind: AnthropicErrorKind;
  readonly status: number;
  readonly upstreamBodyPreview: string;
  constructor(kind: AnthropicErrorKind, status: number, message: string, bodyPreview = '') {
    super(message);
    this.kind = kind;
    this.status = status;
    this.upstreamBodyPreview = bodyPreview;
  }
}


// ──────────────────────────────────────────────────────────────────
// Implementation
// ──────────────────────────────────────────────────────────────────


export async function callAnthropic(
  input: AnthropicCallInput,
): Promise<LLMCallResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // Combine caller's signal with the timeout signal. AbortController's
  // `abort()` is idempotent — fine to call from both paths.
  if (input.signal) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const body: Record<string, unknown> = {
    model: input.model,
    messages: input.messages,
    max_tokens: input.maxTokens,
  };
  // Build the `system` field. Three shapes:
  //   1. No system + no cache_context → omit entirely
  //   2. system only, no caching, or too small → plain string (legacy)
  //   3. caching applies → list of content blocks with cache_control
  // Shape (3) is required to add a cache breakpoint — Anthropic's
  // string-shaped system field can't carry cache_control.
  const systemBlocks = buildSystemBlocks(input);
  if (systemBlocks !== null) {
    body.system = systemBlocks;
  }
  if (input.temperature !== undefined) body.temperature = input.temperature;

  let response: Response;
  try {
    response = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': input.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      // Distinguish caller-aborted vs our-timeout. We only set the
      // controller's timer to abort, so an abort here without the
      // caller's signal being set means the timer fired.
      if (input.signal?.aborted) {
        throw new AnthropicError('NETWORK', 0, 'request aborted by caller');
      }
      throw new AnthropicError('TIMEOUT', 0, `upstream timed out after ${timeoutMs}ms`);
    }
    throw new AnthropicError(
      'NETWORK',
      0,
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    clearTimeout(timer);
  }

  const bodyText = await response.text();
  if (!response.ok) {
    throw mapNon2xx(response.status, bodyText);
  }

  let parsed: AnthropicResponseShape;
  try {
    parsed = JSON.parse(bodyText) as AnthropicResponseShape;
  } catch {
    throw new AnthropicError(
      'INVALID_RESPONSE',
      response.status,
      'response body was not valid JSON',
      bodyText.slice(0, 400),
    );
  }

  return extractResult(parsed);
}


// ──────────────────────────────────────────────────────────────────
// Cache-aware system block construction
// ──────────────────────────────────────────────────────────────────


interface AnthropicSystemBlock {
  type: 'text';
  text: string;
  cache_control?: { type: 'ephemeral' };
}


/** Build the `system` value for the Anthropic request body. Returns
 *  null when the caller passed neither a system prompt nor a
 *  cache_context — Anthropic accepts an omitted `system` field.
 *
 *  When the system prompt + cache_context are both provided, they get
 *  separate cache breakpoints so future calls with the same system but
 *  a different context can still hit the system cache. */
function buildSystemBlocks(
  input: AnthropicCallInput,
): string | AnthropicSystemBlock[] | null {
  const hasSystem = input.system !== undefined && input.system.length > 0;
  const hasContext = input.cacheContext !== undefined && input.cacheContext.length > 0;

  if (!hasSystem && !hasContext) return null;

  // Fast path: no caching applies → keep the legacy string shape so
  // we don't churn the wire format when caching isn't in use.
  const cacheSystem = (input.cacheSystem ?? true)
    && hasSystem
    && (input.system!.length >= MIN_CACHE_CHARS);
  const cacheContextActive = hasContext
    && (input.cacheContext!.length >= MIN_CACHE_CHARS);

  if (!cacheSystem && !cacheContextActive && hasSystem && !hasContext) {
    return input.system!;
  }

  const blocks: AnthropicSystemBlock[] = [];
  if (hasSystem) {
    const block: AnthropicSystemBlock = { type: 'text', text: input.system! };
    if (cacheSystem) block.cache_control = { type: 'ephemeral' };
    blocks.push(block);
  }
  if (hasContext) {
    const block: AnthropicSystemBlock = { type: 'text', text: input.cacheContext! };
    if (cacheContextActive) block.cache_control = { type: 'ephemeral' };
    blocks.push(block);
  }
  return blocks;
}


// ──────────────────────────────────────────────────────────────────
// Wire shape (Anthropic Messages API response)
// ──────────────────────────────────────────────────────────────────


interface AnthropicContentBlock {
  type: string;
  text?: string;
}

interface AnthropicResponseShape {
  id?: string;
  type?: string;
  role?: string;
  content?: AnthropicContentBlock[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
}


function extractResult(parsed: AnthropicResponseShape): LLMCallResult {
  // Anthropic returns content as an array of typed blocks. PR1 only
  // ships text-out — concatenate all text blocks (skipping unknown
  // types so a future tool_use block doesn't crash our parser).
  const text = (parsed.content ?? [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text!)
    .join('');

  return {
    text,
    finishReason: parsed.stop_reason ?? 'unknown',
    usage: {
      promptTokens:       parsed.usage?.input_tokens                  ?? 0,
      completionTokens:   parsed.usage?.output_tokens                 ?? 0,
      cacheReadTokens:    parsed.usage?.cache_read_input_tokens       ?? 0,
      cacheWriteTokens:   parsed.usage?.cache_creation_input_tokens   ?? 0,
    },
    upstreamMessageId: parsed.id ?? null,
  };
}


function mapNon2xx(status: number, bodyText: string): AnthropicError {
  // Anthropic's error envelope is `{ type: 'error', error: { type, message } }`.
  // Fall back to a body preview if the shape isn't what we expect.
  let message = bodyText.slice(0, 400);
  let upstreamType: string | undefined;
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { type?: string; message?: string };
    };
    if (parsed.error?.message) message = parsed.error.message;
    upstreamType = parsed.error?.type;
  } catch {
    // Non-JSON body — keep the preview.
  }

  if (status === 400) return new AnthropicError('INVALID_REQUEST', status, message, bodyText.slice(0, 400));
  if (status === 401) return new AnthropicError('AUTH_FAILED', status, message, bodyText.slice(0, 400));
  if (status === 403) return new AnthropicError('FORBIDDEN', status, message, bodyText.slice(0, 400));
  if (status === 429) return new AnthropicError('RATE_LIMITED', status, message, bodyText.slice(0, 400));
  if (status === 529 || upstreamType === 'overloaded_error') {
    return new AnthropicError('OVERLOAD', status, message, bodyText.slice(0, 400));
  }
  if (status >= 500) return new AnthropicError('UPSTREAM_ERROR', status, message, bodyText.slice(0, 400));
  // 4xx that we didn't case explicitly — treat as invalid request.
  return new AnthropicError('INVALID_REQUEST', status, message, bodyText.slice(0, 400));
}
