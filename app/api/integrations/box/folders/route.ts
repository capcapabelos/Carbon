// app/api/integrations/box/folders/route.ts
/**
 * Box Folder Discovery & Selection API (Inline)
 *
 * Similar to [service]/tables/route.ts but designed for Box OAuth:
 * - Reads access_token from api_connections (NOT user_credentials)
 * - Discovers folders and files via Box REST API (no SDK dependency)
 * - Lets the user pick which folders to "learn" from
 * - PUT triggers content ingestion directly into data_signals
 *
 * GET  /api/integrations/box/folders?userId=xxx
 *   → Returns discovered folders with file metadata
 *
 * PUT  /api/integrations/box/folders
 *   → Saves folder selection, triggers content ingestion
 *
 * v1.0: Initial implementation — inline discovery + direct persist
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

/** Max file size for text extraction (1MB for text, 10MB for Box-extracted) */
const MAX_TEXT_FILE_SIZE = 1024 * 1024;
const MAX_EXTRACTABLE_FILE_SIZE = 10 * 1024 * 1024;

/** Max characters to extract per file */
const MAX_CONTENT_LENGTH = 10_000;

/** Max files to ingest per folder */
const MAX_FILES_PER_FOLDER = 100;

/** Max folders to discover */
const MAX_FOLDERS = 50;

// ============================================================================
// TYPES
// ============================================================================

interface BoxFolder {
  id: string;
  name: string;
  fileCount: number;
  totalSize: number;
  fileTypes: Record<string, number>;
  modifiedRange: { oldest: string | null; newest: string | null };
  sampleFiles: Array<{
    id: string;
    name: string;
    size: number;
    extension: string;
    modified_at: string;
  }>;
}

// ============================================================================
// BOX API HELPERS (fetch-based, no SDK needed)
// ============================================================================

async function boxFetch(
  path: string,
  accessToken: string,
  options?: RequestInit
): Promise<any> {
  const res = await fetch(`${BOX_API}${path}`, {
    ...options,
    headers: {
      'Authorization': `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 401) {
    throw new Error('BOX_TOKEN_EXPIRED');
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Box API ${res.status}: ${body.substring(0, 200)}`);
  }

  return res.json();
}

/**
 * Refresh Box OAuth token using refresh_token
 */
async function refreshBoxToken(
  refreshToken: string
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

/**
 * Get a valid access token for a user, refreshing if expired.
 */
async function getValidBoxToken(
  userId: string
): Promise<{ accessToken: string; connectionId?: string } | null> {
  const { data: conn, error } = await supabaseAdmin
    .from('api_connections')
    .select('*')
    .eq('user_id', userId)
    .eq('service_type', 'box')
    .eq('connection_status', 'connected')
    .single();

  if (error || !conn || !conn.access_token) return null;

  // Check if token is expired
  const isExpired = conn.expires_at && new Date(conn.expires_at) < new Date();

  if (!isExpired) {
    return { accessToken: conn.access_token, connectionId: conn.id };
  }

  // Try to refresh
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
// INLINE DISCOVERY
// ============================================================================

/**
 * Discovers root-level folders and their file metadata.
 * Returns a list of BoxFolders with stats for the UI.
 */
async function discoverBoxFolders(accessToken: string): Promise<BoxFolder[]> {
  const folders: BoxFolder[] = [];

  // 1. Get root folder items
  const rootData = await boxFetch(
    '/folders/0/items?fields=id,name,type,size,modified_at,created_at,extension&limit=1000',
    accessToken
  );

  const rootItems = rootData.entries || [];
  const rootFiles = rootItems.filter((i: any) => i.type === 'file');
  const rootFolders = rootItems.filter((i: any) => i.type === 'folder');

  // 2. __all_files__ virtual folder (root-level files)
  if (rootFiles.length > 0) {
    folders.push(buildFolderStats('0', '__root_files__', rootFiles));
  }

  // 3. Discover each subfolder
  for (const folder of rootFolders.slice(0, MAX_FOLDERS)) {
    try {
      const folderData = await boxFetch(
        `/folders/${folder.id}/items?fields=id,name,type,size,modified_at,created_at,extension&limit=${MAX_FILES_PER_FOLDER}`,
        accessToken
      );

      const files = (folderData.entries || []).filter((i: any) => i.type === 'file');

      // Also get folder info for total count (may exceed the limit)
      const folderInfo = await boxFetch(
        `/folders/${folder.id}?fields=item_collection`,
        accessToken
      );
      const totalCount = folderInfo.item_collection?.total_count || files.length;

      const stats = buildFolderStats(folder.id, folder.name, files);
      stats.fileCount = totalCount; // Use real total, not just fetched
      folders.push(stats);
    } catch (err: any) {
      console.warn(`[Box Folders] Skipping folder "${folder.name}":`, err.message?.substring(0, 100));
    }
  }

  return folders;
}

/**
 * Build folder stats from a list of file items.
 */
function buildFolderStats(folderId: string, folderName: string, files: any[]): BoxFolder {
  const fileTypes: Record<string, number> = {};
  let totalSize = 0;
  const dates: number[] = [];
  const sampleFiles: BoxFolder['sampleFiles'] = [];

  for (const f of files) {
    const ext = (f.extension || getExtension(f.name) || 'unknown').toLowerCase();
    fileTypes[ext] = (fileTypes[ext] || 0) + 1;
    totalSize += f.size || 0;

    const ts = new Date(f.modified_at).getTime();
    if (!isNaN(ts)) dates.push(ts);

    if (sampleFiles.length < 5) {
      sampleFiles.push({
        id: f.id,
        name: f.name,
        size: f.size || 0,
        extension: ext,
        modified_at: f.modified_at,
      });
    }
  }

  return {
    id: folderId,
    name: folderName,
    fileCount: files.length,
    totalSize,
    fileTypes,
    modifiedRange: {
      oldest: dates.length > 0 ? new Date(Math.min(...dates)).toISOString().split('T')[0] : null,
      newest: dates.length > 0 ? new Date(Math.max(...dates)).toISOString().split('T')[0] : null,
    },
    sampleFiles,
  };
}

// ============================================================================
// CONTENT INGESTION (direct persist to data_signals)
// ============================================================================

/**
 * Ingest files from selected Box folders directly into data_signals.
 * - Text files (<1MB): extracts content
 * - Other files: stores metadata only
 */
async function ingestFolderContents(
  userId: string,
  accessToken: string,
  folderId: string,
  folderName: string,
): Promise<{ filesIngested: number; errors: number }> {
  let filesIngested = 0;
  let errors = 0;

  try {
    // Fetch files from folder
    const folderData = await boxFetch(
      `/folders/${folderId}/items?fields=id,name,type,size,modified_at,created_at,extension,parent&limit=${MAX_FILES_PER_FOLDER}`,
      accessToken
    );

    const files = (folderData.entries || []).filter((i: any) => i.type === 'file');

    for (const file of files) {
      try {
        const ext = (file.extension || getExtension(file.name) || '').toLowerCase();
        const isTextFile = TEXT_EXTENSIONS.has(ext);
        const isExtractable = BOX_EXTRACTABLE_EXTENSIONS.has(ext);
        const isSmallText = isTextFile && (file.size || 0) < MAX_TEXT_FILE_SIZE;
        const isSmallExtractable = isExtractable && (file.size || 0) < MAX_EXTRACTABLE_FILE_SIZE;

        let content = '';

        // ── Strategy 1: Direct download for text files ──
        if (isSmallText) {
          try {
            // Box /files/{id}/content returns 302 → download URL
            // We handle redirect manually to avoid cross-origin header stripping
            const redirectRes = await fetch(`${BOX_API}/files/${file.id}/content`, {
              headers: { 'Authorization': `Bearer ${accessToken}` },
              signal: AbortSignal.timeout(15000),
              redirect: 'manual',  // ← Don't auto-follow
            });

            if (redirectRes.status === 302 || redirectRes.status === 301) {
              const downloadUrl = redirectRes.headers.get('location');
              if (downloadUrl) {
                // Download URL has embedded auth — no Authorization header needed
                const downloadRes = await fetch(downloadUrl, {
                  signal: AbortSignal.timeout(15000),
                });
                if (downloadRes.ok) {
                  const raw = await downloadRes.text();
                  content = raw.substring(0, MAX_CONTENT_LENGTH);
                  console.log(`[Box Folders] ✅ Content extracted for ${file.name}: ${content.length} chars`);
                } else {
                  console.warn(`[Box Folders] ⚠️ Download failed for ${file.name}: HTTP ${downloadRes.status}`);
                }
              }
            } else if (redirectRes.ok) {
              // Some Box configs return content directly (no redirect)
              const raw = await redirectRes.text();
              content = raw.substring(0, MAX_CONTENT_LENGTH);
              console.log(`[Box Folders] ✅ Content extracted (direct) for ${file.name}: ${content.length} chars`);
            } else {
              console.warn(`[Box Folders] ⚠️ Content fetch for ${file.name}: HTTP ${redirectRes.status}`);
            }
          } catch (dlErr: any) {
            console.warn(`[Box Folders] ⚠️ Content extraction failed for ${file.name}:`, dlErr.message?.substring(0, 100));
          }
        }

        // ── Strategy 2: Box Representations API for PDFs/Office docs ──
        if (!content && isSmallExtractable) {
          try {
            // Request text representation
            const repRes = await fetch(`${BOX_API}/files/${file.id}?fields=representations`, {
              headers: {
                'Authorization': `Bearer ${accessToken}`,
                'x-rep-hints': '[extracted_text]',  // Request text extraction
              },
              signal: AbortSignal.timeout(15000),
            });

            if (repRes.ok) {
              const repData = await repRes.json();
              const representations = repData.representations?.entries || [];
              
              // Find the extracted_text representation
              const textRep = representations.find(
                (r: any) => r.representation === 'extracted_text' && r.status?.state === 'success'
              );

              if (textRep?.content?.url_template) {
                // Download the extracted text
                const textUrl = textRep.content.url_template.replace('{+asset_path}', '');
                const textRes = await fetch(textUrl, {
                  headers: { 'Authorization': `Bearer ${accessToken}` },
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
                  console.log(`[Box Folders] ✅ PDF/Office text extracted for ${file.name}: ${content.length} chars`);
                }
              } else if (textRep?.status?.state === 'pending') {
                console.log(`[Box Folders] ⏳ Text extraction pending for ${file.name} (Box is processing)`);
              }
            }
          } catch (repErr: any) {
            console.warn(`[Box Folders] ⚠️ Representation extraction failed for ${file.name}:`, repErr.message?.substring(0, 100));
          }
        }

        // Build the document
        const docLines = [
          `# Box File: ${file.name}`,
          ``,
          `- **ID:** ${file.id}`,
          `- **Folder:** ${folderName}`,
          `- **Size:** ${formatFileSize(file.size || 0)}`,
          `- **Extension:** ${ext || 'unknown'}`,
          `- **Modified:** ${file.modified_at}`,
          `- **Created:** ${file.created_at}`,
        ];

        if (content) {
          docLines.push('', '## Content:', '```', content.substring(0, 5000), '```');
        }

        const document = docLines.join('\n');

        // Determine richness
        let richness = 4;
        if (content) richness += 3;
        if (file.size > 1024) richness += 1;
        richness = Math.min(10, richness);

        // Persist to data_signals
        const sourceId = `box:${userId}:file:${file.id}`;
        const sourceTable = `box_${folderName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;

        const { error: persistError } = await supabaseAdmin.from('data_signals').upsert({
          user_id: userId,
          source_table: sourceTable,
          source_id: sourceId,
          category: content ? 'DOCUMENT' : 'METRIC',
          richness_score: richness,
          summary: content
            ? `Box file "${file.name}" (${ext}) with ${content.length} chars of content`
            : `Box file "${file.name}" (${ext}, ${formatFileSize(file.size || 0)})`,
          raw_intent: `Box file sync from folder ${folderName}`,
          entities: {
            people: [],
            organizations: [],
            amounts: [],
            dates: [file.modified_at?.split('T')[0], file.created_at?.split('T')[0]].filter(Boolean),
            locations: [],
            products: [],
            references: [file.name, folderName],
          },
          extraction_confidence: 0.95,
          raw_content: document,
          status: 'indexed',
          metadata: {
            ingestion_source: 'box_folders',
            ingestion_source_type: 'cloud_storage',
            box_file_id: file.id,
            box_folder_id: folderId,
            box_folder_name: folderName,
            file_name: file.name,
            file_extension: ext,
            file_size: file.size,
            has_content: !!content,
            ingested_at: new Date().toISOString(),
            direct_persist: true,
          },
        }, { onConflict: 'user_id, source_table, source_id' });

        if (persistError && persistError.code !== '23505') {
          console.error(`[Box Folders] Persist error for ${file.name}:`, persistError.message);
          errors++;
        } else {
          filesIngested++;
        }
      } catch (fileErr: any) {
        console.warn(`[Box Folders] Error processing file ${file.name}:`, fileErr.message?.substring(0, 100));
        errors++;
      }
    }
  } catch (err: any) {
    console.error(`[Box Folders] Error ingesting folder ${folderName}:`, err.message);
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
  let unitIndex = 0;
  let size = bytes;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }
  return `${size.toFixed(1)} ${units[unitIndex]}`;
}

// ============================================================================
// GET — Discover Box folders
// ============================================================================

export async function GET(request: NextRequest) {
  try {
    const userId = request.nextUrl.searchParams.get('userId');

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    // 1. Get valid Box token
    const tokenResult = await getValidBoxToken(userId);

    if (!tokenResult) {
      return NextResponse.json({
        status: 'disconnected',
        error: 'Box not connected or token expired. Please reconnect.',
        folders: [],
      }, { status: 401 });
    }

    // 2. Check if we have cached discovery in api_connections.data
    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', 'box')
      .single();

    const cachedData = conn?.data as Record<string, any> || {};
    const discoveredAt = cachedData?.folders_discovered_at;
    const cachedFolders = cachedData?.discovered_folders;

    // Use cache if less than 10 minutes old
    const cacheAge = discoveredAt ? Date.now() - new Date(discoveredAt).getTime() : Infinity;
    const CACHE_TTL = 10 * 60 * 1000; // 10 minutes

    if (cachedFolders && cacheAge < CACHE_TTL) {
      console.log(`[Box Folders] Using cached discovery (${Math.round(cacheAge / 1000)}s old)`);
      return NextResponse.json({
        status: 'ready',
        folders: cachedFolders,
        selectedFolders: cachedData?.selected_folders || [],
        discoveredAt,
        totalFolders: cachedFolders.length,
        cached: true,
      });
    }

    // 3. Run inline discovery
    console.log(`[Box Folders] Running inline discovery for user ${userId}...`);

    const folders = await discoverBoxFolders(tokenResult.accessToken);

    // 4. Cache results in api_connections.data
    await supabaseAdmin
      .from('api_connections')
      .update({
        data: {
          ...cachedData,
          discovered_folders: folders,
          folders_discovered_at: new Date().toISOString(),
        },
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    console.log(`[Box Folders] Discovery complete: ${folders.length} folders found`);

    return NextResponse.json({
      status: 'ready',
      folders,
      selectedFolders: cachedData?.selected_folders || [],
      discoveredAt: new Date().toISOString(),
      totalFolders: folders.length,
      cached: false,
    });

  } catch (err: any) {
    console.error('[Box Folders] GET error:', err);

    if (err.message === 'BOX_TOKEN_EXPIRED') {
      return NextResponse.json({
        status: 'expired',
        error: 'Box token expired. Please reconnect.',
        folders: [],
      }, { status: 401 });
    }

    return NextResponse.json({
      status: 'error',
      error: err.message || 'Discovery failed',
      folders: [],
    }, { status: 500 });
  }
}

// ============================================================================
// PUT — Save folder selection and trigger ingestion
// ============================================================================

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, selectedFolders } = body;

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    if (!Array.isArray(selectedFolders) || selectedFolders.length === 0) {
      return NextResponse.json({ error: 'selectedFolders[] required' }, { status: 400 });
    }

    if (selectedFolders.length > 20) {
      return NextResponse.json({
        error: `Maximum 20 folders allowed. You selected ${selectedFolders.length}.`,
      }, { status: 400 });
    }

    // 1. Get valid token
    const tokenResult = await getValidBoxToken(userId);
    if (!tokenResult) {
      return NextResponse.json({
        error: 'Box not connected or token expired.',
      }, { status: 401 });
    }

    // 2. Get cached discovery to resolve folder names
    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', 'box')
      .single();

    const cachedData = conn?.data as Record<string, any> || {};
    const discoveredFolders: BoxFolder[] = cachedData?.discovered_folders || [];

    // Build a map of folder ID → name
    const folderMap = new Map<string, string>();
    for (const f of discoveredFolders) {
      folderMap.set(f.id, f.name);
    }

    // 3. Save selection
    await supabaseAdmin
      .from('api_connections')
      .update({
        data: {
          ...cachedData,
          selected_folders: selectedFolders,
          folders_selected_at: new Date().toISOString(),
          ingestion_status: 'in_progress',
        },
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    // 4. Ingest selected folders (inline)
    console.log(`[Box Folders] Ingesting ${selectedFolders.length} folders for user ${userId}...`);

    let totalFilesIngested = 0;
    let totalErrors = 0;
    const folderResults: Array<{ id: string; name: string; filesIngested: number; errors: number }> = [];

    for (const folderId of selectedFolders) {
      const folderName = folderMap.get(folderId) || `folder_${folderId}`;

      const result = await ingestFolderContents(
        userId,
        tokenResult.accessToken,
        folderId,
        folderName,
      );

      totalFilesIngested += result.filesIngested;
      totalErrors += result.errors;
      folderResults.push({ id: folderId, name: folderName, ...result });

      console.log(`[Box Folders] ✅ ${folderName}: ${result.filesIngested} files ingested, ${result.errors} errors`);
    }

    // 5. Update ingestion status
    await supabaseAdmin
      .from('api_connections')
      .update({
        data: {
          ...cachedData,
          selected_folders: selectedFolders,
          folders_selected_at: new Date().toISOString(),
          ingestion_status: 'completed',
          last_ingestion: {
            at: new Date().toISOString(),
            totalFiles: totalFilesIngested,
            totalErrors,
            folders: folderResults,
          },
        },
        last_synced_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    console.log(`[Box Folders] ✅ Ingestion complete: ${totalFilesIngested} files, ${totalErrors} errors`);

    return NextResponse.json({
      success: true,
      selectedFolders,
      totalFilesIngested,
      totalErrors,
      folderResults,
      message: `${totalFilesIngested} files learned from ${selectedFolders.length} folders.`,
    });

  } catch (err: any) {
    console.error('[Box Folders] PUT error:', err);

    if (err.message === 'BOX_TOKEN_EXPIRED') {
      return NextResponse.json({ error: 'Box token expired. Please reconnect.' }, { status: 401 });
    }

    return NextResponse.json({
      error: err.message || 'Ingestion failed',
    }, { status: 500 });
  }
}

// ============================================================================
// POST — Force re-discovery (clear cache)
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json({ error: 'userId required' }, { status: 400 });
    }

    // Clear cached discovery to force re-fetch
    const { data: conn } = await supabaseAdmin
      .from('api_connections')
      .select('data')
      .eq('user_id', userId)
      .eq('service_type', 'box')
      .single();

    const cachedData = conn?.data as Record<string, any> || {};

    await supabaseAdmin
      .from('api_connections')
      .update({
        data: {
          ...cachedData,
          discovered_folders: null,
          folders_discovered_at: null,
        },
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId)
      .eq('service_type', 'box');

    return NextResponse.json({
      success: true,
      message: 'Discovery cache cleared. Call GET to re-discover.',
    });

  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}