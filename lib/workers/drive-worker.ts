// lib/workers/drive-worker.ts
/**
 * Google Drive Worker v3.0 (Scheduler v4 + Direct Postgres)
 *
 * v3.0 CHANGES:
 * - REPLACED supabaseAdmin with workerDb for ALL worker DB operations:
 *   getConnection, updateConnectionData, persistFileToDataSignals, cleanup.
 * - FIXED updateConnectionData race condition: atomic jsonb || merge.
 * - FIXED cleanup: single DELETE instead of SELECT + batch loop.
 * - KEPT saveRefreshedToken with workerDb.query (direct SQL) since
 *   it updates access_token and expires_at (not jsonb data).
 *
 * v2.0 CHANGES:
 * - Scheduler v4 integration (scheduleNextSync → next_sync_at)
 *
 * FLOW:
 * 1. CONNECT → Tokens in api_connections
 * 2. DISCOVERY → Scan drive → save file catalog
 * 3. INGEST → User selects files → extract → data_signals
 * 4. INCREMENTAL SYNC → Re-extract changed files → adaptive backoff
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { scheduleNextSync } from '@/lib/workers/polling/polling-scheduler';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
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
// CONNECTION HELPERS (v3.0: workerDb)
// ============================================================================

async function getConnection(userId: string): Promise<{
  id: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  data: Record<string, any>;
} | null> {
  const row = await workerDb.getApiConnection(userId, SERVICE_TYPE);

  if (!row || !row.access_token) {
    workerLogger.error({ userId }, '[Drive] Connection not found');
    return null;
  }

  return {
    id: row.id,
    accessToken: row.access_token,
    refreshToken: row.refresh_token || undefined,
    expiresAt: row.expires_at || undefined,
    data: (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) || {},
  };
}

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

/**
 * v3.0: ATOMIC jsonb merge
 */
async function updateConnectionData(userId: string, updates: Record<string, any>): Promise<void> {
  await workerDb.updateApiConnectionData(userId, SERVICE_TYPE, updates);
}

/**
 * v3.0: Direct SQL for token refresh (not jsonb, just column updates)
 */
async function saveRefreshedToken(userId: string, newToken: string): Promise<void> {
  await workerDb.query(
    `UPDATE api_connections
     SET access_token = $1,
         expires_at = $2,
         updated_at = NOW()
     WHERE user_id = $3
       AND service_type = $4
       AND connection_status = 'connected'`,
    [newToken, new Date(Date.now() + 3600 * 1000).toISOString(), userId, SERVICE_TYPE]
  );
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
// data_signals PERSISTENCE (v3.0: workerDb.upsertDataSignal)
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

  await workerDb.upsertDataSignal({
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
  });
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

    await scheduleNextSync('connection', conn.id, ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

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

    await scheduleNextSync('connection', conn.id, intervalMinutes);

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

/**
 * v3.0: Single DELETE instead of SELECT + batch loop.
 */
async function handleCleanup(userId: string): Promise<void> {
  const deleted = await workerDb.deleteDataSignalsByPattern(
    userId, `drive:${userId}:%`
  );

  if (deleted > 0) {
    workerLogger.info({ userId, deleted }, `✅ [Drive] Cleaned ${deleted} data_signals`);
  }

  await updateConnectionData(userId, {
    ingested_files: null, last_ingestion: null, last_incremental_sync: null,
    adaptive_interval_minutes: null, sync_streak: null,
  });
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