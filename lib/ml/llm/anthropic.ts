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


export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string;
}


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
  signal?: AbortSignal;
  timeoutMs?: number;
}


export interface AnthropicCallResult {
  /** Concatenated text from all text-block outputs. PR1 returns a
   *  flat string for symmetry with the SDK's `response.text` field. */
  text: string;
  finishReason: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
  /** Raw upstream id — handy for forensics + audit linking. */
  upstreamMessageId: string | null;
}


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
): Promise<AnthropicCallResult> {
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
  if (input.system !== undefined)      body.system = input.system;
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


function extractResult(parsed: AnthropicResponseShape): AnthropicCallResult {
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
