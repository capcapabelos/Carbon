// lib/ml/registry/external-circuit-breaker.ts
//
// EH-2.3 — Per-endpoint circuit breaker for the external proxy.
//
// State machine (per circuit key):
//
//   closed     ── N consecutive failures ─→  open
//   open       ── openDurationMs elapsed ──→ half_open
//   half_open  ── 1 success ─────────────→  closed
//   half_open  ── 1 failure ─────────────→  open  (with fresh openedAt)
//
// While 'open', `attempt(key)` returns `{ allowed: false }` immediately
// — the proxy never touches the upstream. When the open window elapses
// the next `attempt(key)` returns `{ allowed: true }` and transitions
// the circuit to half_open; whichever caller wins records the success
// or failure that decides re-close vs re-open. There's no explicit
// "one in-flight at a time" lock for half_open in this implementation
// — we accept that two concurrent probes can race; the failure path
// just re-opens with a fresh timer, so the worst case is one extra
// upstream hit per cycle, which is negligible at human-scale traffic.
//
// State persistence — in-process Map keyed by `${workspaceId}:${modelId}:${alias}`.
// That matches Foundry-parity isolation: one workspace's bad endpoint
// can't trip another workspace's circuit. On Vercel each lambda has
// its own state; that's a known limitation we accept for the MVP.
// EH-3 will move the state to Redis when traffic warrants it.
//
// Failures that count toward the threshold:
//   • Timeouts (EXTERNAL_TIMEOUT)
//   • Network errors (EXTERNAL_NETWORK_ERROR)
//   • 5xx upstream HTTP (EXTERNAL_HTTP_5xx)
//   • Schema drift (EXTERNAL_SCHEMA_DRIFT) — the upstream is healthy
//     in the connectivity sense but is shipping garbage; either way
//     short-circuiting protects downstream consumers.
//
// Failures that DO NOT count:
//   • 4xx other than 401/403 — caller payload issue, not endpoint health
//   • 401/403 — auth misconfig; the endpoint is healthy, the operator
//     just has the wrong token. Tripping the breaker here would hide
//     a fixable config issue.


// ──────────────────────────────────────────────────────────────────
// Public types
// ──────────────────────────────────────────────────────────────────


export type CircuitStatus = 'closed' | 'open' | 'half_open';


export interface CircuitState {
  status:              CircuitStatus;
  consecutiveFailures: number;
  /** Wall-clock ms when the circuit last opened. null when closed. */
  openedAt:            number | null;
}


/** Attempt result. When `allowed: false`, `openSinceMs` lets the
 *  caller surface a precise Retry-After header. */
export type AttemptResult =
  | { allowed: true; status: CircuitStatus }
  | { allowed: false; openSinceMs: number; openedAt: number };


export interface CircuitConfig {
  /** Failures-in-a-row needed to flip closed → open. */
  failureThreshold: number;
  /** How long the circuit stays open before the next attempt is
   *  allowed (which transitions it to half_open). */
  openDurationMs:   number;
}


export const DEFAULT_CIRCUIT_CONFIG: CircuitConfig = {
  failureThreshold: 5,
  openDurationMs:   30_000,
};


// ──────────────────────────────────────────────────────────────────
// CircuitBreaker
// ──────────────────────────────────────────────────────────────────


export class CircuitBreaker {
  private readonly states = new Map<string, CircuitState>();

  constructor(
    public readonly config: CircuitConfig = DEFAULT_CIRCUIT_CONFIG,
    private readonly now: () => number = Date.now,
  ) {}

  /** Inspect the circuit's current state. Read-only; never mutates. */
  inspect(key: string): CircuitState {
    return this.states.get(key) ?? cleanState();
  }

  /** Decide whether the caller may make the outbound request. Mutates
   *  state when the open window has elapsed (open → half_open). */
  attempt(key: string): AttemptResult {
    const state = this.states.get(key) ?? cleanState();
    if (state.status === 'closed') {
      return { allowed: true, status: 'closed' };
    }
    if (state.status === 'open') {
      const now = this.now();
      const openedAt = state.openedAt ?? now;
      if (now - openedAt < this.config.openDurationMs) {
        return { allowed: false, openSinceMs: now - openedAt, openedAt };
      }
      // Window elapsed — transition to half_open and let the caller
      // probe once.
      const next: CircuitState = {
        status:              'half_open',
        consecutiveFailures: state.consecutiveFailures,
        openedAt:            state.openedAt,
      };
      this.states.set(key, next);
      return { allowed: true, status: 'half_open' };
    }
    // half_open — always allow probes. Concurrent probes race; the
    // first to record decides.
    return { allowed: true, status: 'half_open' };
  }

  /** Record a successful upstream call. */
  recordSuccess(key: string): void {
    // closed/half_open success → reset to clean closed.
    this.states.set(key, cleanState());
  }

  /** Record a failed upstream call. Trips the circuit when the
   *  consecutive-failure threshold is reached, or re-opens it if
   *  the failure happened during the half_open probe. */
  recordFailure(key: string): void {
    const prev = this.states.get(key) ?? cleanState();
    if (prev.status === 'half_open') {
      // Probe failed → re-open with a fresh timer.
      this.states.set(key, {
        status:              'open',
        consecutiveFailures: prev.consecutiveFailures + 1,
        openedAt:            this.now(),
      });
      return;
    }
    const next = prev.consecutiveFailures + 1;
    if (next >= this.config.failureThreshold) {
      this.states.set(key, {
        status:              'open',
        consecutiveFailures: next,
        openedAt:            this.now(),
      });
      return;
    }
    this.states.set(key, {
      status:              'closed',
      consecutiveFailures: next,
      openedAt:            null,
    });
  }

  /** Wipe all state. Intended for unit tests + a `/admin/circuit-reset`
   *  affordance we'll wire up alongside the EH-3 dashboard. */
  reset(): void {
    this.states.clear();
  }
}


// ──────────────────────────────────────────────────────────────────
// Key derivation
// ──────────────────────────────────────────────────────────────────


/** Canonical circuit key for the external proxy. `(workspace, model,
 *  alias)` matches the ml_model_aliases row identity — one circuit
 *  per deployed alias per tenant. */
export function externalCircuitKey(
  workspaceId: string,
  modelId:     string,
  alias:       string,
): string {
  return `${workspaceId}:${modelId}:${alias}`;
}


// ──────────────────────────────────────────────────────────────────
// Predict-route default singleton
// ──────────────────────────────────────────────────────────────────


/** Singleton consumed by the predict proxy. Tests should reset it
 *  between cases via `externalCircuitBreaker.reset()`. */
export const externalCircuitBreaker = new CircuitBreaker();


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function cleanState(): CircuitState {
  return { status: 'closed', consecutiveFailures: 0, openedAt: null };
}
