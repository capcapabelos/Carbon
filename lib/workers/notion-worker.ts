// lib/workers/notion-worker.ts
/**
 * Notion Worker v4.1 — DATASETS PARADIGM (simplified incremental)
 *
 * v4.1: Removed readExistingRows merge. Incremental simply:
 *   1. For each ingested page, check Notion API for modifiedTime
 *   2. Re-extract changed pages
 *   3. Rebuild ALL rows from ingested_pages list → SNAPSHOT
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
import { NotionAdapter, NotionExtractedData } from './adapters/cloud/notion-adapter';
import { prepareForPersist } from './utils/content-cleaner';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'notion-polling';
const SERVICE_TYPE = 'notion';
const DATASET_NAME = 'notion_pages';

const NOTION_SCHEMA: ColumnSchema[] = [
  { name: 'page_id', type: 'string', nullable: false },
  { name: 'title', type: 'string', nullable: false },
  { name: 'content', type: 'string', nullable: true },
  { name: 'word_count', type: 'integer', nullable: false },
  { name: 'last_edited_at', type: 'datetime', nullable: true },
  { name: 'url', type: 'string', nullable: true },
  { name: 'block_count', type: 'integer', nullable: true },
  { name: 'sub_pages', type: 'integer', nullable: true },
];

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 45,
  MIN_INTERVAL_MINUTES: 15,
  MAX_INTERVAL_MINUTES: 720,
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

// ============================================================================
// TYPES
// ============================================================================

interface NotionJobData {
  userId: string;
  connectionId?: string;
  jobType: 'discovery' | 'ingest_pages' | 'full_sync' | 'incremental_sync' | 'cleanup';
  serviceType?: string;
  triggeredAt?: string;
  pageIds?: string[];
}

interface SyncStreak {
  type: 'no_changes' | 'with_changes' | 'none';
  count: number;
}

// ============================================================================
// CONNECTION HELPERS (unchanged from v3.0)
// ============================================================================

async function getConnection(userId: string) {
  const row = await workerDb.getApiConnection(userId, SERVICE_TYPE);
  if (!row || !row.access_token) {
    workerLogger.error({ userId }, '[Notion] Connection not found');
    return null;
  }
  return {
    accessToken: row.access_token,
    workspaceId: row.workspace_id || undefined,
    workspaceName: row.workspace_name || undefined,
    data: (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) || {},
  };
}

async function updateConnectionData(userId: string, updates: Record<string, any>) {
  await workerDb.updateApiConnectionData(userId, SERVICE_TYPE, updates);
}

// ============================================================================
// HELPERS
// ============================================================================

function buildPageRow(extracted: NotionExtractedData): Record<string, any> {
  const { content: cleanContent } = prepareForPersist(
    'Notion', 'page', extracted.content,
    { word_count: extracted.wordCount, page_title: extracted.title },
    extracted.wordCount
  );
  return {
    page_id: extracted.pageId,
    title: extracted.title,
    content: cleanContent,
    word_count: extracted.wordCount,
    last_edited_at: extracted.metadata?.lastEditedAt || null,
    url: extracted.metadata?.url || null,
    block_count: extracted.metadata?.block_count || 0,
    sub_pages: extracted.metadata?.sub_pages || 0,
  };
}

function computeAdaptiveInterval(
  currentMinutes: number, hadChanges: boolean, streak: SyncStreak
): { intervalMinutes: number; streak: SyncStreak } {
  const samePattern = hadChanges ? streak.type === 'with_changes' : streak.type === 'no_changes';
  const newStreak: SyncStreak = {
    type: hadChanges ? 'with_changes' : 'no_changes',
    count: samePattern ? streak.count + 1 : 1,
  };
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

async function handleDiscovery(userId: string, job: Job<NotionJobData>) {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Notion not connected');

  const adapter = new NotionAdapter();
  try {
    await adapter.connect({ accessToken: conn.accessToken, workspaceId: conn.workspaceId, workspaceName: conn.workspaceName });
    workerLogger.info({ userId }, '🔍 [Notion] Starting discovery...');
    const discovery = await adapter.discoverWorkspace();

    await updateConnectionData(userId, {
      discovered_at: new Date().toISOString(),
      workspace_pages: discovery.totalPages,
      workspace_databases: discovery.totalDatabases,
      page_catalog: discovery.pages.map(p => ({
        id: p.id, title: p.title, type: p.type, icon: p.icon,
        parentType: p.parentType, parentId: p.parentId,
        lastEditedAt: p.lastEditedAt, hasChildren: p.hasChildren,
      })),
      discovery_status: 'complete',
    });

    workerLogger.info({ userId, pages: discovery.totalPages }, '✅ [Notion] Discovery complete');
    await job.updateProgress(100);
  } finally { adapter.disconnect(); }
}

async function handleIngestPages(userId: string, pageIds: string[], job: Job<NotionJobData>) {
  if (!pageIds || pageIds.length === 0) return;

  const conn = await getConnection(userId);
  if (!conn) throw new Error('Notion not connected');

  const writer = await createWriter(userId, conn.data);
  if (!writer.hasOutputFolder) {
    workerLogger.warn({ userId }, '⚠️ [Notion] No output folder. Skipping.');
    return;
  }

  const adapter = new NotionAdapter();
  try {
    await adapter.connect({ accessToken: conn.accessToken, workspaceId: conn.workspaceId, workspaceName: conn.workspaceName });
    workerLogger.info({ userId, pageCount: pageIds.length }, '📦 [Notion] Ingesting pages...');

    const extracted = await adapter.extractMultiplePages(pageIds, (done, total) => {
      job.updateProgress(Math.floor((done / total) * 100));
    });

    const rows: Record<string, any>[] = [];
    const extractedDocs: typeof extracted = [];
    for (const doc of extracted) {
      const row = buildPageRow(doc);
      if (row.content && row.content.length >= 30) {
        rows.push(row);
        extractedDocs.push(doc);
      }
    }

    // Write ONE dataset per page
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const doc = extractedDocs[i];
      const pageName = `notion_${row.page_id}`;
      await writer.writeDataset(pageName, NOTION_SCHEMA, [row], 'SNAPSHOT', {
        job_type: 'ingest_pages', pages_persisted: 1,
        display_name: doc.title || 'Untitled',
        content_type: 'page',
      });
    }

    const ingestedPages = extracted.map(d => ({
      pageId: d.pageId, title: d.title,
      lastEditedAt: d.metadata.lastEditedAt, wordCount: d.wordCount,
    }));

    await updateConnectionData(userId, {
      ingested_pages: ingestedPages,
      last_ingestion: { at: new Date().toISOString(), pagesIngested: rows.length, pagesRequested: pageIds.length },
      last_full_sync: new Date().toISOString(),
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync('connection', userId, ADAPTIVE.DEFAULT_INTERVAL_MINUTES, SERVICE_TYPE);
    workerLogger.info({ userId, persisted: rows.length }, '✅ [Notion] Ingestion → dataset');
  } finally { adapter.disconnect(); }
}

async function handleIncrementalSync(userId: string, job: Job<NotionJobData>) {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Notion not connected');

  const ingestedPages = conn.data?.ingested_pages as Array<{
    pageId: string; title: string; lastEditedAt: string; wordCount: number;
  }> | undefined;

  if (!ingestedPages || ingestedPages.length === 0) return;

  const writer = await createWriter(userId, conn.data);
  if (!writer.hasOutputFolder) return;

  const adapter = new NotionAdapter();
  let changesDetected = 0;

  try {
    await adapter.connect({ accessToken: conn.accessToken, workspaceId: conn.workspaceId, workspaceName: conn.workspaceName });
    workerLogger.info({ userId, pageCount: ingestedPages.length }, '🔄 [Notion] Incremental sync...');

    // We'll rebuild all rows. Changed pages get re-extracted, unchanged reuse cached data.
    const updatedPages = [...ingestedPages];
    const allRows: Record<string, any>[] = [];

    for (let i = 0; i < ingestedPages.length; i++) {
      const page = ingestedPages[i];
      try {
        const content = await adapter.extractPageContent(page.pageId);
        const currentEditedAt = content.metadata.lastEditedAt;

        if (currentEditedAt && currentEditedAt !== page.lastEditedAt) {
          // Page changed — build row from fresh extraction
          allRows.push(buildPageRow({
            pageId: content.pageId, title: content.title,
            content: content.content, wordCount: content.wordCount,
            metadata: { ...content.metadata, block_count: content.blockCount, sub_pages: content.subPages.length },
          } as any));
          updatedPages[i] = { ...page, title: content.title, lastEditedAt: currentEditedAt, wordCount: content.wordCount };
          changesDetected++;
        } else {
          // Page unchanged — build row from cached data in connection
          allRows.push({
            page_id: page.pageId, title: page.title,
            content: content.content, // still extracted for the row
            word_count: page.wordCount,
            last_edited_at: page.lastEditedAt,
            url: content.metadata?.url || null,
            block_count: content.blockCount || 0,
            sub_pages: content.subPages?.length || 0,
          });
        }
      } catch (err: any) {
        if (err.message?.includes('not_found') || err.message?.includes('no_permission')) {
          workerLogger.warn({ pageId: page.pageId }, '⚠️ [Notion] Page no longer accessible — skipping');
          // Don't add row — page removed from dataset
        }
      }
      await job.updateProgress(Math.floor(((i + 1) / ingestedPages.length) * 100));
    }

    // SNAPSHOT each page to its own dataset
    for (const row of allRows) {
      const pageName = `notion_${row.page_id}`;
      await writer.writeDataset(pageName, NOTION_SCHEMA, [row], 'SNAPSHOT', {
        job_type: 'incremental_sync', changes: changesDetected, total: allRows.length,
        display_name: row.title || 'Untitled',
        content_type: 'page',
      });
    }

    // Adaptive backoff
    const currentInterval = conn.data?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = conn.data?.sync_streak || { type: 'none', count: 0 };
    const { intervalMinutes, streak } = computeAdaptiveInterval(currentInterval, changesDetected > 0, currentStreak);

    await updateConnectionData(userId, {
      ingested_pages: updatedPages,
      last_incremental_sync: new Date().toISOString(),
      adaptive_interval_minutes: intervalMinutes,
      sync_streak: streak,
    });

    await scheduleNextSync('connection', userId, intervalMinutes, SERVICE_TYPE);
    workerLogger.info({ userId, changes: changesDetected, nextInterval: intervalMinutes },
      `✅ [Notion] Incremental: ${changesDetected} changes → dataset`);
  } finally { adapter.disconnect(); }
}

async function handleFullSync(userId: string, job: Job<NotionJobData>) {
  await handleDiscovery(userId, job);
  const conn = await getConnection(userId);
  if (!conn) return;
  const ingested = conn.data?.ingested_pages as Array<{ pageId: string }> | undefined;
  if (ingested && ingested.length > 0) {
    await handleIngestPages(userId, ingested.map(p => p.pageId), job);
  }
}

async function handleCleanup(userId: string) {
  const writer = new DatasetWriter(userId, null, SERVICE_TYPE);
  const deleted = await writer.deleteAll();
  if (deleted > 0) workerLogger.info({ userId, deleted }, `✅ [Notion] Cleaned ${deleted} datasets`);
  await updateConnectionData(userId, {
    ingested_pages: null, last_ingestion: null, last_incremental_sync: null,
    adaptive_interval_minutes: null, sync_streak: null,
  });
}

// ============================================================================
// MAIN + FACTORY
// ============================================================================

async function processJob(job: Job<NotionJobData>) {
  const { userId, jobType, pageIds } = job.data;
  workerLogger.info({ userId, jobType }, `🔄 [Notion] Starting ${jobType}`);
  try {
    switch (jobType) {
      case 'discovery': await handleDiscovery(userId, job); break;
      case 'ingest_pages': await handleIngestPages(userId, pageIds || [], job); break;
      case 'full_sync': await handleFullSync(userId, job); break;
      case 'incremental_sync': await handleIncrementalSync(userId, job); break;
      case 'cleanup': await handleCleanup(userId); break;
      default: workerLogger.warn({ jobType }, '[Notion] Unknown job type');
    }
  } catch (err: any) {
    try { await updateConnectionData(userId, { last_error: { message: err.message?.substring(0, 300), at: new Date().toISOString() } }); } catch {}
    throw err;
  }
}

export function startNotionWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.NOTION_POLLING_CONCURRENCY || '2', 10),
  });
  worker.on('completed', (job) => workerLogger.info({ jobId: job.id }, '✅ [Notion] Job completed'));
  worker.on('failed', (job, err) => workerLogger.error({ jobId: job?.id, error: err.message }, '❌ [Notion] Job failed'));
  worker.on('error', (err) => workerLogger.error({ err }, '[Notion] Worker error'));
  workerLogger.info('🔄 [Notion] Worker started (v4.1 — datasets)');
  return worker;
}

export default startNotionWorker;