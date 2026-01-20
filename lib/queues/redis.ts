import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

let redisClient: Redis | null = null;

/**
 * Detecta el tipo de Redis basándose en la URL
 */
const getRedisType = (url: string): 'upstash' | 'railway' | 'local' => {
  if (url.includes('upstash.io')) return 'upstash';
  if (url.includes('railway')) return 'railway';  // interno O público
  return 'local';
};

/**
 * Configuración optimizada para múltiples proveedores de Redis
 * - Railway (interno y público): SIN TLS
 * - Upstash: CON TLS
 * - Local: SIN TLS
 */
const getRedisConfig = (): RedisOptions => {
  const redisUrl = process.env.REDIS_URL || '';
  const redisType = getRedisType(redisUrl);
  
  logger.info({ redisType, urlPreview: redisUrl.substring(0, 30) + '...' }, '🔧 Redis config detected');

  const baseConfig: RedisOptions = {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    enableOfflineQueue: true,
    
    connectTimeout: 30000,
    commandTimeout: 30000,
    keepAlive: 10000,
    
    retryStrategy: (times: number) => {
      const delay = Math.min(times * 200, 5000);
      if (times % 5 === 0) {
        logger.warn({ times, delay }, '🔄 Redis connection retry in progress...');
      }
      if (times > 50) {
        logger.error('❌ Redis connection failed after 50 retries. Giving up.');
        return null;
      }
      return delay;
    },

    family: 4,
    autoResubscribe: true,
    autoResendUnfulfilledCommands: true,
    lazyConnect: false,
  };

  // 🔐 TLS SOLO PARA UPSTASH
  // Railway NO usa TLS (ni interno ni público)
  if (redisType === 'upstash') {
    logger.info('🔐 TLS enabled for Upstash');
    baseConfig.tls = {
      rejectUnauthorized: true,
    };
  } else {
    logger.info('🔓 TLS disabled (Railway/Local)');
  }

  return baseConfig;
};

/**
 * Singleton para la Queue
 */
export const getRedisConnection = (): Redis => {
  if (!redisClient) {
    const url = process.env.REDIS_URL;
    
    if (!url) {
      throw new Error('❌ REDIS_URL environment variable is not set');
    }
    
    redisClient = new IORedis(url, getRedisConfig());

    redisClient.on('error', (error) => {
      logger.error({ error: error.message }, '❌ Redis error');
    });

    redisClient.on('connect', () => {
      logger.info('🔌 Redis TCP connection established');
    });

    redisClient.on('ready', () => {
      logger.info('✅ Redis connection ready');
    });

    redisClient.on('close', () => {
      logger.warn('🔌 Redis connection closed');
    });

    redisClient.on('reconnecting', (delay: number) => {
      logger.info({ delay }, '🔄 Redis reconnecting...');
    });
  }

  return redisClient;
};

/**
 * Conexiones aisladas para Workers
 */
export const createRedisConnection = (): Redis => {
  const url = process.env.REDIS_URL;
  
  if (!url) {
    throw new Error('❌ REDIS_URL environment variable is not set');
  }
  
  const connection = new IORedis(url, getRedisConfig());
  
  connection.on('error', (error) => {
    logger.error({ error: error.message }, '❌ Redis worker connection error');
  });
  
  return connection;
};

/**
 * Health check
 */
export const checkRedisHealth = async (): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const start = Date.now();
    const ping = await redis.ping();
    const latency = Date.now() - start;

    if (latency > 1000) {
      logger.warn({ latency }, '⚠️ Redis latency is very high (>1s)');
    } else if (latency > 500) {
      logger.warn({ latency }, '⚠️ Redis latency is high (>500ms)');
    } else {
      logger.info({ latency }, '✅ Redis health OK');
    }

    return ping === 'PONG';
  } catch (error) {
    logger.error({ error }, '❌ Redis health check failed');
    return false;
  }
};

/**
 * Stats
 */
export const getRedisStats = async (): Promise<{
  connected: boolean;
  latency: number;
  dbSize: number;
} | null> => {
  try {
    const redis = getRedisConnection();
    
    const start = Date.now();
    await redis.ping();
    const latency = Date.now() - start;
    
    const dbSize = await redis.dbsize();
    
    return {
      connected: true,
      latency,
      dbSize,
    };
  } catch (error) {
    logger.error({ error }, '❌ Failed to get Redis stats');
    return null;
  }
};

/**
 * Cierre gracioso
 */
export const closeRedisConnection = async (): Promise<void> => {
  if (redisClient) {
    logger.info('🔌 Closing Redis connection...');
    try {
      await redisClient.quit();
      logger.info('✅ Redis connection closed gracefully');
    } catch (error) {
      logger.error({ error }, '⚠️ Error closing Redis connection, forcing disconnect');
      redisClient.disconnect();
    }
    redisClient = null;
  }
};

/**
 * Reconexión forzada
 */
export const reconnectRedis = async (): Promise<boolean> => {
  try {
    await closeRedisConnection();
    const redis = getRedisConnection();
    await redis.ping();
    return true;
  } catch (error) {
    logger.error({ error }, '❌ Redis reconnection failed');
    return false;
  }
};