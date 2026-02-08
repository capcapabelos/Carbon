// lib/workers/hubspot-worker.ts
/**
 * HubSpot Worker v1.0
 *
 * Same architecture as cloudflare-worker.ts — standalone worker for a REST API
 * service (not extending BasePollingWorker which is designed for databases).
 *
 * FLOW:
 * ┌────────────────────────────────────────────────────────────────────┐
 * │ 1. CONNECT → token verified → credential saved → discovery job   │
 * │ 2. DISCOVERY → probe 16 resource types → full extraction          │
 * │ 3. FULL EXTRACTION → pull contacts, companies, deals, tickets,   │
 * │    pipelines, owners, engagements, email events, lists, products │
 * │    → persist each as a document to data_signals                   │
 * │ 4. INCREMENTAL SYNC → re-extract CRM objects + engagements       │
 * │    (these change frequently), skip stable config (pipelines etc.) │
 * │    unless full_sync                                               │
 * └────────────────────────────────────────────────────────────────────┘
 *
 * VOLATILE RESOURCES (always re-extract on incremental):
 *   contacts, companies, deals, tickets, notes, emails, calls,
 *   meetings, tasks, email_events
 *
 * STABLE RESOURCES (only re-extract on full_sync):
 *   deal_pipelines, ticket_pipelines, owners, products, line_items, lists
 *
 * DEDUPLICATION: sourceId = hubspot:{userId}:{resourceKey}
 * Each resource = ONE data_signals row, upserted on every sync.
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import crypto from 'crypto';
import {
  HubSpotAdapter,
  HubSpotResource,
  HubSpotCredentials,
} from './adapters/cloud/hubspot-adapter';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'hubspot-polling';
const SERVICE_TYPE = 'hubspot';

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 30,
  MIN_INTERVAL_MINUTES: 15,
  MAX_INTERVAL_MINUTES: 360,
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

/** CRM data that changes frequently — always re-extract */
const VOLATILE_RESOURCES = [
  'contacts', 'companies', 'deals', 'tickets',
  'notes', 'emails', 'calls', 'meetings', 'tasks',
  'email_events',
];

/** Config / catalog data — only on full_sync */
const STABLE_RESOURCES = [
  'deal_pipelines', 'ticket_pipelines', 'owners',
  'products', 'line_items', 'lists',
];

// ============================================================================
// TYPES
// ============================================================================

interface HubSpotJobData {
  userId: string;
  credentialId: string;
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'cleanup';
  serviceType?: string;
  triggeredAt?: string;
}

interface SyncStreak {
  type: 'no_changes' | 'with_changes' | 'none';
  count: number;
}

// ============================================================================
// ENCRYPTION
// ============================================================================

function decryptCredentials(encryptedData: any): HubSpotCredentials {
  if (!encryptedData?.data) throw new Error('Invalid encrypted data');
  const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || 'default-dev-key-32-chars-long!!';
  const keyBuffer = crypto.scryptSync(key, 'salt', 32);
  const iv = Buffer.from(encryptedData.iv, 'hex');
  const authTag = Buffer.from(encryptedData.authTag, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(encryptedData.data, 'hex', 'utf8');
  decrypted += decipher.final('utf8');
  return JSON.parse(decrypted);
}

// ============================================================================
// CREDENTIAL HELPERS
// ============================================================================

async function getCredentials(userId: string, credentialId: string): Promise<HubSpotCredentials | null> {
  const { data, error } = await supabaseAdmin
    .from('user_credentials')
    .select('encrypted_data')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();
  if (error || !data) { workerLogger.error({ userId, credentialId, error }, '[HubSpot] Credential not found'); return null; }
  try { return decryptCredentials(data.encrypted_data); }
  catch (err: any) { workerLogger.error({ credentialId, error: err.message }, '[HubSpot] Decrypt failed'); return null; }
}

async function getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
  const { data } = await supabaseAdmin.from('user_credentials').select('metadata').eq('id', credentialId).single();
  return data?.metadata || null;
}

async function updateCredentialMetadata(credentialId: string, updates: Record<string, any>): Promise<void> {
  const { data: current } = await supabaseAdmin.from('user_credentials').select('metadata').eq('id', credentialId).single();
  const merged = { ...(current?.metadata || {}), ...updates };
  await supabaseAdmin.from('user_credentials').update({ metadata: merged, updated_at: new Date().toISOString() }).eq('id', credentialId);
}

// ============================================================================
// STABLE IDS + PERSIST
// ============================================================================

function stableSourceId(userId: string, resourceKey: string): string {
  return `hubspot:${userId}:${resourceKey}`;
}

function stableSourceTable(resourceKey: string): string {
  return `hubspot_${resourceKey}`;
}

async function persistToDataSignals(
  userId: string, sourceTable: string, sourceId: string,
  content: string, jobMetadata: Record<string, any>
): Promise<void> {
  const resourceKey = jobMetadata.resource_key || sourceTable;

  // Category
  let category = 'DOCUMENT';
  if (['contacts', 'companies'].includes(resourceKey)) category = 'RELATIONSHIP';
  if (['deals', 'line_items', 'products'].includes(resourceKey)) category = 'TRANSACTION';
  if (['tickets'].includes(resourceKey)) category = 'SENTIMENT';
  if (['notes', 'emails', 'calls', 'meetings', 'tasks'].includes(resourceKey)) category = 'COMMUNICATION';
  if (['email_events'].includes(resourceKey)) category = 'METRIC';
  if (['deal_pipelines', 'ticket_pipelines', 'owners', 'lists'].includes(resourceKey)) category = 'DOCUMENT';

  // Entity extraction
  const entities: Record<string, any> = {
    people: [], organizations: [], amounts: [], dates: [],
    locations: [], products: [], references: [],
  };

  const amountMatches = content.match(/(?:USD|EUR|GBP|\$|€|£)\s?[\d,]+(?:\.\d{2})?/gi);
  if (amountMatches) {
    entities.amounts = amountMatches.slice(0, 15).map(m => ({
      value: parseFloat(m.replace(/[^0-9.]/g, '')),
      currency: jobMetadata.currency || 'USD',
    })).filter((a: any) => !isNaN(a.value) && a.value > 0);
  }

  const dateMatches = content.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) entities.dates = [...new Set(dateMatches)].slice(0, 15);

  const emailMatches = content.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
  if (emailMatches) entities.people = [...new Set(emailMatches)].slice(0, 20);

  // Summary
  const itemCount = jobMetadata.item_count || 0;
  const summary = `HubSpot ${resourceKey.replace(/_/g, ' ')}: ${itemCount} items extracted`;

  // Richness
  let richness = 5;
  if (content.length > 3000) richness += 1;
  if (content.length > 8000) richness += 1;
  if (content.includes('## Pipeline Summary') || content.includes('## Lifecycle')) richness += 1;
  if (content.includes('Win Rate')) richness += 1;
  if (['deals', 'contacts', 'companies'].includes(resourceKey)) richness += 1;
  richness = Math.min(10, Math.max(1, richness));

  const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId,
    source_table: sourceTable,
    source_id: sourceId,
    category,
    richness_score: richness,
    summary,
    raw_intent: `HubSpot ${jobMetadata.job_type || 'sync'} for ${resourceKey}`,
    entities,
    extraction_confidence: 0.95,
    raw_content: content,
    status: 'indexed',
    metadata: {
      ...jobMetadata,
      ingestion_source: 'hubspot_worker',
      ingestion_source_type: 'cloud_api',
      ingested_at: new Date().toISOString(),
      direct_persist: true,
    },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (persistError && persistError.code !== '23505') throw persistError;

  workerLogger.info({ sourceId, userId, category, richness, contentLength: content.length },
    `✅ [HubSpot] Persisted to data_signals`);
}

// ============================================================================
// ADAPTIVE BACKOFF
// ============================================================================

function computeAdaptiveInterval(
  currentMinutes: number, hadChanges: boolean, streak: SyncStreak
): { intervalMinutes: number; streak: SyncStreak } {
  const samePattern = hadChanges ? streak.type === 'with_changes' : streak.type === 'no_changes';
  const newStreak: SyncStreak = {
    type: hadChanges ? 'with_changes' : 'no_changes',
    count: samePattern ? streak.count + 1 : 1,
  };
  let newInterval = currentMinutes;
  if (newStreak.type === 'no_changes' && newStreak.count >= ADAPTIVE.BACKOFF_THRESHOLD && newStreak.count % ADAPTIVE.BACKOFF_THRESHOLD === 0) {
    newInterval = Math.min(Math.round(currentMinutes * ADAPTIVE.BACKOFF_MULTIPLIER), ADAPTIVE.MAX_INTERVAL_MINUTES);
  }
  if (newStreak.type === 'with_changes' && newStreak.count >= ADAPTIVE.SPEEDUP_THRESHOLD && newStreak.count % ADAPTIVE.SPEEDUP_THRESHOLD === 0) {
    newInterval = Math.max(Math.round(currentMinutes / ADAPTIVE.SPEEDUP_DIVISOR), ADAPTIVE.MIN_INTERVAL_MINUTES);
  }
  return { intervalMinutes: newInterval, streak: newStreak };
}

// ============================================================================
// JOB HANDLERS
// ============================================================================

async function handleDiscoveryAndExtract(
  userId: string, credentialId: string, job: Job<HubSpotJobData>
): Promise<void> {
  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new HubSpotAdapter();
  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    // Discovery
    workerLogger.info({ userId }, '🔍 [HubSpot] Starting discovery...');
    const discovery = await adapter.discover();

    await updateCredentialMetadata(credentialId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      portal_id: discovery.account.portalId,
      account_type: discovery.account.accountType,
      timezone: discovery.account.timeZone,
      currency: discovery.account.currency,
      resources: discovery.resources,
      accessible_resources: discovery.accessibleResourceTypes,
      total_resources: discovery.totalResourceTypes,
    });

    workerLogger.info({
      userId, accessible: discovery.accessibleResourceTypes,
      total: discovery.totalResourceTypes,
      contacts: discovery.resources.find(r => r.key === 'contacts')?.itemCount || 0,
      deals: discovery.resources.find(r => r.key === 'deals')?.itemCount || 0,
    }, '📊 [HubSpot] Discovery complete');

    // Full extraction
    workerLogger.info({ userId }, '📦 [HubSpot] Starting full extraction...');
    const extracted = await adapter.extractAll(discovery.resources);

    let documentsCreated = 0;
    for (const doc of extracted) {
      await persistToDataSignals(userId,
        stableSourceTable(doc.resourceKey),
        stableSourceId(userId, doc.resourceKey),
        doc.markdown,
        {
          job_type: 'initial_extraction',
          resource_key: doc.resourceKey,
          item_count: doc.itemCount,
          currency: discovery.account.currency,
          ...doc.metadata,
        }
      );
      documentsCreated++;
      await job.updateProgress(Math.floor((documentsCreated / extracted.length) * 100));
    }

    await updateCredentialMetadata(credentialId, {
      last_full_sync: new Date().toISOString(),
      last_sync_stats: {
        documents_created: documentsCreated,
        resources_extracted: extracted.length,
        strategy: 'full_extraction',
      },
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' },
      ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({ userId, documentsCreated, resources: extracted.map(d => d.resourceKey) },
      '✅ [HubSpot] Initial extraction complete');
  } finally {
    adapter.disconnect();
  }
}

async function handleFullSync(
  userId: string, credentialId: string, job: Job<HubSpotJobData>
): Promise<void> {
  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new HubSpotAdapter();
  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    const discovery = await adapter.discover();
    const extracted = await adapter.extractAll(discovery.resources);

    let documentsUpdated = 0;
    for (const doc of extracted) {
      await persistToDataSignals(userId,
        stableSourceTable(doc.resourceKey),
        stableSourceId(userId, doc.resourceKey),
        doc.markdown,
        { job_type: 'full_sync', resource_key: doc.resourceKey, item_count: doc.itemCount, ...doc.metadata }
      );
      documentsUpdated++;
      await job.updateProgress(Math.floor((documentsUpdated / extracted.length) * 100));
    }

    await updateCredentialMetadata(credentialId, {
      resources: discovery.resources,
      accessible_resources: discovery.accessibleResourceTypes,
      last_full_sync: new Date().toISOString(),
      last_sync_stats: { documents_updated: documentsUpdated, strategy: 'full_sync' },
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' },
      ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({ userId, documentsUpdated }, '✅ [HubSpot] Full sync complete');
  } finally {
    adapter.disconnect();
  }
}

async function handleIncrementalSync(
  userId: string, credentialId: string, job: Job<HubSpotJobData>
): Promise<void> {
  const metadata = await getCredentialMetadata(credentialId);
  if (!metadata?.last_full_sync) {
    return handleFullSync(userId, credentialId, job);
  }

  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new HubSpotAdapter();
  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    // Re-discover for updated counts
    const discovery = await adapter.discover();
    const accessible = discovery.resources.filter(r => r.available);

    // Only re-extract volatile resources
    const toExtract = accessible.filter(r => VOLATILE_RESOURCES.includes(r.key));

    let documentsUpdated = 0;
    let totalChanges = 0;

    for (const resource of toExtract) {
      try {
        const allExtracted = await adapter.extractAll([resource]);
        const doc = allExtracted.find(d => d.resourceKey === resource.key);
        if (!doc) continue;

        await persistToDataSignals(userId,
          stableSourceTable(doc.resourceKey),
          stableSourceId(userId, doc.resourceKey),
          doc.markdown,
          { job_type: 'incremental_sync', resource_key: doc.resourceKey, item_count: doc.itemCount, ...doc.metadata }
        );
        documentsUpdated++;
        // CRM objects always count as changes (we can't cheaply diff)
        totalChanges++;
      } catch (err: any) {
        workerLogger.warn({ resource: resource.key, error: err.message?.substring(0, 150) },
          `⚠️ [HubSpot] Incremental extract failed for ${resource.key}`);
      }
    }

    // Update account overview
    const overviewExtracted = await adapter.extractAll([]);
    const overview = overviewExtracted.find(d => d.resourceKey === 'account_overview');
    if (overview) {
      await persistToDataSignals(userId,
        stableSourceTable(overview.resourceKey),
        stableSourceId(userId, overview.resourceKey),
        overview.markdown,
        { job_type: 'incremental_sync', resource_key: overview.resourceKey, item_count: overview.itemCount, ...overview.metadata }
      );
    }

    // Adaptive backoff
    const currentInterval = metadata.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = metadata.sync_streak || { type: 'none', count: 0 };
    const { intervalMinutes: newInterval, streak: newStreak } = computeAdaptiveInterval(
      currentInterval, totalChanges > 0, currentStreak
    );

    await updateCredentialMetadata(credentialId, {
      resources: discovery.resources,
      last_incremental_sync: new Date().toISOString(),
      last_incremental_changes: totalChanges,
      adaptive_interval_minutes: newInterval,
      sync_streak: newStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' }, newInterval);

    workerLogger.info({ userId, documentsUpdated, totalChanges, nextIntervalMin: newInterval },
      `✅ [HubSpot] Incremental sync complete`);
  } finally {
    adapter.disconnect();
  }
}

async function handleCleanup(userId: string): Promise<void> {
  workerLogger.info({ userId }, '🧹 [HubSpot] Cleaning up data_signals...');
  const { data: signals } = await supabaseAdmin
    .from('data_signals').select('id').eq('user_id', userId)
    .like('source_id', `hubspot:${userId}:%`);

  if (signals && signals.length > 0) {
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }
    workerLogger.info({ userId, deleted: signals.length },
      `✅ [HubSpot] Cleaned up ${signals.length} data_signals`);
  }
}

// ============================================================================
// SCHEDULING
// ============================================================================

async function scheduleNextSync(
  jobData: Pick<HubSpotJobData, 'userId' | 'credentialId' | 'jobType'>,
  intervalMinutes: number
): Promise<void> {
  const delayMs = intervalMinutes * 60 * 1000;
  const jobId = `hubspot-incremental-${jobData.credentialId}`;
  try {
    const queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
    await queue.add(jobId, {
      ...jobData, jobType: 'incremental_sync', serviceType: SERVICE_TYPE,
      triggeredAt: new Date(Date.now() + delayMs).toISOString(),
    }, { delay: delayMs, jobId, priority: 3, removeOnComplete: true });

    workerLogger.info({ nextSync: new Date(Date.now() + delayMs).toISOString(), intervalMinutes },
      `⏰ [HubSpot] Next sync in ${intervalMinutes}min`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message }, `⚠️ [HubSpot] Failed to schedule next sync`);
    }
  }
}

// ============================================================================
// MAIN PROCESSOR
// ============================================================================

async function processJob(job: Job<HubSpotJobData>): Promise<void> {
  const { userId, credentialId, jobType } = job.data;
  if (!credentialId) throw new Error('Missing credentialId');

  workerLogger.info({ userId, credentialId, jobType, service: SERVICE_TYPE },
    `🔄 [HubSpot] Starting ${jobType} job`);

  try {
    switch (jobType) {
      case 'discovery':        await handleDiscoveryAndExtract(userId, credentialId, job); break;
      case 'full_sync':        await handleFullSync(userId, credentialId, job); break;
      case 'incremental_sync': await handleIncrementalSync(userId, credentialId, job); break;
      case 'cleanup':          await handleCleanup(userId); break;
      default: workerLogger.warn({ jobType }, '[HubSpot] Unknown job type');
    }
  } catch (err: any) {
    await updateCredentialMetadata(credentialId, { status: 'error', error: err.message?.substring(0, 200) });
    throw err;
  }
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function startHubSpotWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.HUBSPOT_POLLING_CONCURRENCY || '3', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, jobType: job.data.jobType }, '✅ [HubSpot] Job completed');
  });
  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType }, '❌ [HubSpot] Job failed');
  });
  worker.on('error', (err) => {
    workerLogger.error({ err }, '[HubSpot] Worker error');
  });

  workerLogger.info('🔄 [HubSpot] Worker started');
  return worker;
}

export default startHubSpotWorker;