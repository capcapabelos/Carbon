// lib/ml/llm/openai-compatible.ts
//
// Adapter for OpenAI's Chat Completions API and any wire-compatible
// provider (xAI's Grok endpoint is a clone — same request body, same
// SSE event shape). Single adapter parameterised by `baseUrl` covers
// both. When Google or another provider with a different wire format
// lands, it gets its own file.
//
// What's different vs Anthropic:
//   - Path:    /v1/chat/completions (POST)
//   - Auth:    Authorization: Bearer <key>      (vs x-api-key)
//   - System:  inline in messages[] with role="system" (vs top-level)
//   - Caching: implicit — OpenAI auto-caches prefixes ≥1024 tokens
//              with no marker. Our cache_system / cache_context fields
//              are silent no-ops here (the SDK contract stays uniform).
//   - Stop:    finish_reason values are 'stop'|'length'|'tool_calls'|...
//              (preserved; callers branching by provider see native vocab)
//   - Errors:  { error: { type, message, code } } (vs Anthropic's
//              { type, error: { type, message } } wrapper)
//
// Why caching can't be ported: OpenAI's /v1/chat/completions silently
// errors with 400 if you send a `cache_control` field on a content
// block. Their caching is fully implicit; the SDK fields exist only
// for Anthropic's optimisation surface. Keeping the contract uniform
// means OpenAI callers can set cache_system without breaking — we
// just ignore it here.

import type { LLMCallResult, LLMMessage } from './types';


const DEFAULT_TIMEOUT_MS = 120_000;


// ──────────────────────────────────────────────────────────────────
// Public wire types
// ──────────────────────────────────────────────────────────────────


export type OpenAICompatibleProvider = 'openai' | 'xai';


/** Base URLs per OpenAI-compatible provider. Centralised so adding a
 *  new clone (e.g. DeepInfra, Mistral's Le Plateforme, etc.) is a
 *  one-liner here + a registry entry. */
const BASE_URL_BY_PROVIDER: Record<OpenAICompatibleProvider, string> = {
  openai: 'https://api.openai.com/v1',
  xai:    'https://api.x.ai/v1',
};


export interface OpenAICompatibleCallInput {
  /** Which compatible upstream to hit. Decides the baseURL + which env
   *  var the endpoint reads for the key. */
  provider: OpenAICompatibleProvider;
  /** Provider model id (e.g. 'gpt-4o', 'gpt-4o-mini', 'grok-3'). */
  model: string;
  /** Conversation history — same shape as Anthropic. System lands here
   *  as the first entry when set (the adapter prepends it). */
  messages: LLMMessage[];
  /** System prompt — surfaced as a system-role message at the head of
   *  the messages[] array (OpenAI's wire convention). */
  system?: string;
  /** Output token ceiling. Clamped at the registry / endpoint layer. */
  maxTokens: number;
  /** Same vocabulary as Anthropic — pass-through. */
  temperature?: number;
  /** Caller-supplied API key (set per-provider in env). */
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


export type OpenAIErrorKind =
  | 'INVALID_REQUEST'
  | 'AUTH_FAILED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'INVALID_RESPONSE';


export class OpenAIError extends Error {
  readonly kind: OpenAIErrorKind;
  readonly status: number;
  readonly upstreamBodyPreview: string;
  constructor(kind: OpenAIErrorKind, status: number, message: string, bodyPreview = '') {
    super(message);
    this.kind = kind;
    this.status = status;
    this.upstreamBodyPreview = bodyPreview;
  }
}


// ──────────────────────────────────────────────────────────────────
// Implementation
// ──────────────────────────────────────────────────────────────────


export async function callOpenAICompatible(
  input: OpenAICompatibleCallInput,
): Promise<LLMCallResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (input.signal) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  // OpenAI wire shape: system lives inside messages[] as the first
  // entry. We don't carry it on the top level like Anthropic.
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  if (input.system) {
    messages.push({ role: 'system', content: input.system });
  }
  for (const m of input.messages) {
    messages.push({ role: m.role, content: m.content });
  }

  const body: Record<string, unknown> = {
    model: input.model,
    messages,
    max_tokens: input.maxTokens,
  };
  if (input.temperature !== undefined) {
    body.temperature = input.temperature;
  }

  const url = `${BASE_URL_BY_PROVIDER[input.provider]}/chat/completions`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      if (input.signal?.aborted) {
        throw new OpenAIError('NETWORK', 0, 'request aborted by caller');
      }
      throw new OpenAIError('TIMEOUT', 0, `upstream timed out after ${timeoutMs}ms`);
    }
    throw new OpenAIError(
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

  let parsed: OpenAIResponseShape;
  try {
    parsed = JSON.parse(bodyText) as OpenAIResponseShape;
  } catch {
    throw new OpenAIError(
      'INVALID_RESPONSE',
      response.status,
      'response body was not valid JSON',
      bodyText.slice(0, 400),
    );
  }

  return extractResult(parsed);
}


// ──────────────────────────────────────────────────────────────────
// Wire shape (OpenAI Chat Completions response)
// ──────────────────────────────────────────────────────────────────


interface OpenAIChoice {
  index?: number;
  message?: {
    role?: string;
    content?: string | null;
  };
  finish_reason?: string;
}

interface OpenAIResponseShape {
  id?: string;
  object?: string;
  choices?: OpenAIChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    /** OpenAI's implicit-cache report sits under prompt_tokens_details
     *  rather than at the top level (unlike Anthropic). */
    prompt_tokens_details?: {
      cached_tokens?: number;
    };
  };
}


function extractResult(parsed: OpenAIResponseShape): LLMCallResult {
  // OpenAI returns one choice per `n` parameter (default 1). We only
  // request n=1 (default), so taking choices[0] is safe. tool_calls
  // responses come through as `message.content: null` — we surface "" so
  // the SDK's text field stays a string and the caller can branch on
  // finish_reason if they need tool-use semantics.
  const choice = parsed.choices?.[0];
  const text = choice?.message?.content ?? '';

  return {
    text,
    finishReason: choice?.finish_reason ?? 'unknown',
    usage: {
      promptTokens:       parsed.usage?.prompt_tokens     ?? 0,
      completionTokens:   parsed.usage?.completion_tokens ?? 0,
      // OpenAI reports cached tokens distinct from cache writes — they
      // don't surface a "write" count. We map cached_tokens to read so
      // dashboards reflect "what was hit"; write stays 0.
      cacheReadTokens:    parsed.usage?.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWriteTokens:   0,
    },
    upstreamMessageId: parsed.id ?? null,
  };
}


function mapNon2xx(status: number, bodyText: string): OpenAIError {
  // OpenAI's error envelope: { error: { type, message, code, param } }
  let message = bodyText.slice(0, 400);
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    if (parsed.error?.message) message = parsed.error.message;
  } catch {
    // Non-JSON body — keep preview.
  }

  if (status === 400) return new OpenAIError('INVALID_REQUEST', status, message, bodyText.slice(0, 400));
  if (status === 401) return new OpenAIError('AUTH_FAILED',     status, message, bodyText.slice(0, 400));
  if (status === 403) return new OpenAIError('FORBIDDEN',       status, message, bodyText.slice(0, 400));
  if (status === 429) return new OpenAIError('RATE_LIMITED',    status, message, bodyText.slice(0, 400));
  if (status >= 500)  return new OpenAIError('UPSTREAM_ERROR',  status, message, bodyText.slice(0, 400));
  return new OpenAIError('INVALID_REQUEST', status, message, bodyText.slice(0, 400));
}
