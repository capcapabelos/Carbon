// app/api/integrations/drive/files/route.ts
/**
 * Google Drive File Browser & Ingestion API v2.0 — DATASETS PARADIGM
 *
 * v2.0 CHANGES:
 * - REPLACED data_signals writes with DatasetWriter (inline ingestion)
 * - persistFileInline → DatasetWriter.writeDataset() with SNAPSHOT
 * - Single dataset "drive_files" per user
 * - Accept outputFolder in PUT body and persist to connection data
 *
 * GET  → Browse root / folder / search
 * PUT  → Save selection + ingest via DatasetWriter
 * POST → Force re-discovery (clear cache)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { DriveAdapter, DriveCredentials } from '@/lib/workers/adapters/cloud/drive-adapter';
import { DatasetWriter, ColumnSchema } from '@/lib/workers/polling/dataset-writer';
import { prepareForPersist } from '@/lib/workers/utils/content-cleaner';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const DRIVE_QUEUE = 'drive-polling';
const FILE_CATALOG_TTL = 10 * 60 * 1000;
const MAX_INLINE_INGEST = 25;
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

function buildFileRow(doc: {
  fileId: string; fileName: string; content: string; wordCount: number;
  mimeType: string; fileTypeLabel: string; modifiedTime: string;
  metadata: Record<string, any>;
}): Record<string, any> {
  const { content: cleanContent } = prepareForPersist(
    'Google Drive', doc.fileTypeLabel, doc.content,
    { word_count: doc.wordCount, file_name: doc.fileName },
    doc.wordCount
  );
  return {
    file_id: doc.fileId,
    file_name: doc.fileName,
    content: cleanContent,
    word_count: doc.wordCount,
    mime_type: doc.mimeType,
    file_type_label: doc.fileTypeLabel,
    modified_time: doc.modifiedTime || null,
    web_view_link: doc.metadata?.webViewLink || null,
    size_bytes: doc.metadata?.size || null,
  };
}

// ============================================================================
// GET — Browse files (UNCHANGED)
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

    // Use cached catalog for root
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
        file_catalog: result.files.map((f: any) => ({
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
    if (err.message?.includes('unauthorized')) {
      return NextResponse.json({ status: 'expired', error: 'Drive token expired.' }, { status: 401 });
    }
    return NextResponse.json({ status: 'error', error: err.message || 'Browse failed' }, { status: 500 });
  }
}

// ============================================================================
// PUT — Save selection + ingest via DatasetWriter (v2.0)
// ============================================================================

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedFiles, outputFolder } = body as {
      userId: string;
      selectedFiles: SelectedFile[];
      outputFolder?: { projectId: string; folderId: string; folderPath?: string };
    };

    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
    if (!Array.isArray(selectedFiles) || selectedFiles.length === 0) {
      return NextResponse.json({ error: 'selectedFiles[] required' }, { status: 400 });
    }
    if (selectedFiles.length > 100) {
      return NextResponse.json({ error: `Max 100 files. You selected ${selectedFiles.length}.` }, { status: 400 });
    }

    const conn = await getDriveConnection(userId);
    if (!conn) return NextResponse.json({ error: 'Drive not connected.' }, { status: 401 });

    console.log(`[Drive Ingest] outputFolder from body:`, JSON.stringify(outputFolder || null));
    console.log(`[Drive Ingest] output_folder in conn.data:`, JSON.stringify(conn.data.output_folder || null));

    // Persist outputFolder to connection data if provided
    // Also use what's already in conn.data if body doesn't have it
    const effectiveOutputFolder = outputFolder || conn.data.output_folder;
    if (effectiveOutputFolder && !conn.data.output_folder) {
      await updateConnectionData(userId, { output_folder: effectiveOutputFolder });
      conn.data.output_folder = effectiveOutputFolder;
    } else if (!conn.data.output_folder && effectiveOutputFolder) {
      conn.data.output_folder = effectiveOutputFolder;
    }

    console.log(`[Drive Ingest] effective output_folder:`, JSON.stringify(conn.data.output_folder || null));

    // Save selection
    await updateConnectionData(userId, {
      selected_files: selectedFiles.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType, icon: f.icon })),
      files_selected_at: new Date().toISOString(),
      ingestion_status: 'in_progress',
    });

    const fileMetas = selectedFiles.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType }));

    if (fileMetas.length <= MAX_INLINE_INGEST) {
      // ── INLINE INGESTION via DatasetWriter (v2.0) ──
      console.log(`[Drive Ingest] Inline ingestion of ${fileMetas.length} files via DatasetWriter...`);

      const adapter = new DriveAdapter();
      try {
        const connectResult = await adapter.connect(buildCredentials(conn));
        console.log(`[Drive Ingest] Connected to Drive as: ${connectResult.email}`);
      } catch (connectErr: any) {
        console.error(`[Drive Ingest] ❌ adapter.connect() FAILED:`, connectErr.message);
        throw connectErr;
      }

      console.log(`[Drive Ingest] Extracting ${fileMetas.length} files:`, fileMetas.map(f => `${f.name} (${f.mimeType})`));
      const extracted = await adapter.extractMultipleFiles(fileMetas, (done, total) => {
        console.log(`[Drive Ingest] Extract progress: ${done}/${total}`);
      });
      adapter.disconnect();

      console.log(`[Drive Ingest] Extracted ${extracted.length} files from Drive API`);

      // Build dataset rows
      const rows: Record<string, any>[] = [];
      const itemResults: Array<{
        id: string; title: string; words: number; success: boolean; type: string;
      }> = [];

      for (const doc of extracted) {
        try {
          const row = buildFileRow(doc);
          const contentLen = row.content?.length || 0;
          console.log(`[Drive Ingest] File "${doc.fileName}" → content=${contentLen} chars, words=${doc.wordCount}`);
          if (row.content && contentLen >= 30) {
            rows.push(row);
            itemResults.push({ id: doc.fileId, title: doc.fileName, words: doc.wordCount, success: true, type: doc.fileTypeLabel });
          } else {
            console.warn(`[Drive Ingest] ⚠️ Skipped "${doc.fileName}" — content too short (${contentLen} chars)`);
            itemResults.push({ id: doc.fileId, title: doc.fileName, words: 0, success: false, type: doc.fileTypeLabel });
          }
        } catch (buildErr: any) {
          console.error(`[Drive Ingest] ❌ buildFileRow failed for "${doc.fileName}":`, buildErr.message);
          itemResults.push({ id: doc.fileId, title: doc.fileName, words: 0, success: false, type: doc.fileTypeLabel });
        }
      }

      console.log(`[Drive Ingest] Rows built: ${rows.length} of ${extracted.length} files passed threshold`);

      // Write to dataset via DatasetWriter
      const freshConn = await getDriveConnection(userId);
      const writerData = { ...(freshConn?.data || conn.data) };
      if (!writerData.output_folder && outputFolder) {
        writerData.output_folder = outputFolder;
      }

      console.log(`[Drive Ingest] Writer data output_folder:`, JSON.stringify(writerData.output_folder || null));

      const writer = new DatasetWriter(userId, null, 'drive');
      await writer.init(writerData);

      console.log(`[Drive Ingest] Writer hasOutputFolder: ${writer.hasOutputFolder}`);

      if (rows.length > 0 && writer.hasOutputFolder) {
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const result = itemResults.filter(r => r.success)[i];
          const fileName = `drive_${row.file_id}`;
          console.log(`[Drive Ingest] Writing dataset "${fileName}" (display: "${result?.title}")...`);
          try {
            const writeResult = await writer.writeDataset(fileName, DRIVE_SCHEMA, [row], 'SNAPSHOT', {
              job_type: 'inline_ingest', files_persisted: 1,
              display_name: result?.title || row.file_name || 'Untitled',
              content_type: 'file',
            });
            console.log(`[Drive Ingest] writeDataset result:`, writeResult ? `OK (${writeResult.datasetId})` : 'null (failed silently)');
          } catch (writeErr: any) {
            console.error(`[Drive Ingest] ❌ writeDataset threw for "${fileName}":`, writeErr.message);
          }
        }
        console.log(`[Drive Ingest] ✅ ${rows.length} files → ${rows.length} datasets`);
      } else if (!writer.hasOutputFolder) {
        console.warn(`[Drive Ingest] ⚠️ No output folder. ${rows.length} files extracted but not persisted.`);
      } else if (rows.length === 0) {
        console.warn(`[Drive Ingest] ⚠️ 0 rows passed content threshold. All ${extracted.length} files were too short or empty.`);
      }

      const filesIngested = itemResults.filter(r => r.success).length;
      const errors = itemResults.filter(r => !r.success).length;

      const ingestedFiles = extracted
        .filter((_, i) => itemResults[i]?.success)
        .map(d => ({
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
        message: `${filesIngested} file${filesIngested !== 1 ? 's' : ''} synced to dataset.`,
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
        message: `${fileMetas.length} files queued for ingestion.`,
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
// POST — Force re-discovery (UNCHANGED)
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