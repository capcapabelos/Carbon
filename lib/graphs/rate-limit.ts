// lib/graphs/rate-limit.ts
// ═══════════════════════════════════════════════════════════════════
// Per-user rate limiter backed by Redis (fixed window).
//
// Why Redis: Vercel serverless invocations don't share memory, so an
// in-process limiter wouldn't work across lambda instances. Redis is
// already part of the stack — we reuse the existing connection.
//
// Why fixed window: simplest correct algorithm for our threat model
// (stop runaway clients and LLM-cost abuse). A user hitting the cap
// waits up to `windowSec` for the next bucket — acceptable UX.
//
// The limiter degrades open on Redis failure: if we can't reach Redis
// we let the request through and log a warn. A brief network hiccup
// shouldn't lock users out.
// ═══════════════════════════════════════════════════════════════════

import { getRedisConnection } from '@/lib/queues/redis';
import { apiLogger } from '@/lib/logger';

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  resetSec: number;
}

interface CheckOptions {
  /** Logical grouping — e.g. 'text2cypher', 'cypher'. Keeps counters separate. */
  bucket: string;
  /** Identity of the caller (session userId). */
  identifier: string;
  /** Max requests per window. */
  limit: number;
  /** Window size in seconds. */
  windowSec: number;
}

/** Returns `{ allowed: true }` if the caller is under the limit for this
 *  window; `{ allowed: false }` with the remaining `resetSec` otherwise.
 *  Fails open on any Redis error (logged at warn). */
export async function checkRateLimit(opts: CheckOptions): Promise<RateLimitResult> {
  const { bucket, identifier, limit, windowSec } = opts;
  const windowIndex = Math.floor(Date.now() / (windowSec * 1000));
  const key = `rl:${bucket}:${identifier}:${windowIndex}`;
  const resetSec = windowSec - Math.floor((Date.now() % (windowSec * 1000)) / 1000);

  try {
    const redis = getRedisConnection();
    const count = await redis.incr(key);
    // Set TTL on the first hit in this window. INCR creates the key at 1.
    if (count === 1) {
      // Extra second of slack so concurrent requests hitting the same
      // millisecond boundary don't see a zero TTL.
      await redis.expire(key, windowSec + 1);
    }
    return {
      allowed: count <= limit,
      count,
      limit,
      resetSec,
    };
  } catch (err) {
    apiLogger.warn(
      { bucket, err: err instanceof Error ? err.message : String(err) },
      '[rate-limit] check failed — failing open',
    );
    return { allowed: true, count: 0, limit, resetSec };
  }
}

/** Convenience wrapper that formats a standard 429 JSON response body. */
export function rateLimitResponseBody(result: RateLimitResult) {
  return {
    error: 'rate_limited',
    message: `Too many requests. Limit: ${result.limit} per window. Retry in ${result.resetSec}s.`,
    resetSec: result.resetSec,
  };
}
