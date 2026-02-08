// app/api/integrations/box/folders/route.ts
/**
 * Box File Browser & Ingestion API
 *
 * Navigable file browser — browse any folder by ID, select files/folders individually.
 *
 * GET  /api/integrations/box/folders?userId=xxx&folderId=0
 *   → Returns subfolders + files + breadcrumb path for the given folder
 *
 * PUT  /api/integrations/box/folders
 *   → Saves selection (files + folders), triggers content ingestion
 *
 * POST /api/integrations/box/folders
 *   → Force re-discovery (clear cache for a folder)
 *
 * v2.0: Navigable file browser replacing flat folder discovery
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// CONSTANTS
// ============================================================================

const BOX_API = 'https://api.box.com/2.0';

/** File extensions we can directly download and read as text */
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'json', 'csv', 'xml', 'html', 'htm',
  'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf',
  'js', 'ts', 'py', 'rb', 'java', 'go', 'rs',
  'css', 'scss', 'less', 'sql', 'sh', 'bash',
  'log', 'env', 'gitignore', 'dockerfile',
]);

/** File extensions where Box can extract text via Representations API */
const BOX_EXTRACTABLE_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx',
  'rtf', 'odt', 'ods', 'odp',
]);

const MAX_TEXT_FILE_SIZE = 1024 * 1024;        // 1MB for text files
const MAX_EXTRACTABLE_FILE_SIZE = 10 * 1024 * 1024; // 10MB for Box-extracted
const MAX_CONTENT_LENGTH = 10_000;
const MAX_ITEMS_PER_PAGE = 200;               // Box API limit per page
const FOLDER_CACHE_TTL = 5 * 60 * 1000;       // 5 min cache per folder

// ============================================================================
// TYPES
// ============================================================================

interface BoxItem {
  id: string;
  type: 'file' | 'folder';
  name: string;
  size: number;
  extension: string;
  modified_at: string;
  created_at: string;
  /** Only for folders — number of child items */
  item_count?: number;
  /** Whether content can be extracted from this file */
  extractable?: boolean;
}

interface BreadcrumbEntry {
  id: string;
  name: string;
}

interface FolderContents {
  folderId: string;
  folderName: string;
  path: BreadcrumbEntry[];
  folders: BoxItem[];
  files: BoxItem[];
  totalItems: number;
  /** Timestamp when this was fetched */
  fetchedAt: string;
}

// ============================================================================
// BOX API HELPERS
// ============================================================================

async function boxFetch(
  path: string,
  accessToken: string,
  options?: RequestInit,
): Promise<any> {
  const res = await fetch(`${BOX_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401) throw new Error('BOX_TOKEN_EXPIRED');

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Box API ${res.status}: ${body.substring(0, 200)}`);
  }

  return res.json();
}

async function refreshBoxToken(
  refreshToken: string,
): Promise<{ access_token: string; refresh_token: string; expires_in: number } | null> {
  if (!process.env.BOX_CLIENT_ID || !process.env.BOX_CLIENT_SECRET) return null;

  try {
    const res = await fetch('https://api.box.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: process.env.BOX_CLIENT_ID,
        client_secret: process.env.BOX_CLIENT_SECRET,
      }).toString(),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function getValidBoxToken(
  userId: string,
): Promise<{ accessToken: string; connectionId?: string } | null> {
  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('*')
    .eq('user_id', userId)
    .eq('service_type', 'box')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn || !conn.access_token) return null;

  const isExpired = conn.expires_at && new Date(conn.expires_at) < new Date();

  if (!isExpired) {
    return { accessToken: conn.access_token, connectionId: conn.id };
  }

  if (!conn.refresh_token) return null;

  const refreshed = await refreshBoxToken(conn.refresh_token);
  if (!refreshed) return null;

  const newExpiresAt = new Date(Date.now() + (refreshed.expires_in || 3600) * 1000).toISOString();

  await supabaseAdmin
    .from('api_connections')
    .update({
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token,
      expires_at: newExpiresAt,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('service_type', 'box');

  return { accessToken: refreshed.access_token, connectionId: conn.id };
}

// ============================================================================
// FOLDER BROWSING
// ============================================================================

/**
 * Browse a single folder by ID. Returns subfolders, files, and breadcrumb path.
 */
async function browseFolderById(
  accessToken: string,
  folderId: string,
): Promise<FolderContents> {
  // 1. Get folder info (name + path_collection for breadcrumbs)
  const folderInfo = await boxFetch(
    `/folders/${folderId}?fields=id,name,path_collection,item_collection`,
    accessToken,
  );

  // 2. Build breadcrumb from path_collection
  const pathEntries: BreadcrumbEntry[] = (folderInfo.path_collection?.entries || []).map(
    (e: any) => ({ id: e.id, name: e.name }),
  );
  // Add current folder to breadcrumb (unless root)
  if (folderId !== '0') {
    pathEntries.push({ id: folderInfo.id, name: folderInfo.name });
  }

  // 3. Get items — paginate if needed
  const allItems: any[] = [];
  let offset = 0;
  const totalCount = folderInfo.item_collection?.total_count || 0;

  // First page may already be in item_collection.entries
  const firstPageEntries = folderInfo.item_collection?.entries || [];
  if (firstPageEntries.length > 0) {
    allItems.push(...firstPageEntries);
    offset = firstPageEntries.length;
  }

  // Fetch remaining pages if needed (Box returns 100 by default in folder info)
  while (offset < totalCount && offset < 1000) {
    const page = await boxFetch(
      `/folders/${folderId}/items?fields=id,name,type,size,modified_at,created_at,extension&limit=${MAX_ITEMS_PER_PAGE}&offset=${offset}`,
      accessToken,
    );
    const entries = page.entries || [];
    if (entries.length === 0) break;
    allItems.push(...entries);
    offset += entries.length;
  }

  // 4. Separate folders and files, build BoxItem[]
  const folders: BoxItem[] = [];
  const files: BoxItem[] = [];

  for (const item of allItems) {
    const ext = (item.extension || getExtension(item.name) || '').toLowerCase();
    const isExtractable =
      TEXT_EXTENSIONS.has(ext) || BOX_EXTRACTABLE_EXTENSIONS.has(ext);

    const boxItem: BoxItem = {
      id: item.id,
      type: item.type,
      name: item.name,
      size: item.size || 0,
      extension: ext,
      modified_at: item.modified_at || '',
      created_at: item.created_at || '',
      extractable: item.type === 'file' ? isExtractable : undefined,
    };

    if (item.type === 'folder') {
      // For folders, try to include item count
      boxItem.item_count = item.item_collection?.total_count ?? undefined;
      folders.push(boxItem);
    } else {
      files.push(boxItem);
    }
  }

  // Sort: folders alphabetically, files alphabetically
  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return {
    folderId,
    folderName: folderId === '0' ? 'All Files' : folderInfo.name,
    path: pathEntries,
    folders,
    files,
    totalItems: totalCount,
    fetchedAt: new Date().toISOString(),
  };
}

// ============================================================================
// CONTENT INGESTION
// ============================================================================

/**
 * Ingest a single file into data_signals.
 */
async function ingestSingleFile(
  userId: string,
  accessToken: string,
  file: { id: string; name: string; size: number; extension: string; modified_at: string; created_at: string },
  folderContext: string,
): Promise<{ success: boolean; hasContent: boolean }> {
  const ext = (file.extension || getExtension(file.name) || '').toLowerCase();
  const isTextFile = TEXT_EXTENSIONS.has(ext);
  const isExtractable = BOX_EXTRACTABLE_EXTENSIONS.has(ext);
  const isSmallText = isTextFile && file.size < MAX_TEXT_FILE_SIZE;
  const isSmallExtractable = isExtractable && file.size < MAX_EXTRACTABLE_FILE_SIZE;

  let content = '';

  // ── Strategy 1: Direct download for text files ──
  if (isSmallText) {
    try {
      const redirectRes = await fetch(`${BOX_API}/files/${file.id}/content`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15000),
        redirect: 'manual',
      });

      if (redirectRes.status === 302 || redirectRes.status === 301) {
        const downloadUrl = redirectRes.headers.get('location');
        if (downloadUrl) {
          const downloadRes = await fetch(downloadUrl, { signal: AbortSignal.timeout(15000) });
          if (downloadRes.ok) {
            content = (await downloadRes.text()).substring(0, MAX_CONTENT_LENGTH);
          }
        }
      } else if (redirectRes.ok) {
        content = (await redirectRes.text()).substring(0, MAX_CONTENT_LENGTH);
      }
    } catch (e: any) {
      console.warn(`[Box] Text extraction failed for ${file.name}:`, e.message?.substring(0, 100));
    }
  }

  // ── Strategy 2: Box Representations API for PDFs/Office docs ──
  if (!content && isSmallExtractable) {
    try {
      const repRes = await fetch(`${BOX_API}/files/${file.id}?fields=representations`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'x-rep-hints': '[extracted_text]',
        },
        signal: AbortSignal.timeout(15000),
      });

      if (repRes.ok) {
        const repData = await repRes.json();
        const textRep = (repData.representations?.entries || []).find(
          (r: any) => r.representation === 'extracted_text' && r.status?.state === 'success',
        );

        if (textRep?.content?.url_template) {
          const textUrl = textRep.content.url_template.replace('{+asset_path}', '');
          const textRes = await fetch(textUrl, {
            headers: { Authorization: `Bearer ${accessToken}` },
            signal: AbortSignal.timeout(15000),
            redirect: 'manual',
          });

          let extractedText = '';
          if (textRes.status === 302 || textRes.status === 301) {
            const dlUrl = textRes.headers.get('location');
            if (dlUrl) {
              const dlRes = await fetch(dlUrl, { signal: AbortSignal.timeout(15000) });
              if (dlRes.ok) extractedText = await dlRes.text();
            }
          } else if (textRes.ok) {
            extractedText = await textRes.text();
          }

          if (extractedText) {
            content = extractedText.substring(0, MAX_CONTENT_LENGTH);
          }
        }
      }
    } catch (e: any) {
      console.warn(`[Box] Rep extraction failed for ${file.name}:`, e.message?.substring(0, 100));
    }
  }

  // Build document
  const docLines = [
    `# Box File: ${file.name}`,
    '',
    `- **ID:** ${file.id}`,
    `- **Folder:** ${folderContext}`,
    `- **Size:** ${formatFileSize(file.size)}`,
    `- **Extension:** ${ext || 'unknown'}`,
    `- **Modified:** ${file.modified_at}`,
    `- **Created:** ${file.created_at}`,
  ];

  if (content) {
    docLines.push('', '## Content:', '```', content.substring(0, 5000), '```');
  }

  const document = docLines.join('\n');
  let richness = 4;
  if (content) richness += 3;
  if (file.size > 1024) richness += 1;
  richness = Math.min(10, richness);

  const sourceId = `box:${userId}:file:${file.id}`;
  const sourceTable = `box_${folderContext.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;

  const { error: persistError } = await supabaseAdmin.from('data_signals').upsert(
    {
      user_id: userId,
      source_table: sourceTable,
      source_id: sourceId,
      category: content ? 'DOCUMENT' : 'METRIC',
      richness_score: richness,
      summary: content
        ? `Box file "${file.name}" (${ext}) with ${content.length} chars of content`
        : `Box file "${file.name}" (${ext}, ${formatFileSize(file.size)})`,
      raw_intent: `Box file sync from ${folderContext}`,
      entities: {
        people: [],
        organizations: [],
        amounts: [],
        dates: [file.modified_at?.split('T')[0], file.created_at?.split('T')[0]].filter(Boolean),
        locations: [],
        products: [],
        references: [file.name, folderContext],
      },
      extraction_confidence: 0.95,
      raw_content: document,
      status: 'indexed',
      metadata: {
        ingestion_source: 'box_browser',
        ingestion_source_type: 'cloud_storage',
        box_file_id: file.id,
        box_folder_context: folderContext,
        file_name: file.name,
        file_extension: ext,
        file_size: file.size,
        has_content: !!content,
        ingested_at: new Date().toISOString(),
        direct_persist: true,
      },
    },
    { onConflict: 'user_id, source_table, source_id' },
  );

  if (persistError && persistError.code !== '23505') {
    console.error(`[Box] Persist error for ${file.name}:`, persistError.message);
    return { success: false, hasContent: false };
  }

  return { success: true, hasContent: !!content };
}

/**
 * Ingest all files inside a folder (recursive=false, just direct children).
 */
async function ingestFolderFiles(
  userId: string,
  accessToken: string,
  folderId: string,
  folderName: string,
): Promise<{ filesIngested: number; errors: number }> {
  let filesIngested = 0;
  let errors = 0;

  try {
    const folderData = await boxFetch(
      `/folders/${folderId}/items?fields=id,name,type,size,modified_at,created_at,extension&limit=${MAX_ITEMS_PER_PAGE}`,
      accessToken,
    );

    const files = (folderData.entries || []).filter((i: any) => i.type === 'file');

    for (const file of files) {
      const result = await ingestSingleFile(userId, accessToken, file, folderName);
      if (result.success) filesIngested++;
      else errors++;
    }
  } catch (err: any) {
    console.error(`[Box] Error ingesting folder ${folderName}:`, err.message);
    errors++;
  }

  return { filesIngested, errors };
}

// ============================================================================
// HELPERS
// ============================================================================

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.substring(dot + 1) : '';
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let size = bytes;
  while (size >= 1024 && idx < units.length - 1) {
    size /= 1024;
    idx++;
  }
  return `${size.toFixed(1)} ${units[idx]}`;
}

// ============================================================================
// FOLDER CACHE HELPERS (store per-folder in api_connections.data.folder_cache)
// ============================================================================

async function getCachedFolder(
  userId: string,
  folderId: string,
): Promise<FolderContents | null> {
  const { data: conn } = await supabaseAdmin
    .from('api_connections')
    .select('data')
    .eq('user_id', userId)
    .eq('service_type', 'box')
    .single();

  const cache = (conn?.data as any)?.folder_cache?.[folderId];
  if (!cache) return null;

  const age = Date.now() - new Date(cache.fetchedAt).getTime();
  if (age > FOLDER_CACHE_TTL) return null;

  return cache as FolderContents;
}

async function setCachedFolder(
  userId: string,
  contents: FolderContents,
): Promise<void> {
  const { data: conn } = await supabaseAdmin
    .from('api_connections')
    .select('data')
    .eq('user_id', userId)
    .eq('service_type', 'box')
    .single();

  const existingData = (conn?.data as Record<string, any>) || {};
  const folderCache = existingData.folder_cache || {};

  // Keep cache bounded — evict oldest if > 30 entries
  const keys = Object.keys(folderCache);
  if (keys.length > 30) {
    const sorted = keys.sort(
      (a, b) =>
        new Date(folderCache[a].fetchedAt).getTime() -
        new Date(folderCache[b].fetchedAt).getTime(),
    );
    for (const old of sorted.slice(0, keys.length - 25)) {
      delete folderCache[old];
    }
  }

  folderCache[contents.folderId] = contents;

  await supabaseAdmin
    .from('api_connections')
    .update({
      data: { ...existingData, folder_cache: folderCache },
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('service_type', 'box');
}

// ============================================================================
// GET — Browse a folder
// ============================================================================

export async function GET(request: NextRequest) {
  try {
    const userId = request.nextUrl.searchParams.get('userId');
    const folderId = request.nextUrl.searchParams.get('folderId') || '0';

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    // 1. Get valid token
    const tokenResult = await getValidBoxToken(userId);
    if (!tokenResult) {
      return NextResponse.json(
        { status: 'disconnected', error: 'Box not connected or token expired. Please reconnect.' },
        { status: 401 },
      );
    }

    // 2. Check cache
    const cached = await getCachedFolder(userId, folderId);
    if (cached) {
      console.log(`[Box Browse] Cache hit for folder ${folderId}`);

      // Also return saved selection
      const { data: conn } = await supabaseAdmin
        .from('api_connections')
        .select('data')
        .eq('user_id', userId)
        .eq('service_type', 'box')
        .single();

      return NextResponse.json({
        status: 'ready',
        ...cached,
        selectedItems: (conn?.data as any)?.selected_items || [],
        cached: true,
      });
    }

    // 3. Browse folder
    console.log(`[Box Browse] Fetching folder ${folderId} for user ${userId}...`);
    const contents = await browseFolderById(tokenResult.accessToken, folderId);

    // 4. Cache
    await setCachedFolder(userId, contents);

    // 5. Get saved selection
    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', 'box')
      .single();

    console.log(
      `[Box Browse] Folder ${folderId}: ${contents.folders.length} subfolders, ${contents.files.length} files`,
    );

    return NextResponse.json({
      status: 'ready',
      ...contents,
      selectedItems: (conn?.data as any)?.selected_items || [],
      cached: false,
    });
  } catch (err: any) {
    console.error('[Box Browse] GET error:', err);

    if (err.message === 'BOX_TOKEN_EXPIRED') {
      return NextResponse.json(
        { status: 'expired', error: 'Box token expired. Please reconnect.' },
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

interface SelectedItem {
  id: string;
  type: 'file' | 'folder';
  name: string;
  size?: number;
  extension?: string;
  modified_at?: string;
  created_at?: string;
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedItems } = body as {
      userId: string;
      selectedItems: SelectedItem[];
    };

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    if (!Array.isArray(selectedItems) || selectedItems.length === 0) {
      return NextResponse.json({ error: 'selectedItems[] required' }, { status: 400 });
    }

    if (selectedItems.length > 200) {
      return NextResponse.json(
        { error: `Maximum 200 items allowed. You selected ${selectedItems.length}.` },
        { status: 400 },
      );
    }

    // 1. Get valid token
    const tokenResult = await getValidBoxToken(userId);
    if (!tokenResult) {
      return NextResponse.json({ error: 'Box not connected or token expired.' }, { status: 401 });
    }

    // 2. Save selection
    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', 'box')
      .single();

    const existingData = (conn?.data as Record<string, any>) || {};

    await supabaseAdmin
      .from('api_connections')
      .update({
        data: {
          ...existingData,
          selected_items: selectedItems.map((i) => ({
            id: i.id,
            type: i.type,
            name: i.name,
          })),
          items_selected_at: new Date().toISOString(),
          ingestion_status: 'in_progress',
        },
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    // 3. Ingest
    console.log(
      `[Box Ingest] Processing ${selectedItems.length} items for user ${userId}...`,
    );

    let totalFilesIngested = 0;
    let totalErrors = 0;
    const itemResults: Array<{
      id: string;
      type: string;
      name: string;
      filesIngested: number;
      errors: number;
    }> = [];

    // Separate files and folders
    const selectedFiles = selectedItems.filter((i) => i.type === 'file');
    const selectedFolders = selectedItems.filter((i) => i.type === 'folder');

    // Ingest individual files
    for (const file of selectedFiles) {
      const result = await ingestSingleFile(
        userId,
        tokenResult.accessToken,
        {
          id: file.id,
          name: file.name,
          size: file.size || 0,
          extension: file.extension || getExtension(file.name),
          modified_at: file.modified_at || '',
          created_at: file.created_at || '',
        },
        'selected_files',
      );

      if (result.success) totalFilesIngested++;
      else totalErrors++;

      itemResults.push({
        id: file.id,
        type: 'file',
        name: file.name,
        filesIngested: result.success ? 1 : 0,
        errors: result.success ? 0 : 1,
      });
    }

    // Ingest entire folders
    for (const folder of selectedFolders) {
      const result = await ingestFolderFiles(
        userId,
        tokenResult.accessToken,
        folder.id,
        folder.name,
      );

      totalFilesIngested += result.filesIngested;
      totalErrors += result.errors;

      itemResults.push({
        id: folder.id,
        type: 'folder',
        name: folder.name,
        ...result,
      });

      console.log(
        `[Box Ingest] ✅ Folder "${folder.name}": ${result.filesIngested} files, ${result.errors} errors`,
      );
    }

    // 4. Update status
    await supabaseAdmin
      .from('api_connections')
      .update({
        data: {
          ...existingData,
          selected_items: selectedItems.map((i) => ({
            id: i.id,
            type: i.type,
            name: i.name,
          })),
          items_selected_at: new Date().toISOString(),
          ingestion_status: 'completed',
          last_ingestion: {
            at: new Date().toISOString(),
            totalFiles: totalFilesIngested,
            totalErrors,
            items: itemResults,
          },
        },
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    console.log(
      `[Box Ingest] ✅ Complete: ${totalFilesIngested} files, ${totalErrors} errors`,
    );

    return NextResponse.json({
      success: true,
      totalFilesIngested,
      totalErrors,
      itemResults,
      message: `${totalFilesIngested} files learned from ${selectedItems.length} items.`,
    });
  } catch (err: any) {
    console.error('[Box Ingest] PUT error:', err);

    if (err.message === 'BOX_TOKEN_EXPIRED') {
      return NextResponse.json({ error: 'Box token expired. Please reconnect.' }, { status: 401 });
    }

    return NextResponse.json({ error: err.message || 'Ingestion failed' }, { status: 500 });
  }
}

// ============================================================================
// POST — Invalidate folder cache
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const { userId, folderId } = await request.json();

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', 'box')
      .single();

    const existingData = (conn?.data as Record<string, any>) || {};
    const folderCache = existingData.folder_cache || {};

    if (folderId) {
      // Invalidate specific folder
      delete folderCache[folderId];
    } else {
      // Invalidate all
      existingData.folder_cache = {};
    }

    await supabaseAdmin
      .from('api_connections')
      .update({
        data: { ...existingData, folder_cache: folderCache },
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    return NextResponse.json({
      success: true,
      message: folderId
        ? `Cache cleared for folder ${folderId}`
        : 'All folder cache cleared',
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}