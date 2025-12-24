import IORedis, { Redis, RedisOptions } from 'ioredis';
import { logger } from '@/lib/logger';

let redisClient: Redis | null = null;

/**
 * Configuración optimizada para alta disponibilidad y batching de larga duración
 */
const getRedisConfig = (): RedisOptions => {
  const isProduction = process.env.NODE_ENV === 'production';
  
  return {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB || '0', 10),
    
    // 🚀 IMPRESCINDIBLE PARA BULLMQ
    maxRetriesPerRequest: null, 
    enableReadyCheck: true,
    enableOfflineQueue: true,
    
    // 🛡️ ESTRATEGIA DE REINTENTO AGRESIVA PERO CONTROLADA
    retryStrategy: (times: number) => {
      // Si Redis cae, reintentamos cada 2s máximo para no saturar el event loop
      const delay = Math.min(times * 100, 3000); 
      if (times % 10 === 0) {
        logger.warn({ times, delay }, '🔄 Redis connection issues: Persistent retry in progress...');
      }
      return delay;
    },
    
    // Timeouts optimizados para ráfagas
    connectTimeout: 15000, // Más margen para handshakes en carga alta
    keepAlive: 30000, 
    
    family: 4,
    
    ...(isProduction && process.env.REDIS_TLS_ENABLED === 'true' && {
      tls: {
        rejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== 'false',
      },
    }),
  };
};

/**
 * Singleton para la Queue (Gestión)
 */
export const getRedisConnection = (): Redis => {
  if (!redisClient) {
    const config = getRedisConfig();
    redisClient = new IORedis(config);

    redisClient.on('error', (error) => {
      logger.error({ error: error.message }, '❌ Redis critical error');
    });

    redisClient.on('ready', () => {
      logger.info('✅ Redis connection established and ready');
    });
  }

  return redisClient;
};

/**
 * Conexiones aisladas para Workers (Requerido por BullMQ para comandos bloqueantes)
 */
export const createRedisConnection = (): Redis => {
  return new IORedis(getRedisConfig());
};

/**
 * 🏥 HEALTH CHECK AVANZADO
 * Verifica conectividad y capacidad de memoria
 */
export const checkRedisHealth = async (): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    
    // 1. Check básico de latencia
    const start = Date.now();
    const ping = await redis.ping();
    const latency = Date.now() - start;

    // 2. Check de memoria (evitar que el delay de 20m falle por falta de espacio)
    const info = await redis.info('memory');
    const usedMemory = parseInt(info.match(/used_memory:(\d+)/)?.[1] || '0');
    const maxMemory = parseInt(info.match(/maxmemory:(\d+)/)?.[1] || '0');

    // Alerta si estamos al 90% de la memoria configurada
    if (maxMemory > 0 && (usedMemory / maxMemory) > 0.9) {
      logger.error({ usedMemory, maxMemory }, '🚨 REDIS MEMORY CRITICAL: Near limit');
      return false; 
    }

    if (latency > 500) {
      logger.warn({ latency }, '⚠️ Redis latency is high');
    }

    return ping === 'PONG';
  } catch (error) {
    logger.error({ error }, '❌ Redis health check failed');
    return false;
  }
};

/**
 * Cierre gracioso para evitar jobs "huérfanos"
 */
export const closeRedisConnection = async (): Promise<void> => {
  if (redisClient) {
    logger.info('Closing Redis connection...');
    await redisClient.quit();
    redisClient = null;
  }
};