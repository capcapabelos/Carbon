// lib/workers/polling/polling-scheduler.ts
/**
 * Database & API Polling Scheduler (v3.3 — Adaptive + Cloud APIs + Notion + Drive)
 * 
 * v3.3: Added Google Drive to OAUTH_POLLING_SERVICES
 *   - Drive uses api_connections (same as Notion)
 *   - Eligibility: has ingested_files[] + last_full_sync
 *   - Token refresh handled by drive-adapter, not scheduler
 * 
 * v3.2: Added Notion to polling
 * v3.1: Added Cloudflare/HubSpot/Figma
 * v3.0: Adaptive intervals
 */

import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import * as cron from 'node-cron';

// ============================================================================
// CONFIG
// ============================================================================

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

const API_SERVICES = new Set(['cloudflare', 'hubspot', 'figma']);
const OAUTH_POLLING_SERVICES = new Set(['notion', 'drive']);
const CREDENTIAL_POLLING_SERVICES = Object.keys(SERVICE_QUEUE_MAP)
  .filter(s => !OAUTH_POLLING_SERVICES.has(s));

// ============================================================================
// QUEUE INSTANCES
// ============================================================================

const queues: Map<string, Queue> = new Map();

function getQueue(queueName: string): Queue {
  if (!queues.has(queueName)) {
    const queue = new Queue(queueName, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: 100, removeOnFail: 50,
        attempts: 3, backoff: { type: 'exponential', delay: 5000 },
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
  id: string; user_id: string; service_type: string;
  metadata: {
    status?: string; discovered_at?: string;
    last_full_sync?: string; last_incremental_sync?: string;
    adaptive_interval_minutes?: number;
    sync_streak?: { type: string; count: number };
    selected_tables?: string[];
    tables?: Array<{ name: string }>;
    resources?: Array<{ key: string; available: boolean }>;
    accessible_resources?: number;
  };
}

interface OAuthConnectionForPolling {
  id: string; user_id: string; service_type: string;
  data: {
    last_full_sync?: string; last_incremental_sync?: string;
    adaptive_interval_minutes?: number;
    sync_streak?: { type: string; count: number };
    ingested_pages?: Array<{ pageId: string }>;
    ingested_files?: Array<{ fileId: string }>;
  };
}

interface DueService {
  id: string; userId: string; serviceType: string;
  queueName: string; intervalMinutes: number;
  source: 'credential' | 'connection';
}

// ============================================================================
// ELIGIBILITY
// ============================================================================

function isCredentialEligible(cred: CredentialForPolling): boolean {
  const meta = cred.metadata;
  if (!meta?.discovered_at || !meta?.last_full_sync) return false;
  if (meta.status && !['verified', 'active', 'connected'].includes(meta.status)) return false;

  if (API_SERVICES.has(cred.service_type)) {
    return !!(meta.accessible_resources && meta.accessible_resources > 0) ||
           !!(meta.resources && meta.resources.some(r => r.available));
  }
  return !!(meta.selected_tables?.length || meta.tables?.length);
}

function isOAuthEligible(conn: OAuthConnectionForPolling): boolean {
  if (!conn.data?.last_full_sync) return false;

  switch (conn.service_type) {
    case 'notion':
      return !!(conn.data.ingested_pages && conn.data.ingested_pages.length > 0);
    case 'drive':
      return !!(conn.data.ingested_files && conn.data.ingested_files.length > 0);
    default:
      return false;
  }
}

// ============================================================================
// SCHEDULER LOGIC
// ============================================================================

async function getServicesDueForPolling(): Promise<DueService[]> {
  const due: DueService[] = [];
  const now = Date.now();

  // 1. user_credentials (DB + API services)
  const { data: credentials, error: credError } = await supabaseAdmin
    .from('user_credentials')
    .select('id, user_id, service_type, metadata')
    .in('service_type', CREDENTIAL_POLLING_SERVICES)
    .not('metadata', 'is', null);

  if (credError) {
    workerLogger.error({ error: credError }, '❌ [SCHEDULER] Error fetching credentials');
  } else if (credentials) {
    for (const cred of credentials) {
      const typed = cred as CredentialForPolling;
      if (!isCredentialEligible(typed)) continue;
      const meta = typed.metadata;
      const interval = meta.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[cred.service_type] || 30;
      const lastSync = meta.last_incremental_sync || meta.last_full_sync!;
      if (now - new Date(lastSync).getTime() >= interval * 60 * 1000) {
        due.push({
          id: typed.id, userId: typed.user_id, serviceType: typed.service_type,
          queueName: SERVICE_QUEUE_MAP[typed.service_type], intervalMinutes: interval,
          source: 'credential',
        });
      }
    }
  }

  // 2. api_connections (Notion + Drive)
  const oauthServices = Array.from(OAUTH_POLLING_SERVICES);
  if (oauthServices.length > 0) {
    const { data: connections, error: connError } = await supabaseAdmin
      .from('api_connections')
      .select('id, user_id, service_type, data')
      .in('service_type', oauthServices)
      .eq('connection_status', 'connected')
      .not('data', 'is', null);

    if (connError) {
      workerLogger.error({ error: connError }, '❌ [SCHEDULER] Error fetching OAuth connections');
    } else if (connections) {
      for (const conn of connections) {
        const typed: OAuthConnectionForPolling = {
          id: conn.id, user_id: conn.user_id, service_type: conn.service_type,
          data: (conn.data as any) || {},
        };
        if (!isOAuthEligible(typed)) continue;
        const d = typed.data;
        const interval = d.adaptive_interval_minutes || DEFAULT_POLL_INTERVALS[conn.service_type] || 30;
        const lastSync = d.last_incremental_sync || d.last_full_sync!;
        if (now - new Date(lastSync).getTime() >= interval * 60 * 1000) {
          due.push({
            id: typed.id, userId: typed.user_id, serviceType: typed.service_type,
            queueName: SERVICE_QUEUE_MAP[typed.service_type], intervalMinutes: interval,
            source: 'connection',
          });
        }
      }
    }
  }

  return due;
}

async function enqueueIncrementalSync(item: DueService): Promise<void> {
  const queue = getQueue(item.queueName);
  const jobId = `incremental-${item.id}-${Math.floor(Date.now() / 60000)}`;
  try {
    const jobData: Record<string, any> = {
      userId: item.userId, serviceType: item.serviceType,
      jobType: 'incremental_sync', triggeredAt: new Date().toISOString(),
    };
    if (item.source === 'credential') jobData.credentialId = item.id;
    if (item.source === 'connection') jobData.connectionId = item.id;

    await queue.add(`${item.serviceType}-incremental-${item.id}`, jobData, { jobId, priority: 3 });
    workerLogger.info({
      id: item.id, serviceType: item.serviceType, interval: item.intervalMinutes, source: item.source,
    }, `📤 [SCHEDULER] Enqueued (${item.intervalMinutes}min)`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) throw err;
    workerLogger.debug({ id: item.id }, '⏭️ Job already queued');
  }
}

async function runSchedulerCycle(): Promise<{ checked: number; enqueued: number; errors: number }> {
  const stats = { checked: 0, enqueued: 0, errors: 0 };
  workerLogger.info({}, '⏰ [SCHEDULER] Starting polling cycle...');

  try {
    const dueServices = await getServicesDueForPolling();
    stats.checked = dueServices.length;
    if (dueServices.length === 0) { workerLogger.debug({}, '😴 No services due'); return stats; }

    workerLogger.info({ count: dueServices.length }, '🔄 Services due');
    for (const item of dueServices) {
      try { await enqueueIncrementalSync(item); stats.enqueued++; }
      catch (err: any) { stats.errors++; workerLogger.error({ error: err.message, id: item.id }, '❌ Enqueue error'); }
    }
    workerLogger.info(stats, '✅ [SCHEDULER] Cycle complete');
  } catch (error: any) {
    workerLogger.error({ error: error.message }, '❌ [SCHEDULER] Cycle failed');
  }
  return stats;
}

// ============================================================================
// CRON
// ============================================================================

let schedulerTask: ReturnType<typeof cron.schedule> | null = null;

export function startPollingScheduler(cronExpression: string = '*/5 * * * *'): void {
  if (schedulerTask) { workerLogger.warn({}, 'Scheduler already running'); return; }
  schedulerTask = cron.schedule(cronExpression, () => { runSchedulerCycle(); }, { timezone: 'UTC' });
  workerLogger.info({ cronExpression }, '⏰ Polling Scheduler started (v3.3)');
  runSchedulerCycle();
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
// MANUAL TRIGGERS
// ============================================================================

export async function triggerDiscovery(userId: string, credentialId: string): Promise<string> {
  const { data: cred } = await supabaseAdmin.from('user_credentials').select('service_type')
    .eq('id', credentialId).eq('user_id', userId).single();
  if (!cred) throw new Error('Credential not found');
  const queueName = SERVICE_QUEUE_MAP[cred.service_type];
  if (!queueName) throw new Error(`No queue for: ${cred.service_type}`);
  const queue = getQueue(queueName);
  const job = await queue.add(`discovery-${credentialId}`, {
    credentialId, userId, serviceType: cred.service_type, jobType: 'discovery', triggeredAt: new Date().toISOString(),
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
    credentialId, userId, serviceType: cred.service_type, jobType: 'full_sync', triggeredAt: new Date().toISOString(),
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
  triggerDiscovery, triggerFullSync, triggerNotionDiscovery, triggerDriveDiscovery, closeScheduler,
};