// lib/workers/figma-worker.ts
/**
 * Figma Worker v1.0
 *
 * Same architecture as cloudflare-worker.ts / hubspot-worker.ts —
 * standalone worker for a REST API service.
 *
 * FLOW:
 * ┌────────────────────────────────────────────────────────────────────┐
 * │ 1. CONNECT → token verified → credential saved → discovery job   │
 * │ 2. DISCOVERY → probe user, teams, projects, files → extract all  │
 * │ 3. FULL EXTRACTION → pull file details, comments, versions,      │
 * │    team components, team styles → persist to data_signals         │
 * │ 4. INCREMENTAL SYNC → re-extract volatile (file_details,         │
 * │    comments, versions), skip stable (projects list, team assets) │
 * └────────────────────────────────────────────────────────────────────┘
 *
 * VOLATILE (always re-extract): file_details, file_comments, file_versions, files_catalog
 * STABLE (only full_sync): projects, team_components, team_styles
 *
 * Figma rate limits: 300 req/min (PAT) — plenty for our usage.
 *
 * DEDUPLICATION: sourceId = figma:{userId}:{resourceKey}
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import crypto from 'crypto';
import {
  FigmaAdapter,
  FigmaResource,
  FigmaCredentials,
} from './adapters/cloud/figma-adapter';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'figma-polling';
const SERVICE_TYPE = 'figma';

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 60,    // Figma changes less often
  MIN_INTERVAL_MINUTES: 30,
  MAX_INTERVAL_MINUTES: 720,       // 12 hours max
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

const VOLATILE_RESOURCES = [
  'file_details', 'file_comments', 'file_versions', 'files_catalog',
];

const STABLE_RESOURCES = [
  'projects', 'team_components', 'team_styles',
];

// ============================================================================
// TYPES
// ============================================================================

interface FigmaJobData {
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

function decryptCredentials(encryptedData: any): FigmaCredentials {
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

async function getCredentials(userId: string, credentialId: string): Promise<FigmaCredentials | null> {
  const { data, error } = await supabaseAdmin
    .from('user_credentials').select('encrypted_data')
    .eq('id', credentialId).eq('user_id', userId).single();
  if (error || !data) return null;
  try { return decryptCredentials(data.encrypted_data); }
  catch { return null; }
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
  return `figma:${userId}:${resourceKey}`;
}

function stableSourceTable(resourceKey: string): string {
  return `figma_${resourceKey}`;
}

async function persistToDataSignals(
  userId: string, sourceTable: string, sourceId: string,
  content: string, jobMetadata: Record<string, any>
): Promise<void> {
  const resourceKey = jobMetadata.resource_key || sourceTable;

  let category = 'DOCUMENT';
  if (['file_comments'].includes(resourceKey)) category = 'COMMUNICATION';
  if (['file_versions'].includes(resourceKey)) category = 'METRIC';

  const entities: Record<string, any> = { people: [], organizations: [], dates: [], references: [] };
  const dateMatches = content.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) entities.dates = [...new Set(dateMatches)].slice(0, 15);

  const itemCount = jobMetadata.item_count || 0;
  const summary = `Figma ${resourceKey.replace(/_/g, ' ')}: ${itemCount} items`;

  let richness = 5;
  if (content.length > 3000) richness += 1;
  if (content.length > 8000) richness += 1;
  if (content.includes('## ')) richness += 1;
  if (['file_details', 'team_components'].includes(resourceKey)) richness += 1;
  richness = Math.min(10, Math.max(1, richness));

  const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId,
    source_table: sourceTable,
    source_id: sourceId,
    category,
    richness_score: richness,
    summary,
    raw_intent: `Figma ${jobMetadata.job_type || 'sync'} for ${resourceKey}`,
    entities,
    extraction_confidence: 0.95,
    raw_content: content,
    status: 'indexed',
    metadata: {
      ...jobMetadata,
      ingestion_source: 'figma_worker',
      ingestion_source_type: 'cloud_api',
      ingested_at: new Date().toISOString(),
      direct_persist: true,
    },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (persistError && persistError.code !== '23505') throw persistError;

  workerLogger.info({ sourceId, userId, category, richness },
    `✅ [Figma] Persisted to data_signals`);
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
  userId: string, credentialId: string, job: Job<FigmaJobData>
): Promise<void> {
  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new FigmaAdapter();
  try {
    await adapter.connect(credentials);
    await updateCredentialMetadata(credentialId, { status: 'verified' });

    workerLogger.info({ userId }, '🔍 [Figma] Starting discovery...');
    const discovery = await adapter.discover();

    await updateCredentialMetadata(credentialId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      figma_user: discovery.user,
      team_ids: discovery.teamIds,
      resources: discovery.resources,
      accessible_resources: discovery.accessibleResourceTypes,
      total_resources: discovery.totalResourceTypes,
      project_count: discovery.projectCount,
      file_count: discovery.fileCount,
    });

    workerLogger.info({
      userId, accessible: discovery.accessibleResourceTypes,
      projects: discovery.projectCount, files: discovery.fileCount,
    }, '📊 [Figma] Discovery complete');

    // Full extraction
    workerLogger.info({ userId }, '📦 [Figma] Starting full extraction...');
    const extracted = await adapter.extractAll(discovery.resources);

    let documentsCreated = 0;
    for (const doc of extracted) {
      await persistToDataSignals(userId,
        stableSourceTable(doc.resourceKey),
        stableSourceId(userId, doc.resourceKey),
        doc.markdown,
        { job_type: 'initial_extraction', resource_key: doc.resourceKey, item_count: doc.itemCount, ...doc.metadata }
      );
      documentsCreated++;
      await job.updateProgress(Math.floor((documentsCreated / extracted.length) * 100));
    }

    await updateCredentialMetadata(credentialId, {
      last_full_sync: new Date().toISOString(),
      last_sync_stats: { documents_created: documentsCreated, resources_extracted: extracted.length, strategy: 'full_extraction' },
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' }, ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({ userId, documentsCreated, resources: extracted.map(d => d.resourceKey) },
      '✅ [Figma] Initial extraction complete');
  } finally {
    adapter.disconnect();
  }
}

async function handleFullSync(
  userId: string, credentialId: string, job: Job<FigmaJobData>
): Promise<void> {
  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new FigmaAdapter();
  try {
    await adapter.connect(credentials);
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

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' }, ADAPTIVE.DEFAULT_INTERVAL_MINUTES);
    workerLogger.info({ userId, documentsUpdated }, '✅ [Figma] Full sync complete');
  } finally {
    adapter.disconnect();
  }
}

async function handleIncrementalSync(
  userId: string, credentialId: string, job: Job<FigmaJobData>
): Promise<void> {
  const metadata = await getCredentialMetadata(credentialId);
  if (!metadata?.last_full_sync) {
    return handleFullSync(userId, credentialId, job);
  }

  const credentials = await getCredentials(userId, credentialId);
  if (!credentials) throw new Error('Credentials not found');

  const adapter = new FigmaAdapter();
  try {
    await adapter.connect(credentials);

    // Re-discover for fresh file list
    const discovery = await adapter.discover();
    const accessible = discovery.resources.filter(r => r.available);

    // extractAll returns everything; we'll only persist volatile resources
    const extracted = await adapter.extractAll(accessible);
    const volatileExtracted = extracted.filter(d =>
      VOLATILE_RESOURCES.includes(d.resourceKey) || d.resourceKey === 'account_overview'
    );

    let documentsUpdated = 0;
    for (const doc of volatileExtracted) {
      await persistToDataSignals(userId,
        stableSourceTable(doc.resourceKey),
        stableSourceId(userId, doc.resourceKey),
        doc.markdown,
        { job_type: 'incremental_sync', resource_key: doc.resourceKey, item_count: doc.itemCount, ...doc.metadata }
      );
      documentsUpdated++;
    }

    // Adaptive backoff
    const currentInterval = metadata.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = metadata.sync_streak || { type: 'none', count: 0 };
    // Detect changes: compare file count
    const hadChanges = discovery.fileCount !== (metadata.file_count || 0);
    const { intervalMinutes: newInterval, streak: newStreak } = computeAdaptiveInterval(
      currentInterval, hadChanges, currentStreak
    );

    await updateCredentialMetadata(credentialId, {
      resources: discovery.resources,
      file_count: discovery.fileCount,
      last_incremental_sync: new Date().toISOString(),
      last_incremental_changes: hadChanges ? 1 : 0,
      adaptive_interval_minutes: newInterval,
      sync_streak: newStreak,
    });

    await scheduleNextSync({ userId, credentialId, jobType: 'incremental_sync' }, newInterval);
    workerLogger.info({ userId, documentsUpdated, hadChanges, nextIntervalMin: newInterval },
      `✅ [Figma] Incremental sync complete`);
  } finally {
    adapter.disconnect();
  }
}

async function handleCleanup(userId: string): Promise<void> {
  workerLogger.info({ userId }, '🧹 [Figma] Cleaning up data_signals...');
  const { data: signals } = await supabaseAdmin
    .from('data_signals').select('id').eq('user_id', userId)
    .like('source_id', `figma:${userId}:%`);

  if (signals && signals.length > 0) {
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }
    workerLogger.info({ userId, deleted: signals.length }, `✅ [Figma] Cleaned up ${signals.length} data_signals`);
  }
}

// ============================================================================
// SCHEDULING
// ============================================================================

async function scheduleNextSync(
  jobData: Pick<FigmaJobData, 'userId' | 'credentialId' | 'jobType'>,
  intervalMinutes: number
): Promise<void> {
  const delayMs = intervalMinutes * 60 * 1000;
  const jobId = `figma-incremental-${jobData.credentialId}`;
  try {
    const queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
    await queue.add(jobId, {
      ...jobData, jobType: 'incremental_sync', serviceType: SERVICE_TYPE,
      triggeredAt: new Date(Date.now() + delayMs).toISOString(),
    }, { delay: delayMs, jobId, priority: 3, removeOnComplete: true });
    workerLogger.info({ nextSync: new Date(Date.now() + delayMs).toISOString(), intervalMinutes },
      `⏰ [Figma] Next sync in ${intervalMinutes}min`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message }, `⚠️ [Figma] Failed to schedule next sync`);
    }
  }
}

// ============================================================================
// MAIN PROCESSOR
// ============================================================================

async function processJob(job: Job<FigmaJobData>): Promise<void> {
  const { userId, credentialId, jobType } = job.data;
  if (!credentialId) throw new Error('Missing credentialId');

  workerLogger.info({ userId, credentialId, jobType, service: SERVICE_TYPE },
    `🔄 [Figma] Starting ${jobType} job`);

  try {
    switch (jobType) {
      case 'discovery':        await handleDiscoveryAndExtract(userId, credentialId, job); break;
      case 'full_sync':        await handleFullSync(userId, credentialId, job); break;
      case 'incremental_sync': await handleIncrementalSync(userId, credentialId, job); break;
      case 'cleanup':          await handleCleanup(userId); break;
      default: workerLogger.warn({ jobType }, '[Figma] Unknown job type');
    }
  } catch (err: any) {
    await updateCredentialMetadata(credentialId, { status: 'error', error: err.message?.substring(0, 200) });
    throw err;
  }
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function startFigmaWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.FIGMA_POLLING_CONCURRENCY || '2', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, jobType: job.data.jobType }, '✅ [Figma] Job completed');
  });
  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType }, '❌ [Figma] Job failed');
  });
  worker.on('error', (err) => {
    workerLogger.error({ err }, '[Figma] Worker error');
  });

  workerLogger.info('🔄 [Figma] Worker started');
  return worker;
}

export default startFigmaWorker;