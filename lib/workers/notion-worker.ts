// lib/workers/notion-worker.ts
/**
 * Notion Worker v3.0 (Scheduler v4 + Direct Postgres)
 *
 * v3.0 CHANGES:
 * - REPLACED supabaseAdmin with workerDb for ALL worker DB operations:
 *   getConnection, updateConnectionData, persistPageToDataSignals, cleanup.
 * - FIXED updateConnectionData race condition: atomic jsonb || merge
 *   instead of SELECT → merge in JS → UPDATE.
 * - FIXED cleanup: single DELETE ... WHERE LIKE instead of
 *   SELECT ids → batch loop → DELETE IN (...).
 * - REMOVED getConnectionId() — getConnection() already returns id.
 *
 * v2.0 CHANGES:
 * - Scheduler v4 integration (scheduleNextSync → next_sync_at)
 *
 * FLOW:
 * 1. CONNECT → Token in api_connections
 * 2. DISCOVERY → Scan workspace → save page catalog
 * 3. INGEST → User selects pages → extract → data_signals
 * 4. INCREMENTAL SYNC → Re-extract changed pages → adaptive backoff
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { scheduleNextSync } from '@/lib/workers/polling/polling-scheduler';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { NotionAdapter, NotionCredentials, NotionExtractedData } from './adapters/cloud/notion-adapter';
import { prepareForPersist } from './utils/content-cleaner';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'notion-polling';
const SERVICE_TYPE = 'notion';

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
// CONNECTION HELPERS (v3.0: workerDb)
// ============================================================================

async function getConnection(userId: string): Promise<{
  id: string;
  accessToken: string;
  workspaceId?: string;
  workspaceName?: string;
  data: Record<string, any>;
} | null> {
  const row = await workerDb.getApiConnection(userId, SERVICE_TYPE);

  if (!row || !row.access_token) {
    workerLogger.error({ userId }, '[Notion] Connection not found');
    return null;
  }

  return {
    id: row.id,
    accessToken: row.access_token,
    workspaceId: row.workspace_id || undefined,
    workspaceName: row.workspace_name || undefined,
    data: (typeof row.data === 'string' ? JSON.parse(row.data) : row.data) || {},
  };
}

/**
 * v3.0: ATOMIC jsonb merge — fixes race condition.
 * Before: SELECT data → merge in JS → UPDATE (2 queries, race window)
 * After:  UPDATE SET data = data || $1::jsonb (1 query, atomic)
 */
async function updateConnectionData(
  userId: string, updates: Record<string, any>
): Promise<void> {
  await workerDb.updateApiConnectionData(userId, SERVICE_TYPE, updates);
}

// ============================================================================
// STABLE SOURCE IDS
// ============================================================================

function stableSourceId(userId: string, pageId: string): string {
  return `notion:${userId}:page:${pageId}`;
}

function stableSourceTable(pageTitle: string): string {
  const safe = pageTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 40);
  return `notion_${safe || 'page'}`;
}

// ============================================================================
// data_signals PERSISTENCE (v3.0: workerDb.upsertDataSignal)
// ============================================================================

async function persistPageToDataSignals(
  userId: string, extracted: NotionExtractedData
): Promise<void> {
  const { content: cleanContent, summary, metadata: cleanMeta } = prepareForPersist(
    'Notion', 'page', extracted.content, {
      ...extracted.metadata,
      word_count: extracted.wordCount,
      page_title: extracted.title,
    }, extracted.wordCount
  );

  if (cleanContent.length < 30) {
    workerLogger.debug({ pageId: extracted.pageId, title: extracted.title },
      '[Notion] Page too empty after cleaning, skipping');
    return;
  }

  const entities: Record<string, any> = {
    people: [], organizations: [], dates: [], references: [],
  };

  const dateMatches = cleanContent.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) entities.dates = [...new Set(dateMatches)].slice(0, 10);

  const urlMatches = cleanContent.match(/https?:\/\/[^\s)]+/gi);
  if (urlMatches) entities.references = [...new Set(urlMatches)].slice(0, 10);

  let richness = 5;
  if (cleanContent.length > 1000) richness += 1;
  if (cleanContent.length > 3000) richness += 1;
  if (extracted.wordCount > 500) richness += 1;
  if ((extracted.metadata.sub_pages || 0) > 0) richness += 1;
  richness = Math.min(10, Math.max(1, richness));

  const customSummary = extracted.wordCount > 0
    ? `"${extracted.title}" — ${extracted.wordCount} words`
    : summary;

  await workerDb.upsertDataSignal({
    user_id: userId,
    source_table: stableSourceTable(extracted.title),
    source_id: stableSourceId(userId, extracted.pageId),
    category: 'DOCUMENT',
    richness_score: richness,
    summary: customSummary,
    raw_intent: 'Notion page sync',
    entities,
    extraction_confidence: 0.95,
    raw_content: cleanContent,
    status: 'indexed',
    metadata: {
      ...cleanMeta,
      notion_page_id: extracted.pageId,
      notion_url: extracted.metadata.url,
    },
  });

  workerLogger.debug({ pageId: extracted.pageId, title: extracted.title, words: extracted.wordCount },
    '[Notion] Page persisted');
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

async function handleDiscovery(
  userId: string, job: Job<NotionJobData>
): Promise<void> {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Notion not connected');

  const adapter = new NotionAdapter();

  try {
    await adapter.connect({
      accessToken: conn.accessToken,
      workspaceId: conn.workspaceId,
      workspaceName: conn.workspaceName,
    });

    workerLogger.info({ userId }, '🔍 [Notion] Starting workspace discovery...');
    const discovery = await adapter.discoverWorkspace();

    await updateConnectionData(userId, {
      discovered_at: new Date().toISOString(),
      workspace_pages: discovery.totalPages,
      workspace_databases: discovery.totalDatabases,
      page_catalog: discovery.pages.map(p => ({
        id: p.id,
        title: p.title,
        type: p.type,
        icon: p.icon,
        parentType: p.parentType,
        parentId: p.parentId,
        lastEditedAt: p.lastEditedAt,
        hasChildren: p.hasChildren,
      })),
      discovery_status: 'complete',
    });

    workerLogger.info({
      userId, pages: discovery.totalPages, databases: discovery.totalDatabases,
    }, '✅ [Notion] Discovery complete');

    await job.updateProgress(100);
  } finally {
    adapter.disconnect();
  }
}

async function handleIngestPages(
  userId: string, pageIds: string[], job: Job<NotionJobData>
): Promise<void> {
  if (!pageIds || pageIds.length === 0) {
    workerLogger.warn({ userId }, '[Notion] No page IDs provided for ingestion');
    return;
  }

  const conn = await getConnection(userId);
  if (!conn) throw new Error('Notion not connected');

  const adapter = new NotionAdapter();

  try {
    await adapter.connect({
      accessToken: conn.accessToken,
      workspaceId: conn.workspaceId,
      workspaceName: conn.workspaceName,
    });

    workerLogger.info({ userId, pageCount: pageIds.length },
      '📦 [Notion] Starting page ingestion...');

    const extracted = await adapter.extractMultiplePages(pageIds, (done, total) => {
      job.updateProgress(Math.floor((done / total) * 100));
    });

    let persisted = 0;
    for (const doc of extracted) {
      await persistPageToDataSignals(userId, doc);
      persisted++;
    }

    const ingestedPages = extracted.map(d => ({
      pageId: d.pageId,
      title: d.title,
      lastEditedAt: d.metadata.lastEditedAt,
      wordCount: d.wordCount,
    }));

    await updateConnectionData(userId, {
      ingested_pages: ingestedPages,
      last_ingestion: {
        at: new Date().toISOString(),
        pagesIngested: persisted,
        pagesRequested: pageIds.length,
      },
      last_full_sync: new Date().toISOString(),
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    await scheduleNextSync('connection', conn.id, ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({ userId, persisted, requested: pageIds.length },
      '✅ [Notion] Page ingestion complete');

  } finally {
    adapter.disconnect();
  }
}

async function handleIncrementalSync(
  userId: string, job: Job<NotionJobData>
): Promise<void> {
  const conn = await getConnection(userId);
  if (!conn) throw new Error('Notion not connected');

  const ingestedPages = conn.data?.ingested_pages as Array<{
    pageId: string; title: string; lastEditedAt: string; wordCount: number;
  }> | undefined;

  if (!ingestedPages || ingestedPages.length === 0) {
    workerLogger.debug({ userId }, '[Notion] No ingested pages — skipping sync');
    return;
  }

  const adapter = new NotionAdapter();
  let changesDetected = 0;

  try {
    await adapter.connect({
      accessToken: conn.accessToken,
      workspaceId: conn.workspaceId,
      workspaceName: conn.workspaceName,
    });

    workerLogger.info({ userId, pageCount: ingestedPages.length },
      '🔄 [Notion] Starting incremental sync...');

    const updatedIngestedPages = [...ingestedPages];

    for (let i = 0; i < ingestedPages.length; i++) {
      const page = ingestedPages[i];

      try {
        const content = await adapter.extractPageContent(page.pageId);
        const currentEditedAt = content.metadata.lastEditedAt;

        if (currentEditedAt && currentEditedAt !== page.lastEditedAt) {
          await persistPageToDataSignals(userId, {
            pageId: content.pageId,
            title: content.title,
            content: content.content,
            wordCount: content.wordCount,
            metadata: {
              ...content.metadata,
              block_count: content.blockCount,
              sub_pages: content.subPages.length,
            },
          });

          updatedIngestedPages[i] = {
            ...page,
            title: content.title,
            lastEditedAt: currentEditedAt,
            wordCount: content.wordCount,
          };

          changesDetected++;
        }
      } catch (err: any) {
        if (err.message?.includes('not_found') || err.message?.includes('no_permission')) {
          workerLogger.warn({ pageId: page.pageId, title: page.title },
            '⚠️ [Notion] Page no longer accessible');
        }
      }

      await job.updateProgress(Math.floor(((i + 1) / ingestedPages.length) * 100));
    }

    const currentInterval = conn.data?.adaptive_interval_minutes || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = conn.data?.sync_streak || { type: 'none', count: 0 };
    const { intervalMinutes, streak } = computeAdaptiveInterval(
      currentInterval, changesDetected > 0, currentStreak
    );

    await updateConnectionData(userId, {
      ingested_pages: updatedIngestedPages,
      last_incremental_sync: new Date().toISOString(),
      adaptive_interval_minutes: intervalMinutes,
      sync_streak: streak,
      last_sync_stats: {
        pages_checked: ingestedPages.length,
        changes_detected: changesDetected,
        strategy: 'incremental',
      },
    });

    await scheduleNextSync('connection', conn.id, intervalMinutes);

    workerLogger.info({
      userId, pagesChecked: ingestedPages.length,
      changes: changesDetected, nextInterval: intervalMinutes,
    }, `✅ [Notion] Incremental sync: ${changesDetected} changes`);

  } finally {
    adapter.disconnect();
  }
}

async function handleFullSync(
  userId: string, job: Job<NotionJobData>
): Promise<void> {
  await handleDiscovery(userId, job);

  const conn = await getConnection(userId);
  if (!conn) return;

  const ingestedPages = conn.data?.ingested_pages as Array<{ pageId: string }> | undefined;
  if (ingestedPages && ingestedPages.length > 0) {
    const pageIds = ingestedPages.map(p => p.pageId);
    await handleIngestPages(userId, pageIds, job);
  }
}

/**
 * v3.0: Single DELETE instead of SELECT + batch loop.
 * Before: 1000 signals = 1 SELECT + 10 DELETEs = 11 HTTP requests
 * After:  1 SQL query regardless of count
 */
async function handleCleanup(userId: string): Promise<void> {
  const deleted = await workerDb.deleteDataSignalsByPattern(
    userId, `notion:${userId}:%`
  );

  if (deleted > 0) {
    workerLogger.info({ userId, deleted },
      `✅ [Notion] Cleaned up ${deleted} data_signals`);
  }

  await updateConnectionData(userId, {
    ingested_pages: null,
    last_ingestion: null,
    last_incremental_sync: null,
    adaptive_interval_minutes: null,
    sync_streak: null,
  });
}

// ============================================================================
// MAIN PROCESSOR
// ============================================================================

async function processJob(job: Job<NotionJobData>): Promise<void> {
  const { userId, jobType, pageIds } = job.data;

  workerLogger.info({ userId, jobType, service: SERVICE_TYPE },
    `🔄 [Notion] Starting ${jobType} job`);

  try {
    switch (jobType) {
      case 'discovery':
        await handleDiscovery(userId, job);
        break;
      case 'ingest_pages':
        await handleIngestPages(userId, pageIds || [], job);
        break;
      case 'full_sync':
        await handleFullSync(userId, job);
        break;
      case 'incremental_sync':
        await handleIncrementalSync(userId, job);
        break;
      case 'cleanup':
        await handleCleanup(userId);
        break;
      default:
        workerLogger.warn({ jobType }, '[Notion] Unknown job type');
    }
  } catch (err: any) {
    try {
      await updateConnectionData(userId, {
        last_error: { message: err.message?.substring(0, 300), at: new Date().toISOString() },
      });
    } catch { /* ignore */ }
    throw err;
  }
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function startNotionWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.NOTION_POLLING_CONCURRENCY || '2', 10),
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, jobType: job.data.jobType },
      '✅ [Notion] Job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType },
      '❌ [Notion] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, '[Notion] Worker error');
  });

  workerLogger.info('🔄 [Notion] Worker started');
  return worker;
}

export default startNotionWorker;