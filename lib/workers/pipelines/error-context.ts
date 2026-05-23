// lib/workers/pipelines/error-context.ts
// ═══════════════════════════════════════════════════════════════════
// Build a structured log payload from any thrown value so all worker
// logger calls land with the same field names regardless of the error
// kind. The deploy worker catches errors from many surfaces:
//
//   • `WriteModeConfigError` — config-validation throws from the
//     write strategies. Has `.code` + `.columns`.
//   • `WorkspaceMismatchError` — cross-tenant guard throws. Has
//     `.context`, `.expectedWorkspaceId`, `.actualWorkspaceId`.
//   • Postgres driver errors — carry a `.code` (SQLSTATE) and the
//     standard `.message` / `.stack`.
//   • Node system errors — `.code` like `'ECONNRESET'`, `.errno`.
//   • Plain `Error` (programming bugs).
//   • Non-Error throws (string, object, unknown).
//
// Without normalisation, every catch site grew its own ad-hoc shape
// (`{error: err.message}` vs `{error: String(err)}` vs `{message: err}`)
// — grep'ing for a failure across the worker meant a tour of log
// formats. This helper collapses them into one canonical envelope.
// ═══════════════════════════════════════════════════════════════════

export interface ErrorContext {
  /** Class name (`'WriteModeConfigError'`, `'Error'`, etc.) when the
   *  throw carries one; absent for non-Error values. */
  errorName?: string;
  /** Human-readable message — always set, falls back to `String(err)`
   *  for non-Error throws. */
  errorMessage: string;
  /** SQLSTATE / Node system code (`'40P01'`, `'ECONNRESET'`,
   *  `'missing_primary_keys'`). Optional — only present when the
   *  thrown value carries one. */
  errorCode?: string;
  /** Stack trace when available. Useful for top-level worker
   *  failures that bubble up unexpectedly. */
  errorStack?: string;
}

/** Convert any thrown value into a structured logger payload. Safe
 *  for `null`, `undefined`, strings, numbers, plain objects, Error,
 *  and Error subclasses. */
export function errorContext(err: unknown): ErrorContext {
  if (err instanceof Error) {
    const ctx: ErrorContext = {
      errorName: err.name,
      errorMessage: err.message,
    };
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') {
      ctx.errorCode = String(code);
    }
    if (err.stack) {
      // Trim absurdly long stacks (rare PG errors emit hundreds of
      // lines through driver internals). 4KB is plenty for human
      // debugging and keeps log lines from blowing structured-log
      // size limits (Datadog default 256KB per entry, but per-field
      // limits are typically 25KB).
      ctx.errorStack = err.stack.length > 4096
        ? `${err.stack.slice(0, 4096)}…[truncated]`
        : err.stack;
    }
    return ctx;
  }
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const ctx: ErrorContext = {
      errorMessage: typeof e.message === 'string' ? e.message : safeString(err),
    };
    if (typeof e.name === 'string') ctx.errorName = e.name;
    if (typeof e.code === 'string' || typeof e.code === 'number') ctx.errorCode = String(e.code);
    return ctx;
  }
  return { errorMessage: safeString(err) };
}

function safeString(value: unknown): string {
  try {
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    if (typeof value === 'string') return value;
    return JSON.stringify(value) ?? String(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}
