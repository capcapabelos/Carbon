// lib/graphs/kuzu-invalidator.ts
// ═══════════════════════════════════════════════════════════════════
// Publishes cache-invalidation messages to the kuzu-service via Redis.
//
// Channel:  graph:invalidate
// Payload:  { graphId, reason, catalogVersion?, timestamp, sig }
//
// Threat model:
//   Anyone with the Redis URL can PUBLISH to any channel. Without a
//   signature, an attacker could spam bogus invalidations and force
//   the kuzu-service to thrash its cache (DoS by eviction). We sign
//   `${graphId}.${timestamp}` with KUZU_AUTH_SECRET — same secret
//   used for HTTP HMAC, so no new key management.
//
// Replay protection: the kuzu-service rejects messages with a
// timestamp outside a ±5-minute window. A captured message can't be
// replayed later to evict a re-hydrated graph.
//
// Best-effort semantics: any failure is logged and swallowed.
// Invalidation is an optimization; the service has TTL fallbacks.
// ═══════════════════════════════════════════════════════════════════

import { createHmac } from 'crypto';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';

export const KUZU_INVALIDATE_CHANNEL = 'graph:invalidate';

export type InvalidationReason =
  | 'import_completed'
  | 'manual'
  | 'schema_changed';

interface PublishOptions {
  reason?: InvalidationReason;
  catalogVersion?: number;
}

/** Compute signature over the integrity-critical subset of the payload.
 *  Non-security fields (reason, catalogVersion) are NOT signed — they're
 *  metadata for logs and not acted on. What matters is "evict THIS graph
 *  AT THIS time". */
function signInvalidation(graphId: string, timestamp: number, secret: string): string {
  return createHmac('sha256', secret)
    .update(graphId)
    .update('.')
    .update(String(timestamp))
    .digest('hex');
}

/**
 * Publish an invalidation event for a graphId. Requires KUZU_AUTH_SECRET
 * in the environment (same as kuzu-client HTTP auth). If missing, the
 * publish is skipped with a warn log — deployment misconfig should be
 * visible but not crash the job.
 */
export async function publishKuzuInvalidation(
  graphId: string,
  opts: PublishOptions = {},
): Promise<{ delivered: number } | null> {
  if (!graphId) return null;

  const secret = process.env.KUZU_AUTH_SECRET;
  if (!secret) {
    workerLogger.warn(
      { graphId },
      '[kuzu-invalidator] KUZU_AUTH_SECRET not set — skipping publish',
    );
    return null;
  }

  const timestamp = Date.now();
  const payload = JSON.stringify({
    graphId,
    reason: opts.reason ?? 'manual',
    catalogVersion: opts.catalogVersion,
    timestamp,
    sig: signInvalidation(graphId, timestamp, secret),
  });

  try {
    const redis = getRedisConnection();
    const delivered = await redis.publish(KUZU_INVALIDATE_CHANNEL, payload);
    return { delivered };
  } catch (err) {
    workerLogger.warn(
      { graphId, err: err instanceof Error ? err.message : String(err) },
      '[kuzu-invalidator] publish failed (non-critical)',
    );
    return null;
  }
}
