// lib/queues/idempotency.ts
/**
 * Idempotency utilities for webhook processing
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
  integration: 'shopify' | 'slack',
  eventType: string,
  eventId: string,
  additionalData?: Record<string, any>
): string => {
  // Create a deterministic hash from event details
  const data = {
    integration,
    eventType,
    eventId,
    ...additionalData,
  };

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex');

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
      queueLogger.info(
        { idempotencyKey },
        'Duplicate event detected and skipped'
      );
    }
    
    return exists === 1;
  } catch (error) {
    queueLogger.error(
      { error, idempotencyKey },
      'Error checking idempotency'
    );
    // On error, allow processing to avoid blocking legitimate events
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
    
    const value = JSON.stringify({
      processedAt: new Date().toISOString(),
      ...metadata,
    });

    // Use SET with NX (only set if not exists) and EX (expiration)
    const result = await redis.set(idempotencyKey, value, 'EX', ttl, 'NX');
    
    if (result === 'OK') {
      queueLogger.debug(
        { idempotencyKey, ttl },
        'Event marked as processed'
      );
      return true;
    }

    // Key already exists (race condition - another worker processed it)
    queueLogger.info(
      { idempotencyKey },
      'Event already processed by another worker'
    );
    return false;
  } catch (error) {
    queueLogger.error(
      { error, idempotencyKey },
      'Error marking event as processed'
    );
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
  } catch (error) {
    queueLogger.error(
      { error, idempotencyKey },
      'Error getting idempotency record'
    );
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
    
    queueLogger.info(
      { idempotencyKey, deleted: result > 0 },
      'Idempotency key deletion'
    );
    
    return result > 0;
  } catch (error) {
    queueLogger.error(
      { error, idempotencyKey },
      'Error deleting idempotency key'
    );
    return false;
  }
};

/**
 * Atomic operation: Check and mark event as processed in one operation
 * This prevents race conditions between check and mark
 */
export const checkAndMarkProcessed = async (
  idempotencyKey: string,
  ttl: number = DEFAULT_IDEMPOTENCY_TTL,
  metadata?: Record<string, any>
): Promise<{ isDuplicate: boolean; marked: boolean }> => {
  try {
    const redis = getRedisConnection();
    const isDevelopment = process.env.NODE_ENV === 'development';
    const bypassIdempotency = process.env.BYPASS_IDEMPOTENCY === 'true'; // <--- Nueva señal

    const value = JSON.stringify({
      processedAt: new Date().toISOString(),
      ...metadata,
    });

    const result = await redis.set(idempotencyKey, value, 'EX', ttl, 'NX');
    
    if (result === 'OK') {
      return { isDuplicate: false, marked: true };
    } else {
      // 🚨 Si estamos en bypass, informamos pero permitimos pasar
      if (isDevelopment && bypassIdempotency) {
        queueLogger.warn(
          { idempotencyKey },
          '⚠️ DUPLICATE DETECTED BUT BYPASSED (Bypass Mode ON)'
        );
        return { isDuplicate: false, marked: false }; // Mentimos al worker: "No es duplicado"
      }

      queueLogger.info({ idempotencyKey }, 'Duplicate event detected');
      return { isDuplicate: true, marked: false };
    }
  } catch (error) {
    queueLogger.error({ error, idempotencyKey }, 'Error in check and mark operation');
    return { isDuplicate: false, marked: false };
  }
};
/**
 * Clean expired idempotency keys (maintenance operation)
 */
export const cleanExpiredKeys = async (
  pattern: string = `${IDEMPOTENCY_PREFIX}*`
): Promise<number> => {
  try {
    const redis = getRedisConnection();
    
    // Scan for keys matching pattern
    let cursor = '0';
    let deletedCount = 0;
    
    do {
      const [nextCursor, keys] = await redis.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        100
      );
      
      cursor = nextCursor;
      
      // Redis automatically removes expired keys, but we can check TTL
      for (const key of keys) {
        const ttl = await redis.ttl(key);
        if (ttl === -1) {
          // Key has no expiration, set one
          await redis.expire(key, DEFAULT_IDEMPOTENCY_TTL);
        }
      }
    } while (cursor !== '0');
    
    queueLogger.info(
      { pattern, deletedCount },
      'Cleaned expired idempotency keys'
    );
    
    return deletedCount;
  } catch (error) {
    queueLogger.error(
      { error, pattern },
      'Error cleaning expired keys'
    );
    return 0;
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
  const integration = 'gmail' as 'shopify' | 'slack';
  const eventType = messageId ? 'message' : 'history';
  const eventId = messageId || historyId;
  
  return generateIdempotencyKey(integration, eventType, eventId, {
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
  const integration = 'outlook' as 'shopify' | 'slack';
  const eventType = changeType; // 'created', 'updated', 'deleted'
  const eventId = resourceId;
  
  return generateIdempotencyKey(integration, eventType, eventId, {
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
  const integration = 'meta' as 'shopify' | 'slack';
  const eventIdFinal = eventId || `${timestamp || Date.now()}`;
  
  return generateIdempotencyKey(integration, eventType, eventIdFinal, {
    pageId,
    timestamp,
  });
};

/**
 * Batch check for duplicate events
 */
export const checkBatchDuplicates = async (
  idempotencyKeys: string[]
): Promise<Record<string, boolean>> => {
  try {
    const redis = getRedisConnection();
    
    // Use pipeline for efficiency
    const pipeline = redis.pipeline();
    idempotencyKeys.forEach((key) => pipeline.exists(key));
    
    const results = await pipeline.exec();
    
    const duplicates: Record<string, boolean> = {};
    idempotencyKeys.forEach((key, index) => {
      duplicates[key] = results?.[index]?.[1] === 1;
    });
    
    return duplicates;
  } catch (error) {
    queueLogger.error({ error }, 'Error checking batch duplicates');
    // On error, return all as non-duplicates
    return idempotencyKeys.reduce((acc, key) => {
      acc[key] = false;
      return acc;
    }, {} as Record<string, boolean>);
  }
};

/**
 * Get statistics about idempotency keys
 */
export const getIdempotencyStats = async (): Promise<{
  totalKeys: number;
  shopifyKeys: number;
  slackKeys: number;
  gmailKeys: number;
  outlookKeys: number;
  metaKeys: number;
}> => {
  try {
    const redis = getRedisConnection();
    
    const [totalKeys, shopifyKeys, slackKeys, gmailKeys, outlookKeys, metaKeys] = await Promise.all([
      redis.eval(
        `return #redis.call('keys', '${IDEMPOTENCY_PREFIX}*')`,
        0
      ) as Promise<number>,
      redis.eval(
        `return #redis.call('keys', '${IDEMPOTENCY_PREFIX}shopify:*')`,
        0
      ) as Promise<number>,
      redis.eval(
        `return #redis.call('keys', '${IDEMPOTENCY_PREFIX}slack:*')`,
        0
      ) as Promise<number>,
      redis.eval(
        `return #redis.call('keys', '${IDEMPOTENCY_PREFIX}gmail:*')`,
        0
      ) as Promise<number>,
      redis.eval(
        `return #redis.call('keys', '${IDEMPOTENCY_PREFIX}outlook:*')`,
        0
      ) as Promise<number>,
      redis.eval(
        `return #redis.call('keys', '${IDEMPOTENCY_PREFIX}meta:*')`,
        0
      ) as Promise<number>,
    ]);
    
    return {
      totalKeys: Number(totalKeys),
      shopifyKeys: Number(shopifyKeys),
      slackKeys: Number(slackKeys),
      gmailKeys: Number(gmailKeys),
      outlookKeys: Number(outlookKeys),
      metaKeys: Number(metaKeys),
    };
  } catch (error) {
    queueLogger.error({ error }, 'Error getting idempotency stats');
    return {
      totalKeys: 0,
      shopifyKeys: 0,
      slackKeys: 0,
      gmailKeys: 0,
      outlookKeys: 0,
      metaKeys: 0,
    };
  }
};
