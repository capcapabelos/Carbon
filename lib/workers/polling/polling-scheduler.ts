// lib/workers/polling/polling-scheduler.ts
/**
 * Polling Scheduler v4.1 — "Million Users" Edition + Direct Postgres
 *
 * v4.1 CHANGES:
 * - REPLACED supabaseAdmin with workerDb for scheduler hot path:
 *   fetchDueCredentials(), enqueueAndScheduleNext(), initializeNextSyncTimestamps(),
 *   scheduleNextSync(). These run every tick and benefit from direct pg pool.
 * - KEPT supabaseAdmin for manual triggers (triggerDiscovery, triggerFullSync)
 *   because those are called from API routes, not the scheduler loop.
 *   At scale, manual triggers are rare (user clicks a button) vs scheduler
 *   queries that run every 5 minutes.
 *
 * v4.0 CHANGES:
 * - Indexed cursor query: WHERE next_sync_at <= NOW() LIMIT 100
 * - Distributed lock via Redis (getSchedulerConnection)
 * - Jitter on next_sync_at to spread load
 * - Batch limit (anti-stampede)
 *
 * ARCHITECTURE:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ v3 (before): Full table scan every tick → O(n) → 💀 at scale  │
 * │ v4 (after):  Indexed cursor query → O(1) → ✅ at any scale    │
 * │ v4.1: Same architecture, direct pg instead of HTTP/PostgREST   │
 * └─────────────────────────────────────────────────────────────────┘
 */

import { Queue } from 'bullmq';
import { getRedisConnection, getSchedulerConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import * as cron from 'node-cron';

// ============================================================================
// CONFIG
// ============================================================================

const BATCH_SIZE = 100;
const LOCK_TTL_MS = 30_000;
const LOCK_KEY = 'scheduler:lock';
const JITTER_MAX_MS = 60_000;

const DEFAULT_POLL_INTERVALS: Record<string, number> = {
  oracle: 30, mysql: 30, postgresql: 30, supabase: 30, sqlserver: 30,
  dynamodb: 30, box: 30, cloudflare: 30, hubspot: 30, figma: 60,
  notion: 45, drive: 30,
};

const SERVICE_QUEUE_MAP: Record<string, string> = {
  oracle: 'oracle-polling', mysql: 'mysql-polling', postgresql: 'postgresql-polling',
  supabase: 'supabase-polling', sqlserver: 'sqlserver-polling', dynamodb: 'dynamodb-polling',
  box: 'box-polling', cloudflare: 'cloudflare-polling', hubspot: 'hubspot-polling',
  figma: 'figma-polling', notion: 'notion-polling', drive: 'drive-polling',
};

const OAUTH_POLLING_SERVICES = new Set(['notion', 'drive']);
const CREDENTIAL_SERVICE_TYPES = Object.keys(SERVICE_QUEUE_MAP)
  .filter(s => !OAUTH_POLLING_SERVICES.has(s));

// ============================================================================
// QUEUE CACHE
// ============================================================================

const queues: Map<string, Queue> = new Map();

function getQueue(queueName: string): Queue {
  if (!queues.has(queueName)) {
    queues.set(queueName, new Queue(queueName, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 100, removeOnFail: 50,
        attempts: 3, backoff: { type: 'exponential', delay: 5000 },
      },
    }));
  }
  return queues.get(queueName)!;
}

// ============================================================================
// DISTRIBUTED LOCK (Redis — getSchedulerConnection)
// ============================================================================

async function acquireLock(): Promise<boolean> {
  try {
    const redis = getSchedulerConnection();
    const result = await redis.set(LOCK_KEY, Date.now().toString(), 'PX', LOCK_TTL_MS, 'NX');
    return result === 'OK';
  } catch {
    return false;
  }
}

async function releaseLock(): Promise<void> {
  try {
    const redis = getSchedulerConnection();
    await redis.del(LOCK_KEY);
  } catch { /**/ }
}

// ============================================================================
// JITTER
// ============================================================================

function addJitter(baseMs: number): number {
  return baseMs + Math.floor(Math.random() * JITTER_MAX_MS);
}

function computeNextSyncAt(intervalMinutes: number): Date {
  const delayMs = addJitter(intervalMinutes * 60 * 1000);
  return new Date(Date.now() + delayMs);
}

// ============================================================================
// CORE: Fetch due items (v4.1: workerDb direct SQL)
// ============================================================================

interface DueItem {
  id?: string;             // credential ID (for user_credentials)
  userId: string;
  serviceType: string;
  source: 'credential' | 'connection';
  intervalMinutes: number;
}

async function fetchDueCredentials(): Promise<DueItem[]> {
  const items: DueItem[] = [];

  try {
    // 1. user_credentials with next_sync_at <= now
    const creds = await workerDb.getDueCredentials(BATCH_SIZE);

    for (const c of creds) {
      // Get adaptive interval from metadata
      const meta = await workerDb.getCredentialMetadata(c.id);
      const interval = meta?.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[c.service_type] || 30;

      if (CREDENTIAL_SERVICE_TYPES.includes(c.service_type)) {
        items.push({
          id: c.id, userId: c.user_id, serviceType: c.service_type,
          source: 'credential', intervalMinutes: interval,
        });
      }
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Error fetching due credentials');
  }

  // 2. api_connections (Notion, Drive)
  if (items.length < BATCH_SIZE) {
    try {
      const remaining = BATCH_SIZE - items.length;
      const conns = await workerDb.getDueConnections(remaining);

      for (const c of conns) {
        if (OAUTH_POLLING_SERVICES.has(c.service_type)) {
          // Get adaptive interval from connection data
          const connData = await workerDb.getApiConnection(c.user_id, c.service_type);
          const d = connData?.data ? (typeof connData.data === 'string' ? JSON.parse(connData.data) : connData.data) : {};
          const interval = d.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[c.service_type] || 30;

          items.push({
            userId: c.user_id, serviceType: c.service_type,
            source: 'connection', intervalMinutes: interval,
          });
        }
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Error fetching due OAuth connections');
    }
  }

  return items;
}

// ============================================================================
// ENQUEUE + UPDATE next_sync_at (v4.1: workerDb)
// ============================================================================

async function enqueueAndScheduleNext(item: DueItem): Promise<boolean> {
  const queueName = SERVICE_QUEUE_MAP[item.serviceType];
  if (!queueName) return false;

  const queue = getQueue(queueName);
  const itemKey = item.source === 'credential' ? item.id! : `${item.userId}-${item.serviceType}`;
  const jobId = `incremental-${itemKey}-${Math.floor(Date.now() / 60000)}`;

  try {
    const jobData: Record<string, any> = {
      userId: item.userId, serviceType: item.serviceType,
      jobType: 'incremental_sync', triggeredAt: new Date().toISOString(),
    };
    if (item.source === 'credential') jobData.credentialId = item.id;
    // Connections don't have an id — workers use userId to find the connection

    await queue.add(`${item.serviceType}-sync-${itemKey}`, jobData, {
      jobId, priority: 3, removeOnComplete: true,
    });

    // Update next_sync_at
    const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
    if (item.source === 'credential') {
      await workerDb.setNextSyncAt('user_credentials', item.id!, nextSyncAt);
    } else {
      await workerDb.setNextSyncAt('api_connections', item.userId, nextSyncAt, item.serviceType);
    }

    workerLogger.info({
      key: itemKey, service: item.serviceType, interval: item.intervalMinutes,
      nextSync: nextSyncAt.toISOString(), source: item.source,
    }, `📤 [SCHEDULER] Enqueued → next in ${item.intervalMinutes}min`);

    return true;
  } catch (err: any) {
    if (err.message?.includes('already exists')) {
      const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
      if (item.source === 'credential') {
        await workerDb.setNextSyncAt('user_credentials', item.id!, nextSyncAt);
      } else {
        await workerDb.setNextSyncAt('api_connections', item.userId, nextSyncAt, item.serviceType);
      }
      return false;
    }
    workerLogger.error({ error: err.message, key: itemKey }, '❌ [SCHEDULER] Enqueue failed');
    return false;
  }
}

// ============================================================================
// MAIN CYCLE
// ============================================================================

async function runSchedulerCycle(): Promise<{ checked: number; enqueued: number; errors: number }> {
  const stats = { checked: 0, enqueued: 0, errors: 0 };

  const locked = await acquireLock();
  if (!locked) {
    workerLogger.debug({}, '⏭️ [SCHEDULER] Another instance holds the lock');
    return stats;
  }

  try {
    const dueItems = await fetchDueCredentials();
    stats.checked = dueItems.length;

    if (dueItems.length === 0) {
      workerLogger.debug({}, '😴 [SCHEDULER] No services due');
      return stats;
    }

    workerLogger.info({ count: dueItems.length }, '🔄 [SCHEDULER] Services due');

    for (const item of dueItems) {
      try {
        const success = await enqueueAndScheduleNext(item);
        if (success) stats.enqueued++;
      } catch (err: any) {
        stats.errors++;
        workerLogger.error({ error: err.message, id: item.id }, '❌ Enqueue error');
      }
    }

    workerLogger.info(stats, '✅ [SCHEDULER] Cycle complete');
  } finally {
    await releaseLock();
  }

  return stats;
}

// ============================================================================
// INITIALIZATION (v4.1: workerDb)
// ============================================================================

export async function initializeNextSyncTimestamps(): Promise<number> {
  let initialized = 0;

  // user_credentials without next_sync_at
  try {
    const { rows: creds } = await workerDb.query(
      `SELECT id, service_type, metadata
       FROM user_credentials
       WHERE service_type = ANY($1)
         AND next_sync_at IS NULL
         AND metadata IS NOT NULL`,
      [CREDENTIAL_SERVICE_TYPES]
    );

    for (const c of creds) {
      const meta = c.metadata || {};
      if (!meta.discovered_at && !meta.last_full_sync) continue;

      const interval = meta.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[c.service_type] || 30;
      const spreadMs = Math.floor(Math.random() * 5 * 60 * 1000);
      const nextSyncAt = new Date(Date.now() + spreadMs);

      await workerDb.setNextSyncAt('user_credentials', c.id, nextSyncAt);
      initialized++;
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Failed to init credential timestamps');
  }

  // api_connections without next_sync_at
  try {
    const oauthServices = Array.from(OAUTH_POLLING_SERVICES);
    const { rows: conns } = await workerDb.query(
      `SELECT user_id, service_type, data
       FROM api_connections
       WHERE service_type = ANY($1)
         AND connection_status = 'connected'
         AND next_sync_at IS NULL
         AND data IS NOT NULL`,
      [oauthServices]
    );

    for (const c of conns) {
      const d = c.data || {};
      if (!d.last_full_sync && !(d.ingested_pages?.length > 0) && !(d.ingested_files?.length > 0)) continue;

      const interval = d.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[c.service_type] || 30;
      const spreadMs = Math.floor(Math.random() * 5 * 60 * 1000);
      const nextSyncAt = new Date(Date.now() + spreadMs);

      await workerDb.setNextSyncAt('api_connections', c.user_id, nextSyncAt, c.service_type);
      initialized++;
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Failed to init connection timestamps');
  }

  if (initialized > 0) {
    workerLogger.info({ initialized }, '🔧 [SCHEDULER] Initialized next_sync_at for existing credentials');
  }

  return initialized;
}

// ============================================================================
// PUBLIC API: scheduleNextSync (v4.1: workerDb)
// ============================================================================

/**
 * Called by workers after completing a sync to set the next schedule.
 *
 * For credentials: pass the credential ID.
 * For connections: pass userId + serviceType (api_connections has no `id` column).
 */
export async function scheduleNextSync(
  source: 'credential' | 'connection',
  idOrUserId: string,
  intervalMinutes: number,
  serviceType?: string
): Promise<void> {
  const nextSyncAt = computeNextSyncAt(intervalMinutes);

  if (source === 'credential') {
    await workerDb.setNextSyncAt('user_credentials', idOrUserId, nextSyncAt);
  } else {
    if (!serviceType) {
      throw new Error('scheduleNextSync for connection requires serviceType');
    }
    await workerDb.setNextSyncAt('api_connections', idOrUserId, nextSyncAt, serviceType);
  }

  workerLogger.debug({ idOrUserId, source, nextSyncAt: nextSyncAt.toISOString(), intervalMinutes, serviceType },
    `⏰ Scheduled next sync in ${intervalMinutes}min`);
}

// ============================================================================
// CRON
// ============================================================================

let schedulerTask: ReturnType<typeof cron.schedule> | null = null;

export function startPollingScheduler(cronExpression: string = '*/5 * * * *'): void {
  if (schedulerTask) { workerLogger.warn({}, 'Scheduler already running'); return; }

  initializeNextSyncTimestamps().catch(err => {
    workerLogger.error({ error: err.message }, 'Failed to initialize next_sync_at');
  });

  schedulerTask = cron.schedule(cronExpression, () => { runSchedulerCycle(); }, { timezone: 'UTC' });
  workerLogger.info({ cronExpression }, '⏰ Polling Scheduler started (v4.1 — indexed + direct pg)');
}

export function stopPollingScheduler(): void {
  if (schedulerTask) { schedulerTask.stop(); schedulerTask = null; workerLogger.info({}, '⏰ Scheduler stopped'); }
}

export async function handleCronRequest(): Promise<{ success: boolean; stats: any }> {
  const start = Date.now();
  try {
    const stats = await runSchedulerCycle();
    return { success: true, stats: { ...stats, duration: Date.now() - start } };
  } catch (error: any) {
    return { success: false, stats: { error: error.message, duration: Date.now() - start } };
  }
}

// ============================================================================
// MANUAL TRIGGERS (keep supabaseAdmin — called from API routes, not workers)
// ============================================================================

export async function triggerDiscovery(userId: string, credentialId: string): Promise<string> {
  const { data: cred } = await supabaseAdmin.from('user_credentials').select('service_type')
    .eq('id', credentialId).eq('user_id', userId).single();
  if (!cred) throw new Error('Credential not found');
  const queueName = SERVICE_QUEUE_MAP[cred.service_type];
  if (!queueName) throw new Error(`No queue for: ${cred.service_type}`);
  const queue = getQueue(queueName);
  const job = await queue.add(`discovery-${credentialId}`, {
    credentialId, userId, serviceType: cred.service_type, jobType: 'discovery',
    triggeredAt: new Date().toISOString(),
  }, { jobId: `discovery-${credentialId}-${Date.now()}`, priority: 1 });
  return job.id || 'unknown';
}

export async function triggerFullSync(userId: string, credentialId: string): Promise<string> {
  const { data: cred } = await supabaseAdmin.from('user_credentials').select('service_type')
    .eq('id', credentialId).eq('user_id', userId).single();
  if (!cred) throw new Error('Credential not found');
  const queueName = SERVICE_QUEUE_MAP[cred.service_type];
  if (!queueName) throw new Error(`No queue for: ${cred.service_type}`);
  const queue = getQueue(queueName);
  const job = await queue.add(`full-sync-${credentialId}`, {
    credentialId, userId, serviceType: cred.service_type, jobType: 'full_sync',
    triggeredAt: new Date().toISOString(),
  }, { jobId: `full-sync-${credentialId}-${Date.now()}`, priority: 2 });
  return job.id || 'unknown';
}

export async function triggerNotionDiscovery(userId: string): Promise<string> {
  const queue = getQueue(SERVICE_QUEUE_MAP['notion']);
  const job = await queue.add(`notion-discovery-${userId}`, {
    userId, serviceType: 'notion', jobType: 'discovery', triggeredAt: new Date().toISOString(),
  }, { jobId: `notion-discovery-${userId}-${Date.now()}`, priority: 1 });
  return job.id || 'unknown';
}

export async function triggerDriveDiscovery(userId: string): Promise<string> {
  const queue = getQueue(SERVICE_QUEUE_MAP['drive']);
  const job = await queue.add(`drive-discovery-${userId}`, {
    userId, serviceType: 'drive', jobType: 'discovery', triggeredAt: new Date().toISOString(),
  }, { jobId: `drive-discovery-${userId}-${Date.now()}`, priority: 1 });
  return job.id || 'unknown';
}

export async function closeScheduler(): Promise<void> {
  stopPollingScheduler();
  await Promise.all(Array.from(queues.values()).map(q => q.close()));
  queues.clear();
}

export default {
  startPollingScheduler, stopPollingScheduler, handleCronRequest,
  triggerDiscovery, triggerFullSync, triggerNotionDiscovery, triggerDriveDiscovery,
  scheduleNextSync, initializeNextSyncTimestamps, closeScheduler,
};