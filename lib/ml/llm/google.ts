// lib/ml/llm/google.ts
//
// Adapter for Google's Gemini generateContent API. Distinct wire
// shape from Anthropic and OpenAI — translation happens both ways.
//
// Inbound translation (LLMMessage → Gemini contents):
//   - role 'assistant' → 'model'  (Gemini's vocab for the LLM's role)
//   - content: string  → parts: [{text: string}]
//   - system prompt    → systemInstruction: {parts: [{text}]} (top-level)
//   - max_tokens       → generationConfig.maxOutputTokens
//   - temperature      → generationConfig.temperature
//
// Outbound translation (Gemini → LLMCallResult):
//   - candidates[0].content.parts[*].text → flat text string
//   - finishReason: 'STOP'|'MAX_TOKENS'|'SAFETY'|...  preserved as-is
//   - usageMetadata.promptTokenCount / candidatesTokenCount → usage
//   - usageMetadata.cachedContentTokenCount               → cacheReadTokens
//
// Auth: Google accepts the key either as a query param or the
// x-goog-api-key header. We use the header — cleaner separation from
// the URL + no leakage in access logs that strip query strings.
//
// Caching (PR4): the `cache_system` / `cache_context` SDK fields are
// silent no-ops here. Gemini caching requires creating a separate
// cachedContents resource via a different API; deferred to PR4.1.

import type { LLMCallResult, LLMMessage } from './types';


const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_TIMEOUT_MS = 120_000;


// ──────────────────────────────────────────────────────────────────
// Public wire types
// ──────────────────────────────────────────────────────────────────


export interface GoogleCallInput {
  /** Gemini model id (e.g. 'gemini-2.0-flash'). The user-facing id
   *  ('GoogleGemini_3_Flash') is resolved by the registry before
   *  reaching here. */
  model: string;
  messages: LLMMessage[];
  /** System prompt — lands as top-level `systemInstruction` in the
   *  Gemini wire body, NOT inside contents[]. */
  system?: string;
  maxTokens: number;
  /** Same scale as other providers (0..2 inclusive). */
  temperature?: number;
  /** Caller-supplied API key — read from process.env.GOOGLE_API_KEY
   *  at the endpoint layer, threaded here. */
  apiKey: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}


// ──────────────────────────────────────────────────────────────────
// Errors
// ──────────────────────────────────────────────────────────────────


export type GoogleErrorKind =
  | 'INVALID_REQUEST'
  | 'AUTH_FAILED'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'INVALID_RESPONSE'
  | 'BLOCKED';  // safety / recitation rejection — Gemini-specific


export class GoogleError extends Error {
  readonly kind: GoogleErrorKind;
  readonly status: number;
  readonly upstreamBodyPreview: string;
  constructor(kind: GoogleErrorKind, status: number, message: string, bodyPreview = '') {
    super(message);
    this.kind = kind;
    this.status = status;
    this.upstreamBodyPreview = bodyPreview;
  }
}


// ──────────────────────────────────────────────────────────────────
// Implementation
// ──────────────────────────────────────────────────────────────────


export async function callGoogle(
  input: GoogleCallInput,
): Promise<LLMCallResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (input.signal) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const body = buildRequestBody(input);
  const url = `${GEMINI_BASE}/models/${encodeURIComponent(input.model)}:generateContent`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': input.apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      if (input.signal?.aborted) {
        throw new GoogleError('NETWORK', 0, 'request aborted by caller');
      }
      throw new GoogleError('TIMEOUT', 0, `upstream timed out after ${timeoutMs}ms`);
    }
    throw new GoogleError(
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

  let parsed: GeminiResponseShape;
  try {
    parsed = JSON.parse(bodyText) as GeminiResponseShape;
  } catch {
    throw new GoogleError(
      'INVALID_RESPONSE',
      response.status,
      'response body was not valid JSON',
      bodyText.slice(0, 400),
    );
  }

  return extractResult(parsed);
}


// ──────────────────────────────────────────────────────────────────
// Request body builder
// ──────────────────────────────────────────────────────────────────


/** Translate our generic shape into Gemini's contents/parts/role
 *  vocabulary. Exported for tests + symmetry with the streaming
 *  adapter (which builds the same body shape). */
export function buildRequestBody(input: GoogleCallInput): Record<string, unknown> {
  // Translate role assistant → model. Drop empty content blocks (rare
  // but possible in upstream-truncated histories) so Gemini doesn't
  // reject the request with a parts-validation error.
  const contents = input.messages
    .filter((m) => m.content.length > 0)
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: input.maxTokens,
  };
  if (input.temperature !== undefined) {
    generationConfig.temperature = input.temperature;
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  };
  if (input.system && input.system.length > 0) {
    body.systemInstruction = { parts: [{ text: input.system }] };
  }
  return body;
}


// ──────────────────────────────────────────────────────────────────
// Wire shape (Gemini generateContent response)
// ──────────────────────────────────────────────────────────────────


interface GeminiPart {
  text?: string;
}

interface GeminiContent {
  role?: string;
  parts?: GeminiPart[];
}

interface GeminiCandidate {
  content?: GeminiContent;
  finishReason?: string;
  /** Set only on safety/recitation blocks — empty content but a
   *  non-success finishReason like SAFETY / RECITATION. */
  safetyRatings?: unknown[];
}

interface GeminiResponseShape {
  candidates?: GeminiCandidate[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    totalTokenCount?: number;
  };
  /** Some responses include only `id` at the top level (rare). */
  responseId?: string;
}


function extractResult(parsed: GeminiResponseShape): LLMCallResult {
  // Gemini supports n>1 (candidate_count); we only request n=1 (the
  // default) so candidates[0] is the only result. If the response is
  // empty because of a safety block, candidates[0] still exists with
  // an empty parts array and a SAFETY finish reason — the text comes
  // through as "" and the caller can branch on finishReason.
  const candidate = parsed.candidates?.[0];
  const text = (candidate?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('');

  return {
    text,
    finishReason: candidate?.finishReason ?? 'unknown',
    usage: {
      promptTokens:       parsed.usageMetadata?.promptTokenCount        ?? 0,
      completionTokens:   parsed.usageMetadata?.candidatesTokenCount    ?? 0,
      // Gemini reports cached input tokens — write tokens are billed at
      // cache-creation time on a separate API; we don't see them here.
      cacheReadTokens:    parsed.usageMetadata?.cachedContentTokenCount ?? 0,
      cacheWriteTokens:   0,
    },
    upstreamMessageId: parsed.responseId ?? null,
  };
}


function mapNon2xx(status: number, bodyText: string): GoogleError {
  // Gemini's error envelope: { error: { code, message, status, details } }
  let message = bodyText.slice(0, 400);
  let upstreamStatus: string | undefined;
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed.error?.message) message = parsed.error.message;
    upstreamStatus = parsed.error?.status;
  } catch {
    // Non-JSON — keep preview.
  }

  if (status === 400) {
    // Gemini returns 400 for safety-blocked prompts too; distinguish
    // when the upstream status field is SAFETY or recitation, so the
    // SDK can surface a useful error vs a generic INVALID_REQUEST.
    if (upstreamStatus === 'INVALID_ARGUMENT' && /safety|recit|blocked/i.test(message)) {
      return new GoogleError('BLOCKED', status, message, bodyText.slice(0, 400));
    }
    return new GoogleError('INVALID_REQUEST', status, message, bodyText.slice(0, 400));
  }
  if (status === 401) return new GoogleError('AUTH_FAILED',  status, message, bodyText.slice(0, 400));
  if (status === 403) return new GoogleError('FORBIDDEN',    status, message, bodyText.slice(0, 400));
  if (status === 429) return new GoogleError('RATE_LIMITED', status, message, bodyText.slice(0, 400));
  if (status >= 500)  return new GoogleError('UPSTREAM_ERROR', status, message, bodyText.slice(0, 400));
  return new GoogleError('INVALID_REQUEST', status, message, bodyText.slice(0, 400));
}
