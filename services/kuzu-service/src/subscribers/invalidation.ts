// services/kuzu-service/src/subscribers/invalidation.ts
// ═══════════════════════════════════════════════════════════════════
// Cache invalidation subscriber.
//
// Channel:  graph:invalidate
// Payload:  { graphId, reason?, catalogVersion?, timestamp, sig }
//
// Security:
//   Every message is authenticated with HMAC-SHA256 over
//   `${graphId}.${timestamp}` using KUZU_AUTH_SECRET. Messages with
//   missing / wrong signatures OR timestamps outside a ±5-minute
//   window are dropped with `outcome=invalid`. Without this, anyone
//   with Redis access could force evictions (cache-thrashing DoS).
//
// The graph-import-worker (see lib/graphs/kuzu-invalidator.ts) is the
// only publisher. Handler is defensive: malformed messages are logged
// at warn level and ignored.
// ═══════════════════════════════════════════════════════════════════

import { createHmac, timingSafeEqual } from 'crypto';
import { Counter } from 'prom-client';
import { getRedis } from '../redis';
import { graphManager } from '../graph-manager';
import { logger } from '../logger';
import { config } from '../config';

export const INVALIDATION_CHANNEL = 'graph:invalidate';

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

const messagesCounter = new Counter({
  name: 'kuzu_service_invalidation_messages_total',
  help: 'Invalidation messages received on graph:invalidate, by outcome',
  labelNames: ['outcome'] as const, // 'evicted' | 'miss' | 'invalid' | 'unsigned' | 'replay'
});

interface InvalidationPayload {
  graphId: string;
  reason?: string;
  catalogVersion?: number;
  timestamp: number;
  sig: string;
}

function parsePayload(raw: string): InvalidationPayload | null {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  if (typeof o.graphId !== 'string' || o.graphId.trim() === '') return null;
  if (typeof o.timestamp !== 'number') return null;
  if (typeof o.sig !== 'string' || o.sig.length === 0) return null;
  return {
    graphId: o.graphId,
    reason: typeof o.reason === 'string' ? o.reason : undefined,
    catalogVersion: typeof o.catalogVersion === 'number' ? o.catalogVersion : undefined,
    timestamp: o.timestamp,
    sig: o.sig,
  };
}

function verifySignature(payload: InvalidationPayload): boolean {
  const expected = createHmac('sha256', config.authSecret)
    .update(payload.graphId)
    .update('.')
    .update(String(payload.timestamp))
    .digest('hex');

  const a = Buffer.from(payload.sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function handleMessage(channel: string, raw: string): void {
  if (channel !== INVALIDATION_CHANNEL) return;

  const payload = parsePayload(raw);
  if (!payload) {
    messagesCounter.inc({ outcome: 'invalid' });
    logger.warn({ channel, raw: raw.slice(0, 200) }, 'invalidation: malformed payload');
    return;
  }

  // Replay window first — cheaper than HMAC on stale messages
  if (Math.abs(Date.now() - payload.timestamp) > MAX_CLOCK_SKEW_MS) {
    messagesCounter.inc({ outcome: 'replay' });
    logger.warn(
      { graphId: payload.graphId, timestampSkew: Date.now() - payload.timestamp },
      'invalidation: rejected, outside clock skew window',
    );
    return;
  }

  if (!verifySignature(payload)) {
    messagesCounter.inc({ outcome: 'unsigned' });
    logger.warn(
      { graphId: payload.graphId },
      'invalidation: rejected, signature mismatch',
    );
    return;
  }

  const wasCached = graphManager.stats().graphIds.includes(payload.graphId);
  graphManager.evict(payload.graphId, 'invalidation');

  messagesCounter.inc({ outcome: wasCached ? 'evicted' : 'miss' });
  logger.info(
    {
      graphId: payload.graphId,
      reason: payload.reason,
      catalogVersion: payload.catalogVersion,
      wasCached,
    },
    wasCached ? 'invalidation: evicted graph' : 'invalidation: graph not cached (no-op)',
  );
}

export async function startInvalidationSubscriber(): Promise<void> {
  const { subscriber } = getRedis();
  await subscriber.subscribe(INVALIDATION_CHANNEL);
  subscriber.on('message', handleMessage);
  logger.info({ channel: INVALIDATION_CHANNEL }, 'invalidation subscriber started');
}

export async function stopInvalidationSubscriber(): Promise<void> {
  const { subscriber } = getRedis();
  try {
    await subscriber.unsubscribe(INVALIDATION_CHANNEL);
  } catch {
    // ignore — connection may already be closing
  }
  subscriber.off('message', handleMessage);
  logger.info('invalidation subscriber stopped');
}
