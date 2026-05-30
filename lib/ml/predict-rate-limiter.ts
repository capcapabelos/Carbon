// lib/ml/predict-rate-limiter.ts
//
// EH-3.1 — Per-workspace rate limiter for /api/ml/predict.
//
// Why we reuse the existing primitive:
//   `lib/executors/resilience/RateLimiter` is the Redis-backed token
//   bucket the rest of the platform uses (connector wrappers, action
//   types). It's Lua-atomic, fail-open on Redis outage, and already
//   battle-tested. Spawning a second limiter for the ML predict path
//   would split the operational surface for no gain. This module is
//   a thin wrapper that:
//     1. Pins the service-tag to 'ml-predict' so the key namespace is
//        unambiguous (Redis: `rl:ml-predict:<workspace_id>:tokens`).
//     2. Exposes a clean check function the predict route calls before
//        any DB work.
//     3. Centralises the defaults so they're greppable and tweakable
//        in one place.
//
// Granularity:
//   Per (workspaceId). Coarse enough that one workspace can saturate
//   our quota cleanly, fine enough that one noisy customer can't take
//   down another. Per-alias granularity is an EH-4 refinement when a
//   real workspace shows traffic patterns that justify the schema bump.
//
// Defaults:
//   60-token burst, 1/sec refill ⇒ 60 instant predicts then 60/min
//   sustained. Matches the rest of the platform's wrapper defaults so
//   operators have one number to remember.
//
// Fail-open:
//   When Redis is unreachable the RateLimiter returns
//   `allowed=true, remaining=capacity`. We propagate that — preferring
//   a brief excess (caught downstream by the breaker + audit log) to
//   denying legitimate predict traffic during an infra hiccup.

import { getRedisConnection } from '@/lib/queues/redis';
import { RateLimiter, type RateLimitStatus } from '@/lib/executors/resilience';


// ── Defaults ─────────────────────────────────────────────────────


/** Burst tokens — how many predicts a workspace can fire back-to-back
 *  before the bucket needs to refill. */
export const DEFAULT_PREDICT_RL_CAPACITY = 60;

/** Sustained tokens per second — at steady state this caps the
 *  workspace at 60 predicts/minute, 3600 predicts/hour. */
export const DEFAULT_PREDICT_RL_REFILL_PER_SECOND = 1;


// ── Singleton ────────────────────────────────────────────────────


let _limiter: RateLimiter | null = null;


function getLimiter(): RateLimiter {
  if (_limiter) return _limiter;
  _limiter = new RateLimiter(getRedisConnection(), {
    capacity:        DEFAULT_PREDICT_RL_CAPACITY,
    refillPerSecond: DEFAULT_PREDICT_RL_REFILL_PER_SECOND,
  });
  return _limiter;
}


// ── Public API ───────────────────────────────────────────────────


export interface PredictRateLimitInput {
  workspaceId: string;
  /** Optional per-call overrides. The route doesn't use these today;
   *  they exist so an org-level quota table (EH-4) can read tighter /
   *  looser values per workspace tier (e.g. "enterprise" gets 600
   *  capacity / 10 refill). */
  capacity?:        number;
  refillPerSecond?: number;
  /** Cost in tokens this call consumes. Default 1 — but a bulk predict
   *  with N instances could pass `cost: N` to charge proportionally.
   *  We don't enable that by default because it would double-bill on
   *  retries; the route uses `cost: 1`. */
  cost?: number;
}


/** Check-and-consume one token from the workspace's predict bucket.
 *
 *  Returns `RateLimitStatus` — caller inspects `allowed` and either
 *  proceeds (allowed=true) or returns 429 with `Retry-After:
 *  ceil(retryAfterMs / 1000)`.
 *
 *  Never throws. Fail-open under Redis outage. */
export async function checkPredictRateLimit(
  input: PredictRateLimitInput,
): Promise<RateLimitStatus> {
  const limiter = getLimiter();
  const overrides: Parameters<typeof limiter.checkAndConsume>[2] = {};
  if (input.capacity        !== undefined) overrides.capacity        = input.capacity;
  if (input.refillPerSecond !== undefined) overrides.refillPerSecond = input.refillPerSecond;
  if (input.cost            !== undefined) overrides.cost            = input.cost;
  return limiter.checkAndConsume(
    'ml-predict',
    input.workspaceId,
    overrides,
  );
}


/** Test-only: replace the singleton with a custom limiter. Lets the
 *  predict route's test surface (and EH-3.4's admin endpoint tests)
 *  inject a no-op limiter without standing up Redis. */
export function __setPredictRateLimiterForTests(custom: RateLimiter | null): void {
  _limiter = custom;
}
