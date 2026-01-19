import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

let redisClient: Redis | null = null;

/**
 * Detecta si el URL es de Upstash (requiere TLS)
 */
const isUpstashUrl = (url?: string): boolean => {
  return url?.includes('upstash.io') || url?.startsWith('rediss://') || false;
};

/**
 * Configuración optimizada para Upstash + BullMQ
 */
const getRedisConfig = (): { url?: string; options: RedisOptions } => {
  const redisUrl = process.env.REDIS_URL;
  const useUpstash = isUpstashUrl(redisUrl);

  const baseOptions: RedisOptions = {
    // 🚀 IMPRESCINDIBLE PARA BULLMQ
    maxRetriesPerRequest: null,
    
    // 🛡️ CRÍTICO PARA UPSTASH: No soporta INFO/CLIENT commands
    enableReadyCheck: false,
    enableOfflineQueue: true,
    
    // 🛡️ ESTRATEGIA DE REINTENTO
    retryStrategy: (times: number) => {
      const delay = Math.min(times * 100, 3000);
      if (times % 10 === 0) {
        logger.warn({ times, delay }, '🔄 Redis connection issues: Persistent retry in progress...');
      }
      return delay;
    },

    // Timeouts
    connectTimeout: 15000,
    commandTimeout: 5000,
    keepAlive: 30000,
    family: 4,
  };

  // 🔐 TLS AUTOMÁTICO para Upstash
  if (useUpstash) {
    logger.info('🔐 Upstash detected: Enabling TLS...');
    baseOptions.tls = {
      rejectUnauthorized: true,
    };
  }

  return {
    url: redisUrl,
    options: baseOptions,
  };
};

/**
 * Singleton para la Queue (Gestión)
 */
export const getRedisConnection = (): Redis => {
  if (!redisClient) {
    const { url, options } = getRedisConfig();

    if (url) {
      // ✅ CORRECTO: Usar URL completo de Upstash
      redisClient = new IORedis(url, options);
    } else {
      // Fallback a configuración legacy por host/port
      redisClient = new IORedis({
        ...options,
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.REDIS_PASSWORD || undefined,
      });
    }

    redisClient.on('error', (error) => {
      logger.error({ error: error.message }, '❌ Redis critical error');
    });

    redisClient.on('connect', () => {
      logger.info('🔌 Redis TCP connection established');
    });

    redisClient.on('ready', () => {
      logger.info('✅ Redis connection ready and authenticated');
    });
  }

  return redisClient;
};

/**
 * Conexiones aisladas para Workers (Requerido por BullMQ)
 */
export const createRedisConnection = (): Redis => {
  const { url, options } = getRedisConfig();
  
  if (url) {
    return new IORedis(url, options);
  }
  
  return new IORedis({
    ...options,
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
  });
};

/**
 * 🏥 HEALTH CHECK (Compatible con Upstash)
 */
export const checkRedisHealth = async (): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const start = Date.now();
    const ping = await redis.ping();
    const latency = Date.now() - start;

    if (latency > 500) {
      logger.warn({ latency }, '⚠️ Redis latency is high');
    }

    logger.info({ latency }, '✅ Redis health check passed');
    return ping === 'PONG';
  } catch (error) {
    logger.error({ error }, '❌ Redis health check failed');
    return false;
  }
};

/**
 * Cierre gracioso
 */
export const closeRedisConnection = async (): Promise<void> => {
  if (redisClient) {
    logger.info('Closing Redis connection...');
    await redisClient.quit();
    redisClient = null;
  }
};