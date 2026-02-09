// lib/queues/redis.ts
/**
 * Redis Connection Manager v2.0 — Connection Pool Architecture
 *
 * v2.0 CHANGES:
 * - Separated connection pools by purpose (queues, workers, scheduler, utility)
 * - BullMQ requires separate connections for Queue vs Worker (blocking commands)
 * - Scheduler gets its own connection for the distributed lock (SET NX PX)
 * - Health checks and stats use the utility connection (never block workers)
 * - All existing exports preserved — ZERO changes needed in consuming files
 *
 * CONNECTION LAYOUT:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ getRedisConnection()      → Shared connection for Queues       │
 * │                             Used by: definitions.ts,           │
 * │                             polling-definitions.ts,            │
 * │                             polling-scheduler.ts (queues)      │
 * │                                                                │
 * │ createRedisConnection()   → NEW isolated connection per call   │
 * │                             Used by: Worker constructors       │
 * │                             Each worker gets its own (BullMQ   │
 * │                             requirement for blocking ops)      │
 * │                                                                │
 * │ getSchedulerConnection()  → Singleton for scheduler lock       │
 * │                             Used by: polling-scheduler.ts      │
 * │                             Isolated so SET NX PX never        │
 * │                             competes with queue operations     │
 * │                                                                │
 * │ getUtilityConnection()    → Singleton for health/stats         │
 * │                             Used by: checkRedisHealth(),       │
 * │                             getRedisStats()                    │
 * │                             Never interferes with production   │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * WHY THIS MATTERS AT SCALE:
 * - 1 shared connection: if a health check or slow DBSIZE blocks,
 *   ALL queue operations stall (enqueue, dequeue, ack)
 * - BullMQ workers use BRPOPLPUSH (blocking) — if they share with
 *   queues, the queue.add() calls wait behind the block
 * - Scheduler lock (SET NX PX 30000) on a busy connection can
 *   timeout and cause dual-execution
 *
 * AT 1M USERS:
 * - ~4-6 total Redis connections (not 1, not 1000)
 * - Queue connection: handles ~1200 enqueues/hour
 * - Worker connections: 1 per worker process (~12 total across services)
 * - Scheduler connection: 1 lock op every 5 minutes
 * - Utility connection: 1 health check every 2-5 minutes
 */

import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

// ============================================================================
// CONNECTION SINGLETONS
// ============================================================================

/** Shared connection for Queue instances (definitions.ts, scheduler queues) */
let queueConnection: Redis | null = null;

/** Isolated connection for scheduler distributed lock */
let schedulerConnection: Redis | null = null;

/** Isolated connection for health checks and stats */
let utilityConnection: Redis | null = null;

/** Track all connections for graceful shutdown */
const allConnections: Set<Redis> = new Set();

// ============================================================================
// PROVIDER DETECTION
// ============================================================================

const getRedisType = (url: string): 'upstash' | 'railway' | 'local' => {
  if (url.includes('upstash.io')) return 'upstash';
  if (url.includes('railway')) return 'railway';
  return 'local';
};

// ============================================================================
// BASE CONFIG
// ============================================================================

const getRedisConfig = (purpose?: string): RedisOptions => {
  const redisUrl = process.env.REDIS_URL || '';
  const redisType = getRedisType(redisUrl);

  if (purpose) {
    logger.debug({ redisType, purpose }, `🔧 Redis config for ${purpose}`);
  }

  const baseConfig: RedisOptions = {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    enableOfflineQueue: true,

    connectTimeout: 30000,
    commandTimeout: 30000,
    keepAlive: 10000,

    retryStrategy: (times: number) => {
      const delay = Math.min(times * 200, 5000);
      if (times % 10 === 0) {
        logger.warn({ times, delay, purpose }, '🔄 Redis retry...');
      }
      if (times > 50) {
        logger.error({ purpose }, '❌ Redis failed after 50 retries');
        return null;
      }
      return delay;
    },

    family: 4,
    autoResubscribe: true,
    autoResendUnfulfilledCommands: true,
    lazyConnect: false,
  };

  // TLS only for Upstash
  if (redisType === 'upstash') {
    baseConfig.tls = { rejectUnauthorized: true };
  }

  return baseConfig;
};

// ============================================================================
// CONNECTION FACTORY
// ============================================================================

function createConnection(purpose: string): Redis {
  const url = process.env.REDIS_URL;
  if (!url) {
    throw new Error('❌ REDIS_URL environment variable is not set');
  }

  const connection = new IORedis(url, getRedisConfig(purpose));

  connection.on('error', (error) => {
    logger.error({ error: error.message, purpose }, `❌ Redis error (${purpose})`);
  });

  connection.on('connect', () => {
    logger.info({ purpose }, `🔌 Redis connected (${purpose})`);
  });

  connection.on('ready', () => {
    logger.info({ purpose }, `✅ Redis ready (${purpose})`);
  });

  connection.on('close', () => {
    logger.warn({ purpose }, `🔌 Redis closed (${purpose})`);
  });

  connection.on('reconnecting', (delay: number) => {
    logger.debug({ delay, purpose }, `🔄 Redis reconnecting (${purpose})`);
  });

  // Track for shutdown
  allConnections.add(connection);

  return connection;
}

// ============================================================================
// PUBLIC API — Queue Connection (singleton)
//
// Used by: definitions.ts, polling-definitions.ts, polling-scheduler.ts
// For: Queue.add(), Queue.getJobs(), etc. (non-blocking operations)
//
// ⚠️  This is the SAME signature as v1 — no changes needed in consumers.
// ============================================================================

/**
 * Get the shared Redis connection for BullMQ Queues.
 *
 * This connection is used by all Queue instances for enqueuing jobs,
 * reading job status, and queue management operations.
 *
 * NOT for Workers — workers need their own connection (see createRedisConnection).
 */
export const getRedisConnection = (): Redis => {
  if (!queueConnection) {
    queueConnection = createConnection('queue');
  }
  return queueConnection;
};

// ============================================================================
// PUBLIC API — Worker Connection (new per call)
//
// Used by: BasePollingWorker.start(), worker factories
// For: Worker blocking operations (BRPOPLPUSH, BLMOVE)
//
// ⚠️  This is the SAME signature as v1 — no changes needed in consumers.
// ============================================================================

/**
 * Create an isolated Redis connection for a BullMQ Worker.
 *
 * BullMQ REQUIRES separate connections for Workers because they use
 * blocking Redis commands (BRPOPLPUSH) that would block all other
 * operations on a shared connection.
 *
 * Each worker process should call this once at startup.
 */
export const createRedisConnection = (): Redis => {
  return createConnection('worker');
};

// ============================================================================
// PUBLIC API — Scheduler Connection (singleton)
//
// Used by: polling-scheduler.ts for distributed lock (SET NX PX)
// Isolated so the lock operation never competes with queue traffic.
// ============================================================================

/**
 * Get the dedicated Redis connection for the Polling Scheduler.
 *
 * Used exclusively for the distributed lock (SET NX PX 30000).
 * Isolated from queue/worker connections to prevent lock timeout
 * caused by queue traffic backpressure.
 *
 * NEW in v2.0 — only polling-scheduler.ts needs this.
 */
export const getSchedulerConnection = (): Redis => {
  if (!schedulerConnection) {
    schedulerConnection = createConnection('scheduler');
  }
  return schedulerConnection;
};

// ============================================================================
// PUBLIC API — Utility Connection (singleton)
//
// Used by: checkRedisHealth(), getRedisStats()
// Isolated so health checks never interfere with production traffic.
// ============================================================================

/**
 * Get the utility Redis connection for health checks and stats.
 * Prevents PING/DBSIZE from blocking queue or worker operations.
 */
const getUtilityConnection = (): Redis => {
  if (!utilityConnection) {
    utilityConnection = createConnection('utility');
  }
  return utilityConnection;
};

// ============================================================================
// HEALTH CHECK — uses utility connection
// ============================================================================

/**
 * Check Redis health via PING.
 * Uses isolated utility connection — never blocks production traffic.
 */
export const checkRedisHealth = async (): Promise<boolean> => {
  try {
    const redis = getUtilityConnection();
    const start = Date.now();
    const ping = await redis.ping();
    const latency = Date.now() - start;

    if (latency > 1000) {
      logger.warn({ latency }, '⚠️ Redis latency very high (>1s)');
    } else if (latency > 500) {
      logger.warn({ latency }, '⚠️ Redis latency high (>500ms)');
    } else {
      logger.info({ latency }, '✅ Redis health OK');
    }

    return ping === 'PONG';
  } catch (error) {
    logger.error({ error }, '❌ Redis health check failed');
    return false;
  }
};

// ============================================================================
// STATS — uses utility connection
// ============================================================================

/**
 * Get Redis stats (connection status, latency, DB size).
 * Uses isolated utility connection.
 */
export const getRedisStats = async (): Promise<{
  connected: boolean;
  latency: number;
  dbSize: number;
  activeConnections: number;
} | null> => {
  try {
    const redis = getUtilityConnection();

    const start = Date.now();
    await redis.ping();
    const latency = Date.now() - start;

    const dbSize = await redis.dbsize();

    return {
      connected: true,
      latency,
      dbSize,
      activeConnections: allConnections.size,
    };
  } catch (error) {
    logger.error({ error }, '❌ Failed to get Redis stats');
    return null;
  }
};

// ============================================================================
// GRACEFUL SHUTDOWN — closes ALL connections
// ============================================================================

/**
 * Close all Redis connections gracefully.
 * Call this in SIGTERM/SIGINT handlers.
 */
export const closeRedisConnection = async (): Promise<void> => {
  const count = allConnections.size;
  if (count === 0) return;

  logger.info({ connections: count }, '🔌 Closing all Redis connections...');

  const closePromises = Array.from(allConnections).map(async (conn) => {
    try {
      await conn.quit();
    } catch {
      try { conn.disconnect(); } catch { /* force */ }
    }
  });

  await Promise.allSettled(closePromises);

  // Reset singletons
  queueConnection = null;
  schedulerConnection = null;
  utilityConnection = null;
  allConnections.clear();

  logger.info('✅ All Redis connections closed');
};

// ============================================================================
// RECONNECT — force reconnect all singletons
// ============================================================================

/**
 * Force reconnect all Redis connections.
 * Useful for recovery after network issues.
 */
export const reconnectRedis = async (): Promise<boolean> => {
  try {
    await closeRedisConnection();
    // Re-create by calling getters (lazy init)
    const redis = getRedisConnection();
    await redis.ping();
    return true;
  } catch (error) {
    logger.error({ error }, '❌ Redis reconnection failed');
    return false;
  }
};