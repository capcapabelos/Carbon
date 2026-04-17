// lib/workers/polling/polling-scheduler.ts
/**
 * Polling Scheduler v5.0 — Per-sync scheduling (Camino Z)
 *
 * v5.0 CHANGES:
 * - Scheduler is now sync-file-centric instead of credential-centric.
 * - Each `project_files` row of type='sync' carries its own
 *   `metadata.schedule.enabled` + `metadata.nextSyncAt`. The cycle reads
 *   due sync files via `workerDb.getDueSyncFiles()` and enqueues exactly
 *   one job per due sync. After enqueuing, `metadata.nextSyncAt` is bumped
 *   to `now + intervalMinutes + jitter`.
 * - The legacy credential-centric path (fetchDueCredentials +
 *   enqueueAndScheduleNext fan-out) was removed for DB services. OAuth
 *   services (api_connections) still go through the legacy path because
 *   they don't have sync files yet.
 *
 * Why per-sync, not per-credential:
 *   • Two syncs of the same credential can have different cadences (one
 *     hourly, one daily) — the credential-level model couldn't express that.
 *   • A user disabling one sync no longer affects siblings.
 *   • "Run now" + scheduled runs no longer fight over a shared
 *     `next_sync_at` column on user_credentials.
 *
 * v4.2: Added excel + azure to DEFAULT_POLL_INTERVALS and SERVICE_QUEUE_MAP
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

/**
 * Camino Z (v5.0): services that extend BasePollingWorker and read per-sync
 * config from project_files.metadata. These are scheduled per-sync via
 * `getDueSyncFiles()`.
 *
 * Hubspot is intentionally NOT in this set — it has its own dedicated worker
 * (`hubspot-worker.ts`) that does NOT use the sync file model. It is still
 * scheduled via the legacy credential-level path below.
 *
 * To migrate a service into Camino Z: extend BasePollingWorker, ensure its
 * jobs carry a `syncFileId`, and add it here. Removing it from this set
 * automatically reverts that service to the legacy per-credential path.
 */
const CAMINO_Z_SERVICES = new Set([
  'postgresql', 'mysql', 'oracle', 'sqlserver', 'supabase',
  'dynamodb', 'excel', 'azure',
]);

const LEGACY_CREDENTIAL_SERVICES = CREDENTIAL_SERVICE_TYPES.filter(
  s => !CAMINO_Z_SERVICES.has(s)
);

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
// PER-SYNC ENQUEUE — Camino Z v5.0
//
// One due sync file → one BullMQ job → one bumped `metadata.nextSyncAt`.
// No credential-level fan-out, no shared next_sync_at column.
//
// The interval comes from the sync file's own schedule. We compute the bump
// against that interval (with jitter) so two syncs of the same credential on
// different cadences don't drift toward each other.
//
// Job dedupe: jobId is bucketed to a 1-minute window so a second scheduler
// replica running concurrently can't double-enqueue. The bucket is granular
// enough that a real "ran now and is due again" 60s later still fires.
// ============================================================================

interface DueSyncFile {
  id: string;
  userId: string;
  credentialId: string;
  serviceType: string;
  intervalMinutes: number;
}

function getSyncIntervalMinutes(metadata: Record<string, any>, serviceType: string): number {
  const fromSchedule = metadata?.schedule?.intervalMinutes;
  if (typeof fromSchedule === 'number' && fromSchedule >= 1) return fromSchedule;
  return DEFAULT_POLL_INTERVALS[serviceType] || 30;
}

async function fetchDueSyncFiles(): Promise<DueSyncFile[]> {
  const items: DueSyncFile[] = [];

  try {
    const rows = await workerDb.getDueSyncFiles(BATCH_SIZE);
    for (const r of rows) {
      if (!CAMINO_Z_SERVICES.has(r.service_type)) continue;
      items.push({
        id: r.id,
        userId: r.user_id,
        credentialId: r.source_id,
        serviceType: r.service_type,
        intervalMinutes: getSyncIntervalMinutes(r.metadata || {}, r.service_type),
      });
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Error fetching due sync files');
  }

  return items;
}

// ============================================================================
// LEGACY CREDENTIAL PATH — preserved ONLY for services that haven't migrated
// to Camino Z (today: hubspot). Each due credential gets one job; the worker
// for that service handles whatever sub-fan-out it needs.
//
// This is a deliberate compatibility shim — when every service has been
// migrated to Camino Z, this function and its callsite below can be deleted.
// ============================================================================

interface DueLegacyCredential {
  credentialId: string;
  userId: string;
  serviceType: string;
  intervalMinutes: number;
}

async function fetchDueLegacyCredentials(): Promise<DueLegacyCredential[]> {
  const items: DueLegacyCredential[] = [];
  if (LEGACY_CREDENTIAL_SERVICES.length === 0) return items;

  try {
    const creds = await workerDb.getDueCredentials(BATCH_SIZE);
    for (const c of creds) {
      if (!LEGACY_CREDENTIAL_SERVICES.includes(c.service_type)) continue;
      const meta = await workerDb.getCredentialMetadata(c.id);
      if (meta?.sync_schedule?.enabled === false) continue;
      const interval =
        meta?.adaptive_interval_minutes ||
        DEFAULT_POLL_INTERVALS[c.service_type] ||
        30;
      items.push({
        credentialId: c.id,
        userId: c.user_id,
        serviceType: c.service_type,
        intervalMinutes: interval,
      });
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Error fetching due legacy credentials');
  }

  return items;
}

async function enqueueLegacyCredential(item: DueLegacyCredential): Promise<boolean> {
  const queueName = SERVICE_QUEUE_MAP[item.serviceType];
  if (!queueName) return false;

  const queue = getQueue(queueName);
  const jobId = `incremental-${item.credentialId}-${Math.floor(Date.now() / 60000)}`;

  try {
    await queue.add(
      `${item.serviceType}-sync-${item.credentialId}`,
      {
        userId: item.userId,
        credentialId: item.credentialId,
        serviceType: item.serviceType,
        jobType: 'incremental_sync',
        triggeredAt: new Date().toISOString(),
      },
      { jobId, priority: 3, removeOnComplete: true }
    );

    const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
    await workerDb.setNextSyncAt('user_credentials', item.credentialId, nextSyncAt);

    workerLogger.info(
      {
        credentialId: item.credentialId, service: item.serviceType,
        interval: item.intervalMinutes, nextSync: nextSyncAt.toISOString(),
      },
      `📤 [SCHEDULER] Enqueued (legacy) → next in ${item.intervalMinutes}min`
    );
    return true;
  } catch (err: any) {
    if (err.message?.includes('already exists')) {
      const nextSyncAt = computeNextSyncAt(item.intervalMinutes);
      await workerDb.setNextSyncAt('user_credentials', item.credentialId, nextSyncAt).catch(() => {});
      return false;
    }
    workerLogger.error(
      { error: err.message, credentialId: item.credentialId },
      '❌ [SCHEDULER] Legacy credential enqueue failed'
    );
    return false;
  }
}

async function enqueueDueSync(sync: DueSyncFile): Promise<boolean> {
  const queueName = SERVICE_QUEUE_MAP[sync.serviceType];
  if (!queueName) return false;

  const queue = getQueue(queueName);
  const tickBucket = Math.floor(Date.now() / 60000);
  const jobId = `incremental-sync-${sync.id}-${tickBucket}`;

  try {
    await queue.add(
      `${sync.serviceType}-sync-${sync.id}`,
      {
        userId: sync.userId,
        credentialId: sync.credentialId,
        syncFileId: sync.id,
        serviceType: sync.serviceType,
        jobType: 'incremental_sync',
        triggeredAt: new Date().toISOString(),
      },
      { jobId, priority: 3, removeOnComplete: true }
    );

    // Bump the per-sync nextSyncAt regardless — even on dedupe collisions we
    // want the slot reschedules so we don't burn the lock on the same row.
    const nextSyncAt = computeNextSyncAt(sync.intervalMinutes);
    await workerDb.setSyncFileNextSyncAt(sync.id, nextSyncAt);

    workerLogger.info(
      {
        syncFileId: sync.id, credentialId: sync.credentialId,
        service: sync.serviceType, interval: sync.intervalMinutes,
        nextSync: nextSyncAt.toISOString(),
      },
      `📤 [SCHEDULER] Enqueued sync → next in ${sync.intervalMinutes}min`
    );
    return true;
  } catch (err: any) {
    // Dedupe by jobId is fine — another scheduler replica beat us to it.
    // We still bump nextSyncAt so we don't loop on the same row next tick.
    if (err.message?.includes('already exists')) {
      const nextSyncAt = computeNextSyncAt(sync.intervalMinutes);
      await workerDb.setSyncFileNextSyncAt(sync.id, nextSyncAt).catch(() => {});
      return false;
    }
    workerLogger.error(
      { error: err.message, syncFileId: sync.id, service: sync.serviceType },
      '❌ [SCHEDULER] Sync enqueue failed'
    );
    return false;
  }
}

// ============================================================================
// MAIN CYCLE — Camino Z v5.0 (per-sync)
// ============================================================================

async function runSchedulerCycle(): Promise<{ checked: number; enqueued: number; errors: number }> {
  const stats = { checked: 0, enqueued: 0, errors: 0 };

  const locked = await acquireLock();
  if (!locked) {
    workerLogger.debug({}, '⏭️ [SCHEDULER] Another instance holds the lock');
    return stats;
  }

  try {
    // ── Pass 1: Camino Z (per-sync) ──
    const dueSyncs = await fetchDueSyncFiles();
    stats.checked += dueSyncs.length;
    for (const sync of dueSyncs) {
      try {
        const success = await enqueueDueSync(sync);
        if (success) stats.enqueued++;
      } catch (err: any) {
        stats.errors++;
        workerLogger.error({ error: err.message, syncFileId: sync.id }, '❌ Enqueue error');
      }
    }

    // ── Pass 2: Legacy per-credential (hubspot today) ──
    const dueLegacy = await fetchDueLegacyCredentials();
    stats.checked += dueLegacy.length;
    for (const item of dueLegacy) {
      try {
        const success = await enqueueLegacyCredential(item);
        if (success) stats.enqueued++;
      } catch (err: any) {
        stats.errors++;
        workerLogger.error(
          { error: err.message, credentialId: item.credentialId },
          '❌ Legacy enqueue error'
        );
      }
    }

    if (stats.checked === 0) {
      workerLogger.debug({}, '😴 [SCHEDULER] Nothing due');
    } else {
      workerLogger.info(stats, '✅ [SCHEDULER] Cycle complete');
    }
  } finally {
    await releaseLock();
  }

  return stats;
}

// ============================================================================
// INITIALIZATION — Camino Z v5.0 (per-sync)
//
// On boot, walk every active sync file whose schedule is enabled but has no
// `nextSyncAt` set yet (newly created or migrated from the legacy credential
// model) and stamp a first `nextSyncAt` so the cycle picks them up.
//
// We spread the first runs over a 5-minute window to avoid stampeding all
// queues at once when the scheduler restarts.
// ============================================================================

export async function initializeNextSyncTimestamps(): Promise<number> {
  let initialized = 0;

  try {
    const { rows } = await workerDb.query<{ id: string; metadata: Record<string, any> }>(
      `SELECT id, metadata
       FROM project_files
       WHERE type = 'sync'
         AND trash_status = 'active'
         AND COALESCE((metadata->'schedule'->>'enabled')::boolean, false) = true
         AND (metadata->>'nextSyncAt') IS NULL`
    );

    for (const row of rows) {
      const spreadMs = Math.floor(Math.random() * 5 * 60 * 1000);
      const nextSyncAt = new Date(Date.now() + spreadMs);
      await workerDb.setSyncFileNextSyncAt(row.id, nextSyncAt);
      initialized++;
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [SCHEDULER] Failed to init sync file timestamps');
  }

  if (initialized > 0) {
    workerLogger.info({ initialized }, '🔧 [SCHEDULER] Initialized nextSyncAt for existing sync files');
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

// v5.0: tick rate dropped from `*/5 * * * *` to `* * * * *` (every minute).
//
// Rationale: per-sync schedules can be as fine as 1 minute. With a 5-minute
// tick rate, a "every 1 minute" sync would only fire once per cron tick (so
// effectively every 5 minutes). The user-visible interval has to be ≥ tick
// rate to be honored, and 1 min is the smallest meaningful sync cadence.
//
// Cost: a per-minute tick on the scheduler is ~1ms (one indexed jsonb query
// against `getDueSyncFiles`) plus a distributed Redis lock acquire. Negligible
// vs the actual sync work.
//
// If you ever need to slow it back down (massive fleet, dedicated lockstep
// scheduler, etc.) the tick rate is just an arg to startPollingScheduler.
export function startPollingScheduler(cronExpression: string = '* * * * *'): void {
  if (schedulerTask) { workerLogger.warn({}, 'Scheduler already running'); return; }

  initializeNextSyncTimestamps().catch(err => {
    workerLogger.error({ error: err.message }, 'Failed to initialize next_sync_at');
  });

  schedulerTask = cron.schedule(cronExpression, () => { runSchedulerCycle(); }, { timezone: 'UTC' });
  workerLogger.info({ cronExpression }, '⏰ Polling Scheduler started (v5.0 — per-sync Camino Z, 1-min tick)');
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
    .eq('id', credentialId).eq('created_by', userId).single();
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
    .select('source_id, metadata, type, created_by, trash_status')
    .eq('id', syncFileId)
    .single();

  if (!syncFile || syncFile.type !== 'sync' || syncFile.trash_status !== 'active') {
    throw new Error('Sync file not found or not active');
  }
  if (syncFile.created_by !== userId) {
    throw new Error('Sync file does not belong to user');
  }

  const credentialId = syncFile.source_id || (syncFile.metadata as any)?.credentialId;
  if (!credentialId) throw new Error('Sync file has no credentialId');

  const { data: cred } = await supabaseAdmin
    .from('user_credentials')
    .select('service_type')
    .eq('id', credentialId)
    .eq('created_by', userId)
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

  // Camino Z v5.0: if the sync has a schedule, push its nextSyncAt forward by
  // one interval so the cron tick doesn't fire again right after this manual
  // run. Manual-only syncs (no schedule) have no nextSyncAt, so this is a noop.
  const meta = (syncFile.metadata as Record<string, any>) || {};
  const sched = meta.schedule;
  if (sched?.enabled && typeof sched.intervalMinutes === 'number' && sched.intervalMinutes >= 1) {
    const nextSyncAt = new Date(Date.now() + sched.intervalMinutes * 60_000);
    await workerDb.setSyncFileNextSyncAt(syncFileId, nextSyncAt).catch(err => {
      workerLogger.warn(
        { syncFileId, error: err.message },
        '⚠️ [SCHEDULER] triggerFullSync: failed to bump nextSyncAt'
      );
    });
  }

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
