// lib/workers/drive-worker.ts
/**
 * Google Drive Worker v1.0
 *
 * Same pattern as Notion worker — user-selected file ingestion.
 *
 * FLOW:
 * ┌────────────────────────────────────────────────────────────────┐
 * │ 1. CONNECT (OAuth callback)                                   │
 * │    → Tokens stored in api_connections                          │
 * │    → Discovery job dispatched                                  │
 * │                                                                │
 * │ 2. DISCOVERY (this worker)                                    │
 * │    → Scan root + recent files                                  │
 * │    → Save file catalog to api_connections.data                 │
 * │    → User can now browse and select files in modal             │
 * │                                                                │
 * │ 3. INGEST (files/ API route)                                  │
 * │    → User selects files → extract content                      │
 * │    → Persist to data_signals (one row per file)                │
 * │                                                                │
 * │ 4. INCREMENTAL SYNC (scheduler)                               │
 * │    → Re-extract previously ingested files if modifiedTime      │
 * │      changed since last sync                                   │
 * │    → Adaptive backoff                                          │
 * └────────────────────────────────────────────────────────────────┘
 *
 * KEY DIFFERENCE FROM NOTION:
 * - Tokens expire → must refresh before each operation
 * - Uses googleapis for token refresh
 * - Files are binary → extraction strategy varies by MIME type
 * - Folders are navigated by folderId, not parent blocks
 *
 * JOB TYPES:
 * - discovery: Scan drive, save file catalog
 * - ingest_files: Extract content from specific file IDs
 * - incremental_sync: Re-extract ingested files if changed
 * - full_sync: Re-discover + re-extract all ingested files
 * - cleanup: Delete all data_signals for user
 */

import { Queue, Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { DriveAdapter, DriveCredentials, DriveExtractedData, refreshGoogleToken } from './adapters/cloud/drive-adapter';
import { prepareForPersist } from './utils/content-cleaner';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'drive-polling';
const SERVICE_TYPE = 'drive';

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 30,
  MIN_INTERVAL_MINUTES: 10,
  MAX_INTERVAL_MINUTES: 480,
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

// ============================================================================
// TYPES
// ============================================================================

interface DriveJobData {
  userId: string;
  connectionId?: string;
  jobType: 'discovery' | 'ingest_files' | 'full_sync' | 'incremental_sync' | 'cleanup';
  serviceType?: string;
  triggeredAt?: string;
  fileIds?: string[];
  fileMetas?: Array<{ id: string; name: string; mimeType: string }>;
}

interface SyncStreak {
  type: 'no_changes' | 'with_changes' | 'none';
  count: number;
}

// ============================================================================
// CONNECTION HELPERS
// ============================================================================

async function getConnection(userId: string): Promise<{
  id: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  data: Record<string, any>;
} | null> {
  const { data, error } = await supabaseAdmin
    .from('api_connections')
    .select('id, access_token, refresh_token, expires_at, data')
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE)
    .eq('connection_status', 'connected')
    .single();

  if (error || !data || !data.access_token) {
    workerLogger.error({ userId, error }, '[Drive] Connection not found');
    return null;
  }

  return {
    id: data.id,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || undefined,
    expiresAt: data.expires_at || undefined,
    data: (data.data as Record<string, any>) || {},
  };
}

/**
 * Build DriveCredentials with client ID/secret for token refresh.
 */
function buildCredentials(conn: {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
}): DriveCredentials {
  return {
    accessToken: conn.accessToken,
    refreshToken: conn.refreshToken,
    expiresAt: conn.expiresAt,
    clientId: process.env.GOOGLE_DRIVE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_DRIVE_CLIENT_SECRET,
  };
}

async function updateConnectionData(userId: string, updates: Record<string, any>): Promise<void> {
  const { data: conn } = await supabaseAdmin
    .from('api_connections')
    .select('data')
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE)
    .single();

  const existing = (conn?.data as Record<string, any>) || {};

  await supabaseAdmin
    .from('api_connections')
    .update({ data: { ...existing, ...updates }, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE);
}

/**
 * Save refreshed access token back to DB.
 */
async function saveRefreshedToken(userId: string, newToken: string): Promise<void> {
  await supabaseAdmin
    .from('api_connections')
    .update({
      access_token: newToken,
      expires_at: new Date(Date.now() + 3600 * 1000).toISOString(), // ~1hr
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE);
}

// ============================================================================
// STABLE SOURCE IDS
// ============================================================================

function stableSourceId(userId: string, fileId: string): string {
  return `drive:${userId}:file:${fileId}`;
}

function stableSourceTable(fileName: string): string {
  const safe = fileName.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').substring(0, 40);
  return `drive_${safe || 'file'}`;
}

// ============================================================================
// data_signals PERSISTENCE
// ============================================================================

async function persistFileToDataSignals(userId: string, extracted: DriveExtractedData): Promise<void> {
  const { content: cleanContent, summary, metadata: cleanMeta } = prepareForPersist(
    'Google Drive', extracted.fileTypeLabel, extracted.content, {
      ...extracted.metadata,
      word_count: extracted.wordCount,
      file_name: extracted.fileName,
      mime_type: extracted.mimeType,
    }, extracted.wordCount
  );

  if (cleanContent.length < 30) return;

  const entities: Record<string, any> = { people: [], organizations: [], dates: [], references: [] };
  const dateMatches = cleanContent.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) entities.dates = [...new Set(dateMatches)].slice(0, 10);
  const urlMatches = cleanContent.match(/https?:\/\/[^\s)]+/gi);
  if (urlMatches) entities.references = [...new Set(urlMatches)].slice(0, 10);

  let richness = 5;
  if (cleanContent.length > 1000) richness++;
  if (cleanContent.length > 3000) richness++;
  if (extracted.wordCount > 500) richness++;
  richness = Math.min(10, Math.max(1, richness));

  const customSummary = extracted.wordCount > 0
    ? `"${extracted.fileName}" (${extracted.fileTypeLabel}) — ${extracted.wordCount} words`
    : summary;

  const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId,
    source_table: stableSourceTable(extracted.fileName),
    source_id: stableSourceId(userId, extracted.fileId),
    category: 'DOCUMENT',
    richness_score: richness,
    summary: customSummary,
    raw_intent: 'Google Drive file sync',
    entities,
    extraction_confidence: 0.90,
    raw_content: cleanContent,
    status: 'indexed',
    metadata: {
      ...cleanMeta,
      drive_file_id: extracted.fileId,
      drive_url: extracted.metadata.webViewLink,
      mime_type: extracted.mimeType,
    },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (persistError && persistError.code !== '23505') throw persistError;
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

async function handleDiscovery(userId: string, job: Job<DriveJobData>): Promise<void> {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Drive not connected');

  const adapter = new DriveAdapter();
  try {
    await adapter.connect(buildCredentials(conn));
    workerLogger.info({ userId }, '🔍 [Drive] Starting discovery...');
    const discovery = await adapter.discoverDrive();

    await updateConnectionData(userId, {
      discovered_at: new Date().toISOString(),
      discovery_status: 'complete',
      email: discovery.email,
      total_files: discovery.totalFiles,
      total_folders: discovery.totalFolders,
      total_extractable: discovery.totalExtractable,
      file_catalog: discovery.files.map(f => ({
        id: f.id, name: f.name, mimeType: f.mimeType, type: f.type,
        icon: f.icon, size: f.size, modifiedTime: f.modifiedTime,
        extractable: f.extractable, fileTypeLabel: f.fileTypeLabel,
        hasChildren: f.hasChildren,
      })),
    });

    workerLogger.info({
      userId, files: discovery.totalFiles, folders: discovery.totalFolders,
      extractable: discovery.totalExtractable,
    }, '✅ [Drive] Discovery complete');
    await job.updateProgress(100);
  } finally {
    adapter.disconnect();
  }
}

async function handleIngestFiles(
  userId: string, fileMetas: Array<{ id: string; name: string; mimeType: string }>,
  job: Job<DriveJobData>
): Promise<void> {
  if (!fileMetas || fileMetas.length === 0) return;

  const conn = await getConnection(userId);
  if (!conn) throw new Error('Drive not connected');

  const adapter = new DriveAdapter();
  try {
    await adapter.connect(buildCredentials(conn));
    workerLogger.info({ userId, fileCount: fileMetas.length }, '📦 [Drive] Starting file ingestion...');

    const extracted = await adapter.extractMultipleFiles(fileMetas, (done, total) => {
      job.updateProgress(Math.floor((done / total) * 100));
    });

    let persisted = 0;
    for (const doc of extracted) {
      await persistFileToDataSignals(userId, doc);
      persisted++;
    }

    const ingestedFiles = extracted.map(d => ({
      fileId: d.fileId, fileName: d.fileName, mimeType: d.mimeType,
      modifiedTime: d.modifiedTime, wordCount: d.wordCount,
    }));

    await updateConnectionData(userId, {
      ingested_files: ingestedFiles,
      last_ingestion: {
        at: new Date().toISOString(), filesIngested: persisted,
        filesRequested: fileMetas.length,
      },
      last_full_sync: new Date().toISOString(),
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync({ userId, jobType: 'incremental_sync' }, ADAPTIVE.DEFAULT_INTERVAL_MINUTES);
    workerLogger.info({ userId, persisted, requested: fileMetas.length }, '✅ [Drive] File ingestion complete');
  } finally {
    adapter.disconnect();
  }
}

async function handleIncrementalSync(userId: string, job: Job<DriveJobData>): Promise<void> {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Drive not connected');

  const ingestedFiles = conn.data?.ingested_files as Array<{
    fileId: string; fileName: string; mimeType: string; modifiedTime: string; wordCount: number;
  }> | undefined;

  if (!ingestedFiles || ingestedFiles.length === 0) return;

  const adapter = new DriveAdapter();
  let changesDetected = 0;

  try {
    const creds = buildCredentials(conn);
    await adapter.connect(creds);

    workerLogger.info({ userId, fileCount: ingestedFiles.length }, '🔄 [Drive] Starting incremental sync...');
    const updatedFiles = [...ingestedFiles];

    for (let i = 0; i < ingestedFiles.length; i++) {
      const file = ingestedFiles[i];
      try {
        // Check modifiedTime via metadata
        const metaRes = await fetch(`https://www.googleapis.com/drive/v3/files/${file.fileId}?fields=modifiedTime,trashed`, {
          headers: { Authorization: `Bearer ${adapter['token']}` },
        });

        if (!metaRes.ok) continue;
        const meta = await metaRes.json();
        if (meta.trashed) continue;

        if (meta.modifiedTime && meta.modifiedTime !== file.modifiedTime) {
          const extracted = await adapter.extractFileContent(file.fileId, file.mimeType, file.fileName);
          if (extracted) {
            await persistFileToDataSignals(userId, {
              fileId: file.fileId, fileName: file.fileName, content: extracted.content,
              wordCount: extracted.wordCount, mimeType: file.mimeType,
              fileTypeLabel: 'file', modifiedTime: meta.modifiedTime,
              metadata: {},
            });
            updatedFiles[i] = { ...file, modifiedTime: meta.modifiedTime, wordCount: extracted.wordCount };
            changesDetected++;
          }
        }
      } catch (err: any) {
        workerLogger.warn({ fileId: file.fileId, error: err.message }, '⚠️ [Drive] Sync error for file');
      }
      await job.updateProgress(Math.floor(((i + 1) / ingestedFiles.length) * 100));
    }

    const currentInterval = conn.data?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = conn.data?.sync_streak || { type: 'none', count: 0 };
    const { intervalMinutes, streak } = computeAdaptiveInterval(currentInterval, changesDetected > 0, currentStreak);

    await updateConnectionData(userId, {
      ingested_files: updatedFiles,
      last_incremental_sync: new Date().toISOString(),
      adaptive_interval_minutes: intervalMinutes,
      sync_streak: streak,
      last_sync_stats: { files_checked: ingestedFiles.length, changes_detected: changesDetected, strategy: 'incremental' },
    });

    await scheduleNextSync({ userId, jobType: 'incremental_sync' }, intervalMinutes);
    workerLogger.info({ userId, checked: ingestedFiles.length, changes: changesDetected, nextInterval: intervalMinutes },
      `✅ [Drive] Incremental sync: ${changesDetected} changes`);
  } finally {
    adapter.disconnect();
  }
}

async function handleFullSync(userId: string, job: Job<DriveJobData>): Promise<void> {
  await handleDiscovery(userId, job);
  const conn = await getConnection(userId);
  if (!conn) return;
  const ingested = conn.data?.ingested_files as Array<{ fileId: string; fileName: string; mimeType: string }> | undefined;
  if (ingested && ingested.length > 0) {
    await handleIngestFiles(userId, ingested.map(f => ({ id: f.fileId, name: f.fileName, mimeType: f.mimeType })), job);
  }
}

async function handleCleanup(userId: string): Promise<void> {
  const { data: signals } = await supabaseAdmin
    .from('data_signals').select('id')
    .eq('user_id', userId).like('source_id', `drive:${userId}:%`);

  if (signals && signals.length > 0) {
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }
    workerLogger.info({ userId, deleted: signals.length }, `✅ [Drive] Cleaned ${signals.length} data_signals`);
  }

  await updateConnectionData(userId, {
    ingested_files: null, last_ingestion: null, last_incremental_sync: null,
    adaptive_interval_minutes: null, sync_streak: null,
  });
}

// ============================================================================
// SCHEDULING
// ============================================================================

async function scheduleNextSync(
  jobData: Pick<DriveJobData, 'userId' | 'jobType'>, intervalMinutes: number
): Promise<void> {
  const delayMs = intervalMinutes * 60 * 1000;
  const jobId = `drive-incremental-${jobData.userId}`;
  try {
    const queue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
    await queue.add(jobId, {
      ...jobData, jobType: 'incremental_sync', serviceType: SERVICE_TYPE,
      triggeredAt: new Date(Date.now() + delayMs).toISOString(),
    }, { delay: delayMs, jobId, priority: 3, removeOnComplete: true });
    workerLogger.info({ nextSync: new Date(Date.now() + delayMs).toISOString(), intervalMinutes },
      `⏰ [Drive] Next sync in ${intervalMinutes}min`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message }, '⚠️ [Drive] Failed to schedule sync');
    }
  }
}

// ============================================================================
// MAIN PROCESSOR
// ============================================================================

async function processJob(job: Job<DriveJobData>): Promise<void> {
  const { userId, jobType, fileMetas } = job.data;
  workerLogger.info({ userId, jobType, service: SERVICE_TYPE }, `🔄 [Drive] Starting ${jobType} job`);

  try {
    switch (jobType) {
      case 'discovery': await handleDiscovery(userId, job); break;
      case 'ingest_files': await handleIngestFiles(userId, fileMetas || [], job); break;
      case 'full_sync': await handleFullSync(userId, job); break;
      case 'incremental_sync': await handleIncrementalSync(userId, job); break;
      case 'cleanup': await handleCleanup(userId); break;
      default: workerLogger.warn({ jobType }, '[Drive] Unknown job type');
    }
  } catch (err: any) {
    try { await updateConnectionData(userId, { last_error: { message: err.message?.substring(0, 300), at: new Date().toISOString() } }); } catch { /**/ }
    throw err;
  }
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function startDriveWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.DRIVE_POLLING_CONCURRENCY || '2', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, jobType: job.data.jobType }, '✅ [Drive] Job completed');
  });
  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType }, '❌ [Drive] Job failed');
  });
  worker.on('error', (err) => {
    workerLogger.error({ err }, '[Drive] Worker error');
  });

  workerLogger.info('🔄 [Drive] Worker started');
  return worker;
}

export default startDriveWorker;