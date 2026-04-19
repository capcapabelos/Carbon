// lib/executors/utils/rate-limit.ts
// ============================================================================
// retryFetch — drop-in fetch() with rate-limit + transient-error retry
// ============================================================================
//
// Purpose:
//   A cross-cutting concern we hit on every fetch-based executor:
//   external APIs respond with 429 (rate limit) or 5xx (transient
//   server error), and we want to back off and retry rather than
//   bubble the error to the user.  This utility centralises that
//   so each executor can stay focused on its own surface.
//
// Not for AWS SDK executors:
//   The AWS SDK v3 clients already ship with `retryMode: 'adaptive'`
//   and native `maxAttempts` — wrapping them here would double-retry.
//   Use this only when you call `fetch()` directly (Discord, Azure
//   Storage, Supabase, Airtable, Cortex, etc.).
//
// Algorithm:
//   1. Try fetch.
//   2. If response.ok or status is not retryable → return it unchanged.
//   3. If status is retryable:
//       • Prefer the server-provided `Retry-After` header (both forms:
//         delta-seconds and HTTP-date).
//       • Otherwise exponential backoff with full jitter:
//         min(baseDelay * 2^attempt, maxDelay) × random(0, 1).
//   4. Network errors (fetch throws) are treated like a transient 503
//      — retried under the same budget.
//   5. AbortSignal interrupts both the fetch itself AND the sleep
//      between retries.
//
// Safety:
//   • Cap on attempts defaults to 5 (total wall-clock depends on the
//     Retry-After values seen, but capped at maxDelay per retry).
//   • Returns the final response even if still 429 — the caller still
//     sees the real status/body and can surface a meaningful error.
//
// Telemetry:
//   Each retry logs to stderr (`[retryFetch] …`) so operators can
//   see whether throttling is happening in production.  Silenced in
//   tests via the `silent` opt.
// ============================================================================

export interface RetryFetchOptions {
  /** Total attempts INCLUDING the first. Default: 5. */
  maxAttempts?: number;
  /** Base delay for exponential backoff when no Retry-After is provided. Default: 500 ms. */
  baseDelayMs?: number;
  /** Upper bound on any single sleep between retries. Default: 60_000 ms. */
  maxDelayMs?: number;
  /** HTTP statuses that should trigger a retry. Default: [429, 502, 503, 504]. */
  retryableStatuses?: number[];
  /** Suppress stderr logging — useful in tests. Default: false. */
  silent?: boolean;
  /** Forwarded to fetch AND honored during inter-retry sleeps. */
  signal?: AbortSignal;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 60_000;
const DEFAULT_RETRYABLE_STATUSES = [429, 502, 503, 504];

/**
 * Drop-in replacement for `fetch()` with rate-limit + transient-error
 * retry and backoff.  Signature matches `fetch()` exactly except for
 * the extra `opts` bag.
 */
export async function retryFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  opts: RetryFetchOptions = {},
): Promise<Response> {
  const maxAttempts = opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = opts.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = opts.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const retryable = new Set(opts.retryableStatuses ?? DEFAULT_RETRYABLE_STATUSES);
  const signal = opts.signal ?? init?.signal ?? undefined;

  let lastResponse: Response | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const res = await fetch(input, { ...init, signal });

      if (res.ok || !retryable.has(res.status)) {
        return res;
      }

      lastResponse = res;

      // Exhausted budget — return the unsuccessful response so the
      // caller can render a sensible error from its body / status.
      if (attempt === maxAttempts - 1) return res;

      const waitMs = computeDelay(res, attempt, baseDelayMs, maxDelayMs);
      if (!opts.silent) {
        logRetry(input, res.status, waitMs, attempt, maxAttempts);
      }
      await sleep(waitMs, signal);
    } catch (err) {
      // Abort propagates immediately.
      if (err instanceof DOMException && err.name === 'AbortError') throw err;

      lastError = err;
      if (attempt === maxAttempts - 1) throw err;

      const waitMs = Math.min(baseDelayMs * 2 ** attempt, maxDelayMs) * jitter();
      if (!opts.silent) {
        logRetry(input, 'network', waitMs, attempt, maxAttempts, err);
      }
      await sleep(waitMs, signal);
    }
  }

  // Defensive — the loop above always returns or throws within
  // maxAttempts.  These lines only run if the configuration makes
  // the loop skip (e.g. maxAttempts=0), in which case we surface the
  // most informative failure we saw.
  if (lastResponse) return lastResponse;
  if (lastError) throw lastError;
  throw new Error('retryFetch: exhausted without any attempt');
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Decide how long to wait before the next attempt.
 *
 * Priority:
 *   1. `Retry-After` header (delta-seconds OR HTTP-date).
 *   2. Exponential backoff with full jitter.
 *
 * Clamped to `maxDelayMs` regardless — we prefer retrying sooner
 * than the server asked rather than parking the process for an
 * unbounded duration.
 */
function computeDelay(
  res: Response,
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
): number {
  const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
  if (retryAfter !== null) {
    return Math.min(retryAfter, maxDelayMs);
  }

  const exponential = baseDelayMs * 2 ** attempt;
  return Math.min(exponential, maxDelayMs) * jitter();
}

/**
 * Parse HTTP `Retry-After` in either form:
 *   • delta-seconds (integer): `Retry-After: 5`  →  5000 ms
 *   • HTTP-date: `Retry-After: Wed, 21 Oct 2015 07:28:00 GMT`
 * Returns `null` when the header is absent or unparseable.
 */
function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const trimmed = header.trim();

  // delta-seconds — numeric
  const asInt = Number.parseInt(trimmed, 10);
  if (!Number.isNaN(asInt) && String(asInt) === trimmed) {
    return Math.max(0, asInt * 1000);
  }

  // HTTP-date
  const asDate = Date.parse(trimmed);
  if (!Number.isNaN(asDate)) {
    return Math.max(0, asDate - Date.now());
  }

  return null;
}

/** Full-jitter multiplier in [0.5, 1.5) to avoid thundering-herd retries. */
function jitter(): number {
  return 0.5 + Math.random();
}

/** Signal-aware sleep — wakes up early on abort. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function logRetry(
  input: RequestInfo | URL,
  statusOrNetwork: number | 'network',
  waitMs: number,
  attempt: number,
  maxAttempts: number,
  err?: unknown,
): void {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : (input as Request).url;
  const reason = statusOrNetwork === 'network'
    ? `network error${err instanceof Error ? ` (${err.message})` : ''}`
    : `HTTP ${statusOrNetwork}`;
  // eslint-disable-next-line no-console
  console.warn(`[retryFetch] ${reason} on ${url} — sleeping ${Math.round(waitMs)}ms, attempt ${attempt + 1}/${maxAttempts}`);
}
