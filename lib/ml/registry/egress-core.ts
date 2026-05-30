// lib/ml/registry/egress-core.ts
//
// The single audited guarded-egress core. Gates the circuit breaker,
// re-validates the URL (SSRF), performs the clamped upstream fetch,
// classifies the outcome, and validates the response against a
// signature. Both call sites share it:
//
//   • the declarative external proxy (proxyExternal in the predict
//     route) — records the breaker inline (recordBreaker: true),
//   • the executable-external egress endpoint (POST /api/ml/egress) —
//     GATES only (recordBreaker: false); the per-predict aggregate is
//     recorded once on Node, and the executable path uses a separate
//     circuit keyspace via circuitKeySuffix.
//
// The result is neutral (no NextResponse, no envelope): each caller
// maps it to its own wire shape. Breaker accounting rules are computed
// here and exposed as `breakerAction` so a non-recording caller can
// report the aggregate.

import {
  CircuitBreaker,
  externalCircuitBreaker,
  externalCircuitKey,
} from './external-circuit-breaker';
import {
  UnsafeExternalUrlError,
  validateExternalUrl,
} from './external-url-guard';
import {
  type SchemaDriftError,
  validateUpstreamResponse,
} from './external-output-validator';
import type { ModelSignatureField } from './types';

export type BreakerAction = 'success' | 'failure' | 'none';

export interface GuardedEgressArgs {
  workspaceId: string;
  modelId: string;
  alias: string;
  method: string;
  url: string;
  /** Fully composed outbound headers — auth already attached by the
   *  caller (Node-side); the core forwards them verbatim. */
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  /** Declared output contract. Empty = permissive pass-through
   *  (validateUpstreamResponse self-gates on length 0). */
  signatureOutputs: readonly ModelSignatureField[];
  /** Separate circuit keyspace for the executable path (e.g. ':exec'),
   *  so a bad multi-call adapter can't DoS the declarative deployment. */
  circuitKeySuffix?: string;
  /** When true the core records the breaker outcome; when false it only
   *  GATES (the executable path records once per predict on Node). */
  recordBreaker?: boolean;
}

export interface GuardedEgressDeps {
  fetchImpl?: typeof fetch;
  breaker?: CircuitBreaker;
  validateUrl?: (url: string) => Promise<void>;
}

export type GuardedEgressResult =
  | { kind: 'circuit_open'; openSinceMs: number; openedAt: number; retryAfterSec: number }
  | {
      kind: 'guard_reject';
      code: string;
      reason?: string;
      message: string;
      httpStatus: number;
      breakerAction: BreakerAction;
    }
  | {
      kind: 'upstream';
      upstreamStatus: number;
      upstreamBody: unknown;
      upstreamText: string | null;
      breakerAction: BreakerAction;
    }
  | { kind: 'schema_drift'; errors: SchemaDriftError[]; breakerAction: 'failure' };

export async function performGuardedEgress(
  args: GuardedEgressArgs,
  deps: GuardedEgressDeps = {},
): Promise<GuardedEgressResult> {
  const breaker = deps.breaker ?? externalCircuitBreaker;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const validateUrl = deps.validateUrl ?? validateExternalUrl;
  const record = args.recordBreaker ?? false;

  const circuitKey =
    externalCircuitKey(args.workspaceId, args.modelId, args.alias) + (args.circuitKeySuffix ?? '');

  // 1. Circuit gate — no record; open returns immediately.
  const gate = breaker.attempt(circuitKey);
  if (!gate.allowed) {
    const retryAfterSec = Math.max(
      1,
      Math.ceil((breaker.config.openDurationMs - gate.openSinceMs) / 1000),
    );
    return { kind: 'circuit_open', openSinceMs: gate.openSinceMs, openedAt: gate.openedAt, retryAfterSec };
  }

  // 2. SSRF re-validate on every call (closes the rebind window).
  try {
    await validateUrl(args.url);
  } catch (err) {
    if (err instanceof UnsafeExternalUrlError) {
      // Never counts toward the breaker — the endpoint never responded.
      return {
        kind: 'guard_reject',
        code: 'EXTERNAL_URL_UNSAFE',
        reason: err.code,
        message: err.message,
        httpStatus: 502,
        breakerAction: 'none',
      };
    }
    throw err;
  }

  // 3. Clamped fetch.
  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(), args.timeoutMs);
  let upstreamStatus = 0;
  let upstreamBody: unknown = null;
  let upstreamText: string | null = null;
  try {
    const res = await fetchImpl(args.url, {
      method: args.method,
      headers: args.headers,
      body: args.method === 'GET' ? undefined : JSON.stringify(args.body),
      signal: ctrl.signal,
    });
    upstreamStatus = res.status;
    try {
      upstreamBody = await res.json();
    } catch {
      upstreamText = await res.text().catch(() => null);
    }
  } catch (err) {
    const aborted = (err as { name?: string }).name === 'AbortError';
    const code = aborted ? 'EXTERNAL_TIMEOUT' : 'EXTERNAL_NETWORK_ERROR';
    const httpStatus = aborted ? 504 : 502;
    if (record) breaker.recordFailure(circuitKey);
    return {
      kind: 'guard_reject',
      code,
      message: err instanceof Error ? err.message : 'unknown network error',
      httpStatus,
      breakerAction: 'failure',
    };
  } finally {
    clearTimeout(timeoutId);
  }

  // 4. Non-2xx upstream. 5xx → failure; 401/403 → none; other 4xx →
  // success (keeps a correctly-400ing endpoint from drifting open).
  if (upstreamStatus < 200 || upstreamStatus >= 300) {
    const breakerAction: BreakerAction =
      upstreamStatus >= 500
        ? 'failure'
        : upstreamStatus === 401 || upstreamStatus === 403
          ? 'none'
          : 'success';
    if (record) {
      if (breakerAction === 'failure') breaker.recordFailure(circuitKey);
      else if (breakerAction === 'success') breaker.recordSuccess(circuitKey);
    }
    return { kind: 'upstream', upstreamStatus, upstreamBody, upstreamText, breakerAction };
  }

  // 5. Schema validation (self-gates to {ok:true} when outputs empty).
  const validation = validateUpstreamResponse(upstreamBody, args.signatureOutputs);
  if (!validation.ok) {
    if (record) breaker.recordFailure(circuitKey);
    return { kind: 'schema_drift', errors: validation.errors, breakerAction: 'failure' };
  }

  // 6. Success.
  if (record) breaker.recordSuccess(circuitKey);
  return { kind: 'upstream', upstreamStatus, upstreamBody, upstreamText, breakerAction: 'success' };
}
