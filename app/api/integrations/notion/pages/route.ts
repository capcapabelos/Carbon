// app/api/integrations/notion/pages/route.ts
/**
 * Notion Page Browser & Ingestion API
 *
 * Navigable page browser — browse workspace pages, drill into sub-pages,
 * select pages for content ingestion into data_signals.
 *
 * GET  /api/integrations/notion/pages?userId=xxx
 *   → Returns root-level pages/databases from workspace
 *
 * GET  /api/integrations/notion/pages?userId=xxx&parentId=abc123
 *   → Returns child pages of a specific parent page
 *
 * GET  /api/integrations/notion/pages?userId=xxx&query=design
 *   → Searches workspace for pages matching query
 *
 * PUT  /api/integrations/notion/pages
 *   → Saves page selection and triggers content ingestion
 *
 * POST /api/integrations/notion/pages
 *   → Force re-discovery (clear cached page catalog)
 *
 * v1.0: Page browser with hierarchical navigation + inline ingestion
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { NotionAdapter } from '@/lib/workers/adapters/cloud/notion-adapter';
import { prepareForPersist } from '@/lib/workers/utils/content-cleaner';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// CONSTANTS
// ============================================================================

const NOTION_QUEUE = 'notion-polling';
const PAGE_CATALOG_TTL = 10 * 60 * 1000;  // 10 min cache
const MAX_INLINE_INGEST = 30;               // Max pages to ingest inline (vs via worker)
const MAX_CONTENT_LENGTH = 15_000;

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

// ============================================================================
// GET — Browse pages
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

    // 1. Get connection
    const conn = await getNotionConnection(userId);
    if (!conn) {
      return NextResponse.json(
        { status: 'disconnected', error: 'Notion not connected. Please reconnect.' },
        { status: 401 },
      );
    }

    // 2. If browsing root AND we have a fresh catalog, use it
    if (!parentId && !query && !cursor && conn.data.page_catalog) {
      const discoveredAt = conn.data.discovered_at;
      const catalogAge = discoveredAt ? Date.now() - new Date(discoveredAt).getTime() : Infinity;

      if (catalogAge < PAGE_CATALOG_TTL) {
        console.log(`[Notion Pages] Using cached catalog (${conn.data.page_catalog.length} pages)`);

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

    // 3. Live search/browse
    const adapter = new NotionAdapter();
    await adapter.connect({
      accessToken: conn.accessToken,
      workspaceId: conn.workspaceId,
      workspaceName: conn.workspaceName,
    });

    console.log(`[Notion Pages] Browsing ${parentId ? `children of ${parentId}` : 'workspace root'}...`);

    const result = await adapter.searchPages({
      parentId,
      query,
      cursor,
      pageSize: 50,
    });

    // If root browse, cache the catalog
    if (!parentId && !query && !cursor) {
      await updateConnectionData(userId, {
        page_catalog: result.pages.map(p => ({
          id: p.id,
          title: p.title,
          type: p.type,
          icon: p.icon,
          parentType: p.parentType,
          parentId: p.parentId,
          lastEditedAt: p.lastEditedAt,
          hasChildren: p.hasChildren,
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
    console.error('[Notion Pages] GET error:', err);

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
// PUT — Save selection and trigger ingestion
// ============================================================================

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedPages } = body as {
      userId: string;
      selectedPages: SelectedPage[];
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

    // 2. Save selection immediately
    await updateConnectionData(userId, {
      selected_pages: selectedPages.map(p => ({
        id: p.id,
        title: p.title,
        type: p.type,
        icon: p.icon,
      })),
      pages_selected_at: new Date().toISOString(),
      ingestion_status: 'in_progress',
    });

    // 3. Ingest inline if small batch, else dispatch to worker
    const pageIds = selectedPages.map(p => p.id);

    if (pageIds.length <= MAX_INLINE_INGEST) {
      // ── INLINE INGESTION (fast, synchronous response) ──
      console.log(`[Notion Ingest] Inline ingestion of ${pageIds.length} pages...`);

      const adapter = new NotionAdapter();
      await adapter.connect({
        accessToken: conn.accessToken,
        workspaceId: conn.workspaceId,
        workspaceName: conn.workspaceName,
      });

      const extracted = await adapter.extractMultiplePages(pageIds);
      adapter.disconnect();

      let pagesIngested = 0;
      let errors = 0;
      const itemResults: Array<{
        id: string; title: string; words: number; success: boolean;
      }> = [];

      for (const doc of extracted) {
        try {
          await persistPageInline(userId, doc);
          pagesIngested++;
          itemResults.push({
            id: doc.pageId,
            title: doc.title,
            words: doc.wordCount,
            success: true,
          });
        } catch (err: any) {
          errors++;
          itemResults.push({
            id: doc.pageId,
            title: doc.title,
            words: 0,
            success: false,
          });
        }
      }

      // Save ingestion results
      const ingestedPages = extracted
        .filter((_, i) => itemResults[i].success)
        .map(d => ({
          pageId: d.pageId,
          title: d.title,
          lastEditedAt: d.metadata.lastEditedAt,
          wordCount: d.wordCount,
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
        // Enable scheduling
        last_full_sync: new Date().toISOString(),
        adaptive_interval_minutes: 45,
        sync_streak: { type: 'none', count: 0 },
      });

      // Schedule first incremental sync
      try {
        const queue = new Queue(NOTION_QUEUE, { connection: getRedisConnection() });
        await queue.add(`notion-first-sync-${userId}`, {
          userId,
          jobType: 'incremental_sync',
          serviceType: 'notion',
        }, {
          delay: 45 * 60 * 1000,
          jobId: `notion-incremental-${userId}`,
          priority: 3,
          removeOnComplete: true,
        });
      } catch { /* scheduler will pick it up anyway */ }

      console.log(`[Notion Ingest] ✅ ${pagesIngested} pages, ${errors} errors`);

      return NextResponse.json({
        success: true,
        pagesIngested,
        totalErrors: errors,
        itemResults,
        message: `${pagesIngested} page${pagesIngested !== 1 ? 's' : ''} learned.`,
      });

    } else {
      // ── WORKER-BASED INGESTION (async for large batches) ──
      const queue = new Queue(NOTION_QUEUE, { connection: getRedisConnection() });
      await queue.add(`notion-ingest-${userId}`, {
        userId,
        jobType: 'ingest_pages',
        pageIds,
        serviceType: 'notion',
        triggeredAt: new Date().toISOString(),
      }, {
        priority: 1,
        removeOnComplete: true,
      });

      return NextResponse.json({
        success: true,
        async: true,
        message: `${pageIds.length} pages queued for ingestion. This will complete in the background.`,
      });
    }

  } catch (err: any) {
    console.error('[Notion Ingest] PUT error:', err);

    if (err.message?.includes('unauthorized')) {
      return NextResponse.json({ error: 'Notion token expired. Please reconnect.' }, { status: 401 });
    }

    return NextResponse.json({ error: err.message || 'Ingestion failed' }, { status: 500 });
  }
}

// ============================================================================
// INLINE PERSIST — Used during synchronous ingestion
// ============================================================================

async function persistPageInline(
  userId: string,
  doc: { pageId: string; title: string; content: string; wordCount: number; metadata: Record<string, any> }
): Promise<void> {
  const { content: cleanContent, summary, metadata: cleanMeta } = prepareForPersist(
    'Notion', 'page', doc.content, {
      ...doc.metadata,
      word_count: doc.wordCount,
      page_title: doc.title,
    }, doc.wordCount
  );

  // Skip near-empty pages
  if (cleanContent.length < 30) return;

  const entities: Record<string, any> = {
    people: [], organizations: [], dates: [], references: [],
  };

  const dateMatches = cleanContent.match(/\d{4}-\d{2}-\d{2}/g);
  if (dateMatches) entities.dates = [...new Set(dateMatches)].slice(0, 10);

  let richness = 5;
  if (cleanContent.length > 1000) richness += 1;
  if (cleanContent.length > 3000) richness += 1;
  if (doc.wordCount > 500) richness += 1;
  richness = Math.min(10, Math.max(1, richness));

  // Source ID: notion:{userId}:page:{pageId}
  const sourceId = `notion:${userId}:page:${doc.pageId}`;
  const safe = doc.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').substring(0, 40);
  const sourceTable = `notion_${safe || 'page'}`;

  const { error } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId,
    source_table: sourceTable,
    source_id: sourceId,
    category: 'DOCUMENT',
    richness_score: richness,
    summary: doc.wordCount > 0 ? `"${doc.title}" — ${doc.wordCount} words` : summary,
    raw_intent: 'Notion page sync',
    entities,
    extraction_confidence: 0.95,
    raw_content: cleanContent,
    status: 'indexed',
    metadata: {
      ...cleanMeta,
      notion_page_id: doc.pageId,
      notion_url: doc.metadata.url,
    },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (error && error.code !== '23505') throw error;
}

// ============================================================================
// POST — Force re-discovery (clear catalog cache)
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    // Clear cached catalog
    await updateConnectionData(userId, {
      page_catalog: null,
      discovered_at: null,
      discovery_status: null,
    });

    // Dispatch discovery job
    try {
      const queue = new Queue(NOTION_QUEUE, { connection: getRedisConnection() });
      await queue.add(`notion-rediscover-${userId}`, {
        userId,
        jobType: 'discovery',
        serviceType: 'notion',
        triggeredAt: new Date().toISOString(),
      }, {
        priority: 1,
        removeOnComplete: true,
      });
    } catch { /* worker will handle it */ }

    return NextResponse.json({
      success: true,
      message: 'Catalog cache cleared. Re-discovery in progress.',
    });

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}