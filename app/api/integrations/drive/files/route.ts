// app/api/integrations/drive/files/route.ts
/**
 * Google Drive File Browser & Ingestion API
 *
 * Navigate Drive folder tree, select files for content ingestion.
 *
 * GET  /api/integrations/drive/files?userId=xxx
 *   → Root-level files and folders
 *
 * GET  /api/integrations/drive/files?userId=xxx&folderId=abc123
 *   → Children of a specific folder
 *
 * GET  /api/integrations/drive/files?userId=xxx&query=report
 *   → Full-text search across Drive
 *
 * PUT  /api/integrations/drive/files
 *   → Save selection and trigger content ingestion
 *
 * POST /api/integrations/drive/files
 *   → Force re-discovery (clear cache)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { DriveAdapter, DriveCredentials } from '@/lib/workers/adapters/cloud/drive-adapter';
import { prepareForPersist } from '@/lib/workers/utils/content-cleaner';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const DRIVE_QUEUE = 'drive-polling';
const FILE_CATALOG_TTL = 10 * 60 * 1000; // 10min cache
const MAX_INLINE_INGEST = 25;

// ============================================================================
// TYPES
// ============================================================================

interface SelectedFile {
  id: string;
  name: string;
  mimeType: string;
  icon?: string;
  fileTypeLabel?: string;
  modifiedTime?: string;
}

// ============================================================================
// HELPERS
// ============================================================================

async function getDriveConnection(userId: string): Promise<{
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  data: Record<string, any>;
} | null> {
  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('access_token, refresh_token, expires_at, data')
    .eq('user_id', userId)
    .eq('service_type', 'drive')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn || !conn.access_token) return null;

  return {
    accessToken: conn.access_token,
    refreshToken: conn.refresh_token || undefined,
    expiresAt: conn.expires_at || undefined,
    data: (conn.data as Record<string, any>) || {},
  };
}

function buildCredentials(conn: {
  accessToken: string; refreshToken?: string; expiresAt?: string;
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
    .from('api_connections').select('data')
    .eq('user_id', userId).eq('service_type', 'drive').single();

  const existing = (conn?.data as Record<string, any>) || {};
  await supabaseAdmin.from('api_connections')
    .update({ data: { ...existing, ...updates }, updated_at: new Date().toISOString() })
    .eq('user_id', userId).eq('service_type', 'drive');
}

// ============================================================================
// GET — Browse files
// ============================================================================

export async function GET(request: NextRequest) {
  try {
    const userId = request.nextUrl.searchParams.get('userId');
    const folderId = request.nextUrl.searchParams.get('folderId') || undefined;
    const query = request.nextUrl.searchParams.get('query') || undefined;
    const pageToken = request.nextUrl.searchParams.get('pageToken') || undefined;

    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

    const conn = await getDriveConnection(userId);
    if (!conn) {
      return NextResponse.json({ status: 'disconnected', error: 'Drive not connected.' }, { status: 401 });
    }

    // Use cached catalog for root (no folder, no query, no pagination)
    if (!folderId && !query && !pageToken && conn.data.file_catalog) {
      const catalogAge = conn.data.discovered_at
        ? Date.now() - new Date(conn.data.discovered_at).getTime() : Infinity;

      if (catalogAge < FILE_CATALOG_TTL) {
        return NextResponse.json({
          status: 'ready', files: conn.data.file_catalog,
          email: conn.data.email,
          ingestedFiles: conn.data.ingested_files || [],
          cached: true, hasMore: false,
        });
      }
    }

    // Live browse
    const adapter = new DriveAdapter();
    await adapter.connect(buildCredentials(conn));

    const result = await adapter.listFiles({ folderId, query, pageToken, pageSize: 100 });

    // Cache root catalog
    if (!folderId && !query && !pageToken) {
      await updateConnectionData(userId, {
        file_catalog: result.files.map(f => ({
          id: f.id, name: f.name, mimeType: f.mimeType, type: f.type,
          icon: f.icon, size: f.size, modifiedTime: f.modifiedTime,
          extractable: f.extractable, fileTypeLabel: f.fileTypeLabel,
          hasChildren: f.hasChildren,
        })),
        discovered_at: new Date().toISOString(),
        discovery_status: 'complete',
      });
    }

    adapter.disconnect();

    return NextResponse.json({
      status: 'ready', files: result.files,
      folderName: result.folderName,
      email: conn.data.email,
      ingestedFiles: conn.data.ingested_files || [],
      hasMore: result.hasMore,
      nextPageToken: result.nextPageToken,
      cached: false,
    });

  } catch (err: any) {
    console.error('[Drive Files] GET error:', err);
    if (err.message?.includes('unauthorized')) {
      return NextResponse.json({ status: 'expired', error: 'Drive token expired.' }, { status: 401 });
    }
    return NextResponse.json({ status: 'error', error: err.message || 'Browse failed' }, { status: 500 });
  }
}

// ============================================================================
// PUT — Save selection and ingest
// ============================================================================

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedFiles } = body as { userId: string; selectedFiles: SelectedFile[] };

    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
    if (!Array.isArray(selectedFiles) || selectedFiles.length === 0) {
      return NextResponse.json({ error: 'selectedFiles[] required' }, { status: 400 });
    }
    if (selectedFiles.length > 100) {
      return NextResponse.json({ error: `Max 100 files. You selected ${selectedFiles.length}.` }, { status: 400 });
    }

    const conn = await getDriveConnection(userId);
    if (!conn) return NextResponse.json({ error: 'Drive not connected.' }, { status: 401 });

    await updateConnectionData(userId, {
      selected_files: selectedFiles.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType, icon: f.icon })),
      files_selected_at: new Date().toISOString(),
      ingestion_status: 'in_progress',
    });

    const fileMetas = selectedFiles.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType }));

    if (fileMetas.length <= MAX_INLINE_INGEST) {
      // ── INLINE INGESTION ──
      const adapter = new DriveAdapter();
      await adapter.connect(buildCredentials(conn));
      const extracted = await adapter.extractMultipleFiles(fileMetas);
      adapter.disconnect();

      let filesIngested = 0;
      let errors = 0;
      const itemResults: Array<{ id: string; title: string; words: number; success: boolean; type: string }> = [];

      for (const doc of extracted) {
        try {
          await persistFileInline(userId, doc);
          filesIngested++;
          itemResults.push({ id: doc.fileId, title: doc.fileName, words: doc.wordCount, success: true, type: doc.fileTypeLabel });
        } catch {
          errors++;
          itemResults.push({ id: doc.fileId, title: doc.fileName, words: 0, success: false, type: doc.fileTypeLabel });
        }
      }

      const ingestedFiles = extracted.filter((_, i) => itemResults[i].success).map(d => ({
        fileId: d.fileId, fileName: d.fileName, mimeType: d.mimeType,
        modifiedTime: d.modifiedTime, wordCount: d.wordCount,
      }));

      await updateConnectionData(userId, {
        ingested_files: ingestedFiles,
        ingestion_status: 'completed',
        last_ingestion: { at: new Date().toISOString(), filesIngested, filesRequested: fileMetas.length, errors },
        last_full_sync: new Date().toISOString(),
        adaptive_interval_minutes: 30,
        sync_streak: { type: 'none', count: 0 },
      });

      // Schedule first sync
      try {
        const queue = new Queue(DRIVE_QUEUE, { connection: getRedisConnection() });
        await queue.add(`drive-first-sync-${userId}`, {
          userId, jobType: 'incremental_sync', serviceType: 'drive',
        }, { delay: 30 * 60 * 1000, jobId: `drive-incremental-${userId}`, priority: 3, removeOnComplete: true });
      } catch { /**/ }

      return NextResponse.json({
        success: true, filesIngested, totalErrors: errors, itemResults,
        message: `${filesIngested} archivo${filesIngested !== 1 ? 's' : ''} aprendido${filesIngested !== 1 ? 's' : ''}.`,
      });

    } else {
      // ── ASYNC WORKER ──
      const queue = new Queue(DRIVE_QUEUE, { connection: getRedisConnection() });
      await queue.add(`drive-ingest-${userId}`, {
        userId, jobType: 'ingest_files', fileMetas, serviceType: 'drive',
        triggeredAt: new Date().toISOString(),
      }, { priority: 1, removeOnComplete: true });

      return NextResponse.json({
        success: true, async: true,
        message: `${fileMetas.length} archivos en cola para ingesta.`,
      });
    }
  } catch (err: any) {
    console.error('[Drive Ingest] PUT error:', err);
    if (err.message?.includes('unauthorized')) {
      return NextResponse.json({ error: 'Drive token expired.' }, { status: 401 });
    }
    return NextResponse.json({ error: err.message || 'Ingestion failed' }, { status: 500 });
  }
}

// ============================================================================
// INLINE PERSIST
// ============================================================================

async function persistFileInline(
  userId: string,
  doc: { fileId: string; fileName: string; content: string; wordCount: number; mimeType: string; fileTypeLabel: string; modifiedTime: string; metadata: Record<string, any> }
): Promise<void> {
  const { content: cleanContent, summary, metadata: cleanMeta } = prepareForPersist(
    'Google Drive', doc.fileTypeLabel, doc.content, {
      ...doc.metadata, word_count: doc.wordCount, file_name: doc.fileName, mime_type: doc.mimeType,
    }, doc.wordCount
  );
  if (cleanContent.length < 30) return;

  let richness = 5;
  if (cleanContent.length > 1000) richness++;
  if (cleanContent.length > 3000) richness++;
  if (doc.wordCount > 500) richness++;
  richness = Math.min(10, Math.max(1, richness));

  const sourceId = `drive:${userId}:file:${doc.fileId}`;
  const safe = doc.fileName.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').substring(0, 40);

  const { error } = await supabaseAdmin.from('data_signals').upsert({
    user_id: userId, source_table: `drive_${safe || 'file'}`, source_id: sourceId,
    category: 'DOCUMENT', richness_score: richness,
    summary: doc.wordCount > 0 ? `"${doc.fileName}" (${doc.fileTypeLabel}) — ${doc.wordCount} words` : summary,
    raw_intent: 'Google Drive file sync',
    entities: { people: [], organizations: [], dates: [], references: [] },
    extraction_confidence: 0.90, raw_content: cleanContent, status: 'indexed',
    metadata: { ...cleanMeta, drive_file_id: doc.fileId, drive_url: doc.metadata.webViewLink, mime_type: doc.mimeType },
  }, { onConflict: 'user_id, source_table, source_id' });

  if (error && error.code !== '23505') throw error;
}

// ============================================================================
// POST — Force re-discovery
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const { userId } = await request.json();
    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

    await updateConnectionData(userId, { file_catalog: null, discovered_at: null, discovery_status: null });

    try {
      const queue = new Queue(DRIVE_QUEUE, { connection: getRedisConnection() });
      await queue.add(`drive-rediscover-${userId}`, {
        userId, jobType: 'discovery', serviceType: 'drive', triggeredAt: new Date().toISOString(),
      }, { priority: 1, removeOnComplete: true });
    } catch { /**/ }

    return NextResponse.json({ success: true, message: 'Cache cleared. Re-discovery in progress.' });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}