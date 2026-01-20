import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

let redisClient: Redis | null = null;

/**
 * Detecta el tipo de Redis basándose en la URL
 */
const getRedisType = (url: string): 'upstash' | 'railway-internal' | 'railway-public' | 'local' => {
  if (url.includes('upstash.io')) return 'upstash';
  if (url.includes('railway.internal')) return 'railway-internal';
  if (url.includes('railway.app') || url.includes('proxy.rlwy.net')) return 'railway-public';
  return 'local';
};

/**
 * Configuración optimizada para múltiples proveedores de Redis
 * - Railway interno: sin TLS (red privada)
 * - Railway público: con TLS
 * - Upstash: con TLS
 * - Local: sin TLS
 */
const getRedisConfig = (): RedisOptions => {
  const redisUrl = process.env.REDIS_URL || '';
  const redisType = getRedisType(redisUrl);
  
  logger.info({ redisType, urlPreview: redisUrl.substring(0, 30) + '...' }, '🔧 Redis config detected');

  const baseConfig: RedisOptions = {
    // 🚀 IMPRESCINDIBLE PARA BULLMQ (comandos bloqueantes)
    maxRetriesPerRequest: null,
    
    // 🛡️ Compatibilidad con servicios managed
    enableReadyCheck: false,
    enableOfflineQueue: true,
    
    // 🔧 TIMEOUTS
    connectTimeout: 30000,
    commandTimeout: 30000,
    keepAlive: 10000,
    
    // 🛡️ ESTRATEGIA DE REINTENTO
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

    // IPv4 forzado
    family: 4,
    
    // Reconexión automática
    autoResubscribe: true,
    autoResendUnfulfilledCommands: true,
    lazyConnect: false,
  };

  // 🔐 TLS CONDICIONAL
  // - Railway interno: NO necesita TLS (red privada segura)
  // - Railway público / Upstash: SÍ necesita TLS
  if (redisType === 'upstash' || redisType === 'railway-public') {
    logger.info('🔐 TLS enabled for external Redis connection');
    baseConfig.tls = {
      rejectUnauthorized: true,
    };
  } else {
    logger.info('🔓 TLS disabled for internal/local Redis connection');
  }

  return baseConfig;
};

/**
 * Singleton para la Queue (Gestión de colas)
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
 * Conexiones aisladas para Workers (BullMQ requiere conexiones separadas)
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
 * 🏥 HEALTH CHECK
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
 * Estadísticas básicas de Redis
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
 * Forzar reconexión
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