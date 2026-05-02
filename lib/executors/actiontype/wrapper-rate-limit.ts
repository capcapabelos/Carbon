// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/wrapper-rate-limit.ts
//
// EX.5 — Wrapper-level rate limiting (anti-spam for ALL kinds).
//
// Why a separate layer
// ────────────────────
// The existing RateLimiter in delegate.ts protects EXTERNAL services
// (Stripe, Telegram, etc.) from being flooded — it gates between us
// and the upstream API. That layer never fires for kind='link' or
// kind='object' because those kinds short-circuit before delegate.
// And even for kind='connector', it's keyed by (service, workspaceId)
// — too coarse to detect "user X is hammering action_type Y".
//
// This wrapper-level limiter protects STORELY itself:
//   · Catches spam against ontology mutations (kind=link/object)
//     which would otherwise burn DB connections + audit row inserts
//   · Catches spam against connectors that bypass adapter rate limits
//     (governed contract, low-volume internal services)
//
// Granularity
// ───────────
// Per (workspaceId, actionTypeId, userId). Finer than the per-service
// limiter so that:
//   · Two users in the same workspace don't share a budget against
//     their respective action types
//   · The same user spamming different action types isn't artificially
//     conflated into one bucket
//
// Defaults: 60 tokens, refill 1/sec → 60 burst, 60/min sustained. Same
// numbers as the per-service limiter for cognitive consistency. Action
// types can override via `metadata.rateLimit.{capacity,refillPerSecond}`.
//
// Fail-open
// ─────────
// Same policy as the rest of the resilience stack: if Redis is
// unreachable, allow. Better to risk a controlled excess (caught
// downstream by idempotency + denial gate) than to deny legitimate
// traffic during infra hiccups.
// ═══════════════════════════════════════════════════════════════════

import { getRedisConnection } from '@/lib/queues/redis';
import { RateLimiter, type RateLimitStatus } from '@/lib/executors/resilience';
import type { ActionTypeRecord } from './types';

// ── Defaults ──────────────────────────────────────────────────────

export const DEFAULT_WRAPPER_RL_CAPACITY         = 60;  // tokens (burst)
export const DEFAULT_WRAPPER_RL_REFILL_PER_SECOND = 1;  // 1/sec (60/min sustained)

// ── Singleton ─────────────────────────────────────────────────────

let _limiter: RateLimiter | null = null;

function getLimiter(): RateLimiter {
  if (!_limiter) {
    _limiter = new RateLimiter(getRedisConnection(), {
      capacity:        DEFAULT_WRAPPER_RL_CAPACITY,
      refillPerSecond: DEFAULT_WRAPPER_RL_REFILL_PER_SECOND,
    });
  }
  return _limiter;
}

// ── Helpers ───────────────────────────────────────────────────────

/**
 * Read per-action-type rate-limit overrides from the record's metadata
 * blob (`metadata.rateLimit.{capacity,refillPerSecond}`). Both fields
 * are optional; falsy values fall back to the wrapper defaults.
 *
 * Action authors can tighten/loosen this per workflow:
 *   · An expensive ML training trigger might want capacity=5/refill=0.1
 *   · A high-volume CDC sink might want capacity=200/refill=10
 *
 * Bounded clipping happens inside RateLimiter.checkAndConsume — this
 * helper just unwraps the config.
 */
function readOverrides(record: ActionTypeRecord): {
  capacity?: number;
  refillPerSecond?: number;
} {
  const meta = (record.metadata as Record<string, any>) ?? {};
  const rl = (meta.rateLimit as Record<string, any>) ?? {};
  const out: { capacity?: number; refillPerSecond?: number } = {};
  if (typeof rl.capacity === 'number' && Number.isFinite(rl.capacity) && rl.capacity > 0) {
    out.capacity = rl.capacity;
  }
  if (typeof rl.refillPerSecond === 'number' && Number.isFinite(rl.refillPerSecond) && rl.refillPerSecond > 0) {
    out.refillPerSecond = rl.refillPerSecond;
  }
  return out;
}

// ── Public API ────────────────────────────────────────────────────

export interface WrapperRateLimitArgs {
  workspaceId:  string;
  actionTypeId: string;
  userId:       string;
  /** Action type record — used to read `metadata.rateLimit` overrides. */
  record:       ActionTypeRecord;
}

/**
 * Check-and-consume for the wrapper-level limiter. Does NOT throw —
 * caller inspects `allowed` and decides how to surface the denial
 * (returning RATE_LIMITED with retryAfterMs is the canonical pattern;
 * see index.ts after the idempotency hit short-circuit).
 */
export async function checkWrapperRateLimit(
  args: WrapperRateLimitArgs,
): Promise<RateLimitStatus> {
  const { workspaceId, actionTypeId, userId, record } = args;
  const overrides = readOverrides(record);

  // Composite identifiers: the existing RateLimiter is keyed by
  // (service, workspaceId). We synthesize:
  //   · service     = `at:${actionTypeId}` — per action type
  //   · workspaceId = `${workspaceId}:${userId}` — per user inside the WS
  // → Redis key: `rl:at:<at_id>:<ws_id>:<user_id>:tokens`
  const limiter = getLimiter();
  return limiter.checkAndConsume(
    `at:${actionTypeId}`,
    `${workspaceId}:${userId}`,
    overrides,
  );
}
