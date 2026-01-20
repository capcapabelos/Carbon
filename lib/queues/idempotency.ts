// lib/queues/idempotency.ts
/**
 * Idempotency utilities for webhook processing - OPTIMIZED FOR UPSTASH
 * Ensures duplicate events don't produce duplicate records or side effects
 */

import crypto from 'crypto';
import { getRedisConnection } from './redis';
import { queueLogger } from '@/lib/logger';

/**
 * Default TTL for idempotency keys (24 hours)
 */
const DEFAULT_IDEMPOTENCY_TTL = 24 * 60 * 60; // seconds

/**
 * Idempotency key prefix
 */
const IDEMPOTENCY_PREFIX = 'idempotency:';

/**
 * Generate idempotency key from webhook data
 */
export const generateIdempotencyKey = (
  integration: 'shopify' | 'slack' | 'gmail' | 'outlook' | 'meta',
  eventType: string,
  eventId: string,
  additionalData?: Record<string, any>
): string => {
  const data = {
    integration,
    eventType,
    eventId,
    ...additionalData,
  };

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex')
    .substring(0, 16); // Shorter hash to save memory

  return `${IDEMPOTENCY_PREFIX}${integration}:${eventType}:${hash}`;
};

/**
 * Check if an event has already been processed (idempotency check)
 */
export const isDuplicateEvent = async (
  idempotencyKey: string
): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const exists = await redis.exists(idempotencyKey);
    
    if (exists) {
      queueLogger.debug({ idempotencyKey }, 'Duplicate event detected');
    }
    
    return exists === 1;
  } catch (error: any) {
    // Silenciar errores de rate limit
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message, idempotencyKey }, 'Error checking idempotency');
    }
    return false;
  }
};

/**
 * Mark an event as processed (store idempotency key)
 */
export const markEventProcessed = async (
  idempotencyKey: string,
  ttl: number = DEFAULT_IDEMPOTENCY_TTL,
  metadata?: Record<string, any>
): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    
    // Simplified value to save memory
    const value = JSON.stringify({
      t: Date.now(), // timestamp compacto
      ...metadata,
    });

    const result = await redis.set(idempotencyKey, value, 'EX', ttl, 'NX');
    
    return result === 'OK';
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message, idempotencyKey }, 'Error marking event as processed');
    }
    return false;
  }
};

/**
 * Get idempotency record details
 */
export const getIdempotencyRecord = async (
  idempotencyKey: string
): Promise<Record<string, any> | null> => {
  try {
    const redis = getRedisConnection();
    const value = await redis.get(idempotencyKey);
    
    if (!value) {
      return null;
    }

    return JSON.parse(value);
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message, idempotencyKey }, 'Error getting idempotency record');
    }
    return null;
  }
};

/**
 * Delete idempotency key (for reprocessing)
 */
export const deleteIdempotencyKey = async (
  idempotencyKey: string
): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const result = await redis.del(idempotencyKey);
    return result > 0;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message, idempotencyKey }, 'Error deleting idempotency key');
    }
    return false;
  }
};

/**
 * Atomic operation: Check and mark event as processed in one operation
 * This prevents race conditions between check and mark
 * 🔧 OPTIMIZED: Single Redis command instead of two
 */
export const checkAndMarkProcessed = async (
  idempotencyKey: string,
  ttl: number = DEFAULT_IDEMPOTENCY_TTL,
  metadata?: Record<string, any>
): Promise<{ isDuplicate: boolean; marked: boolean }> => {
  try {
    const redis = getRedisConnection();
    const isDevelopment = process.env.NODE_ENV === 'development';
    const bypassIdempotency = process.env.BYPASS_IDEMPOTENCY === 'true';

    const value = JSON.stringify({
      t: Date.now(),
      ...metadata,
    });

    // Single atomic operation: SET NX EX
    const result = await redis.set(idempotencyKey, value, 'EX', ttl, 'NX');
    
    if (result === 'OK') {
      return { isDuplicate: false, marked: true };
    } else {
      if (isDevelopment && bypassIdempotency) {
        queueLogger.warn({ idempotencyKey }, '⚠️ DUPLICATE BYPASSED (Dev Mode)');
        return { isDuplicate: false, marked: false };
      }

      queueLogger.debug({ idempotencyKey }, 'Duplicate event detected');
      return { isDuplicate: true, marked: false };
    }
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message, idempotencyKey }, 'Error in checkAndMarkProcessed');
    }
    return { isDuplicate: false, marked: false };
  }
};

/**
 * Generate Shopify-specific idempotency key
 */
export const generateShopifyIdempotencyKey = (
  topic: string,
  shopDomain: string,
  webhookId: string | number,
  timestamp?: string
): string => {
  return generateIdempotencyKey('shopify', topic, String(webhookId), {
    shopDomain,
    timestamp,
  });
};

/**
 * Generate Slack-specific idempotency key
 */
export const generateSlackIdempotencyKey = (
  eventType: string,
  eventId: string,
  teamId: string,
  eventTimestamp?: string
): string => {
  return generateIdempotencyKey('slack', eventType, eventId, {
    teamId,
    eventTimestamp,
  });
};

/**
 * Generate Gmail-specific idempotency key
 */
export const generateGmailIdempotencyKey = (
  emailAddress: string,
  historyId: string,
  messageId?: string,
  timestamp?: string
): string => {
  const eventType = messageId ? 'message' : 'history';
  const eventId = messageId || historyId;
  
  return generateIdempotencyKey('gmail', eventType, eventId, {
    emailAddress,
    historyId,
    timestamp,
  });
};

/**
 * Generate Outlook-specific idempotency key
 */
export const generateOutlookIdempotencyKey = (
  userId: string,
  resourceId: string,
  changeType: string,
  timestamp?: string
): string => {
  return generateIdempotencyKey('outlook', changeType, resourceId, {
    userId,
    timestamp,
  });
};

/**
 * Generate Meta-specific idempotency key
 */
export const generateMetaIdempotencyKey = (
  pageId: string,
  eventType: string,
  eventId: string,
  timestamp?: string
): string => {
  const eventIdFinal = eventId || `${timestamp || Date.now()}`;
  
  return generateIdempotencyKey('meta', eventType, eventIdFinal, {
    pageId,
    timestamp,
  });
};

/**
 * Batch check for duplicate events using pipeline
 * 🔧 OPTIMIZED: Uses pipeline for efficiency
 */
export const checkBatchDuplicates = async (
  idempotencyKeys: string[]
): Promise<Record<string, boolean>> => {
  if (idempotencyKeys.length === 0) {
    return {};
  }

  try {
    const redis = getRedisConnection();
    
    // Use pipeline for single round-trip
    const pipeline = redis.pipeline();
    idempotencyKeys.forEach((key) => pipeline.exists(key));
    
    const results = await pipeline.exec();
    
    const duplicates: Record<string, boolean> = {};
    idempotencyKeys.forEach((key, index) => {
      duplicates[key] = results?.[index]?.[1] === 1;
    });
    
    return duplicates;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message }, 'Error checking batch duplicates');
    }
    return idempotencyKeys.reduce((acc, key) => {
      acc[key] = false;
      return acc;
    }, {} as Record<string, boolean>);
  }
};

/**
 * 🚨 REMOVED: cleanExpiredKeys - Redis handles TTL automatically
 * 🚨 REMOVED: getIdempotencyStats - Uses expensive KEYS command
 * 
 * These functions were consuming too many Redis commands.
 * Redis automatically expires keys with TTL, no manual cleanup needed.
 */

/**
 * Get simple stats (only call manually when debugging, not in intervals)
 * Uses DBSIZE which is O(1) instead of KEYS which is O(n)
 */
export const getSimpleStats = async (): Promise<{ totalKeys: number } | null> => {
  try {
    const redis = getRedisConnection();
    const dbSize = await redis.dbsize();
    return { totalKeys: dbSize };
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message }, 'Error getting simple stats');
    }
    return null;
  }
};