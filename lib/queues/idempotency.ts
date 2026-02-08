/// lib/queues/idempotency.ts
/**
 * Idempotency utilities for webhook AND polling processing - OPTIMIZED FOR UPSTASH
 * Ensures duplicate events don't produce duplicate records or side effects
 * 
 * v2.1: Added Cloud API services (Cloudflare, HubSpot, Figma)
 * v2.0: Added polling workers (databases, storage, etc.)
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
 * All supported integration types
 */
export type IntegrationIdempotencyType = 
  // Webhooks
  | 'shopify' 
  | 'slack' 
  | 'gmail' 
  | 'outlook' 
  | 'meta'
  // Polling - Databases
  | 'oracle'
  | 'mysql'
  | 'postgresql'
  | 'supabase'
  | 'sqlserver'
  | 'dynamodb'
  | 'mongodb'
  | 'redis'
  // Polling - Storage
  | 'box'
  | 'dropbox'
  | 'onedrive'
  | 's3'
  // Cloud API Services
  | 'cloudflare'
  | 'hubspot'
  | 'figma'
  // Polling - Other
  | 'notion'
  | 'airtable'
  | 'github'
  | 'jira';

/**
 * Generate idempotency key from webhook/polling data
 */
export const generateIdempotencyKey = (
  integration: IntegrationIdempotencyType,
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
    
    const value = JSON.stringify({
      t: Date.now(),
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

// ============================================================================
// WEBHOOK IDEMPOTENCY GENERATORS (existing)
// ============================================================================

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

// ============================================================================
// DATABASE POLLING IDEMPOTENCY GENERATORS (existing)
// ============================================================================

/**
 * Generate idempotency key for database row polling
 */
export const generateDatabasePollingIdempotencyKey = (
  dbType: 'oracle' | 'mysql' | 'postgresql' | 'supabase' | 'sqlserver' | 'dynamodb' | 'mongodb',
  connectionId: string,
  tableName: string,
  rowId: string,
  lastModified?: string
): string => {
  return generateIdempotencyKey(dbType, `row:${tableName}`, rowId, {
    connectionId,
    lastModified,
  });
};

export const generateOracleIdempotencyKey = (
  connectionId: string,
  tableName: string,
  rowId: string,
  rowVersion?: string
): string => {
  return generateDatabasePollingIdempotencyKey('oracle', connectionId, tableName, rowId, rowVersion);
};

export const generateMySQLIdempotencyKey = (
  connectionId: string,
  tableName: string,
  rowId: string,
  updatedAt?: string
): string => {
  return generateDatabasePollingIdempotencyKey('mysql', connectionId, tableName, rowId, updatedAt);
};

export const generatePostgreSQLIdempotencyKey = (
  connectionId: string,
  tableName: string,
  rowId: string,
  updatedAt?: string
): string => {
  return generateDatabasePollingIdempotencyKey('postgresql', connectionId, tableName, rowId, updatedAt);
};

export const generateSupabaseIdempotencyKey = (
  connectionId: string,
  tableName: string,
  rowId: string,
  updatedAt?: string
): string => {
  return generateDatabasePollingIdempotencyKey('supabase', connectionId, tableName, rowId, updatedAt);
};

export const generateDynamoDBIdempotencyKey = (
  connectionId: string,
  tableName: string,
  itemKey: string,
  version?: string
): string => {
  return generateDatabasePollingIdempotencyKey('dynamodb', connectionId, tableName, itemKey, version);
};

// ============================================================================
// STORAGE POLLING IDEMPOTENCY GENERATORS (existing)
// ============================================================================

export const generateStoragePollingIdempotencyKey = (
  storageType: 'box' | 'dropbox' | 'onedrive' | 's3',
  connectionId: string,
  fileId: string,
  modifiedAt?: string
): string => {
  return generateIdempotencyKey(storageType, 'file', fileId, {
    connectionId,
    modifiedAt,
  });
};

export const generateBoxIdempotencyKey = (
  connectionId: string,
  fileId: string,
  modifiedAt?: string
): string => {
  return generateStoragePollingIdempotencyKey('box', connectionId, fileId, modifiedAt);
};

// ============================================================================
// CLOUD API SERVICE IDEMPOTENCY GENERATORS (new v2.1)
// ============================================================================

/**
 * Generate idempotency key for cloud API service resource extraction.
 * These services extract resource documents (not individual rows/files),
 * so idempotency is keyed on credentialId + resourceKey + syncTimestamp.
 * 
 * TTL should be shorter (1 hour) since syncs happen at adaptive intervals
 * and we WANT re-extraction to happen on schedule.
 */
export const CLOUD_API_IDEMPOTENCY_TTL = 60 * 60; // 1 hour

/**
 * Generate idempotency key for Cloudflare resource extraction
 */
export const generateCloudflareIdempotencyKey = (
  credentialId: string,
  resourceKey: string,
  jobType: string,
  syncTimestamp?: string
): string => {
  return generateIdempotencyKey('cloudflare', `${jobType}:${resourceKey}`, credentialId, {
    syncTimestamp,
  });
};

/**
 * Generate idempotency key for HubSpot resource extraction
 */
export const generateHubSpotIdempotencyKey = (
  credentialId: string,
  resourceKey: string,
  jobType: string,
  syncTimestamp?: string
): string => {
  return generateIdempotencyKey('hubspot', `${jobType}:${resourceKey}`, credentialId, {
    syncTimestamp,
  });
};

/**
 * Generate idempotency key for Figma resource extraction
 */
export const generateFigmaIdempotencyKey = (
  credentialId: string,
  resourceKey: string,
  jobType: string,
  syncTimestamp?: string
): string => {
  return generateIdempotencyKey('figma', `${jobType}:${resourceKey}`, credentialId, {
    syncTimestamp,
  });
};

// ============================================================================
// BATCH OPERATIONS
// ============================================================================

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
 * Batch mark events as processed
 * 🔧 OPTIMIZED: Uses pipeline for batch operations
 */
export const markBatchProcessed = async (
  idempotencyKeys: string[],
  ttl: number = DEFAULT_IDEMPOTENCY_TTL
): Promise<Record<string, boolean>> => {
  if (idempotencyKeys.length === 0) {
    return {};
  }

  try {
    const redis = getRedisConnection();
    const pipeline = redis.pipeline();
    
    const value = JSON.stringify({ t: Date.now() });
    
    idempotencyKeys.forEach((key) => {
      pipeline.set(key, value, 'EX', ttl, 'NX');
    });
    
    const results = await pipeline.exec();
    
    const marked: Record<string, boolean> = {};
    idempotencyKeys.forEach((key, index) => {
      marked[key] = results?.[index]?.[1] === 'OK';
    });
    
    return marked;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message }, 'Error marking batch as processed');
    }
    return idempotencyKeys.reduce((acc, key) => {
      acc[key] = false;
      return acc;
    }, {} as Record<string, boolean>);
  }
};

// ============================================================================
// STATS (simplified)
// ============================================================================

/**
 * Get simple stats (only call manually when debugging)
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