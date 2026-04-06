// lib/workers/polling/polling-scheduler.ts
/**
 * Polling Scheduler v4.2 — +Excel, +Azure
 *
 * v4.2 CHANGES:
 * - Added excel + azure to DEFAULT_POLL_INTERVALS and SERVICE_QUEUE_MAP
 * - Both are CREDENTIAL_SERVICE_TYPES (not OAuth polling)
 *
 * v4.1: REPLACED supabaseAdmin with workerDb for scheduler hot path
 * v4.0: Indexed cursor query, distributed lock, jitter, batch limit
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
  dynamodb: 30, hubspot: 30,
  // 🆕 v4.2
  excel: 30,
  azure: 30,
};

const SERVICE_QUEUE_MAP: Record<string, string> = {
  oracle: 'oracle-polling', mysql: 'mysql-polling', postgresql: 'postgresql-polling',
  supabase: 'supabase-polling', sqlserver: 'sqlserver-polling', dynamodb: 'dynamodb-polling',
  hubspot: 'hubspot-polling',
  // 🆕 v4.2
  excel: 'excel-polling',
  azure: 'azure-polling',
};

const CREDENTIAL_SERVICE_TYPES = Object.keys(SERVICE_QUEUE_MAP);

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
  id?: string;
  userId: string;
  serviceType: string;
  source: 'credential' | 'connection';
  intervalMinutes: number;
}

async function fetchDueCredentials(): Promise<DueItem[]> {
  const items: DueItem[] = [];

  try {
    const creds = await workerDb.getDueCredentials(BATCH_SIZE);

    for (const c of creds) {
      const meta = await workerDb.getCredentialMetadata(c.id);

      // Skip credentials with sync_schedule explicitly disabled by user
      if (meta?.sync_schedule?.enabled === false) {
        workerLogger.debug({}, `⏭️ [SCHEDULER] Skipping ${c.id}: sync_schedule disabled by user`);
        continue;
      }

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

  return items;
}

// ============================================================================
// ENQUEUE + UPDATE next_sync_at
//
// Camino Z: when a credential is due, fan out one job per active sync file.
// Each job carries its own syncFileId so the worker reads per-sync config
// (selectedTables, syncConfig, outputFolder) from project_files.
//
// next_sync_at still lives on user_credentials.next_sync_at — when a credential
// is due, ALL its sync files run together. Per-sync schedules are a future
// iteration; the architecture supports it (each sync's adaptiveIntervalMinutes
// already lives on its own metadata).
// ============================================================================

async function enqueueAndScheduleNext(item: DueItem): Promise<boolean> {
  const queueName = SERVICE_QUEUE_MAP[item.serviceType];
  if (!queueName) return false;

  const queue = getQueue(queueName);
  const itemKey = item.source === 'credential' ? item.id! : `${item.userId}-${item.serviceType}`;

  try {
    // ── Camino Z: credential-based services fan out per sync file ──
    if (item.source === 'credential' && item.id) {
      const syncFiles = await workerDb.getSyncFilesByCredential(item.id);

      if (syncFiles.length === 0) {
        // No active syncs for this credential — nothing to do, but still
        // reschedule to avoid hot-looping the scheduler on this credential.
        const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
        await workerDb.setNextSyncAt('user_credentials', item.id, nextSyncAt);
        workerLogger.debug(
          { credentialId: item.id, service: item.serviceType },
          '⏭️ [SCHEDULER] Credential has no active sync files'
        );
        return false;
      }

      const tickBucket = Math.floor(Date.now() / 60000);
      let enqueued = 0;
      for (const sf of syncFiles) {
        const jobId = `incremental-sync-${sf.id}-${tickBucket}`;
        try {
          await queue.add(
            `${item.serviceType}-sync-${sf.id}`,
            {
              userId: item.userId,
              credentialId: item.id,
              syncFileId: sf.id,
              serviceType: item.serviceType,
              jobType: 'incremental_sync',
              triggeredAt: new Date().toISOString(),
            },
            { jobId, priority: 3, removeOnComplete: true }
          );
          enqueued++;
        } catch (err: any) {
          // Dedupe on jobId is fine — another instance of the scheduler may
          // already have enqueued this same sync within this 1-minute bucket.
          if (!err.message?.includes('already exists')) {
            workerLogger.error(
              { error: err.message, syncFileId: sf.id },
              '❌ [SCHEDULER] Per-sync enqueue failed'
            );
          }
        }
      }

      const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
      await workerDb.setNextSyncAt('user_credentials', item.id, nextSyncAt);

      workerLogger.info(
        {
          credentialId: item.id, service: item.serviceType,
          syncCount: syncFiles.length, enqueued,
          interval: item.intervalMinutes, nextSync: nextSyncAt.toISOString(),
        },
        `📤 [SCHEDULER] Enqueued ${enqueued}/${syncFiles.length} sync(s) → next in ${item.intervalMinutes}min`
      );
      return enqueued > 0;
    }

    // ── Legacy path (api_connections / OAuth services — Hubspot, etc.) ──
    const jobId = `incremental-${itemKey}-${Math.floor(Date.now() / 60000)}`;
    await queue.add(
      `${item.serviceType}-sync-${itemKey}`,
      {
        userId: item.userId, serviceType: item.serviceType,
        jobType: 'incremental_sync', triggeredAt: new Date().toISOString(),
      },
      { jobId, priority: 3, removeOnComplete: true }
    );

    const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
    await workerDb.setNextSyncAt('api_connections', item.userId, nextSyncAt, item.serviceType);

    workerLogger.info({
      key: itemKey, service: item.serviceType, interval: item.intervalMinutes,
      nextSync: nextSyncAt.toISOString(),
    }, `📤 [SCHEDULER] Enqueued (legacy) → next in ${item.intervalMinutes}min`);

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

      // Skip credentials with sync_schedule explicitly disabled
      if (meta.sync_schedule?.enabled === false) continue;

      const interval = meta.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[c.service_type] || 30;
      const spreadMs = Math.floor(Math.random() * 5 * 60 * 1000);
      const nextSyncAt = new Date(Date.now() + spreadMs);

      await workerDb.setNextSyncAt('user_credentials', c.id, nextSyncAt);
      initialized++;
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Failed to init credential timestamps');
  }

  if (initialized > 0) {
    workerLogger.info({ initialized }, '🔧 [SCHEDULER] Initialized next_sync_at for existing credentials');
  }

  return initialized;
}

// ============================================================================
// PUBLIC API: scheduleNextSync (v4.1: workerDb)
// ============================================================================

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
  workerLogger.info({ cronExpression }, '⏰ Polling Scheduler started (v4.2 — +excel, +azure)');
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

/**
 * Trigger an immediate full_sync job for a specific sync file (Camino Z).
 * The sync file's metadata (selectedTables, syncConfig, outputFolder) is the
 * sole source of truth for what gets processed.
 */
export async function triggerFullSync(userId: string, syncFileId: string): Promise<string> {
  // Resolve the sync file → credential → service_type
  const { data: syncFile } = await supabaseAdmin
    .from('project_files')
    .select('source_id, metadata, type, user_id, trash_status')
    .eq('id', syncFileId)
    .single();

  if (!syncFile || syncFile.type !== 'sync' || syncFile.trash_status !== 'active') {
    throw new Error('Sync file not found or not active');
  }
  if (syncFile.user_id !== userId) {
    throw new Error('Sync file does not belong to user');
  }

  const credentialId = syncFile.source_id || (syncFile.metadata as any)?.credentialId;
  if (!credentialId) throw new Error('Sync file has no credentialId');

  const { data: cred } = await supabaseAdmin
    .from('user_credentials')
    .select('service_type')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();
  if (!cred) throw new Error('Credential not found');

  const queueName = SERVICE_QUEUE_MAP[cred.service_type];
  if (!queueName) throw new Error(`No queue for: ${cred.service_type}`);

  const queue = getQueue(queueName);
  const job = await queue.add(
    `full-sync-${syncFileId}`,
    {
      userId,
      credentialId,
      syncFileId,
      serviceType: cred.service_type,
      jobType: 'full_sync',
      triggeredAt: new Date().toISOString(),
    },
    { jobId: `full-sync-${syncFileId}-${Date.now()}`, priority: 2 }
  );
  return job.id || 'unknown';
}

export async function closeScheduler(): Promise<void> {
  stopPollingScheduler();
  await Promise.all(Array.from(queues.values()).map(q => q.close()));
  queues.clear();
}

export default {
  startPollingScheduler, stopPollingScheduler, handleCronRequest,
  triggerDiscovery, triggerFullSync,
  scheduleNextSync, initializeNextSyncTimestamps, closeScheduler,
};