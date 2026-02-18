// app/api/integrations/box/folders/route.ts
/**
 * Box File Browser & Ingestion API v2.0 — DATASETS PARADIGM
 *
 * v2.0 CHANGES:
 * - REPLACED data_signals writes with DatasetWriter
 * - ingestSingleFile → builds row data (JSONB) instead of markdown
 * - PUT handler → collects all file rows → single DatasetWriter.writeDataset()
 * - Single dataset "box_files" per user (SNAPSHOT on each sync)
 *
 * GET  /api/integrations/box/folders?userId=xxx&folderId=0
 *   → Browse folder contents
 * PUT  /api/integrations/box/folders
 *   → Save selection → extract → DatasetWriter → datasets
 * POST /api/integrations/box/folders
 *   → Invalidate folder cache
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { DatasetWriter, ColumnSchema } from '@/lib/workers/polling/dataset-writer';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// CONSTANTS
// ============================================================================

const BOX_API = 'https://api.box.com/2.0';
const DATASET_NAME = 'box_files';

const BOX_DATASET_SCHEMA: ColumnSchema[] = [
  { name: 'file_id', type: 'string', nullable: false },
  { name: 'file_name', type: 'string', nullable: false },
  { name: 'folder_context', type: 'string', nullable: true },
  { name: 'content', type: 'string', nullable: true },
  { name: 'size_bytes', type: 'integer', nullable: true },
  { name: 'extension', type: 'string', nullable: true },
  { name: 'modified_at', type: 'datetime', nullable: true },
  { name: 'created_at', type: 'datetime', nullable: true },
  { name: 'has_content', type: 'boolean', nullable: false },
];

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'json', 'csv', 'xml', 'html', 'htm',
  'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf',
  'js', 'ts', 'py', 'rb', 'java', 'go', 'rs',
  'css', 'scss', 'less', 'sql', 'sh', 'bash',
  'log', 'env', 'gitignore', 'dockerfile',
]);

const BOX_EXTRACTABLE_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx',
  'rtf', 'odt', 'ods', 'odp',
]);

const MAX_TEXT_FILE_SIZE = 1024 * 1024;
const MAX_EXTRACTABLE_FILE_SIZE = 10 * 1024 * 1024;
const MAX_CONTENT_LENGTH = 10_000;
const MAX_ITEMS_PER_PAGE = 200;
const FOLDER_CACHE_TTL = 5 * 60 * 1000;

// ============================================================================
// TYPES
// ============================================================================

interface BoxItem {
  id: string; type: 'file' | 'folder'; name: string; size: number;
  extension: string; modified_at: string; created_at: string;
  item_count?: number; extractable?: boolean;
}

interface BreadcrumbEntry { id: string; name: string; }

interface FolderContents {
  folderId: string; folderName: string; path: BreadcrumbEntry[];
  folders: BoxItem[]; files: BoxItem[]; totalItems: number; fetchedAt: string;
}

interface SelectedItem {
  id: string; type: 'file' | 'folder'; name: string;
  size?: number; extension?: string; modified_at?: string; created_at?: string;
}

// ============================================================================
// BOX API HELPERS
// ============================================================================

async function boxFetch(path: string, accessToken: string, options?: RequestInit): Promise<any> {
  const res = await fetch(`${BOX_API}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...(options?.headers || {}) },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401) throw new Error('BOX_TOKEN_EXPIRED');
  if (!res.ok) { const body = await res.text().catch(() => ''); throw new Error(`Box API ${res.status}: ${body.substring(0, 200)}`); }
  return res.json();
}

async function refreshBoxToken(refreshToken: string) {
  if (!process.env.BOX_CLIENT_ID || !process.env.BOX_CLIENT_SECRET) return null;
  try {
    const res = await fetch('https://api.box.com/oauth2/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: process.env.BOX_CLIENT_ID, client_secret: process.env.BOX_CLIENT_SECRET }).toString(),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}

async function getValidBoxToken(userId: string) {
  const { data: conn, error } = await supabaseAdmin.from('api_connections').select('*')
    .eq('user_id', userId).eq('service_type', 'box').eq('connection_status', 'connected').single();
  if (error || !conn || !conn.access_token) return null;
  const isExpired = conn.expires_at && new Date(conn.expires_at) < new Date();
  if (!isExpired) return { accessToken: conn.access_token, connectionId: conn.id };
  if (!conn.refresh_token) return null;
  const refreshed = await refreshBoxToken(conn.refresh_token);
  if (!refreshed) return null;
  await supabaseAdmin.from('api_connections').update({
    access_token: refreshed.access_token, refresh_token: refreshed.refresh_token,
    expires_at: new Date(Date.now() + (refreshed.expires_in || 3600) * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq('user_id', userId).eq('service_type', 'box');
  return { accessToken: refreshed.access_token, connectionId: conn.id };
}

// ============================================================================
// FOLDER BROWSING (unchanged)
// ============================================================================

async function browseFolderById(accessToken: string, folderId: string): Promise<FolderContents> {
  const folderInfo = await boxFetch(`/folders/${folderId}?fields=id,name,path_collection,item_collection`, accessToken);
  const pathEntries: BreadcrumbEntry[] = (folderInfo.path_collection?.entries || []).map((e: any) => ({ id: e.id, name: e.name }));
  if (folderId !== '0') pathEntries.push({ id: folderInfo.id, name: folderInfo.name });

  const allItems: any[] = [];
  let offset = 0;
  const totalCount = folderInfo.item_collection?.total_count || 0;
  const firstPageEntries = folderInfo.item_collection?.entries || [];
  if (firstPageEntries.length > 0) { allItems.push(...firstPageEntries); offset = firstPageEntries.length; }
  while (offset < totalCount && offset < 1000) {
    const page = await boxFetch(`/folders/${folderId}/items?fields=id,name,type,size,modified_at,created_at,extension&limit=${MAX_ITEMS_PER_PAGE}&offset=${offset}`, accessToken);
    const entries = page.entries || [];
    if (entries.length === 0) break;
    allItems.push(...entries); offset += entries.length;
  }

  const folders: BoxItem[] = []; const files: BoxItem[] = [];
  for (const item of allItems) {
    const ext = (item.extension || getExtension(item.name) || '').toLowerCase();
    const isExtractable = TEXT_EXTENSIONS.has(ext) || BOX_EXTRACTABLE_EXTENSIONS.has(ext);
    const boxItem: BoxItem = { id: item.id, type: item.type, name: item.name, size: item.size || 0,
      extension: ext, modified_at: item.modified_at || '', created_at: item.created_at || '', extractable: item.type === 'file' ? isExtractable : undefined };
    if (item.type === 'folder') { boxItem.item_count = item.item_collection?.total_count ?? undefined; folders.push(boxItem); }
    else files.push(boxItem);
  }
  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return { folderId, folderName: folderId === '0' ? 'All Files' : folderInfo.name, path: pathEntries, folders, files, totalItems: totalCount, fetchedAt: new Date().toISOString() };
}

// ============================================================================
// FILE CONTENT EXTRACTION (returns row data, NOT markdown)
// ============================================================================

async function extractFileContent(
  accessToken: string,
  file: { id: string; name: string; size: number; extension: string; modified_at: string; created_at: string },
  folderContext: string,
): Promise<Record<string, any>> {
  const ext = (file.extension || getExtension(file.name) || '').toLowerCase();
  const isTextFile = TEXT_EXTENSIONS.has(ext);
  const isExtractable = BOX_EXTRACTABLE_EXTENSIONS.has(ext);
  let content = '';

  // Strategy 1: Direct download for text files
  if (isTextFile && file.size < MAX_TEXT_FILE_SIZE) {
    try {
      const redirectRes = await fetch(`${BOX_API}/files/${file.id}/content`, {
        headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000), redirect: 'manual',
      });
      if (redirectRes.status === 302 || redirectRes.status === 301) {
        const downloadUrl = redirectRes.headers.get('location');
        if (downloadUrl) { const dlRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(15000) }); if (dlRes.ok) content = (await dlRes.text()).substring(0, MAX_CONTENT_LENGTH); }
      } else if (redirectRes.ok) content = (await redirectRes.text()).substring(0, MAX_CONTENT_LENGTH);
    } catch {}
  }

  // Strategy 2: Box Representations API for PDFs/Office docs
  if (!content && isExtractable && file.size < MAX_EXTRACTABLE_FILE_SIZE) {
    try {
      const repRes = await fetch(`${BOX_API}/files/${file.id}?fields=representations`, {
        headers: { Authorization: `Bearer ${accessToken}`, 'x-rep-hints': '[extracted_text]' }, signal: AbortSignal.timeout(15000),
      });
      if (repRes.ok) {
        const repData = await repRes.json();
        const textRep = (repData.representations?.entries || []).find((r: any) => r.representation === 'extracted_text' && r.status?.state === 'success');
        if (textRep?.content?.url_template) {
          const textUrl = textRep.content.url_template.replace('{+asset_path}', '');
          const textRes = await fetch(textUrl, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15000), redirect: 'manual' });
          let extracted = '';
          if (textRes.status === 302 || textRes.status === 301) {
            const dlUrl = textRes.headers.get('location');
            if (dlUrl) { const dlRes = await fetch(dlUrl, { signal: AbortSignal.timeout(15000) }); if (dlRes.ok) extracted = await dlRes.text(); }
          } else if (textRes.ok) extracted = await textRes.text();
          if (extracted) content = extracted.substring(0, MAX_CONTENT_LENGTH);
        }
      }
    } catch {}
  }

  return {
    file_id: file.id,
    file_name: file.name,
    folder_context: folderContext,
    content: content || null,
    size_bytes: file.size || 0,
    extension: ext,
    modified_at: file.modified_at || null,
    created_at: file.created_at || null,
    has_content: !!content,
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function getExtension(filename: string): string { const dot = filename.lastIndexOf('.'); return dot >= 0 ? filename.substring(dot + 1) : ''; }
function formatFileSize(bytes: number): string {
  if (!bytes) return '0 B'; const units = ['B', 'KB', 'MB', 'GB']; let idx = 0; let size = bytes;
  while (size >= 1024 && idx < units.length - 1) { size /= 1024; idx++; } return `${size.toFixed(1)} ${units[idx]}`;
}

// ============================================================================
// FOLDER CACHE (unchanged)
// ============================================================================

async function getCachedFolder(userId: string, folderId: string): Promise<FolderContents | null> {
  const { data: conn } = await supabaseAdmin.from('api_connections').select('data').eq('user_id', userId).eq('service_type', 'box').single();
  const cache = (conn?.data as any)?.folder_cache?.[folderId];
  if (!cache) return null;
  if (Date.now() - new Date(cache.fetchedAt).getTime() > FOLDER_CACHE_TTL) return null;
  return cache as FolderContents;
}

async function setCachedFolder(userId: string, contents: FolderContents) {
  const { data: conn } = await supabaseAdmin.from('api_connections').select('data').eq('user_id', userId).eq('service_type', 'box').single();
  const existingData = (conn?.data as Record<string, any>) || {};
  const folderCache = existingData.folder_cache || {};
  const keys = Object.keys(folderCache);
  if (keys.length > 30) { const sorted = keys.sort((a, b) => new Date(folderCache[a].fetchedAt).getTime() - new Date(folderCache[b].fetchedAt).getTime()); for (const old of sorted.slice(0, keys.length - 25)) delete folderCache[old]; }
  folderCache[contents.folderId] = contents;
  await supabaseAdmin.from('api_connections').update({ data: { ...existingData, folder_cache: folderCache }, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('service_type', 'box');
}

// ============================================================================
// GET — Browse a folder (unchanged)
// ============================================================================

export async function GET(request: NextRequest) {
  try {
    const userId = request.nextUrl.searchParams.get('userId');
    const folderId = request.nextUrl.searchParams.get('folderId') || '0';
    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });

    const tokenResult = await getValidBoxToken(userId);
    if (!tokenResult) return NextResponse.json({ status: 'disconnected', error: 'Box not connected' }, { status: 401 });

    const cached = await getCachedFolder(userId, folderId);
    if (cached) {
      const { data: conn } = await supabaseAdmin.from('api_connections').select('data').eq('user_id', userId).eq('service_type', 'box').single();
      return NextResponse.json({ status: 'ready', ...cached, selectedItems: (conn?.data as any)?.selected_items || [], cached: true });
    }

    const contents = await browseFolderById(tokenResult.accessToken, folderId);
    await setCachedFolder(userId, contents);
    const { data: conn } = await supabaseAdmin.from('api_connections').select('data').eq('user_id', userId).eq('service_type', 'box').single();

    return NextResponse.json({ status: 'ready', ...contents, selectedItems: (conn?.data as any)?.selected_items || [], cached: false });
  } catch (err: any) {
    if (err.message === 'BOX_TOKEN_EXPIRED') return NextResponse.json({ status: 'expired', error: 'Token expired' }, { status: 401 });
    return NextResponse.json({ status: 'error', error: err.message || 'Browse failed' }, { status: 500 });
  }
}

// ============================================================================
// PUT — Save selection + ingest via DatasetWriter
// ============================================================================

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedItems, outputFolder } = body as { userId: string; selectedItems: SelectedItem[]; outputFolder?: { projectId: string; folderId: string; folderPath?: string } };

    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
    if (!Array.isArray(selectedItems) || selectedItems.length === 0) return NextResponse.json({ error: 'selectedItems[] required' }, { status: 400 });
    if (selectedItems.length > 200) return NextResponse.json({ error: `Max 200 items. You selected ${selectedItems.length}.` }, { status: 400 });

    const tokenResult = await getValidBoxToken(userId);
    if (!tokenResult) return NextResponse.json({ error: 'Box not connected' }, { status: 401 });

    // Save selection
    const { data: conn } = await supabaseAdmin.from('api_connections').select('data').eq('user_id', userId).eq('service_type', 'box').single();
    const existingData = (conn?.data as Record<string, any>) || {};

    await supabaseAdmin.from('api_connections').update({
      data: { ...existingData, selected_items: selectedItems.map(i => ({ id: i.id, type: i.type, name: i.name })), items_selected_at: new Date().toISOString(), ingestion_status: 'in_progress' },
      updated_at: new Date().toISOString(),
    }).eq('user_id', userId).eq('service_type', 'box');

    // ── v2.0: DatasetWriter initialization ──
    // Use outputFolder from request body, or from connection data
    const connOutputFolder = existingData.output_folder || outputFolder;
    if (outputFolder && !existingData.output_folder) {
      // Persist output_folder to connection data for future syncs
      existingData.output_folder = outputFolder;
      await supabaseAdmin.from('api_connections').update({
        data: { ...existingData, output_folder: outputFolder },
        updated_at: new Date().toISOString(),
      }).eq('user_id', userId).eq('service_type', 'box');
    }
    const writer = new DatasetWriter(userId, null, 'box');
    await writer.init(existingData);

    console.log(`[Box Ingest] Processing ${selectedItems.length} items...`);

    const allRows: Record<string, any>[] = [];
    let totalErrors = 0;
    const itemResults: any[] = [];

    const selectedFiles = selectedItems.filter(i => i.type === 'file');
    const selectedFolders = selectedItems.filter(i => i.type === 'folder');

    // Extract individual files
    for (const file of selectedFiles) {
      try {
        const row = await extractFileContent(tokenResult.accessToken, {
          id: file.id, name: file.name, size: file.size || 0,
          extension: file.extension || getExtension(file.name),
          modified_at: file.modified_at || '', created_at: file.created_at || '',
        }, 'selected_files');
        allRows.push(row);
        itemResults.push({ id: file.id, type: 'file', name: file.name, filesIngested: 1, errors: 0 });
      } catch {
        totalErrors++;
        itemResults.push({ id: file.id, type: 'file', name: file.name, filesIngested: 0, errors: 1 });
      }
    }

    // Extract folder contents
    for (const folder of selectedFolders) {
      try {
        const folderData = await boxFetch(`/folders/${folder.id}/items?fields=id,name,type,size,modified_at,created_at,extension&limit=${MAX_ITEMS_PER_PAGE}`, tokenResult.accessToken);
        const files = (folderData.entries || []).filter((i: any) => i.type === 'file');
        let folderIngested = 0;
        for (const file of files) {
          try {
            const row = await extractFileContent(tokenResult.accessToken, file, folder.name);
            allRows.push(row);
            folderIngested++;
          } catch { totalErrors++; }
        }
        itemResults.push({ id: folder.id, type: 'folder', name: folder.name, filesIngested: folderIngested, errors: 0 });
      } catch (err: any) {
        totalErrors++;
        itemResults.push({ id: folder.id, type: 'folder', name: folder.name, filesIngested: 0, errors: 1 });
      }
    }

    // ── v2.1: Write ONE dataset per file ──
    if (allRows.length > 0 && writer.hasOutputFolder) {
      for (const row of allRows) {
        const fileName = `box_${row.file_id}`;
        await writer.writeDataset(fileName, BOX_DATASET_SCHEMA, [row], 'SNAPSHOT', {
          job_type: 'box_browser_ingest',
          display_name: row.file_name || 'Untitled',
          content_type: 'file',
        });
      }
    }

    // Update status
    await supabaseAdmin.from('api_connections').update({
      data: {
        ...existingData,
        selected_items: selectedItems.map(i => ({ id: i.id, type: i.type, name: i.name })),
        items_selected_at: new Date().toISOString(),
        ingestion_status: 'completed',
        last_ingestion: { at: new Date().toISOString(), totalFiles: allRows.length, totalErrors, items: itemResults },
      },
      last_synced_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq('user_id', userId).eq('service_type', 'box');

    console.log(`[Box Ingest] ✅ ${allRows.length} files → dataset, ${totalErrors} errors`);

    return NextResponse.json({
      success: true, totalFilesIngested: allRows.length, totalErrors, itemResults,
      message: `${allRows.length} files synced from ${selectedItems.length} items.`,
    });
  } catch (err: any) {
    if (err.message === 'BOX_TOKEN_EXPIRED') return NextResponse.json({ error: 'Token expired' }, { status: 401 });
    return NextResponse.json({ error: err.message || 'Ingestion failed' }, { status: 500 });
  }
}

// ============================================================================
// POST — Invalidate cache (unchanged)
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const { userId, folderId } = await request.json();
    if (!userId) return NextResponse.json({ error: 'userId required' }, { status: 400 });
    const { data: conn } = await supabaseAdmin.from('api_connections').select('data').eq('user_id', userId).eq('service_type', 'box').single();
    const existingData = (conn?.data as Record<string, any>) || {};
    const folderCache = existingData.folder_cache || {};
    if (folderId) delete folderCache[folderId]; else existingData.folder_cache = {};
    await supabaseAdmin.from('api_connections').update({ data: { ...existingData, folder_cache: folderCache }, updated_at: new Date().toISOString() }).eq('user_id', userId).eq('service_type', 'box');
    return NextResponse.json({ success: true, message: folderId ? `Cache cleared for ${folderId}` : 'All cache cleared' });
  } catch (err: any) { return NextResponse.json({ error: err.message }, { status: 500 }); }
}