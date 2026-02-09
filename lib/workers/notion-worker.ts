// lib/workers/notion-worker.ts
/**
 * Notion Worker v1.0
 *
 * IMPORTANT DIFFERENCE from Cloudflare/HubSpot/Figma workers:
 * Those workers extract ALL data automatically after connect.
 * Notion requires user selection — the user picks which pages to ingest
 * via the UI (NotionPageSelectorModal → pages/ API route).
 *
 * FLOW:
 * ┌────────────────────────────────────────────────────────────────┐
 * │ 1. CONNECT (OAuth callback)                                   │
 * │    → Token stored in api_connections                           │
 * │    → Discovery job dispatched to this worker                   │
 * │                                                                │
 * │ 2. DISCOVERY (this worker)                                    │
 * │    → Scan workspace for all pages/databases                    │
 * │    → Save page list to api_connections.data                    │
 * │    → User can now browse and select pages in the modal         │
 * │                                                                │
 * │ 3. INGEST (pages/ API route)                                  │
 * │    → User selects pages → route calls this worker              │
 * │    → Extract content from selected pages                       │
 * │    → Persist to data_signals (one row per page)                │
 * │                                                                │
 * │ 4. INCREMENTAL SYNC (scheduler)                               │
 * │    → Re-extract only previously selected pages                 │
 * │    → Detect changes via last_edited_time comparison            │
 * │    → Adaptive backoff based on change frequency                │
 * └────────────────────────────────────────────────────────────────┘
 *
 * JOB TYPES:
 * - discovery: Scan workspace, save page catalog
 * - ingest_pages: Extract content from specific page IDs
 * - incremental_sync: Re-extract previously ingested pages if changed
 * - full_sync: Re-discover + re-extract all ingested pages
 * - cleanup: Delete all data_signals for user
 */

import { Queue, Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import supabaseAdmin from '@/lib/db/client';
import { NotionAdapter, NotionCredentials, NotionExtractedData } from './adapters/cloud/notion-adapter';
import { prepareForPersist } from './utils/content-cleaner';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'notion-polling';
const SERVICE_TYPE = 'notion';

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 45,    // Notion pages change less than CRM
  MIN_INTERVAL_MINUTES: 15,
  MAX_INTERVAL_MINUTES: 720,       // 12 hours max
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
  /** For ingest_pages: specific page IDs to extract */
  pageIds?: string[];
}

interface SyncStreak {
  type: 'no_changes' | 'with_changes' | 'none';
  count: number;
}

// ============================================================================
// CONNECTION HELPERS
// ============================================================================

/**
 * Get Notion access token from api_connections.
 * Notion uses OAuth → token is in api_connections, NOT user_credentials.
 */
async function getConnection(userId: string): Promise<{
  id: string;
  accessToken: string;
  workspaceId?: string;
  workspaceName?: string;
  data?: Record<string, any>;
} | null> {
  const { data, error } = await supabaseAdmin
    .from('api_connections')
    .select('id, access_token, workspace_id, workspace_name, data')
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE)
    .eq('connection_status', 'connected')
    .single();

  if (error || !data || !data.access_token) {
    workerLogger.error({ userId, error }, '[Notion] Connection not found');
    return null;
  }

  return {
    id: data.id,
    accessToken: data.access_token,
    workspaceId: data.workspace_id,
    workspaceName: data.workspace_name,
    data: (data.data as Record<string, any>) || {},
  };
}

async function updateConnectionData(
  userId: string, updates: Record<string, any>
): Promise<void> {
  const { data: conn } = await supabaseAdmin
    .from('api_connections')
    .select('data')
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE)
    .single();

  const existingData = (conn?.data as Record<string, any>) || {};
  const newData = { ...existingData, ...updates };

  await supabaseAdmin
    .from('api_connections')
    .update({
      data: newData,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('service_type', SERVICE_TYPE);
}

// ============================================================================
// STABLE SOURCE IDS
// ============================================================================

function stableSourceId(userId: string, pageId: string): string {
  return `notion:${userId}:page:${pageId}`;
}

function stableSourceTable(pageTitle: string): string {
  // Normalize title to a safe table name
  const safe = pageTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 40);
  return `notion_${safe || 'page'}`;
}

// ============================================================================
// data_signals PERSISTENCE
// ============================================================================

async function persistPageToDataSignals(
  userId: string,
  extracted: NotionExtractedData
): Promise<void> {
  const { content: cleanContent, summary, metadata: cleanMeta } = prepareForPersist(
    'Notion', 'page', extracted.content, {
      ...extracted.metadata,
      word_count: extracted.wordCount,
      page_title: extracted.title,
    }, extracted.wordCount
  );

  // If content is essentially empty after cleaning, skip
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

  const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId,
    source_table: stableSourceTable(extracted.title),
    source_id: stableSourceId(userId, extracted.pageId),
    category: 'DOCUMENT',
    richness_score: richness,
    summary: customSummary,
    raw_intent: `Notion page sync`,
    entities,
    extraction_confidence: 0.95,
    raw_content: cleanContent,
    status: 'indexed',
    metadata: {
      ...cleanMeta,
      notion_page_id: extracted.pageId,
      notion_url: extracted.metadata.url,
    },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (persistError && persistError.code !== '23505') {
    throw persistError;
  }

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

/**
 * DISCOVERY — Scan workspace for all pages/databases.
 * Saves page catalog to api_connections.data for the UI modal.
 */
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

    // Save discovery results to api_connections.data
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
      userId,
      pages: discovery.totalPages,
      databases: discovery.totalDatabases,
    }, '✅ [Notion] Discovery complete');

    await job.updateProgress(100);
  } finally {
    adapter.disconnect();
  }
}

/**
 * INGEST PAGES — Extract content from specific user-selected pages.
 * Called by the pages/ API route after user selects pages.
 */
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

    // Save which pages are ingested (for incremental sync)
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
      // Enable scheduling after first ingestion
      last_full_sync: new Date().toISOString(),
      adaptive_interval_minutes: ADAPTIVE.DEFAULT_INTERVAL_MINUTES,
      sync_streak: { type: 'none', count: 0 } as SyncStreak,
    });

    // Schedule first incremental sync
    await scheduleNextSync({ userId, jobType: 'incremental_sync' },
      ADAPTIVE.DEFAULT_INTERVAL_MINUTES);

    workerLogger.info({ userId, persisted, requested: pageIds.length },
      '✅ [Notion] Page ingestion complete');

  } finally {
    adapter.disconnect();
  }
}

/**
 * INCREMENTAL SYNC — Re-extract pages that have changed since last sync.
 * Only processes pages the user previously selected.
 */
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
        // Check if page was edited since last sync
        const content = await adapter.extractPageContent(page.pageId);
        const currentEditedAt = content.metadata.lastEditedAt;

        if (currentEditedAt && currentEditedAt !== page.lastEditedAt) {
          // Page changed — re-persist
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
        // Page might have been deleted or access revoked
        if (err.message?.includes('not_found') || err.message?.includes('no_permission')) {
          workerLogger.warn({ pageId: page.pageId, title: page.title },
            '⚠️ [Notion] Page no longer accessible');
        }
      }

      await job.updateProgress(Math.floor(((i + 1) / ingestedPages.length) * 100));
    }

    // Update adaptive interval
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

    // Schedule next sync
    await scheduleNextSync({ userId, jobType: 'incremental_sync' }, intervalMinutes);

    workerLogger.info({
      userId, pagesChecked: ingestedPages.length,
      changes: changesDetected, nextInterval: intervalMinutes,
    }, `✅ [Notion] Incremental sync: ${changesDetected} changes`);

  } finally {
    adapter.disconnect();
  }
}

/**
 * FULL SYNC — Re-discover workspace + re-extract all ingested pages.
 */
async function handleFullSync(
  userId: string, job: Job<NotionJobData>
): Promise<void> {
  // Re-discover
  await handleDiscovery(userId, job);

  // Re-extract all ingested pages
  const conn = await getConnection(userId);
  if (!conn) return;

  const ingestedPages = conn.data?.ingested_pages as Array<{ pageId: string }> | undefined;
  if (ingestedPages && ingestedPages.length > 0) {
    const pageIds = ingestedPages.map(p => p.pageId);
    await handleIngestPages(userId, pageIds, job);
  }
}

/**
 * CLEANUP — Delete all data_signals for this user's Notion.
 */
async function handleCleanup(userId: string): Promise<void> {
  const { data: signals } = await supabaseAdmin
    .from('data_signals')
    .select('id')
    .eq('user_id', userId)
    .like('source_id', `notion:${userId}:%`);

  if (signals && signals.length > 0) {
    for (let i = 0; i < signals.length; i += 100) {
      const batch = signals.slice(i, i + 100).map(s => s.id);
      await supabaseAdmin.from('data_signals').delete().in('id', batch);
    }
    workerLogger.info({ userId, deleted: signals.length },
      `✅ [Notion] Cleaned up ${signals.length} data_signals`);
  }

  // Clear ingestion data from connection
  await updateConnectionData(userId, {
    ingested_pages: null,
    last_ingestion: null,
    last_incremental_sync: null,
    adaptive_interval_minutes: null,
    sync_streak: null,
  });
}

// ============================================================================
// SCHEDULING
// ============================================================================

async function scheduleNextSync(
  jobData: Pick<NotionJobData, 'userId' | 'jobType'>,
  intervalMinutes: number
): Promise<void> {
  const delayMs = intervalMinutes * 60 * 1000;
  const jobId = `notion-incremental-${jobData.userId}`;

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

    workerLogger.info({ nextSync: new Date(Date.now() + delayMs).toISOString(), intervalMinutes },
      `⏰ [Notion] Next sync in ${intervalMinutes}min`);
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.warn({ error: err.message }, '⚠️ [Notion] Failed to schedule next sync');
    }
  }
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
    // Save error to connection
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