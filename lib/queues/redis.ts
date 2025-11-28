// lib/queues/redis.ts
/**
 * Redis Connection Singleton
 * Provides a single, reusable Redis connection for BullMQ queues and workers
 * with automatic reconnection and error handling
 */

import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

let redisClient: Redis | null = null;

/**
 * Redis connection configuration with production-ready settings
 */
const getRedisConfig = (): RedisOptions => {
  const isProduction = process.env.NODE_ENV === 'production';
  
  return {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB || '0', 10),
    
    // Connection settings
    maxRetriesPerRequest: null, // Required for BullMQ
    enableReadyCheck: true,
    enableOfflineQueue: true,
    
    // Reconnection strategy
    retryStrategy: (times: number) => {
      const delay = Math.min(times * 50, 2000);
      logger.warn({ times, delay }, 'Redis reconnecting...');
      return delay;
    },
    
    // Connection timeouts
    connectTimeout: 10000,
    keepAlive: 30000,
    
    // Family preference (IPv4/IPv6)
    family: 4,
    
    // TLS for production (if using managed Redis like Upstash, AWS ElastiCache, etc.)
    ...(isProduction && process.env.REDIS_TLS_ENABLED === 'true' && {
      tls: {
        rejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false',
      },
    }),
  };
};

/**
 * Get or create Redis connection singleton
 */
export const getRedisConnection = (): Redis => {
  if (!redisClient) {
    const config = getRedisConfig();
    redisClient = new IORedis(config);

    // Connection event handlers
    redisClient.on('connect', () => {
      logger.info({ host: config.host, port: config.port }, 'Redis connected');
    });

    redisClient.on('ready', () => {
      logger.info('Redis ready to accept commands');
    });

    redisClient.on('error', (error) => {
      logger.error({ error: error.message }, 'Redis connection error');
    });

    redisClient.on('close', () => {
      logger.warn('Redis connection closed');
    });

    redisClient.on('reconnecting', (delay: number) => {
      logger.info({ delay }, 'Redis reconnecting...');
    });

    redisClient.on('end', () => {
      logger.warn('Redis connection ended');
      redisClient = null;
    });
  }

  return redisClient;
};

/**
 * Create a new Redis connection (for workers that need isolated connections)
 */
export const createRedisConnection = (): Redis => {
  const config = getRedisConfig();
  const connection = new IORedis(config);

  connection.on('error', (error) => {
    logger.error({ error: error.message }, 'Redis worker connection error');
  });

  return connection;
};

/**
 * Close Redis connection gracefully
 */
export const closeRedisConnection = async (): Promise<void> => {
  if (redisClient) {
    try {
      await redisClient.quit();
      logger.info('Redis connection closed gracefully');
    } catch (error) {
      logger.error({ error }, 'Error closing Redis connection');
      await redisClient.disconnect();
    }
    redisClient = null;
  }
};

/**
 * Check Redis connection health
 */
export const checkRedisHealth = async (): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const result = await redis.ping();
    return result === 'PONG';
  } catch (error) {
    logger.error({ error }, 'Redis health check failed');
    return false;
  }
};

/**
 * Get Redis info for monitoring
 */
export const getRedisInfo = async (): Promise<Record<string, any>> => {
  try {
    const redis = getRedisConnection();
    const info = await redis.info();
    const memory = await redis.info('memory');
    const stats = await redis.info('stats');
    
    return {
      connected: redis.status === 'ready',
      info,
      memory,
      stats,
    };
  } catch (error) {
    logger.error({ error }, 'Failed to get Redis info');
    return { connected: false, error: (error as Error).message };
  }
};

// Graceful shutdown handler
if (typeof process !== 'undefined') {
  process.on('SIGTERM', async () => {
    logger.info('SIGTERM received, closing Redis connection...');
    await closeRedisConnection();
  });

  process.on('SIGINT', async () => {
    logger.info('SIGINT received, closing Redis connection...');
    await closeRedisConnection();
  });
}
