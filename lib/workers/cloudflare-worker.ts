// lib/workers/cloudflare-worker.ts
/**
 * Cloudflare Worker v1.0
 *
 * Unlike DB polling workers that extend BasePollingWorker (discover tables → poll rows),
 * Cloudflare is a REST API service. The pattern is different:
 *
 * FLOW:
 * ┌────────────────────────────────────────────────────────────────────┐
 * │ 1. CONNECT (via /api/integrations/cloudflare/connect)             │
 * │    → Token verified & saved to user_credentials                    │
 * │    → connect route dispatches a 'discovery' job to this worker    │
 * │                                                                    │
 * │ 2. DISCOVERY (this worker)                                        │
 * │    → Probe all API endpoints to find what token can access         │
 * │    → Save available resources to credential metadata               │
 * │    → Immediately run FULL EXTRACTION                               │
 * │                                                                    │
 * │ 3. FULL EXTRACTION (initial ingest — "de sopetón")                │
 * │    → For each accessible resource, pull ALL data                   │
 * │    → Generate rich markdown documents                              │
 * │    → Persist directly to data_signals (v3.2 pattern)              │
 * │    → Schedule first incremental sync                               │
 * │                                                                    │
 * │ 4. INCREMENTAL SYNC (scheduled — updates existing rows)           │
 * │    → Re-extract analytics (always changes)                         │
 * │    → Re-extract config resources (detect changes via modified_on)  │
 * │    → UPSERT same data_signals rows (same sourceId)                │
 * │    → Schedule next sync with adaptive interval                     │
 * └────────────────────────────────────────────────────────────────────┘
 *
 * DEDUPLICATION:
 * - sourceId = cloudflare:{userId}:{resourceKey}
 * - Each resource type = ONE row in data_signals
 * - Incremental syncs UPDATE (upsert) the same rows
 *
 * JOB TYPES:
 * - discovery:        Probe permissions + full extract + schedule
 * - full_sync:        Re-extract everything
 * - incremental_sync: Re-extract analytics + changed configs
 * - cleanup:          Delete all data_signals for this user/service
 *
 * STORAGE:
 * - Credentials: user_credentials.encrypted_data (AES-256-GCM)
 * - Resources:   user_credentials.metadata.resources[]
 * - Sync state:  user_credentials.metadata (last_sync, interval, streak)
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import crypto from 'crypto';
import {
  CloudflareAdapter,
  CloudflareResource,
  CloudflareExtractedData,
  CloudflareCredentials,
} from './adapters/cloud/cloudflare-adapter';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'cloudflare-polling';
const SERVICE_TYPE = 'cloudflare';

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 30,
  MIN_INTERVAL_MINUTES: 15,
  MAX_INTERVAL_MINUTES: 360,
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

/** Resources that change frequently → always re-extract in incremental */
const VOLATILE_RESOURCES = ['zone_analytics'];

/** Resources that change rarely → only re-extract in full_sync */
const STABLE_RESOURCES = [
  'ssl_settings', 'firewall_rules', 'page_rules',
  'durable_objects', 'queues',
];

// ============================================================================
// TYPES
// ============================================================================

interface CloudflareJobData {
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

function decryptCredentials(encryptedData: any): CloudflareCredentials {
  if (!encryptedData || !encryptedData.data) {
    throw new Error('Invalid encrypted data format');
  }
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

async function getCredentials(
  userId: string, credentialId: string
): Promise<CloudflareCredentials | null> {
  const { data, error } = await supabaseAdmin
    .from('user_credentials')
    .select('encrypted_data')
    .eq('id', credentialId)
    .eq('user_id', userId)
    .single();

  if (error || !data) {
    workerLogger.error({ userId, credentialId, error }, '[Cloudflare] Credential not found');
    return null;
  }

  try {
    return decryptCredentials(data.encrypted_data);
  } catch (err: any) {
    workerLogger.error({ credentialId, error: err.message }, '[Cloudflare] Decrypt failed');
    return null;
  }
}

async function getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
  const { data } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', credentialId)
    .single();
  return data?.metadata || null;
}

async function updateCredentialMetadata(
  credentialId: string, updates: Record<string, any>
): Promise<void> {
  const { data: current } = await supabaseAdmin
    .from('user_credentials')
    .select('metadata')
    .eq('id', credentialId)
    .single();

  const newMetadata = { ...(current?.metadata || {}), ...updates };

  await supabaseAdmin
    .from('user_credentials')
    .update({ metadata: newMetadata, updated_at: new Date().toISOString() })
    .eq('id', credentialId);
}

// ============================================================================
// STABLE SOURCE IDS (same pattern as DB workers)
// ============================================================================

function stableSourceId(userId: string, resourceKey: string): string {
  return `cloudflare:${userId}:${resourceKey}`;
}

function stableSourceTable(resourceKey: string): string {
  return `cloudflare_${resourceKey}`;
}

// ============================================================================
// DIRECT data_signals PERSISTENCE (v3.2 pattern — no ingestion queue)
// ============================================================================

async function persistToDataSignals(
  userId: string,
  sourceTable: string,
  sourceId: string,
  content: string,
  jobMetadata: Record<string, any>
): Promise<void> {
  const resourceKey = jobMetadata.resource_key || sourceTable;

  // Category: analytics = METRIC, config = DOCUMENT, overview = DOCUMENT
  let category = 'DOCUMENT';
  if (resourceKey.includes('analytics')) category = 'METRIC';
  if (resourceKey.includes('dns') || resourceKey.includes('firewall') || resourceKey.includes('page_rules')) category = 'DOCUMENT';

  // Entity extraction (lightweight, no LLM)
  const entities: Record<string, any> = {
    people: [], organizations: [], amounts: [], dates: [],
    locations: [], products: [], references: [],
  };

  // Extract domain names as references
  const domainMatches = content.match(/\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z]{2,}\b/gi);
  if (domainMatches) {
    entities.references = [...new Set(domainMatches)].slice(0, 20);
  }

  // Extract dates
  const dateMatches = content.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) {
    entities.dates = [...new Set(dateMatches)].slice(0, 10);
  }

  // Summary
  const itemCount = jobMetadata.item_count || 0;
  const summary = `Cloudflare ${resourceKey.replace(/_/g, ' ')}: ${itemCount} items extracted`;

  // Richness
  let richness = 5;
  if (content.length > 3000) richness += 1;
  if (content.length > 8000) richness += 1;
  if (content.includes('###')) richness += 1;
  if (itemCount > 10) richness += 1;
  if (category === 'METRIC') richness += 1;
  richness = Math.min(10, Math.max(1, richness));

  const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId,
    source_table: sourceTable,
    source_id: sourceId,
    category,
    richness_score: richness,
    summary,
    raw_intent: `Cloudflare ${jobMetadata.job_type || 'sync'} for ${resourceKey}`,
    entities,
    extraction_confidence: 0.95,
    raw_content: content,
    status: 'indexed',
    metadata: {
      ...jobMetadata,
      ingestion_source: 'cloudflare_worker',
      ingestion_source_type: 'cloud_api',
      ingested_at: new Date().toISOString(),
      direct_persist: true,
    },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (persistError && persistError.code !== '23505') {
    throw persistError;
  }

  workerLogger.info({
    sourceId, userId, category, richness, sourceTable,
    contentLength: content.length,
  }, `✅ [Cloudflare] Persisted to data_signals`);
}

// ============================================================================
// ADAPTIVE BACKOFF
// ============================================================================

function computeAdaptiveInterval(
  currentMinutes: number,
  hadChanges: boolean,
  streak: SyncStreak
): { intervalMinutes: number; streak: SyncStreak } {
  const samePattern = hadChanges
    ? streak.type === 'with_changes'
    : streak.type === 'no_changes';

  const newStreak: SyncStreak = {
    type: hadChanges ? 'with_changes' : 'no_changes',
    count: samePattern ? streak.count + 1 : 1,
  };

  let newInterval = currentMinutes;

  if (newStreak.type === 'no_changes' &&
      newStreak.count >= ADAPTIVE.BACKOFF_THRESHOLD &&
      newStreak.count % ADAPTIVE.BACKOFF_THRESHOLD === 0) {
    newInterval = Math.min(
      Math.round(currentMinutes * ADAPTIVE.BACKOFF_MULTIPLIER),
      ADAPTIVE.MAX_INTERVAL_MINUTES
    );
  }

  if (newStreak.type === 'with_changes' &&
      newStreak.count >= ADAPTIVE.SPEEDUP_THRESHOLD &&
      newStreak.count % ADAPTIVE.SPEEDUP_THRESHOLD === 0) {
    newInterval = Math.max(
      Math.round(currentMinutes / ADAPTIVE.SPEEDUP_DIVISOR),
      ADAPTIVE.MIN_INTERVAL_MINUTES
    );
  }

  return { intervalMinutes: newInterval, streak: newStreak };
}

// ============================================================================
// JOB HANDLERS
// ============================================================================

/**
 * DISCOVERY + FULL EXTRACTION
 * Called once after connect. Probes everything, extracts everything, persists.
 */
async function handleDiscoveryAndExtract(
  userId: string, credentialId: string, job: Job<CloudflareJobData>
): Promise<void> {
  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new CloudflareAdapter();

  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    // ── DISCOVER ──
    workerLogger.info({ userId }, '🔍 [Cloudflare] Starting discovery...');
    const discovery = await adapter.discover();

    await updateCredentialMetadata(credentialId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      account_id: discovery.account.accountId,
      account_name: discovery.account.accountName,
      email: discovery.account.email,
      resources: discovery.resources,
      accessible_resources: discovery.accessibleResourceTypes,
      total_resources: discovery.totalResourceTypes,
    });

    workerLogger.info({
      userId,
      accessible: discovery.accessibleResourceTypes,
      total: discovery.totalResourceTypes,
      zones: discovery.resources.find(r => r.key === 'zones')?.itemCount || 0,
    }, '📊 [Cloudflare] Discovery complete');

    // ── FULL EXTRACTION ──
    workerLogger.info({ userId }, '📦 [Cloudflare] Starting full extraction...');
    const extracted = await adapter.extractAll(discovery.resources);

    let documentsCreated = 0;
    for (const doc of extracted) {
      await persistToDataSignals(
        userId,
        stableSourceTable(doc.resourceKey),
        stableSourceId(userId, doc.resourceKey),
        doc.markdown,
        {
          job_type: 'initial_extraction',
          resource_key: doc.resourceKey,
          item_count: doc.itemCount,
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

    // ── SCHEDULE FIRST INCREMENTAL ──
    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' },
      ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({
      userId, documentsCreated,
      resources: extracted.map(d => d.resourceKey),
    }, '✅ [Cloudflare] Initial extraction complete');

  } finally {
    adapter.disconnect();
  }
}

/**
 * FULL SYNC — Re-extract everything
 */
async function handleFullSync(
  userId: string, credentialId: string, job: Job<CloudflareJobData>
): Promise<void> {
  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new CloudflareAdapter();

  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    const discovery = await adapter.discover();
    const extracted = await adapter.extractAll(discovery.resources);

    let documentsUpdated = 0;
    for (const doc of extracted) {
      await persistToDataSignals(
        userId,
        stableSourceTable(doc.resourceKey),
        stableSourceId(userId, doc.resourceKey),
        doc.markdown,
        {
          job_type: 'full_sync',
          resource_key: doc.resourceKey,
          item_count: doc.itemCount,
          ...doc.metadata,
        }
      );
      documentsUpdated++;
      await job.updateProgress(Math.floor((documentsUpdated / extracted.length) * 100));
    }

    // Update metadata
    await updateCredentialMetadata(credentialId, {
      resources: discovery.resources,
      accessible_resources: discovery.accessibleResourceTypes,
      last_full_sync: new Date().toISOString(),
      last_sync_stats: {
        documents_updated: documentsUpdated,
        resources_extracted: extracted.length,
        strategy: 'full_sync',
      },
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' },
      ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({ userId, documentsUpdated },
      '✅ [Cloudflare] Full sync complete');

  } finally {
    adapter.disconnect();
  }
}

/**
 * INCREMENTAL SYNC — Only re-extract volatile resources + detect changes
 */
async function handleIncrementalSync(
  userId: string, credentialId: string, job: Job<CloudflareJobData>
): Promise<void> {
  const metadata = await getCredentialMetadata(credentialId);
  if (!metadata?.last_full_sync) {
    workerLogger.info({ userId }, '🔄 [Cloudflare] No previous full sync, running full...');
    return handleFullSync(userId, credentialId, job);
  }

  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new CloudflareAdapter();

  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    // Re-discover to check for new/removed resources
    const discovery = await adapter.discover();
    const accessible = discovery.resources.filter(r => r.available);

    // Determine which resources to re-extract:
    // - VOLATILE: always (analytics changes every sync)
    // - Others: re-extract to detect config changes
    // - STABLE: skip in incremental (only in full_sync)
    const toExtract = accessible.filter(r =>
      VOLATILE_RESOURCES.includes(r.key) || !STABLE_RESOURCES.includes(r.key)
    );

    let totalChanges = 0;
    let documentsUpdated = 0;

    for (const resource of toExtract) {
      try {
        // We can't easily detect "changes" without comparing old content,
        // so we re-extract and let the upsert handle dedup.
        // For analytics, changes are guaranteed.
        const allExtracted = await adapter.extractAll([resource]);
        const doc = allExtracted.find(d => d.resourceKey === resource.key);
        if (!doc) continue;

        await persistToDataSignals(
          userId,
          stableSourceTable(doc.resourceKey),
          stableSourceId(userId, doc.resourceKey),
          doc.markdown,
          {
            job_type: 'incremental_sync',
            resource_key: doc.resourceKey,
            item_count: doc.itemCount,
            ...doc.metadata,
          }
        );
        documentsUpdated++;

        // Analytics always counts as "change"
        if (VOLATILE_RESOURCES.includes(resource.key)) {
          totalChanges++;
        }
      } catch (err: any) {
        workerLogger.warn({ resource: resource.key, error: err.message?.substring(0, 150) },
          `⚠️ [Cloudflare] Incremental extract failed for ${resource.key}`);
      }
    }

    // Also re-extract the account overview
    const overviewExtracted = await adapter.extractAll([]);
    const overview = overviewExtracted.find(d => d.resourceKey === 'account_overview');
    if (overview) {
      await persistToDataSignals(
        userId,
        stableSourceTable(overview.resourceKey),
        stableSourceId(userId, overview.resourceKey),
        overview.markdown,
        {
          job_type: 'incremental_sync',
          resource_key: overview.resourceKey,
          item_count: overview.itemCount,
          ...overview.metadata,
        }
      );
    }

    // ── ADAPTIVE BACKOFF ──
    const currentInterval = metadata.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = metadata.sync_streak || { type: 'none', count: 0 };
    const hadChanges = totalChanges > 0;

    const { intervalMinutes: newInterval, streak: newStreak } = computeAdaptiveInterval(
      currentInterval, hadChanges, currentStreak
    );

    if (newInterval !== currentInterval) {
      workerLogger.info({
        previousInterval: currentInterval, newInterval, streak: newStreak,
      }, `📊 [Cloudflare] Adaptive: ${currentInterval}min → ${newInterval}min`);
    }

    await updateCredentialMetadata(credentialId, {
      resources: discovery.resources,
      last_incremental_sync: new Date().toISOString(),
      last_incremental_changes: totalChanges,
      adaptive_interval_minutes: newInterval,
      sync_streak: newStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' }, newInterval);

    workerLogger.info({
      userId, documentsUpdated, totalChanges,
      nextIntervalMin: newInterval,
    }, `✅ [Cloudflare] Incremental sync complete`);

  } finally {
    adapter.disconnect();
  }
}

/**
 * CLEANUP — Remove all data_signals for this user's Cloudflare data
 */
async function handleCleanup(userId: string, credentialId: string): Promise<void> {
  workerLogger.info({ userId }, '🧹 [Cloudflare] Cleaning up data_signals...');

  const { data: signals } = await supabaseAdmin
    .from('data_signals')
    .select('id')
    .eq('user_id', userId)
    .like('source_id', `cloudflare:${userId}:%`);

  if (signals && signals.length > 0) {
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }
    workerLogger.info({ userId, deleted: signals.length },
      `✅ [Cloudflare] Cleaned up ${signals.length} data_signals`);
  }
}

// ============================================================================
// SCHEDULING
// ============================================================================

async function scheduleNextSync(
  jobData: Pick<CloudflareJobData, 'userId' | 'credentialId' | 'jobType'>,
  intervalMinutes: number
): Promise<void> {
  const delayMs = intervalMinutes * 60 * 1000;
  const jobId = `cloudflare-incremental-${jobData.credentialId}`;

  try {
    const queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
    await queue.add(jobId, {
      ...jobData,
      jobType: 'incremental_sync',
      serviceType: SERVICE_TYPE,
      triggeredAt: new Date(Date.now() + delayMs).toISOString(),
    }, {
      delay: delayMs,
      jobId,
      priority: 3,
      removeOnComplete: true,
    });

    workerLogger.info({
      nextSync: new Date(Date.now() + delayMs).toISOString(),
      intervalMinutes,
    }, `⏰ [Cloudflare] Next sync in ${intervalMinutes}min`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message },
        `⚠️ [Cloudflare] Failed to schedule next sync`);
    }
  }
}

// ============================================================================
// MAIN PROCESSOR
// ============================================================================

async function processJob(job: Job<CloudflareJobData>): Promise<void> {
  const { userId, credentialId, jobType } = job.data;

  if (!credentialId) {
    throw new Error('Missing credentialId in job data');
  }

  workerLogger.info({
    userId, credentialId, jobType,
    service: SERVICE_TYPE,
  }, `🔄 [Cloudflare] Starting ${jobType} job`);

  try {
    switch (jobType) {
      case 'discovery':
        await handleDiscoveryAndExtract(userId, credentialId, job);
        break;
      case 'full_sync':
        await handleFullSync(userId, credentialId, job);
        break;
      case 'incremental_sync':
        await handleIncrementalSync(userId, credentialId, job);
        break;
      case 'cleanup':
        await handleCleanup(userId, credentialId);
        break;
      default:
        workerLogger.warn({ jobType }, '[Cloudflare] Unknown job type');
    }
  } catch (err: any) {
    await updateCredentialMetadata(credentialId, {
      status: 'error',
      error: err.message?.substring(0, 200),
    });
    throw err;
  }
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function startCloudflareWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.CLOUDFLARE_POLLING_CONCURRENCY || '3', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, jobType: job.data.jobType },
      '✅ [Cloudflare] Job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType },
      '❌ [Cloudflare] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, '[Cloudflare] Worker error');
  });

  workerLogger.info('🔄 [Cloudflare] Worker started');
  return worker;
}

export default startCloudflareWorker;