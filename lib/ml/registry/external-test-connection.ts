// lib/ml/registry/external-test-connection.ts
//
// EH-2.1 — "Test connection" probe for external endpoints.
//
// Why it exists:
//   Today the operator can save an external_config and only discovers
//   their URL/auth/headers are wrong at /predict time. By that point
//   real callers are getting 4xx/5xx. This probe replaces the
//   discovery loop with a single button click before saving.
//
// What the probe DOES:
//   1. Validates the URL via EH-1.2's SSRF guard (same blocklist as
//      register + serve).
//   2. Constructs the same outbound headers + auth that proxyExternal
//      uses, so the probe exercises the exact code path that /predict
//      will take.
//   3. POSTs a tiny canonical body (`{ instances: [{}] }`) with a
//      5-second timeout and an `X-Node-Connection-Test: 1` header so
//      the operator can log/skip it on their side.
//   4. Maps the upstream result to a structured `kind` discriminating
//      between connectivity, auth, and application-level outcomes.
//
// What the probe DOES NOT do:
//   • Persist anything. The version row is only created by the
//     existing register endpoint after the user confirms the test.
//   • Validate that the model output shape matches `signature.outputs`
//     — that's EH-2.2's job. This probe answers "is the endpoint
//     reachable + authenticated?", not "is the contract correct?".
//   • Retry. One shot, one verdict.

import {
  UnsafeExternalUrlError,
  validateExternalUrl,
} from './external-url-guard';
import type { ExternalConfig } from './types';


/** Discriminating result kind. The UI renders different copy / icons
 *  per kind, so keep the enum stable. */
export type TestConnectionKind =
  | 'ok'
  | 'unsafe_url'
  | 'timeout'
  | 'network_error'
  | 'auth_invalid'
  | 'upstream_error'
  | 'reachable_but_rejected'
  | 'invalid_config';


export interface TestConnectionResult {
  ok:           boolean;
  kind:         TestConnectionKind;
  message:      string;
  /** Upstream HTTP status when we reached the host. Omitted when the
   *  guard rejected the URL before any network I/O. */
  statusCode?:  number;
  /** Round-trip latency in ms. Set whenever a request was attempted
   *  (success, timeout, or network error). */
  latencyMs?:   number;
  /** Reason code from the SSRF guard, populated only when
   *  kind === 'unsafe_url'. */
  unsafeReason?: string;
}


export interface RunTestConnectionOptions {
  /** Hard cap on the round-trip. Default 5_000 ms — short enough that
   *  the UI feels snappy, long enough to cover a cold-start endpoint. */
  timeoutMs?: number;
  /** Now-provider for latency measurement. Defaults to
   *  `() => Date.now()`. Tests inject a deterministic clock. */
  now?: () => number;
  /** Fetch implementation. Defaults to global `fetch`. Tests inject a
   *  recording mock. */
  fetchImpl?: typeof fetch;
}


const DEFAULT_TIMEOUT_MS = 5_000;
const PROBE_HEADER_NAME  = 'X-Node-Connection-Test';
const PROBE_HEADER_VALUE = '1';


/** Run the probe against `cfg` and return a structured result. Never
 *  throws — every outcome is a `TestConnectionResult`. */
export async function runTestConnection(
  cfg: ExternalConfig,
  opts: RunTestConnectionOptions = {},
): Promise<TestConnectionResult> {
  const now = opts.now ?? (() => Date.now());
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // ── 1. Cheap config validation ────────────────────────────────────
  if (!cfg.url || typeof cfg.url !== 'string') {
    return {
      ok: false,
      kind: 'invalid_config',
      message: 'external_config.url is required',
    };
  }

  // ── 2. SSRF guard (same rules as register + predict) ─────────────
  try {
    await validateExternalUrl(cfg.url);
  } catch (err) {
    if (err instanceof UnsafeExternalUrlError) {
      return {
        ok: false,
        kind: 'unsafe_url',
        message: err.message,
        unsafeReason: err.code,
      };
    }
    return {
      ok: false,
      kind: 'invalid_config',
      message: err instanceof Error ? err.message : 'unknown URL guard error',
    };
  }

  // ── 3. Outbound headers — mirror proxyExternal ───────────────────
  const headers: Record<string, string> = {
    'Content-Type':      'application/json',
    [PROBE_HEADER_NAME]: PROBE_HEADER_VALUE,
    ...(cfg.headers ?? {}),
  };
  if (cfg.authType === 'bearer' && cfg.authToken) {
    headers['Authorization'] = `Bearer ${cfg.authToken}`;
  } else if (cfg.authType === 'basic' && cfg.authToken) {
    headers['Authorization'] = `Basic ${cfg.authToken}`;
  }

  const method = cfg.method ?? 'POST';
  const probeBody = method === 'GET' ? undefined : JSON.stringify({ instances: [{}] });

  // ── 4. One-shot probe ────────────────────────────────────────────
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = now();
  let status: number;
  let response: Response;
  try {
    response = await fetchImpl(cfg.url, {
      method,
      headers,
      body:   probeBody,
      signal: controller.signal,
    });
    status = response.status;
  } catch (err) {
    const latencyMs = now() - startedAt;
    const aborted = (err as { name?: string }).name === 'AbortError';
    if (aborted) {
      return {
        ok: false,
        kind: 'timeout',
        message: `probe timed out after ${timeoutMs}ms`,
        latencyMs,
      };
    }
    return {
      ok: false,
      kind: 'network_error',
      message: err instanceof Error ? err.message : 'unknown network error',
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
  const latencyMs = now() - startedAt;

  // ── 5. Map the upstream status to a discriminating kind ──────────
  return classifyProbeStatus(status, latencyMs);
}


/** Pure mapping from upstream status to `TestConnectionResult`.
 *  Exported so a future synthetic-response test can pin it directly
 *  without spinning up a fake server. */
export function classifyProbeStatus(
  status: number,
  latencyMs: number,
): TestConnectionResult {
  if (status >= 200 && status < 300) {
    return {
      ok: true,
      kind: 'ok',
      message: `endpoint reached and responded ${status}`,
      statusCode: status,
      latencyMs,
    };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      kind: 'auth_invalid',
      message: `endpoint returned ${status} — check authType/authToken`,
      statusCode: status,
      latencyMs,
    };
  }
  if (status >= 500) {
    return {
      ok: false,
      kind: 'upstream_error',
      message: `endpoint reached but returned ${status}`,
      statusCode: status,
      latencyMs,
    };
  }
  // Any other 4xx — connectivity + auth are OK; the endpoint is just
  // refusing OUR test payload. That's typically a contract issue
  // (their endpoint expects a different body), not a deployment
  // blocker. Report as ok=false but tag it differently so the UI can
  // hint "connectivity is fine, your endpoint rejected the test
  // payload — try a real call".
  return {
    ok: false,
    kind: 'reachable_but_rejected',
    message:
      `endpoint reached but returned ${status} for our canonical probe `
      + `body (your endpoint may expect a different request shape)`,
    statusCode: status,
    latencyMs,
  };
}
