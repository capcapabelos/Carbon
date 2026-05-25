// lib/ml/llm/rate-limit.ts
//
// Token-bucket rate limiter for LLM completions. Two layers stacked:
//
//   1. Per-user daily budget   — default 500K tokens / day
//   2. Per-workspace daily cap — default 2M tokens / day
//
// Both buckets count "estimated tokens" charged BEFORE the upstream
// call, then we patch the actual usage in `commit()` after Anthropic
// reports back. Pre-charging keeps a rogue agent from queuing 1000
// in-flight requests against a stale "0 used today" count and only
// finding out it overran when each completion lands.
//
// Defense-in-depth note: this is one of three layers protecting our
// Anthropic spend during the Node-managed Phase 0 pilot.
//   1. THIS — Redis token bucket
//   2. Anthropic console spend cap ($10/day at the API key level)
//   3. Process-level circuit breaker (future)
//
// We use the existing BullMQ Redis connection — same provider, no new
// connection cost.

import { getRedisConnection } from '@/lib/queues/redis';


// ──────────────────────────────────────────────────────────────────
// Defaults — overridable via env
// ──────────────────────────────────────────────────────────────────


const PER_USER_DAILY_TOKENS = Number(
  process.env.ML_LLM_PER_USER_DAILY_TOKENS ?? 500_000,
);
const PER_WORKSPACE_DAILY_TOKENS = Number(
  process.env.ML_LLM_PER_WORKSPACE_DAILY_TOKENS ?? 2_000_000,
);

/** Pre-charge per request. Used BEFORE we know the actual cost, so we
 *  optimistically debit a chunk we estimate from `max_tokens` (input
 *  is small; output dominates). The `commit()` call patches the
 *  difference between estimate and reality. Cap chosen so a single
 *  request can't be larger than the bucket itself. */
function estimateUpfront(maxOutputTokens: number, promptCharCount: number): number {
  // Char-based heuristic: 1 token ≈ 4 chars for English. Round up
  // to keep the estimate conservative.
  const promptTokensEst = Math.ceil(promptCharCount / 4);
  return promptTokensEst + maxOutputTokens;
}


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface RateLimitInput {
  userId: string;
  workspaceId: string;
  /** From the registry. Caps any upfront debit so a single request
   *  with `max_tokens: 1_000_000` can't poison the bucket. */
  maxOutputTokens: number;
  /** Length of the user's prompt in characters — used for the input-
   *  token estimate. The actual prompt-token count comes back from
   *  Anthropic in `commit()`; the difference patches the bucket. */
  promptCharCount: number;
}

export type RateLimitDecision =
  | { allowed: true;  estimateTokens: number; reservationKey: string }
  | { allowed: false; reason: 'USER_LIMIT' | 'WORKSPACE_LIMIT'; retryAfterSec: number };


/** Reserve budget for an in-flight completion. Increments both
 *  buckets atomically (via a Lua script — keeps the read-decide-write
 *  cycle race-free under concurrent requests).
 *
 *  Returns `reservationKey` which the caller passes back to
 *  `commit()` after the upstream call resolves, so we can patch the
 *  estimate with the real usage. */
export async function reserve(input: RateLimitInput): Promise<RateLimitDecision> {
  const redis = getRedisConnection();
  const today = currentDayKey();
  const userKey      = `node:ml:llm:user:${input.userId}:${today}`;
  const workspaceKey = `node:ml:llm:workspace:${input.workspaceId}:${today}`;
  const estimate     = estimateUpfront(input.maxOutputTokens, input.promptCharCount);

  // Atomically: read both counters, check both caps, increment both,
  // set TTL to end-of-day. The Lua script returns one of:
  //   { 1, estimate }          — allowed
  //   { 0, 'USER', secsLeft }  — user cap hit
  //   { 0, 'WS', secsLeft }    — workspace cap hit
  const RESERVE_SCRIPT = `
    local user_used = tonumber(redis.call('GET', KEYS[1]) or '0')
    local ws_used   = tonumber(redis.call('GET', KEYS[2]) or '0')
    local estimate  = tonumber(ARGV[1])
    local user_cap  = tonumber(ARGV[2])
    local ws_cap    = tonumber(ARGV[3])
    local ttl       = tonumber(ARGV[4])
    if user_used + estimate > user_cap then
      local ttl_left = redis.call('TTL', KEYS[1])
      if ttl_left < 0 then ttl_left = ttl end
      return {0, 'USER', ttl_left}
    end
    if ws_used + estimate > ws_cap then
      local ttl_left = redis.call('TTL', KEYS[2])
      if ttl_left < 0 then ttl_left = ttl end
      return {0, 'WS', ttl_left}
    end
    redis.call('INCRBY', KEYS[1], estimate)
    redis.call('INCRBY', KEYS[2], estimate)
    redis.call('EXPIRE', KEYS[1], ttl)
    redis.call('EXPIRE', KEYS[2], ttl)
    return {1, estimate}
  `;

  const ttl = secondsUntilEndOfDay();
  const result = await redis.eval(
    RESERVE_SCRIPT,
    2,                       // numkeys
    userKey,
    workspaceKey,
    String(estimate),
    String(PER_USER_DAILY_TOKENS),
    String(PER_WORKSPACE_DAILY_TOKENS),
    String(ttl),
  ) as [number, number] | [number, 'USER' | 'WS', number];

  if (result[0] === 1) {
    return {
      allowed: true,
      estimateTokens: Number(result[1]),
      reservationKey: JSON.stringify({ userKey, workspaceKey, estimate }),
    };
  }
  const reason = result[1] === 'USER' ? 'USER_LIMIT' : 'WORKSPACE_LIMIT';
  return {
    allowed: false,
    reason,
    retryAfterSec: Number(result[2]),
  };
}


/** After the upstream call resolves (or fails), patch the bucket with
 *  the real usage. `actualTokens` is `prompt_tokens + completion_tokens`
 *  from Anthropic's response. If the call failed before billing,
 *  pass `actualTokens: 0` to refund the entire reservation.
 *
 *  Idempotency: `commit()` is fire-and-forget. If Redis is briefly
 *  unavailable, the bucket retains the over-estimate — which is
 *  conservative (errs toward rate-limiting more, not less). */
export async function commit(
  reservationKey: string,
  actualTokens: number,
): Promise<void> {
  let parsed: { userKey: string; workspaceKey: string; estimate: number };
  try {
    parsed = JSON.parse(reservationKey);
  } catch {
    return;
  }
  const delta = actualTokens - parsed.estimate;
  if (delta === 0) return;

  const redis = getRedisConnection();
  // Two-step: each INCRBY accepts negative values, so refunds and
  // over-charges use the same code path. Not wrapped in a script
  // because the two keys are independent — interleaving with another
  // request can't violate the invariant we care about (per-key sum).
  try {
    await Promise.all([
      redis.incrby(parsed.userKey, delta),
      redis.incrby(parsed.workspaceKey, delta),
    ]);
  } catch {
    // Redis unavailable — silently degrade. The next reserve() call
    // sees the stale (over-)count and will be slightly more conservative
    // for the rest of the day. Better than crashing the completion
    // path on a transient Redis blip.
  }
}


// ──────────────────────────────────────────────────────────────────
// Read-side — for health endpoints / dashboards
// ──────────────────────────────────────────────────────────────────


export interface UsageSnapshot {
  user: { used: number; limit: number };
  workspace: { used: number; limit: number };
}

export async function snapshot(
  userId: string,
  workspaceId: string,
): Promise<UsageSnapshot> {
  const redis = getRedisConnection();
  const today = currentDayKey();
  const userKey      = `node:ml:llm:user:${userId}:${today}`;
  const workspaceKey = `node:ml:llm:workspace:${workspaceId}:${today}`;

  const [userUsed, wsUsed] = await Promise.all([
    redis.get(userKey).then((v: string | null) => Number(v ?? 0)),
    redis.get(workspaceKey).then((v: string | null) => Number(v ?? 0)),
  ]);

  return {
    user:      { used: userUsed, limit: PER_USER_DAILY_TOKENS },
    workspace: { used: wsUsed,   limit: PER_WORKSPACE_DAILY_TOKENS },
  };
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


/** UTC day bucket. Using UTC (not local) so the bucket boundary is
 *  globally deterministic — users in different time zones see the
 *  same "midnight reset". */
function currentDayKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}


function secondsUntilEndOfDay(): number {
  const now = new Date();
  const utcEnd = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0, 0, 0, 0,
  ));
  return Math.max(1, Math.ceil((utcEnd.getTime() - now.getTime()) / 1000));
}
