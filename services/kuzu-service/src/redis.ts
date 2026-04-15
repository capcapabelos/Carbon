// services/kuzu-service/src/redis.ts
// ═══════════════════════════════════════════════════════════════════
// ioredis client factory.
//
// In Redis a connection in subscribe mode cannot issue commands. We
// keep one dedicated subscriber per psubscribe call site, and a shared
// "command" client for any future ad-hoc operations.
//
// ioredis handles `rediss://` (TLS) automatically — works with both
// Upstash and Railway Redis URLs without extra config.
// ═══════════════════════════════════════════════════════════════════

import Redis from 'ioredis';
import { config } from './config';
import { logger } from './logger';

interface RedisHandles {
  command: Redis;
  subscriber: Redis;
}

let _handles: RedisHandles | null = null;

function buildClient(role: 'command' | 'subscriber'): Redis {
  const client = new Redis(config.redisUrl, {
    lazyConnect: false,
    maxRetriesPerRequest: role === 'subscriber' ? null : 3, // BullMQ-style — null lets pubsub reconnect indefinitely
    retryStrategy: (times) => Math.min(times * 200, 5_000),
    connectionName: `kuzu-service:${role}`,
  });

  client.on('error', (err) => {
    logger.warn({ role, err: err.message }, 'redis error');
  });
  client.on('reconnecting', (delay: number) => {
    logger.info({ role, delay }, 'redis reconnecting');
  });
  client.on('ready', () => {
    logger.info({ role }, 'redis ready');
  });

  return client;
}

export function getRedis(): RedisHandles {
  if (_handles) return _handles;
  _handles = {
    command: buildClient('command'),
    subscriber: buildClient('subscriber'),
  };
  return _handles;
}

export async function shutdownRedis(): Promise<void> {
  if (!_handles) return;
  await Promise.allSettled([
    _handles.command.quit(),
    _handles.subscriber.quit(),
  ]);
  _handles = null;
}
