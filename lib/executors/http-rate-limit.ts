// ═══════════════════════════════════════════════════════════════════
// lib/executors/http-rate-limit.ts
//
// EX.5 — HTTP-layer rate limiter for /api/integrations/execute.
//
// Why a separate layer (vs the wrapper-level limiter)
// ───────────────────────────────────────────────────
// The wrapper-level limiter (`wrapper-rate-limit.ts`) is per
// (workspace, action_type, user) and runs INSIDE the wrapper after
// the request has been parsed, authenticated, and routed to the
// executor. That's defense for individual action types.
//
// This HTTP-layer limiter is per (workspace, user, route) and runs
// at the edge of the request lifecycle, right after auth — protects
// the endpoint itself from a compromised token spamming the route
// with hundreds of distinct action types per second. Catches the
// "fan-out attack" the wrapper-level limiter can't see (each call
// targets a different action_type, so the wrapper bucket per
// action_type is barely touched, but the endpoint is still hammered).
//
// Granularity
// ───────────
// Per (workspaceId, userId, route). Route is currently always
// "execute" but the field is exposed for future expansion (other
// hot endpoints can reuse the helper).
//
// Defaults: 100 tokens, refill 10/sec → 100 burst, 600/min sustained.
// Generous because /execute serves many distinct action types per
// user; we want to absorb legitimate workflow bursts without forcing
// per-action-type back-off.
//
// Fail-open: same policy as the rest of the stack.
// ═══════════════════════════════════════════════════════════════════

import { getRedisConnection } from '@/lib/queues/redis';
import { RateLimiter, type RateLimitStatus } from '@/lib/executors/resilience';

// ── Defaults ──────────────────────────────────────────────────────

export const DEFAULT_HTTP_RL_CAPACITY          = 100; // tokens (burst)
export const DEFAULT_HTTP_RL_REFILL_PER_SECOND = 10;  // 10/sec → 600/min sustained

// ── Singleton ─────────────────────────────────────────────────────

let _limiter: RateLimiter | null = null;

function getLimiter(): RateLimiter {
  if (!_limiter) {
    _limiter = new RateLimiter(getRedisConnection(), {
      capacity:        DEFAULT_HTTP_RL_CAPACITY,
      refillPerSecond: DEFAULT_HTTP_RL_REFILL_PER_SECOND,
    });
  }
  return _limiter;
}

// ── Public API ────────────────────────────────────────────────────

export interface HttpRateLimitArgs {
  workspaceId: string;
  userId:      string;
  /** Route slug — protects each endpoint with its own bucket. */
  route:       string;
}

/**
 * Check-and-consume against the HTTP-layer bucket. Returns the status
 * — caller maps `!allowed` to a 429 response with Retry-After header.
 */
export async function checkHttpRateLimit(
  args: HttpRateLimitArgs,
): Promise<RateLimitStatus> {
  const { workspaceId, userId, route } = args;

  // Composite identifiers:
  //   · service     = `http:${route}` — per route
  //   · workspaceId = `${workspaceId}:${userId}` — per user inside the WS
  // → Redis key: `rl:http:execute:<ws_id>:<user_id>:tokens`
  const limiter = getLimiter();
  return limiter.checkAndConsume(
    `http:${route}`,
    `${workspaceId}:${userId}`,
  );
}
