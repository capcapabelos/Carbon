// lib/workers/pipelines/spec-patch.ts
// ═══════════════════════════════════════════════════════════════════
// Resilience layer around the deploy worker's spec-patch step. The
// patch (RMW the `spec` JSONB to stamp deployed-status fields on each
// pipeline_output node) runs AFTER materialise commits — so by the
// time we get here the produced datasets / object_types already exist
// in the DB. If the patch fails terminally, the artifacts are stranded
// (the canvas still shows the output as un-deployed and a future
// deploy would re-create them).
//
// What goes wrong in practice:
//   • Postgres deadlock (40P01) — the user's autosave PATCH grabbed
//     `pipelines` first and we lost the dance.
//   • Serialization conflict (40001) — same root cause under SERIALIZABLE.
//   • Connection-level blip (ECONNRESET, connection terminated) —
//     transient pool / network glitch.
//
// Strategy:
//   1. Classify the error — only retry on the codes above; everything
//      else (FK violation, syntax error, etc.) is a programming bug
//      and should fail loud.
//   2. Bounded exponential backoff — 100ms / 400ms / 1000ms total
//      ≈ 1.5s extra latency in the worst recoverable case.
//   3. Last-ditch failure bubbles up so the caller can stamp tasks
//      with `specPatchFailed=true` and let the panel surface a
//      "deploy succeeded but canvas is stale, refresh" chip.
// ═══════════════════════════════════════════════════════════════════

/** Postgres error codes worth retrying. Everything else is either a
 *  programming bug (constraint violation, syntax error) or a
 *  hard-failure that won't change on retry (out-of-memory, etc.). */
const RETRYABLE_PG_CODES = new Set([
  '40P01', // deadlock_detected
  '40001', // serialization_failure
]);

/** Connection-level errors surface as Node `code` strings, not PG
 *  SQLSTATE codes. These all map to "the connection blinked, try
 *  again on a fresh handle". */
const RETRYABLE_NODE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNREFUSED',
]);

/** Pure classifier — no side effects, no I/O. Exposed so tests can
 *  exercise the matrix without standing up a real pool. */
export function isRetryablePatchError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  if (typeof e.code === 'string') {
    if (RETRYABLE_PG_CODES.has(e.code)) return true;
    if (RETRYABLE_NODE_CODES.has(e.code)) return true;
  }
  if (typeof e.message === 'string') {
    const m = e.message.toLowerCase();
    if (m.includes('deadlock')) return true;
    if (m.includes('could not serialize')) return true;
    if (m.includes('connection terminated')) return true;
  }
  return false;
}

/** Backoff schedule in ms. Three attempts beyond the initial try:
 *  total worst-case wall time ≈ 1.5s. Exposed for testing — callers
 *  shouldn't need to know the exact cadence. */
export const RETRY_DELAYS_MS = [100, 400, 1000] as const;

export interface RunWithRetryOptions {
  /** Used for log correlation. */
  pipelineId: string;
  /** Sleep impl — `setTimeout` in prod, immediate in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Logger hook for retry attempts. Tests can capture; prod wires
   *  `workerLogger.warn`. */
  onRetry?: (attempt: number, error: unknown) => void;
}

/** Run `fn` with bounded exponential backoff on retryable errors.
 *  Returns whatever `fn` returns on success. Rethrows the last error
 *  on terminal failure (caller decides how to surface it). */
export async function runWithPatchRetry<T>(
  fn: () => Promise<T>,
  opts: RunWithRetryOptions,
): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === RETRY_DELAYS_MS.length || !isRetryablePatchError(err)) {
        break;
      }
      opts.onRetry?.(attempt + 1, err);
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
  throw lastError;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
