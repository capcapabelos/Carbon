// lib/workers/polling/polling-scheduler.ts
/**
 * Database Polling Scheduler (v3.0 — Adaptive)
 * 
 * Cron job que revisa qué databases necesitan incremental sync
 * y encola los jobs correspondientes.
 * 
 * v3.0 CHANGES:
 * - Reads adaptive_interval_minutes from credential metadata
 * - Falls back to fixed POLL_INTERVALS if adaptive not set
 * - Logs adaptive interval decisions for monitoring
 * - Respects per-credential polling frequency
 * 
 * SIMPLIFICADO: Lee de user_credentials.metadata (NO usa tablas extra)
 * 
 * Puede correr como:
 * 1. Worker con node-cron (Railway)
 * 2. BullMQ Repeatable Job
 * 3. Vercel Cron Job (API route)
 * 
 * Frecuencia default: cada 5 minutos (revisa)
 * Poll real: determinado por adaptive_interval_minutes en metadata
 */

import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import * as cron from 'node-cron';

// ============================================================================
// CONFIG
// ============================================================================

/**
 * Default polling intervals per service (fallback when adaptive not set).
 * These are used for credentials that haven't completed their first
 * incremental sync yet (pre-v3.0 or freshly connected).
 */
const DEFAULT_POLL_INTERVALS: Record<string, number> = {
  oracle: 30,
  mysql: 30,
  postgresql: 30,
  supabase: 30,
  sqlserver: 30,
  dynamodb: 30,
  box: 30,
};

// Mapeo service_type → queue name
const SERVICE_QUEUE_MAP: Record<string, string> = {
  oracle: 'oracle-polling',
  mysql: 'mysql-polling',
  postgresql: 'postgresql-polling',
  supabase: 'supabase-polling',
  sqlserver: 'sqlserver-polling',
  dynamodb: 'dynamodb-polling',
  box: 'box-polling',
};

// Services que usan polling (databases)
const POLLING_SERVICES = Object.keys(SERVICE_QUEUE_MAP);

// ============================================================================
// QUEUE INSTANCES (lazy singletons)
// ============================================================================

const queues: Map<string, Queue> = new Map();

function getQueue(queueName: string): Queue {
  if (!queues.has(queueName)) {
    const queue = new Queue(queueName, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 50,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      },
    });
    queues.set(queueName, queue);
  }
  return queues.get(queueName)!;
}

// ============================================================================
// TYPES
// ============================================================================

interface CredentialForPolling {
  id: string;
  user_id: string;
  service_type: string;
  metadata: {
    status?: string;
    discovered_at?: string;
    last_full_sync?: string;
    last_incremental_sync?: string;
    tables_count?: number;
    selected_tables?: string[];
    /** Adaptive interval computed by workers after each sync */
    adaptive_interval_minutes?: number;
    /** Streak tracker for adaptive backoff */
    sync_streak?: {
      type: 'no_changes' | 'with_changes' | 'none';
      count: number;
    };
    tables?: Array<{
      name: string;
      has_timestamp: boolean;
      timestamp_column?: string;
      rows?: number;
    }>;
  };
}

// ============================================================================
// SCHEDULER LOGIC
// ============================================================================

/**
 * Obtiene credenciales de DB que necesitan incremental sync.
 * 
 * v3.0: Uses adaptive_interval_minutes from metadata if available,
 * otherwise falls back to DEFAULT_POLL_INTERVALS.
 */
async function getCredentialsDueForPolling(): Promise<CredentialForPolling[]> {
  const { data: credentials, error } = await supabaseAdmin
    .from('user_credentials')
    .select('id, user_id, service_type, metadata')
    .in('service_type', POLLING_SERVICES)
    .not('metadata', 'is', null);

  if (error) {
    workerLogger.error({ error }, '❌ [SCHEDULER] Error fetching credentials');
    return [];
  }

  if (!credentials || credentials.length === 0) {
    return [];
  }

  const now = Date.now();
  const dueCredentials: CredentialForPolling[] = [];

  for (const cred of credentials) {
    const meta = cred.metadata as CredentialForPolling['metadata'];
    
    // Skip si no tiene discovery completo o full_sync hecho
    if (!meta?.discovered_at || !meta?.last_full_sync) continue;
    
    // Skip si no tiene tablas seleccionadas
    const hasTables = (meta?.selected_tables && meta.selected_tables.length > 0) ||
                      (meta?.tables && meta.tables.length > 0);
    if (!hasTables) continue;
    
    // Skip si el status en metadata no es válido
    if (meta?.status && !['verified', 'active', 'connected'].includes(meta.status)) {
      continue;
    }

    // ── ADAPTIVE INTERVAL ──
    // Priority: adaptive_interval_minutes (from worker) > DEFAULT_POLL_INTERVALS
    const intervalMinutes = meta.adaptive_interval_minutes
      || DEFAULT_POLL_INTERVALS[cred.service_type]
      || 30;

    const lastSync = meta.last_incremental_sync || meta.last_full_sync;
    const lastSyncTime = new Date(lastSync).getTime();
    const intervalMs = intervalMinutes * 60 * 1000;

    if (now - lastSyncTime >= intervalMs) {
      dueCredentials.push(cred as CredentialForPolling);
    }
  }

  return dueCredentials;
}

/**
 * Encola un job de incremental sync para una credencial
 */
async function enqueueIncrementalSync(credential: CredentialForPolling): Promise<void> {
  const queueName = SERVICE_QUEUE_MAP[credential.service_type];
  if (!queueName) {
    workerLogger.warn({ serviceType: credential.service_type }, '⚠️ No queue for service');
    return;
  }

  const queue = getQueue(queueName);

  // Job ID único por minuto para evitar duplicados
  const jobId = `incremental-${credential.id}-${Math.floor(Date.now() / 60000)}`;

  try {
    await queue.add(
      `${credential.service_type}-incremental-${credential.id}`,
      {
        credentialId: credential.id,
        userId: credential.user_id,
        serviceType: credential.service_type,
        jobType: 'incremental_sync',
        triggeredAt: new Date().toISOString(),
      },
      {
        jobId,
        priority: 3,
      }
    );

    const intervalMin = credential.metadata.adaptive_interval_minutes
      || DEFAULT_POLL_INTERVALS[credential.service_type]
      || 30;

    workerLogger.info({
      credentialId: credential.id,
      serviceType: credential.service_type,
      queue: queueName,
      adaptiveInterval: intervalMin,
      streak: credential.metadata.sync_streak,
    }, `📤 [SCHEDULER] Incremental sync enqueued (interval: ${intervalMin}min)`);

  } catch (err: any) {
    if (err.message?.includes('already exists')) {
      workerLogger.debug({ credentialId: credential.id }, '⏭️ Job already queued');
    } else {
      throw err;
    }
  }
}

/**
 * Ciclo principal del scheduler
 */
async function runSchedulerCycle(): Promise<{
  checked: number;
  enqueued: number;
  errors: number;
}> {
  const stats = { checked: 0, enqueued: 0, errors: 0 };

  workerLogger.info({}, '⏰ [SCHEDULER] Starting polling cycle...');

  try {
    const dueCredentials = await getCredentialsDueForPolling();
    stats.checked = dueCredentials.length;

    if (dueCredentials.length === 0) {
      workerLogger.debug({}, '😴 [SCHEDULER] No credentials due for polling');
      return stats;
    }

    workerLogger.info({ count: dueCredentials.length }, '🔄 Credentials due for polling');

    for (const credential of dueCredentials) {
      try {
        await enqueueIncrementalSync(credential);
        stats.enqueued++;
      } catch (err: any) {
        stats.errors++;
        workerLogger.error({ error: err.message, credentialId: credential.id }, '❌ Enqueue error');
      }
    }

    workerLogger.info(stats, '✅ [SCHEDULER] Cycle complete');
  } catch (error: any) {
    workerLogger.error({ error: error.message }, '❌ [SCHEDULER] Cycle failed');
  }

  return stats;
}

// ============================================================================
// CRON SETUP (para Railway)
// ============================================================================

let schedulerTask: ReturnType<typeof cron.schedule> | null = null;

/**
 * Inicia el scheduler con node-cron
 * Default: cada 5 minutos revisa si hay DBs que necesitan poll
 */
export function startPollingScheduler(cronExpression: string = '*/5 * * * *'): void {
  if (schedulerTask) {
    workerLogger.warn({}, 'Scheduler already running');
    return;
  }

  schedulerTask = cron.schedule(cronExpression, () => {
    runSchedulerCycle();
  }, {
    timezone: 'UTC',
  });

  workerLogger.info({ cronExpression }, '⏰ Polling Scheduler started (adaptive v3.0)');

  // Run immediately on start
  runSchedulerCycle();
}

export function stopPollingScheduler(): void {
  if (schedulerTask) {
    schedulerTask.stop();
    schedulerTask = null;
    workerLogger.info({}, '⏰ Polling Scheduler stopped');
  }
}

// ============================================================================
// VERCEL CRON HANDLER
// ============================================================================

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
// MANUAL TRIGGERS
// ============================================================================

export async function triggerDiscovery(userId: string, credentialId: string): Promise<string> {
  const { data: cred } = await supabaseAdmin
    .from('user_credentials')
    .select('service_type')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (!cred) throw new Error('Credential not found');

  const queueName = SERVICE_QUEUE_MAP[cred.service_type];
  if (!queueName) throw new Error(`No queue for service: ${cred.service_type}`);

  const queue = getQueue(queueName);
  const job = await queue.add(`discovery-${credentialId}`, {
    credentialId, userId, serviceType: cred.service_type,
    jobType: 'discovery', triggeredAt: new Date().toISOString(),
  }, { jobId: `discovery-${credentialId}-${Date.now()}`, priority: 1 });

  return job.id || 'unknown';
}

export async function triggerFullSync(userId: string, credentialId: string): Promise<string> {
  const { data: cred } = await supabaseAdmin
    .from('user_credentials')
    .select('service_type')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (!cred) throw new Error('Credential not found');

  const queueName = SERVICE_QUEUE_MAP[cred.service_type];
  if (!queueName) throw new Error(`No queue for service: ${cred.service_type}`);

  const queue = getQueue(queueName);
  const job = await queue.add(`full-sync-${credentialId}`, {
    credentialId, userId, serviceType: cred.service_type,
    jobType: 'full_sync', triggeredAt: new Date().toISOString(),
  }, { jobId: `full-sync-${credentialId}-${Date.now()}`, priority: 2 });

  return job.id || 'unknown';
}

// ============================================================================
// CLEANUP
// ============================================================================

export async function closeScheduler(): Promise<void> {
  stopPollingScheduler();
  await Promise.all(Array.from(queues.values()).map(q => q.close()));
  queues.clear();
}

export default {
  startPollingScheduler,
  stopPollingScheduler,
  handleCronRequest,
  triggerDiscovery,
  triggerFullSync,
  closeScheduler,
};