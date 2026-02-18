// app/api/integrations/notion/pages/route.ts
/**
 * Notion Page Browser & Ingestion API v2.0 — DATASETS PARADIGM
 *
 * v2.0 CHANGES:
 * - REPLACED data_signals writes with DatasetWriter (inline ingestion)
 * - persistPageInline → DatasetWriter.writeDataset() with SNAPSHOT
 * - Single dataset "notion_pages" per user
 * - Accept outputFolder in PUT body and persist to connection data
 * - FIX: Filter out pages with undefined/invalid IDs before extraction
 *
 * GET  → Browse workspace pages / search
 * PUT  → Save selection + ingest via DatasetWriter
 * POST → Force re-discovery (clear cache)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { NotionAdapter } from '@/lib/workers/adapters/cloud/notion-adapter';
import { DatasetWriter, ColumnSchema } from '@/lib/workers/polling/dataset-writer';
import { prepareForPersist } from '@/lib/workers/utils/content-cleaner';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// CONSTANTS
// ============================================================================

const NOTION_QUEUE = 'notion-polling';
const PAGE_CATALOG_TTL = 10 * 60 * 1000;
const MAX_INLINE_INGEST = 30;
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

// ============================================================================
// TYPES
// ============================================================================

interface SelectedPage {
  id: string;
  title: string;
  type: 'page' | 'database';
  icon?: string;
  lastEditedAt?: string;
}

// ============================================================================
// HELPERS
// ============================================================================

async function getNotionConnection(userId: string): Promise<{
  accessToken: string;
  workspaceId?: string;
  workspaceName?: string;
  data: Record<string, any>;
} | null> {
  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('access_token, workspace_id, workspace_name, data')
    .eq('user_id', userId)
    .eq('service_type', 'notion')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn || !conn.access_token) return null;

  return {
    accessToken: conn.access_token,
    workspaceId: conn.workspace_id,
    workspaceName: conn.workspace_name,
    data: (conn.data as Record<string, any>) || {},
  };
}

async function updateConnectionData(
  userId: string, updates: Record<string, any>
): Promise<void> {
  const { data: conn } = await supabaseAdmin
    .from('api_connections')
    .select('data')
    .eq('user_id', userId)
    .eq('service_type', 'notion')
    .single();

  const existing = (conn?.data as Record<string, any>) || {};

  await supabaseAdmin
    .from('api_connections')
    .update({
      data: { ...existing, ...updates },
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('service_type', 'notion');
}

function buildPageRow(doc: {
  pageId: string; title: string; content: string;
  wordCount: number; metadata: Record<string, any>;
}): Record<string, any> {
  const { content: cleanContent } = prepareForPersist(
    'Notion', 'page', doc.content,
    { word_count: doc.wordCount, page_title: doc.title },
    doc.wordCount
  );
  return {
    page_id: doc.pageId,
    title: doc.title,
    content: cleanContent,
    word_count: doc.wordCount,
    last_edited_at: doc.metadata?.lastEditedAt || null,
    url: doc.metadata?.url || null,
    block_count: doc.metadata?.block_count || 0,
    sub_pages: doc.metadata?.sub_pages || 0,
  };
}

// ============================================================================
// GET — Browse pages (UNCHANGED)
// ============================================================================

export async function GET(request: NextRequest) {
  try {
    const userId = request.nextUrl.searchParams.get('userId');
    const parentId = request.nextUrl.searchParams.get('parentId') || undefined;
    const query = request.nextUrl.searchParams.get('query') || undefined;
    const cursor = request.nextUrl.searchParams.get('cursor') || undefined;

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    const conn = await getNotionConnection(userId);
    if (!conn) {
      return NextResponse.json(
        { status: 'disconnected', error: 'Notion not connected. Please reconnect.' },
        { status: 401 },
      );
    }

    // Use cached catalog for root
    if (!parentId && !query && !cursor && conn.data.page_catalog) {
      const discoveredAt = conn.data.discovered_at;
      const catalogAge = discoveredAt ? Date.now() - new Date(discoveredAt).getTime() : Infinity;

      if (catalogAge < PAGE_CATALOG_TTL) {
        return NextResponse.json({
          status: 'ready',
          pages: conn.data.page_catalog,
          workspaceName: conn.workspaceName,
          selectedPages: conn.data.selected_pages || [],
          ingestedPages: conn.data.ingested_pages || [],
          cached: true,
          hasMore: false,
        });
      }
    }

    // Live search/browse
    const adapter = new NotionAdapter();
    await adapter.connect({
      accessToken: conn.accessToken,
      workspaceId: conn.workspaceId,
      workspaceName: conn.workspaceName,
    });

    const result = await adapter.searchPages({
      parentId, query, cursor, pageSize: 50,
    });

    // Cache root catalog
    if (!parentId && !query && !cursor) {
      await updateConnectionData(userId, {
        page_catalog: result.pages.map((p: any) => ({
          id: p.id, title: p.title, type: p.type, icon: p.icon,
          parentType: p.parentType, parentId: p.parentId,
          lastEditedAt: p.lastEditedAt, hasChildren: p.hasChildren,
        })),
        discovered_at: new Date().toISOString(),
        discovery_status: 'complete',
      });
    }

    adapter.disconnect();

    return NextResponse.json({
      status: 'ready',
      pages: result.pages,
      workspaceName: conn.workspaceName,
      selectedPages: conn.data.selected_pages || [],
      ingestedPages: conn.data.ingested_pages || [],
      hasMore: result.hasMore,
      nextCursor: result.nextCursor,
      cached: false,
    });
  } catch (err: any) {
    if (err.message?.includes('unauthorized')) {
      return NextResponse.json(
        { status: 'expired', error: 'Notion token expired. Please reconnect.' },
        { status: 401 },
      );
    }
    return NextResponse.json(
      { status: 'error', error: err.message || 'Browse failed' },
      { status: 500 },
    );
  }
}

// ============================================================================
// PUT — Save selection and ingest via DatasetWriter (v2.0)
// ============================================================================

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedPages, outputFolder } = body as {
      userId: string;
      selectedPages: SelectedPage[];
      outputFolder?: { projectId: string; folderId: string; folderPath?: string };
    };

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }
    if (!Array.isArray(selectedPages) || selectedPages.length === 0) {
      return NextResponse.json({ error: 'selectedPages[] required' }, { status: 400 });
    }
    if (selectedPages.length > 100) {
      return NextResponse.json(
        { error: `Maximum 100 pages allowed. You selected ${selectedPages.length}.` },
        { status: 400 },
      );
    }

    // 1. Get connection
    const conn = await getNotionConnection(userId);
    if (!conn) {
      return NextResponse.json({ error: 'Notion not connected.' }, { status: 401 });
    }

    console.log(`[Notion Ingest] outputFolder from body:`, JSON.stringify(outputFolder || null));
    console.log(`[Notion Ingest] output_folder in conn.data:`, JSON.stringify(conn.data.output_folder || null));

    // 2. Persist outputFolder to connection data if provided
    //    Also read it back from conn.data if not in body (already saved via sync-config)
    const effectiveOutputFolder = outputFolder || conn.data.output_folder;
    if (effectiveOutputFolder && !conn.data.output_folder) {
      await updateConnectionData(userId, { output_folder: effectiveOutputFolder });
      conn.data.output_folder = effectiveOutputFolder;
    } else if (!conn.data.output_folder && effectiveOutputFolder) {
      conn.data.output_folder = effectiveOutputFolder;
    }

    console.log(`[Notion Ingest] effective output_folder:`, JSON.stringify(conn.data.output_folder || null));

    // 3. Save selection
    await updateConnectionData(userId, {
      selected_pages: selectedPages.map(p => ({
        id: p.id, title: p.title, type: p.type, icon: p.icon,
      })),
      pages_selected_at: new Date().toISOString(),
      ingestion_status: 'in_progress',
    });

    // 4. Filter out pages with invalid IDs (FIX for undefined pageId bug)
    const validPages = selectedPages.filter(p => p.id && p.id !== 'undefined' && p.id.length > 8);
    if (validPages.length === 0) {
      return NextResponse.json({
        error: 'No valid page IDs found in selection. Please re-select pages.',
      }, { status: 400 });
    }

    const pageIds = validPages.map(p => p.id);

    if (pageIds.length <= MAX_INLINE_INGEST) {
      // ── INLINE INGESTION via DatasetWriter (v2.0) ──
      console.log(`[Notion Ingest] Inline ingestion of ${pageIds.length} pages via DatasetWriter...`);

      const adapter = new NotionAdapter();
      await adapter.connect({
        accessToken: conn.accessToken,
        workspaceId: conn.workspaceId,
        workspaceName: conn.workspaceName,
      });

      const extracted = await adapter.extractMultiplePages(pageIds);
      adapter.disconnect();

      // Build dataset rows
      const rows: Record<string, any>[] = [];
      const itemResults: Array<{
        id: string; title: string; words: number; success: boolean;
      }> = [];

      for (const doc of extracted) {
        try {
          const row = buildPageRow(doc);
          if (row.content && row.content.length >= 30) {
            rows.push(row);
            itemResults.push({ id: doc.pageId, title: doc.title, words: doc.wordCount, success: true });
          } else {
            itemResults.push({ id: doc.pageId, title: doc.title, words: 0, success: false });
          }
        } catch {
          itemResults.push({ id: doc.pageId, title: doc.title, words: 0, success: false });
        }
      }

      // Write to dataset via DatasetWriter
      // Re-read connection data to get latest output_folder (may have been saved by sync-config PUT)
      const freshConn = await getNotionConnection(userId);
      const writerData = { ...(freshConn?.data || conn.data) };
      // Also inject from request body as fallback
      if (!writerData.output_folder && outputFolder) {
        writerData.output_folder = outputFolder;
      }

      console.log(`[Notion Ingest] Writer data output_folder:`, JSON.stringify(writerData.output_folder || null));

      const writer = new DatasetWriter(userId, null, 'notion');
      await writer.init(writerData);

      // Write ONE dataset per page (each appears as its own file in Projects)
      if (rows.length > 0 && writer.hasOutputFolder) {
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const result = itemResults[i];
          const pageName = `notion_${row.page_id}`;
          const displayName = result?.title || row.title || 'Untitled';
          await writer.writeDataset(pageName, NOTION_SCHEMA, [row], 'SNAPSHOT', {
            job_type: 'inline_ingest', pages_persisted: 1,
            display_name: displayName,
            content_type: 'page',
          });
        }
        console.log(`[Notion Ingest] ✅ ${rows.length} pages → ${rows.length} datasets`);
      } else if (!writer.hasOutputFolder) {
        console.warn(`[Notion Ingest] ⚠️ No output folder. ${rows.length} pages extracted but not persisted.`);
      }

      const pagesIngested = itemResults.filter(r => r.success).length;
      const errors = itemResults.filter(r => !r.success).length;

      // Save ingestion results
      const ingestedPages = extracted
        .filter((_, i) => itemResults[i]?.success)
        .map(d => ({
          pageId: d.pageId, title: d.title,
          lastEditedAt: d.metadata.lastEditedAt, wordCount: d.wordCount,
        }));

      await updateConnectionData(userId, {
        ingested_pages: ingestedPages,
        ingestion_status: 'completed',
        last_ingestion: {
          at: new Date().toISOString(),
          pagesIngested,
          pagesRequested: pageIds.length,
          errors,
        },
        last_full_sync: new Date().toISOString(),
        adaptive_interval_minutes: 45,
        sync_streak: { type: 'none', count: 0 },
      });

      // Schedule incremental sync
      try {
        const queue = new Queue(NOTION_QUEUE, { connection: getRedisConnection() });
        await queue.add(`notion-first-sync-${userId}`, {
          userId, jobType: 'incremental_sync', serviceType: 'notion',
        }, {
          delay: 45 * 60 * 1000,
          jobId: `notion-incremental-${userId}`,
          priority: 3,
          removeOnComplete: true,
        });
      } catch { /* scheduler will pick it up */ }

      return NextResponse.json({
        success: true,
        pagesIngested,
        totalErrors: errors,
        itemResults,
        message: `${pagesIngested} page${pagesIngested !== 1 ? 's' : ''} synced to dataset.`,
      });

    } else {
      // ── WORKER-BASED INGESTION (async for large batches) ──
      const queue = new Queue(NOTION_QUEUE, { connection: getRedisConnection() });
      await queue.add(`notion-ingest-${userId}`, {
        userId, jobType: 'ingest_pages', pageIds, serviceType: 'notion',
        triggeredAt: new Date().toISOString(),
      }, { priority: 1, removeOnComplete: true });

      return NextResponse.json({
        success: true, async: true,
        message: `${pageIds.length} pages queued for ingestion.`,
      });
    }
  } catch (err: any) {
    console.error('[Notion Ingest] PUT error:', err);
    if (err.message?.includes('unauthorized')) {
      return NextResponse.json({ error: 'Notion token expired.' }, { status: 401 });
    }
    return NextResponse.json({ error: err.message || 'Ingestion failed' }, { status: 500 });
  }
}

// ============================================================================
// POST — Force re-discovery (UNCHANGED)
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const { userId } = await request.json();
    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    await updateConnectionData(userId, {
      page_catalog: null, discovered_at: null, discovery_status: null,
    });

    try {
      const queue = new Queue(NOTION_QUEUE, { connection: getRedisConnection() });
      await queue.add(`notion-rediscover-${userId}`, {
        userId, jobType: 'discovery', serviceType: 'notion',
        triggeredAt: new Date().toISOString(),
      }, { priority: 1, removeOnComplete: true });
    } catch { /* worker will handle it */ }

    return NextResponse.json({
      success: true, message: 'Catalog cache cleared. Re-discovery in progress.',
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}