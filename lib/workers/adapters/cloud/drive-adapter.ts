// lib/workers/adapters/cloud/drive-adapter.ts
/**
 * Google Drive API Adapter v1.1 — WITH DIAGNOSTICS
 *
 * v1.1: Added console.log throughout for debugging extraction failures.
 *       All original logic unchanged — only logging added.
 *
 * Browses Drive folder tree and extracts text content from files.
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_CONTENT_LENGTH = 15_000;
const RATE_LIMIT_DELAY_MS = 100;
const MAX_DISCOVERY_FILES = 500;
const MAX_FILE_DOWNLOAD_BYTES = 5_000_000;

const EXTRACTABLE_MIMES: Record<string, {
  strategy: 'google_export' | 'download_text' | 'download_parse';
  exportMime?: string;
  label: string;
}> = {
  'application/vnd.google-apps.document':     { strategy: 'google_export', exportMime: 'text/plain', label: 'Google Doc' },
  'application/vnd.google-apps.spreadsheet':  { strategy: 'google_export', exportMime: 'text/csv', label: 'Google Sheet' },
  'application/vnd.google-apps.presentation': { strategy: 'google_export', exportMime: 'text/plain', label: 'Google Slides' },
  'application/vnd.google-apps.drawing':      { strategy: 'google_export', exportMime: 'image/svg+xml', label: 'Google Drawing' },
  'text/plain':                  { strategy: 'download_text', label: 'Text' },
  'text/markdown':               { strategy: 'download_text', label: 'Markdown' },
  'text/csv':                    { strategy: 'download_text', label: 'CSV' },
  'text/html':                   { strategy: 'download_text', label: 'HTML' },
  'text/xml':                    { strategy: 'download_text', label: 'XML' },
  'application/json':            { strategy: 'download_text', label: 'JSON' },
  'application/xml':             { strategy: 'download_text', label: 'XML' },
  'application/x-yaml':          { strategy: 'download_text', label: 'YAML' },
  'application/pdf':                                                              { strategy: 'download_parse', label: 'PDF' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':      { strategy: 'download_parse', label: 'DOCX' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':            { strategy: 'download_parse', label: 'XLSX' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':    { strategy: 'download_parse', label: 'PPTX' },
  'application/rtf':                                                              { strategy: 'download_parse', label: 'RTF' },
};

const FOLDER_MIME = 'application/vnd.google-apps.folder';

const SKIP_MIMES = new Set([
  'application/vnd.google-apps.form',
  'application/vnd.google-apps.map',
  'application/vnd.google-apps.site',
  'application/vnd.google-apps.shortcut',
]);

// ============================================================================
// TYPES
// ============================================================================

export interface DriveCredentials {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: string;
  clientId?: string;
  clientSecret?: string;
}

export interface DriveFileInfo {
  id: string;
  name: string;
  mimeType: string;
  type: 'file' | 'folder';
  icon?: string;
  size?: number;
  modifiedTime: string;
  createdTime?: string;
  parents?: string[];
  extractable: boolean;
  fileTypeLabel: string;
  hasChildren: boolean;
  webViewLink?: string;
}

export interface DriveBrowseResult {
  files: DriveFileInfo[];
  hasMore: boolean;
  nextPageToken?: string;
  folderName?: string;
}

export interface DriveExtractedData {
  fileId: string;
  fileName: string;
  content: string;
  wordCount: number;
  mimeType: string;
  fileTypeLabel: string;
  modifiedTime: string;
  metadata: Record<string, any>;
}

export interface DriveDiscoveryResult {
  email?: string;
  totalFiles: number;
  totalFolders: number;
  totalExtractable: number;
  files: DriveFileInfo[];
}

// ============================================================================
// HELPER: SAFE FETCH WITH AUTH
// ============================================================================

async function driveFetch(
  token: string,
  url: string,
  options: {
    method?: string;
    timeout?: number;
    responseType?: 'json' | 'text' | 'arrayBuffer';
  } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const { method = 'GET', timeout = REQUEST_TIMEOUT_MS, responseType = 'json' } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const fullUrl = url.startsWith('http') ? url : `${DRIVE_API}${url}`;
    const res = await fetch(fullUrl, {
      method,
      headers: { 'Authorization': `Bearer ${token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      if (res.status === 401) return { ok: false, status: 401, data: null, error: 'unauthorized' };
      if (res.status === 403) return { ok: false, status: 403, data: null, error: 'no_permission' };
      if (res.status === 404) return { ok: false, status: 404, data: null, error: 'not_found' };
      if (res.status === 429) return { ok: false, status: 429, data: null, error: 'rate_limited' };
      const body = await res.text().catch(() => '');
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}: ${body.substring(0, 200)}` };
    }

    let data: any;
    if (responseType === 'text') data = await res.text();
    else if (responseType === 'arrayBuffer') data = await res.arrayBuffer();
    else data = await res.json();

    return { ok: true, status: res.status, data };
  } catch (err: any) {
    clearTimeout(timer);
    if (err.name === 'AbortError') return { ok: false, status: 0, data: null, error: 'timeout' };
    return { ok: false, status: 0, data: null, error: err.message?.substring(0, 200) };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================================
// TOKEN REFRESH HELPER
// ============================================================================

export async function refreshGoogleToken(credentials: DriveCredentials): Promise<string> {
  if (!credentials.refreshToken) throw new Error('No refresh token available');
  if (!credentials.clientId || !credentials.clientSecret) throw new Error('Missing client credentials for refresh');

  console.log(`[DriveAdapter] Refreshing token (refresh_token length: ${credentials.refreshToken.length})`);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) {
    const err = await res.text().catch(() => '');
    console.error(`[DriveAdapter] ❌ Token refresh FAILED (${res.status}):`, err.substring(0, 300));
    throw new Error(`Token refresh failed: ${err.substring(0, 200)}`);
  }

  const data = await res.json();
  console.log(`[DriveAdapter] ✅ Token refreshed successfully (new token length: ${data.access_token?.length})`);
  return data.access_token;
}

// ============================================================================
// FILE TYPE HELPERS
// ============================================================================

function getFileTypeInfo(mimeType: string): { extractable: boolean; label: string } {
  if (mimeType === FOLDER_MIME) return { extractable: false, label: 'Folder' };

  const info = EXTRACTABLE_MIMES[mimeType];
  if (info) return { extractable: true, label: info.label };

  if (mimeType.startsWith('text/')) return { extractable: true, label: 'Text' };

  if (mimeType.startsWith('image/') || mimeType.startsWith('video/') || mimeType.startsWith('audio/')) {
    return { extractable: false, label: mimeType.split('/')[0] };
  }

  return { extractable: false, label: 'Binary' };
}

function getFileIcon(mimeType: string, name: string): string {
  if (mimeType === FOLDER_MIME) return '📁';
  if (mimeType.includes('document') || mimeType.includes('word')) return '📝';
  if (mimeType.includes('spreadsheet') || mimeType.includes('sheet') || mimeType.includes('csv')) return '📊';
  if (mimeType.includes('presentation') || mimeType.includes('slide')) return '📰';
  if (mimeType.includes('pdf')) return '📕';
  if (mimeType.startsWith('text/') || mimeType.includes('json') || mimeType.includes('xml')) return '📄';
  if (mimeType.startsWith('image/')) return '🖼️';
  if (mimeType.startsWith('video/')) return '🎬';
  if (mimeType.startsWith('audio/')) return '🎵';
  if (name.endsWith('.md') || name.endsWith('.markdown')) return '📄';
  return '📎';
}

// ============================================================================
// ADAPTER CLASS
// ============================================================================

export class DriveAdapter {
  private token: string = '';
  private email: string = '';

  async connect(credentials: DriveCredentials): Promise<{ email: string }> {
    console.log(`[DriveAdapter] connect() — token length: ${credentials.accessToken?.length || 0}, expiresAt: ${credentials.expiresAt || 'none'}, hasRefreshToken: ${!!credentials.refreshToken}`);

    if (credentials.expiresAt) {
      const expiresAt = new Date(credentials.expiresAt).getTime();
      const now = Date.now();
      const diffMs = expiresAt - now;
      console.log(`[DriveAdapter] Token expires in ${Math.round(diffMs / 1000)}s (${diffMs > 60000 ? 'valid' : 'EXPIRED/expiring'})`);

      if (now >= expiresAt - 60_000) {
        if (credentials.refreshToken && credentials.clientId && credentials.clientSecret) {
          console.log(`[DriveAdapter] Token expired/expiring, refreshing...`);
          this.token = await refreshGoogleToken(credentials);
          console.log(`[DriveAdapter] Token refreshed OK, new length: ${this.token.length}`);
        } else {
          console.warn(`[DriveAdapter] ⚠️ Token expired but no refresh credentials — using expired token`);
          this.token = credentials.accessToken;
        }
      } else {
        this.token = credentials.accessToken;
      }
    } else {
      console.log(`[DriveAdapter] No expiresAt — using token as-is`);
      this.token = credentials.accessToken;
    }

    // Verify: get user email
    console.log(`[DriveAdapter] Verifying token via /about...`);
    const res = await driveFetch(this.token, '/about?fields=user');
    if (!res.ok) {
      console.error(`[DriveAdapter] ❌ Auth verify FAILED: ${res.error} (status: ${res.status})`);
      throw new Error(`Drive auth failed: ${res.error}`);
    }

    this.email = res.data?.user?.emailAddress || '';
    console.log(`[DriveAdapter] ✅ Connected as: ${this.email}`);
    return { email: this.email };
  }

  disconnect(): void {
    this.token = '';
  }

  // ══════════════════════════════════════════════════════════════════════════
  // BROWSE
  // ══════════════════════════════════════════════════════════════════════════

  async listFiles(options: {
    folderId?: string;
    query?: string;
    pageToken?: string;
    pageSize?: number;
  } = {}): Promise<DriveBrowseResult> {
    const { folderId = 'root', query, pageToken, pageSize = 100 } = options;

    let q: string;
    if (query && query.trim()) {
      q = `fullText contains '${query.replace(/'/g, "\\'")}' and trashed = false`;
    } else {
      q = `'${folderId}' in parents and trashed = false`;
    }

    const params = new URLSearchParams({
      q,
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,parents,webViewLink)',
      pageSize: String(Math.min(pageSize, 1000)),
      orderBy: 'folder,modifiedTime desc',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });

    if (pageToken) params.set('pageToken', pageToken);

    const res = await driveFetch(this.token, `/files?${params}`);
    if (!res.ok) throw new Error(`Drive list failed: ${res.error}`);

    let folderName: string | undefined;
    if (folderId !== 'root' && !query) {
      const folderRes = await driveFetch(this.token, `/files/${folderId}?fields=name`);
      if (folderRes.ok) folderName = folderRes.data?.name;
    }

    const files: DriveFileInfo[] = (res.data.files || []).map((f: any) => {
      const isFolder = f.mimeType === FOLDER_MIME;
      const typeInfo = getFileTypeInfo(f.mimeType);

      return {
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        type: isFolder ? 'folder' : 'file',
        icon: getFileIcon(f.mimeType, f.name),
        size: f.size ? parseInt(f.size, 10) : undefined,
        modifiedTime: f.modifiedTime || '',
        createdTime: f.createdTime,
        parents: f.parents,
        extractable: typeInfo.extractable,
        fileTypeLabel: typeInfo.label,
        hasChildren: isFolder,
        webViewLink: f.webViewLink,
      } satisfies DriveFileInfo;
    });

    return {
      files,
      hasMore: !!res.data.nextPageToken,
      nextPageToken: res.data.nextPageToken || undefined,
      folderName,
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CONTENT EXTRACTION
  // ══════════════════════════════════════════════════════════════════════════

  async extractFileContent(fileId: string, mimeType: string, fileName: string): Promise<{
    content: string;
    wordCount: number;
  } | null> {
    console.log(`[DriveAdapter] extractFileContent("${fileName}", mime="${mimeType}", id=${fileId})`);

    const mimeInfo = EXTRACTABLE_MIMES[mimeType];

    if (!mimeInfo && !mimeType.startsWith('text/')) {
      console.log(`[DriveAdapter] ⚠️ SKIP "${fileName}" — mime "${mimeType}" not in EXTRACTABLE_MIMES and not text/*`);
      return null;
    }

    const strategy = mimeInfo?.strategy || 'download_text';
    console.log(`[DriveAdapter] Strategy for "${fileName}": ${strategy}${mimeInfo?.exportMime ? ` (export as ${mimeInfo.exportMime})` : ''}`);

    try {
      let content: string;

      if (mimeInfo?.strategy === 'google_export') {
        console.log(`[DriveAdapter] Exporting Google file "${fileName}" as ${mimeInfo.exportMime}...`);
        content = await this.exportGoogleFile(fileId, mimeInfo.exportMime!);
        console.log(`[DriveAdapter] Export OK: ${content.length} chars`);
      } else if (mimeInfo?.strategy === 'download_text' || mimeType.startsWith('text/')) {
        console.log(`[DriveAdapter] Downloading text "${fileName}"...`);
        content = await this.downloadAsText(fileId);
        console.log(`[DriveAdapter] Download OK: ${content.length} chars`);
      } else if (mimeInfo?.strategy === 'download_parse') {
        console.log(`[DriveAdapter] Download+parse "${fileName}" (${mimeType})...`);
        content = await this.downloadAndParse(fileId, mimeType, fileName);
        console.log(`[DriveAdapter] Parse OK: ${content.length} chars`);
      } else {
        console.log(`[DriveAdapter] No strategy matched for "${fileName}"`);
        return null;
      }

      content = content.substring(0, MAX_CONTENT_LENGTH).trim();
      if (!content || content.length < 10) {
        console.log(`[DriveAdapter] ⚠️ Content too short after trim: ${content.length} chars — skipping "${fileName}"`);
        return null;
      }

      const wordCount = content.split(/\s+/).filter(w => w.length > 0).length;
      console.log(`[DriveAdapter] ✅ Extracted "${fileName}": ${content.length} chars, ${wordCount} words`);
      return { content, wordCount };

    } catch (err: any) {
      console.error(`[DriveAdapter] ❌ extractFileContent FAILED for "${fileName}":`, err.message);
      workerLogger.warn({ fileId, fileName, mimeType, error: err.message },
        '⚠️ [Drive] Content extraction failed');
      return null;
    }
  }

  private async exportGoogleFile(fileId: string, exportMime: string): Promise<string> {
    const params = new URLSearchParams({ mimeType: exportMime });
    const res = await driveFetch(
      this.token,
      `/files/${fileId}/export?${params}`,
      { responseType: 'text', timeout: 30_000 }
    );
    if (!res.ok) {
      console.error(`[DriveAdapter] ❌ Export failed for ${fileId}: ${res.error} (status: ${res.status})`);
      throw new Error(`Export failed: ${res.error}`);
    }
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  private async downloadAsText(fileId: string): Promise<string> {
    const res = await driveFetch(
      this.token,
      `/files/${fileId}?alt=media`,
      { responseType: 'text', timeout: 30_000 }
    );
    if (!res.ok) {
      console.error(`[DriveAdapter] ❌ Download failed for ${fileId}: ${res.error} (status: ${res.status})`);
      throw new Error(`Download failed: ${res.error}`);
    }
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  private async downloadAndParse(fileId: string, mimeType: string, fileName: string): Promise<string> {
    console.log(`[DriveAdapter] downloadAndParse: "${fileName}" (${mimeType})`);

    if (mimeType === 'application/pdf') {
      const metaRes = await driveFetch(this.token, `/files/${fileId}?fields=name,description,size`);
      const meta = metaRes.ok ? metaRes.data : {};
      const desc = meta.description ? `\nDescription: ${meta.description}` : '';
      return `[PDF Document: ${fileName}]${desc}\n(PDF text extraction requires server-side processing. File size: ${meta.size ? Math.round(parseInt(meta.size) / 1024) + 'KB' : 'unknown'})`;
    }

    if (mimeType.includes('wordprocessingml') || mimeType === 'application/rtf') {
      try {
        const res = await driveFetch(
          this.token,
          `/files/${fileId}?alt=media`,
          { responseType: 'arrayBuffer', timeout: 30_000 }
        );
        if (res.ok && res.data) {
          const buf = Buffer.from(res.data);
          const text = buf.toString('utf8')
            .replace(/<[^>]+>/g, ' ')
            .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          console.log(`[DriveAdapter] DOCX/RTF raw extraction: ${text.length} chars`);
          if (text.length > 50) return text.substring(0, MAX_CONTENT_LENGTH);
        }
      } catch (e: any) {
        console.warn(`[DriveAdapter] DOCX/RTF extraction fallback: ${e.message}`);
      }
      return `[Document: ${fileName}] (Binary document — content available in Google Drive)`;
    }

    if (mimeType.includes('spreadsheetml') || mimeType.includes('presentationml')) {
      return `[${mimeType.includes('spreadsheet') ? 'Spreadsheet' : 'Presentation'}: ${fileName}] (Binary format — open in Google Drive for full content)`;
    }

    return `[File: ${fileName}] (${mimeType})`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // BATCH EXTRACTION
  // ══════════════════════════════════════════════════════════════════════════

  async extractMultipleFiles(
    files: Array<{ id: string; name: string; mimeType: string }>,
    onProgress?: (done: number, total: number) => void
  ): Promise<DriveExtractedData[]> {
    const results: DriveExtractedData[] = [];

    console.log(`[DriveAdapter] extractMultipleFiles: ${files.length} files`);
    console.log(`[DriveAdapter] Token available: ${this.token ? `yes (${this.token.length} chars)` : 'NO — MISSING'}`);
    console.log(`[DriveAdapter] Files to extract:`, files.map(f => `"${f.name}" (${f.mimeType})`).join(', '));

    if (!this.token) {
      console.error(`[DriveAdapter] ❌ CRITICAL: No token set. Did connect() run before extractMultipleFiles()?`);
      return results;
    }

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      console.log(`[DriveAdapter] ── [${i + 1}/${files.length}] Processing "${file.name}" (${file.mimeType}) ──`);

      try {
        const extracted = await this.extractFileContent(file.id, file.mimeType, file.name);

        if (extracted && extracted.wordCount > 3) {
          const typeInfo = getFileTypeInfo(file.mimeType);

          console.log(`[DriveAdapter] Fetching metadata for "${file.name}"...`);
          const metaRes = await driveFetch(this.token,
            `/files/${file.id}?fields=modifiedTime,createdTime,webViewLink,size`);

          if (!metaRes.ok) {
            console.warn(`[DriveAdapter] ⚠️ Metadata fetch failed for "${file.name}": ${metaRes.error} (status: ${metaRes.status})`);
          }

          const meta = metaRes.ok ? metaRes.data : {};

          results.push({
            fileId: file.id,
            fileName: file.name,
            content: extracted.content,
            wordCount: extracted.wordCount,
            mimeType: file.mimeType,
            fileTypeLabel: typeInfo.label,
            modifiedTime: meta.modifiedTime || '',
            metadata: {
              createdTime: meta.createdTime,
              webViewLink: meta.webViewLink,
              size: meta.size ? parseInt(meta.size, 10) : undefined,
            },
          });

          console.log(`[DriveAdapter] ✅ Added "${file.name}" to results (${extracted.wordCount} words)`);
        } else {
          console.log(`[DriveAdapter] ⚠️ "${file.name}" extracted but wordCount too low (${extracted?.wordCount ?? 0}) — skipped`);
        }

        onProgress?.(i + 1, files.length);
      } catch (err: any) {
        console.error(`[DriveAdapter] ❌ EXTRACT FAILED "${file.name}":`, err.message);
        workerLogger.warn({ fileId: file.id, name: file.name, error: err.message },
          '⚠️ [Drive] Failed to extract file');
      }

      await delay(RATE_LIMIT_DELAY_MS);
    }

    console.log(`[DriveAdapter] extractMultipleFiles DONE: ${results.length}/${files.length} succeeded`);
    return results;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // DISCOVERY
  // ══════════════════════════════════════════════════════════════════════════

  async discoverDrive(): Promise<DriveDiscoveryResult> {
    const allFiles: DriveFileInfo[] = [];
    const seenIds = new Set<string>();

    let pageToken: string | undefined;
    let fetched = 0;
    while (fetched < MAX_DISCOVERY_FILES) {
      const result = await this.listFiles({ folderId: 'root', pageToken, pageSize: 200 });
      for (const f of result.files) {
        if (!seenIds.has(f.id)) { seenIds.add(f.id); allFiles.push(f); }
      }
      fetched += result.files.length;
      if (!result.hasMore) break;
      pageToken = result.nextPageToken;
      await delay(RATE_LIMIT_DELAY_MS);
    }

    try {
      const params = new URLSearchParams({
        q: 'trashed = false',
        fields: 'files(id,name,mimeType,size,modifiedTime,createdTime,parents,webViewLink)',
        pageSize: '100',
        orderBy: 'viewedByMeTime desc',
        supportsAllDrives: 'true',
      });
      const recentRes = await driveFetch(this.token, `/files?${params}`);
      if (recentRes.ok) {
        for (const f of (recentRes.data.files || [])) {
          if (!seenIds.has(f.id)) {
            seenIds.add(f.id);
            const isFolder = f.mimeType === FOLDER_MIME;
            const typeInfo = getFileTypeInfo(f.mimeType);
            allFiles.push({
              id: f.id, name: f.name, mimeType: f.mimeType,
              type: isFolder ? 'folder' : 'file',
              icon: getFileIcon(f.mimeType, f.name),
              size: f.size ? parseInt(f.size, 10) : undefined,
              modifiedTime: f.modifiedTime || '',
              createdTime: f.createdTime, parents: f.parents,
              extractable: typeInfo.extractable, fileTypeLabel: typeInfo.label,
              hasChildren: isFolder, webViewLink: f.webViewLink,
            });
          }
        }
      }
    } catch { /* non-fatal */ }

    const folders = allFiles.filter(f => f.type === 'folder');
    const files = allFiles.filter(f => f.type === 'file');
    const extractable = files.filter(f => f.extractable);

    return {
      email: this.email,
      totalFiles: files.length,
      totalFolders: folders.length,
      totalExtractable: extractable.length,
      files: allFiles,
    };
  }
}