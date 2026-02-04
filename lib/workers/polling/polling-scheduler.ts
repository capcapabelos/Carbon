// lib/workers/polling/polling-scheduler.ts
/**
 * Database Polling Scheduler (Simplified v2.0)
 * 
 * Cron job que revisa qué databases necesitan incremental sync
 * y encola los jobs correspondientes.
 * 
 * SIMPLIFICADO: Lee de user_credentials.metadata (NO usa tablas extra)
 * 
 * Puede correr como:
 * 1. Worker con node-cron (Railway)
 * 2. BullMQ Repeatable Job
 * 3. Vercel Cron Job (API route)
 * 
 * Frecuencia default: cada 5 minutos (revisa), poll real cada 15min por DB
 */

import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import * as cron from 'node-cron';

// ============================================================================
// CONFIG
// ============================================================================

// Intervalo de polling por servicio (en minutos)
const POLL_INTERVALS: Record<string, number> = {
  oracle: 15,
  mysql: 15,
  postgresql: 15,
  supabase: 15,
  sqlserver: 15,
  dynamodb: 30,
};

// Mapeo service_type → queue name
const SERVICE_QUEUE_MAP: Record<string, string> = {
  oracle: 'oracle-polling',
  mysql: 'mysql-polling',
  postgresql: 'postgresql-polling',
  supabase: 'supabase-polling',
  sqlserver: 'sqlserver-polling',
  dynamodb: 'dynamodb-polling',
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
 * Obtiene credenciales de DB que necesitan incremental sync
 * 
 * NOTA: No existe columna 'status' en user_credentials.
 * El status se guarda en metadata.status (JSONB).
 * Filtramos por metadata fields que garantizan que la credencial está activa.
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
    
    // Skip si el status en metadata no es 'verified' o 'active'
    if (meta?.status && !['verified', 'active', 'connected'].includes(meta.status)) {
      continue;
    }

    // Calcular si es tiempo de sync
    const lastSync = meta.last_incremental_sync || meta.last_full_sync;
    const lastSyncTime = new Date(lastSync).getTime();
    const intervalMinutes = POLL_INTERVALS[cred.service_type] || 15;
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
        priority: 3, // Lower priority than discovery (1) and full_sync (2)
      }
    );

    workerLogger.info({
      credentialId: credential.id,
      serviceType: credential.service_type,
      queue: queueName,
    }, '📤 [SCHEDULER] Incremental sync enqueued');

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

  workerLogger.info({ cronExpression }, '⏰ Polling Scheduler started');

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