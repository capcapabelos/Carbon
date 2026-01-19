import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

let redisClient: Redis | null = null;

/**
 * Configuración optimizada para Upstash + BullMQ
 * - TLS obligatorio
 * - Timeouts generosos para latencia de red
 * - Compatible con comandos bloqueantes de BullMQ
 */
const getRedisConfig = (): RedisOptions => {
  return {
    // 🚀 IMPRESCINDIBLE PARA BULLMQ (comandos bloqueantes)
    maxRetriesPerRequest: null,
    
    // 🛡️ CRÍTICO PARA UPSTASH: No soporta INFO/CLIENT commands
    enableReadyCheck: false,
    enableOfflineQueue: true,
    
    // 🔐 TLS OBLIGATORIO PARA UPSTASH
    tls: {
      rejectUnauthorized: true,
    },
    
    // 🔧 TIMEOUTS GENEROSOS (evita "Command timed out")
    connectTimeout: 30000,
    commandTimeout: 30000,
    socketTimeout: 30000,
    keepAlive: 10000,
    
    // 🛡️ ESTRATEGIA DE REINTENTO
    retryStrategy: (times: number) => {
      const delay = Math.min(times * 200, 5000);
      if (times % 5 === 0) {
        logger.warn({ times, delay }, '🔄 Redis connection retry in progress...');
      }
      // Después de 50 intentos (~2.5 min), parar
      if (times > 50) {
        logger.error('❌ Redis connection failed after 50 retries. Giving up.');
        return null; // Stop retrying
      }
      return delay;
    },

    // IPv4 forzado (evita problemas de resolución DNS)
    family: 4,
    
    // Reconexión automática
    autoResubscribe: true,
    autoResendUnfulfilledCommands: true,
    
    // Lazy connect para mejor control
    lazyConnect: false,
  };
};

/**
 * Singleton para la Queue (Gestión de colas)
 * Usa una única conexión compartida para operaciones de gestión
 */
export const getRedisConnection = (): Redis => {
  if (!redisClient) {
    const url = process.env.REDIS_URL;
    
    if (!url) {
      throw new Error('❌ REDIS_URL environment variable is not set');
    }
    
    redisClient = new IORedis(url, getRedisConfig());

    redisClient.on('error', (error) => {
      logger.error({ error: error.message, stack: error.stack }, '❌ Redis error');
    });

    redisClient.on('connect', () => {
      logger.info('🔌 Redis TCP connection established');
    });

    redisClient.on('ready', () => {
      logger.info('✅ Redis connection ready (Upstash)');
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
 * Crea conexiones aisladas para Workers
 * BullMQ requiere conexiones separadas para comandos bloqueantes (BRPOPLPUSH, etc.)
 * Cada worker debe tener su propia conexión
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
 * 🏥 HEALTH CHECK (Compatible con Upstash)
 * Solo usa PING - no usa INFO que Upstash no soporta completamente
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
      logger.debug({ latency }, '✅ Redis health OK');
    }

    return ping === 'PONG';
  } catch (error) {
    logger.error({ error }, '❌ Redis health check failed');
    return false;
  }
};

/**
 * Obtiene estadísticas básicas de Redis (compatible con Upstash)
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
 * Cierre gracioso para evitar jobs "huérfanos"
 * Llamar en shutdown handlers (SIGTERM, SIGINT)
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
 * Forzar reconexión (útil para recovery)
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