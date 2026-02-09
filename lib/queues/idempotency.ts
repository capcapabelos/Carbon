/// lib/queues/idempotency.ts
/**
 * Idempotency utilities for webhook AND polling processing - OPTIMIZED FOR UPSTASH
 * 
 * v2.2: Added Drive + Notion idempotency generators for OAuth content services
 * v2.1: Added Cloud API services (Cloudflare, HubSpot, Figma)
 * v2.0: Added polling workers (databases, storage)
 */

import crypto from 'crypto';
import { getRedisConnection } from './redis';
import { queueLogger } from '@/lib/logger';

const DEFAULT_IDEMPOTENCY_TTL = 24 * 60 * 60;
const IDEMPOTENCY_PREFIX = 'idempotency:';

/**
 * All supported integration types
 * v2.2: Added 'drive'
 */
export type IntegrationIdempotencyType = 
  // Webhooks
  | 'shopify' | 'slack' | 'gmail' | 'outlook' | 'meta'
  // Polling - Databases
  | 'oracle' | 'mysql' | 'postgresql' | 'supabase' | 'sqlserver' | 'dynamodb' | 'mongodb' | 'redis'
  // Polling - Storage
  | 'box' | 'dropbox' | 'onedrive' | 's3'
  // Cloud API Services
  | 'cloudflare' | 'hubspot' | 'figma'
  // OAuth Content Services (v2.2)
  | 'notion' | 'drive'
  // Polling - Other
  | 'airtable' | 'github' | 'jira';

// ============================================================================
// CORE FUNCTIONS (unchanged)
// ============================================================================

export const generateIdempotencyKey = (
  integration: IntegrationIdempotencyType,
  eventType: string,
  eventId: string,
  additionalData?: Record<string, any>
): string => {
  const data = { integration, eventType, eventId, ...additionalData };
  const hash = crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex').substring(0, 16);
  return `${IDEMPOTENCY_PREFIX}${integration}:${eventType}:${hash}`;
};

export const isDuplicateEvent = async (idempotencyKey: string): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const exists = await redis.exists(idempotencyKey);
    if (exists) queueLogger.debug({ idempotencyKey }, 'Duplicate event detected');
    return exists === 1;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message, idempotencyKey }, 'Error checking idempotency');
    return false;
  }
};

export const markEventProcessed = async (idempotencyKey: string, ttl: number = DEFAULT_IDEMPOTENCY_TTL, metadata?: Record<string, any>): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const value = JSON.stringify({ t: Date.now(), ...metadata });
    const result = await redis.set(idempotencyKey, value, 'EX', ttl, 'NX');
    return result === 'OK';
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message, idempotencyKey }, 'Error marking event as processed');
    return false;
  }
};

export const getIdempotencyRecord = async (idempotencyKey: string): Promise<Record<string, any> | null> => {
  try {
    const redis = getRedisConnection();
    const value = await redis.get(idempotencyKey);
    if (!value) return null;
    return JSON.parse(value);
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message, idempotencyKey }, 'Error getting idempotency record');
    return null;
  }
};

export const deleteIdempotencyKey = async (idempotencyKey: string): Promise<boolean> => {
  try {
    const redis = getRedisConnection();
    const result = await redis.del(idempotencyKey);
    return result > 0;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message, idempotencyKey }, 'Error deleting idempotency key');
    return false;
  }
};

export const checkAndMarkProcessed = async (
  idempotencyKey: string, ttl: number = DEFAULT_IDEMPOTENCY_TTL, metadata?: Record<string, any>
): Promise<{ isDuplicate: boolean; marked: boolean }> => {
  try {
    const redis = getRedisConnection();
    const isDevelopment = process.env.NODE_ENV === 'development';
    const bypassIdempotency = process.env.BYPASS_IDEMPOTENCY === 'true';
    const value = JSON.stringify({ t: Date.now(), ...metadata });
    const result = await redis.set(idempotencyKey, value, 'EX', ttl, 'NX');
    if (result === 'OK') return { isDuplicate: false, marked: true };
    if (isDevelopment && bypassIdempotency) {
      queueLogger.warn({ idempotencyKey }, '⚠️ DUPLICATE BYPASSED (Dev Mode)');
      return { isDuplicate: false, marked: false };
    }
    queueLogger.debug({ idempotencyKey }, 'Duplicate event detected');
    return { isDuplicate: true, marked: false };
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message, idempotencyKey }, 'Error in checkAndMarkProcessed');
    return { isDuplicate: false, marked: false };
  }
};

// ============================================================================
// WEBHOOK IDEMPOTENCY GENERATORS (unchanged)
// ============================================================================

export const generateShopifyIdempotencyKey = (topic: string, shopDomain: string, webhookId: string | number, timestamp?: string): string =>
  generateIdempotencyKey('shopify', topic, String(webhookId), { shopDomain, timestamp });

export const generateSlackIdempotencyKey = (eventType: string, eventId: string, teamId: string, eventTimestamp?: string): string =>
  generateIdempotencyKey('slack', eventType, eventId, { teamId, eventTimestamp });

export const generateGmailIdempotencyKey = (emailAddress: string, historyId: string, messageId?: string, timestamp?: string): string => {
  const eventType = messageId ? 'message' : 'history';
  return generateIdempotencyKey('gmail', eventType, messageId || historyId, { emailAddress, historyId, timestamp });
};

export const generateOutlookIdempotencyKey = (userId: string, resourceId: string, changeType: string, timestamp?: string): string =>
  generateIdempotencyKey('outlook', changeType, resourceId, { userId, timestamp });

export const generateMetaIdempotencyKey = (pageId: string, eventType: string, eventId: string, timestamp?: string): string =>
  generateIdempotencyKey('meta', eventType, eventId || `${timestamp || Date.now()}`, { pageId, timestamp });

// ============================================================================
// DATABASE POLLING IDEMPOTENCY GENERATORS (unchanged)
// ============================================================================

export const generateDatabasePollingIdempotencyKey = (
  dbType: 'oracle' | 'mysql' | 'postgresql' | 'supabase' | 'sqlserver' | 'dynamodb' | 'mongodb',
  connectionId: string, tableName: string, rowId: string, lastModified?: string
): string => generateIdempotencyKey(dbType, `row:${tableName}`, rowId, { connectionId, lastModified });

export const generateOracleIdempotencyKey = (connectionId: string, tableName: string, rowId: string, rowVersion?: string) =>
  generateDatabasePollingIdempotencyKey('oracle', connectionId, tableName, rowId, rowVersion);
export const generateMySQLIdempotencyKey = (connectionId: string, tableName: string, rowId: string, updatedAt?: string) =>
  generateDatabasePollingIdempotencyKey('mysql', connectionId, tableName, rowId, updatedAt);
export const generatePostgreSQLIdempotencyKey = (connectionId: string, tableName: string, rowId: string, updatedAt?: string) =>
  generateDatabasePollingIdempotencyKey('postgresql', connectionId, tableName, rowId, updatedAt);
export const generateSupabaseIdempotencyKey = (connectionId: string, tableName: string, rowId: string, updatedAt?: string) =>
  generateDatabasePollingIdempotencyKey('supabase', connectionId, tableName, rowId, updatedAt);
export const generateDynamoDBIdempotencyKey = (connectionId: string, tableName: string, itemKey: string, version?: string) =>
  generateDatabasePollingIdempotencyKey('dynamodb', connectionId, tableName, itemKey, version);

// ============================================================================
// STORAGE POLLING IDEMPOTENCY GENERATORS (unchanged)
// ============================================================================

export const generateStoragePollingIdempotencyKey = (
  storageType: 'box' | 'dropbox' | 'onedrive' | 's3',
  connectionId: string, fileId: string, modifiedAt?: string
): string => generateIdempotencyKey(storageType, 'file', fileId, { connectionId, modifiedAt });

export const generateBoxIdempotencyKey = (connectionId: string, fileId: string, modifiedAt?: string) =>
  generateStoragePollingIdempotencyKey('box', connectionId, fileId, modifiedAt);

// ============================================================================
// CLOUD API SERVICE IDEMPOTENCY GENERATORS (v2.1)
// ============================================================================

export const CLOUD_API_IDEMPOTENCY_TTL = 60 * 60; // 1 hour

export const generateCloudflareIdempotencyKey = (credentialId: string, resourceKey: string, jobType: string, syncTimestamp?: string) =>
  generateIdempotencyKey('cloudflare', `${jobType}:${resourceKey}`, credentialId, { syncTimestamp });
export const generateHubSpotIdempotencyKey = (credentialId: string, resourceKey: string, jobType: string, syncTimestamp?: string) =>
  generateIdempotencyKey('hubspot', `${jobType}:${resourceKey}`, credentialId, { syncTimestamp });
export const generateFigmaIdempotencyKey = (credentialId: string, resourceKey: string, jobType: string, syncTimestamp?: string) =>
  generateIdempotencyKey('figma', `${jobType}:${resourceKey}`, credentialId, { syncTimestamp });

// ============================================================================
// OAUTH CONTENT SERVICE IDEMPOTENCY GENERATORS (v2.2)
// ============================================================================

/**
 * TTL for OAuth content services: 2 hours.
 * Longer than cloud API (1hr) because content changes less frequently,
 * but shorter than default (24hr) because incremental syncs happen often.
 */
export const OAUTH_CONTENT_IDEMPOTENCY_TTL = 2 * 60 * 60;

/**
 * Generate idempotency key for Notion page extraction.
 * Keyed on userId + pageId + lastEditedTime so re-extraction only happens on actual changes.
 */
export const generateNotionIdempotencyKey = (
  userId: string, pageId: string, jobType: string, lastEditedTime?: string
): string => generateIdempotencyKey('notion', `${jobType}:page`, pageId, { userId, lastEditedTime });

/**
 * Generate idempotency key for Drive file extraction.
 * Keyed on userId + fileId + modifiedTime so re-extraction only happens on actual changes.
 */
export const generateDriveIdempotencyKey = (
  userId: string, fileId: string, jobType: string, modifiedTime?: string
): string => generateIdempotencyKey('drive', `${jobType}:file`, fileId, { userId, modifiedTime });

// ============================================================================
// BATCH OPERATIONS (unchanged)
// ============================================================================

export const checkBatchDuplicates = async (idempotencyKeys: string[]): Promise<Record<string, boolean>> => {
  if (idempotencyKeys.length === 0) return {};
  try {
    const redis = getRedisConnection();
    const pipeline = redis.pipeline();
    idempotencyKeys.forEach((key) => pipeline.exists(key));
    const results = await pipeline.exec();
    const duplicates: Record<string, boolean> = {};
    idempotencyKeys.forEach((key, index) => { duplicates[key] = results?.[index]?.[1] === 1; });
    return duplicates;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message }, 'Error checking batch duplicates');
    return idempotencyKeys.reduce((acc, key) => { acc[key] = false; return acc; }, {} as Record<string, boolean>);
  }
};

export const markBatchProcessed = async (idempotencyKeys: string[], ttl: number = DEFAULT_IDEMPOTENCY_TTL): Promise<Record<string, boolean>> => {
  if (idempotencyKeys.length === 0) return {};
  try {
    const redis = getRedisConnection();
    const pipeline = redis.pipeline();
    const value = JSON.stringify({ t: Date.now() });
    idempotencyKeys.forEach((key) => { pipeline.set(key, value, 'EX', ttl, 'NX'); });
    const results = await pipeline.exec();
    const marked: Record<string, boolean> = {};
    idempotencyKeys.forEach((key, index) => { marked[key] = results?.[index]?.[1] === 'OK'; });
    return marked;
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message }, 'Error marking batch as processed');
    return idempotencyKeys.reduce((acc, key) => { acc[key] = false; return acc; }, {} as Record<string, boolean>);
  }
};

export const getSimpleStats = async (): Promise<{ totalKeys: number } | null> => {
  try {
    const redis = getRedisConnection();
    const dbSize = await redis.dbsize();
    return { totalKeys: dbSize };
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) queueLogger.error({ error: error.message }, 'Error getting simple stats');
    return null;
  }
};