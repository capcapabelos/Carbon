// lib/workers/drive-worker.ts
/**
 * Google Drive Worker v4.1 — DATASETS PARADIGM (simplified incremental)
 *
 * v4.1: Removed readExistingRows merge. Incremental simply:
 *   1. For each ingested file, check Drive API for modifiedTime
 *   2. Re-extract changed files
 *   3. Rebuild ALL rows from ingested_files list → SNAPSHOT
 *   No need to read from datasets table — connection data has everything.
 *
 * v4.0: Migrated from data_signals to DatasetWriter
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { scheduleNextSync } from '@/lib/workers/polling/polling-scheduler';
import { DatasetWriter, ColumnSchema } from '@/lib/workers/polling/dataset-writer';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { DriveAdapter, DriveCredentials, DriveExtractedData } from './adapters/cloud/drive-adapter';
import { prepareForPersist } from './utils/content-cleaner';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'drive-polling';
const SERVICE_TYPE = 'drive';
const DATASET_NAME = 'drive_files';

const DRIVE_SCHEMA: ColumnSchema[] = [
  { name: 'file_id', type: 'string', nullable: false },
  { name: 'file_name', type: 'string', nullable: false },
  { name: 'content', type: 'string', nullable: true },
  { name: 'word_count', type: 'integer', nullable: false },
  { name: 'mime_type', type: 'string', nullable: true },
  { name: 'file_type_label', type: 'string', nullable: true },
  { name: 'modified_time', type: 'datetime', nullable: true },
  { name: 'web_view_link', type: 'string', nullable: true },
  { name: 'size_bytes', type: 'integer', nullable: true },
];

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

interface SyncStreak { type: 'no_changes' | 'with_changes' | 'none'; count: number; }

// ============================================================================
// CONNECTION HELPERS (unchanged from v3.0)
// ============================================================================

async function getConnection(userId: string) {
  const row = await workerDb.getApiConnection(userId, SERVICE_TYPE);
  if (!row || !row.access_token) { workerLogger.error({ userId }, '[Drive] Connection not found'); return null; }
  return {
    accessToken: row.access_token,
    refreshToken: row.refresh_token || undefined,
    expiresAt: row.expires_at || undefined,
    data: (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) || {},
  };
}

function buildCredentials(conn: { accessToken: string; refreshToken?: string; expiresAt?: string }): DriveCredentials {
  return { accessToken: conn.accessToken, refreshToken: conn.refreshToken, expiresAt: conn.expiresAt,
    clientId: process.env.GOOGLE_DRIVE_CLIENT_ID, clientSecret: process.env.GOOGLE_DRIVE_CLIENT_SECRET };
}

async function updateConnectionData(userId: string, updates: Record<string, any>) {
  await workerDb.updateApiConnectionData(userId, SERVICE_TYPE, updates);
}

// ============================================================================
// HELPERS
// ============================================================================

function buildFileRow(extracted: DriveExtractedData): Record<string, any> {
  const { content: cleanContent } = prepareForPersist(
    'Google Drive', extracted.fileTypeLabel, extracted.content,
    { word_count: extracted.wordCount, file_name: extracted.fileName },
    extracted.wordCount
  );
  return {
    file_id: extracted.fileId, file_name: extracted.fileName,
    content: cleanContent, word_count: extracted.wordCount,
    mime_type: extracted.mimeType, file_type_label: extracted.fileTypeLabel,
    modified_time: extracted.modifiedTime || null,
    web_view_link: extracted.metadata?.webViewLink || null,
    size_bytes: extracted.metadata?.size || null,
  };
}

function computeAdaptiveInterval(
  currentMinutes: number, hadChanges: boolean, streak: SyncStreak
): { intervalMinutes: number; streak: SyncStreak } {
  const samePattern = hadChanges ? streak.type === 'with_changes' : streak.type === 'no_changes';
  const newStreak: SyncStreak = { type: hadChanges ? 'with_changes' : 'no_changes', count: samePattern ? streak.count + 1 : 1 };
  let newInterval = currentMinutes;
  if (newStreak.type === 'no_changes' && newStreak.count >= ADAPTIVE.BACKOFF_THRESHOLD && newStreak.count % ADAPTIVE.BACKOFF_THRESHOLD === 0)
    newInterval = Math.min(Math.round(currentMinutes * ADAPTIVE.BACKOFF_MULTIPLIER), ADAPTIVE.MAX_INTERVAL_MINUTES);
  if (newStreak.type === 'with_changes' && newStreak.count >= ADAPTIVE.SPEEDUP_THRESHOLD && newStreak.count % ADAPTIVE.SPEEDUP_THRESHOLD === 0)
    newInterval = Math.max(Math.round(currentMinutes / ADAPTIVE.SPEEDUP_DIVISOR), ADAPTIVE.MIN_INTERVAL_MINUTES);
  return { intervalMinutes: newInterval, streak: newStreak };
}

async function createWriter(userId: string, connData: Record<string, any>): Promise<DatasetWriter> {
  const writer = new DatasetWriter(userId, null, SERVICE_TYPE);
  await writer.init(connData);
  return writer;
}

// ============================================================================
// JOB HANDLERS
// ============================================================================

async function handleDiscovery(userId: string, job: Job<DriveJobData>) {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Drive not connected');
  const adapter = new DriveAdapter();
  try {
    await adapter.connect(buildCredentials(conn));
    const discovery = await adapter.discoverDrive();
    await updateConnectionData(userId, {
      discovered_at: new Date().toISOString(), discovery_status: 'complete',
      email: discovery.email, total_files: discovery.totalFiles,
      total_folders: discovery.totalFolders, total_extractable: discovery.totalExtractable,
      file_catalog: discovery.files.map(f => ({
        id: f.id, name: f.name, mimeType: f.mimeType, type: f.type, icon: f.icon,
        size: f.size, modifiedTime: f.modifiedTime, extractable: f.extractable,
        fileTypeLabel: f.fileTypeLabel, hasChildren: f.hasChildren,
      })),
    });
    workerLogger.info({ userId, files: discovery.totalFiles }, '✅ [Drive] Discovery complete');
    await job.updateProgress(100);
  } finally { adapter.disconnect(); }
}

async function handleIngestFiles(
  userId: string, fileMetas: Array<{ id: string; name: string; mimeType: string }>, job: Job<DriveJobData>
) {
  if (!fileMetas || fileMetas.length === 0) return;
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Drive not connected');

  const writer = await createWriter(userId, conn.data);
  if (!writer.hasOutputFolder) { workerLogger.warn({ userId }, '⚠️ [Drive] No output folder.'); return; }

  const adapter = new DriveAdapter();
  try {
    await adapter.connect(buildCredentials(conn));
    const extracted = await adapter.extractMultipleFiles(fileMetas, (done, total) => {
      job.updateProgress(Math.floor((done / total) * 100));
    });

    const rows: Record<string, any>[] = [];
    const rowDocs: typeof extracted = [];
    for (const doc of extracted) {
      const row = buildFileRow(doc);
      if (row.content && row.content.length >= 30) {
        rows.push(row);
        rowDocs.push(doc);
      }
    }

    // Write ONE dataset per file
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const doc = rowDocs[i];
      const fileName = `drive_${row.file_id}`;
      await writer.writeDataset(fileName, DRIVE_SCHEMA, [row], 'SNAPSHOT', {
        job_type: 'ingest_files', files_persisted: 1,
        display_name: doc.fileName || 'Untitled',
        content_type: 'file',
      });
    }

    const ingestedFiles = extracted.map(d => ({
      fileId: d.fileId, fileName: d.fileName, mimeType: d.mimeType,
      modifiedTime: d.modifiedTime, wordCount: d.wordCount,
    }));

    await updateConnectionData(userId, {
      ingested_files: ingestedFiles,
      last_ingestion: { at: new Date().toISOString(), filesIngested: rows.length, filesRequested: fileMetas.length },
      last_full_sync: new Date().toISOString(),
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync('connection', userId, ADAPTIVE.DEFAULT_INTERVAL_MINUTES, SERVICE_TYPE);
    workerLogger.info({ userId, persisted: rows.length }, '✅ [Drive] Ingestion → dataset');
  } finally { adapter.disconnect(); }
}

async function handleIncrementalSync(userId: string, job: Job<DriveJobData>) {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Drive not connected');

  const ingestedFiles = conn.data?.ingested_files as Array<{
    fileId: string; fileName: string; mimeType: string; modifiedTime: string; wordCount: number;
  }> | undefined;

  if (!ingestedFiles || ingestedFiles.length === 0) return;

  const writer = await createWriter(userId, conn.data);
  if (!writer.hasOutputFolder) return;

  const adapter = new DriveAdapter();
  let changesDetected = 0;

  try {
    await adapter.connect(buildCredentials(conn));
    workerLogger.info({ userId, fileCount: ingestedFiles.length }, '🔄 [Drive] Incremental sync...');

    const updatedFiles = [...ingestedFiles];
    const allRows: Record<string, any>[] = [];

    for (let i = 0; i < ingestedFiles.length; i++) {
      const file = ingestedFiles[i];
      try {
        const metaRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${file.fileId}?fields=modifiedTime,trashed`,
          { headers: { Authorization: `Bearer ${adapter['token']}` } }
        );
        if (!metaRes.ok) {
          // Can't check — include last known data
          allRows.push({ file_id: file.fileId, file_name: file.fileName, content: null,
            word_count: file.wordCount, mime_type: file.mimeType, file_type_label: 'file',
            modified_time: file.modifiedTime, web_view_link: null, size_bytes: null });
          continue;
        }
        const meta = await metaRes.json();

        if (meta.trashed) {
          // Trashed — skip (removed from dataset)
          continue;
        }

        if (meta.modifiedTime && meta.modifiedTime !== file.modifiedTime) {
          // Changed — re-extract
          const extracted = await adapter.extractFileContent(file.fileId, file.mimeType, file.fileName);
          if (extracted) {
            allRows.push(buildFileRow({
              fileId: file.fileId, fileName: file.fileName, content: extracted.content,
              wordCount: extracted.wordCount, mimeType: file.mimeType,
              fileTypeLabel: 'file', modifiedTime: meta.modifiedTime, metadata: {},
            }));
            updatedFiles[i] = { ...file, modifiedTime: meta.modifiedTime, wordCount: extracted.wordCount };
            changesDetected++;
          }
        } else {
          // Unchanged — re-extract anyway for row data (content needed in dataset)
          const extracted = await adapter.extractFileContent(file.fileId, file.mimeType, file.fileName);
          if (extracted) {
            allRows.push(buildFileRow({
              fileId: file.fileId, fileName: file.fileName, content: extracted.content,
              wordCount: extracted.wordCount, mimeType: file.mimeType,
              fileTypeLabel: 'file', modifiedTime: file.modifiedTime, metadata: {},
            }));
          }
        }
      } catch (err: any) {
        workerLogger.warn({ fileId: file.fileId, error: err.message }, '⚠️ [Drive] Sync error');
      }
      await job.updateProgress(Math.floor(((i + 1) / ingestedFiles.length) * 100));
    }

    // Write each file to its own dataset
    for (const row of allRows) {
      const fileName = `drive_${row.file_id}`;
      await writer.writeDataset(fileName, DRIVE_SCHEMA, [row], 'SNAPSHOT', {
        job_type: 'incremental_sync', changes: changesDetected,
        display_name: row.file_name || 'Untitled',
        content_type: 'file',
      });
    }

    const currentInterval = conn.data?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = conn.data?.sync_streak || { type: 'none', count: 0 };
    const { intervalMinutes, streak } = computeAdaptiveInterval(currentInterval, changesDetected > 0, currentStreak);

    await updateConnectionData(userId, {
      ingested_files: updatedFiles,
      last_incremental_sync: new Date().toISOString(),
      adaptive_interval_minutes: intervalMinutes, sync_streak: streak,
    });

    await scheduleNextSync('connection', userId, intervalMinutes, SERVICE_TYPE);
    workerLogger.info({ userId, changes: changesDetected, nextInterval: intervalMinutes },
      `✅ [Drive] Incremental: ${changesDetected} changes → dataset`);
  } finally { adapter.disconnect(); }
}

async function handleFullSync(userId: string, job: Job<DriveJobData>) {
  await handleDiscovery(userId, job);
  const conn = await getConnection(userId);
  if (!conn) return;
  const ingested = conn.data?.ingested_files as Array<{ fileId: string; fileName: string; mimeType: string }> | undefined;
  if (ingested && ingested.length > 0) {
    await handleIngestFiles(userId, ingested.map(f => ({ id: f.fileId, name: f.fileName, mimeType: f.mimeType })), job);
  }
}

async function handleCleanup(userId: string) {
  const writer = new DatasetWriter(userId, null, SERVICE_TYPE);
  const deleted = await writer.deleteAll();
  if (deleted > 0) workerLogger.info({ userId, deleted }, `✅ [Drive] Cleaned ${deleted} datasets`);
  await updateConnectionData(userId, {
    ingested_files: null, last_ingestion: null, last_incremental_sync: null,
    adaptive_interval_minutes: null, sync_streak: null,
  });
}

// ============================================================================
// MAIN + FACTORY
// ============================================================================

async function processJob(job: Job<DriveJobData>) {
  const { userId, jobType, fileMetas } = job.data;
  workerLogger.info({ userId, jobType }, `🔄 [Drive] Starting ${jobType}`);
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
    try { await updateConnectionData(userId, { last_error: { message: err.message?.substring(0, 300), at: new Date().toISOString() } }); } catch {}
    throw err;
  }
}

export function startDriveWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(), concurrency: parseInt(process.env.DRIVE_POLLING_CONCURRENCY || '2', 10),
  });
  worker.on('completed', (job) => workerLogger.info({ jobId: job.id }, '✅ [Drive] Job completed'));
  worker.on('failed', (job, err) => workerLogger.error({ jobId: job?.id, error: err.message }, '❌ [Drive] Job failed'));
  worker.on('error', (err) => workerLogger.error({ err }, '[Drive] Worker error'));
  workerLogger.info('🔄 [Drive] Worker started (v4.1 — datasets)');
  return worker;
}

export default startDriveWorker;