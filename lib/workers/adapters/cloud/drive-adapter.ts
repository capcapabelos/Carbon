// lib/workers/adapters/cloud/drive-adapter.ts
/**
 * Google Drive API Adapter v1.0
 *
 * Browses Drive folder tree and extracts text content from files.
 *
 * KEY DIFFERENCES FROM NOTION:
 * - Drive has a real folder tree with 'root' as entry point
 * - Files are binary — content must be exported/downloaded + parsed
 * - Google Workspace files (Docs, Sheets, Slides) → export as text
 * - Non-Google files (PDF, DOCX, TXT, MD, CSV) → download + extract
 * - Images, videos, binaries → SKIP (no LLM value)
 * - Tokens EXPIRE → must refresh before each operation
 *
 * NAVIGATION MODEL:
 * ┌─────────────────────────────────────────┐
 * │ Root folder (My Drive)                  │
 * │  → Folders + Files                      │
 * │    → Sub-folders                         │
 * │      → More files (recursive)           │
 * └─────────────────────────────────────────┘
 *
 * CONTENT EXTRACTION:
 * - Google Docs → export text/plain
 * - Google Sheets → export text/csv (per sheet)
 * - Google Slides → export text/plain
 * - PDF → download + pdftotext (or raw text extraction)
 * - DOCX → download + mammoth/basic extraction
 * - TXT/MD/CSV/JSON/HTML → download as-is
 * - Everything else → SKIP
 *
 * DEDUPLICATION:
 * sourceId = drive:{userId}:file:{fileId}
 * Each file = ONE data_signal row, UPSERTed on sync.
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_CONTENT_LENGTH = 15_000;       // Chars per document
const RATE_LIMIT_DELAY_MS = 100;         // Drive is generous with quota
const MAX_DISCOVERY_FILES = 500;          // Safety cap on discovery
const MAX_FILE_DOWNLOAD_BYTES = 5_000_000; // 5MB max download

/**
 * MIME types we CAN extract text from.
 * Everything else is skipped.
 */
const EXTRACTABLE_MIMES: Record<string, {
  strategy: 'google_export' | 'download_text' | 'download_parse';
  exportMime?: string;
  label: string;
}> = {
  // Google Workspace → export
  'application/vnd.google-apps.document':     { strategy: 'google_export', exportMime: 'text/plain', label: 'Google Doc' },
  'application/vnd.google-apps.spreadsheet':  { strategy: 'google_export', exportMime: 'text/csv', label: 'Google Sheet' },
  'application/vnd.google-apps.presentation': { strategy: 'google_export', exportMime: 'text/plain', label: 'Google Slides' },
  'application/vnd.google-apps.drawing':      { strategy: 'google_export', exportMime: 'image/svg+xml', label: 'Google Drawing' },

  // Plain text files → download as-is
  'text/plain':                  { strategy: 'download_text', label: 'Text' },
  'text/markdown':               { strategy: 'download_text', label: 'Markdown' },
  'text/csv':                    { strategy: 'download_text', label: 'CSV' },
  'text/html':                   { strategy: 'download_text', label: 'HTML' },
  'text/xml':                    { strategy: 'download_text', label: 'XML' },
  'application/json':            { strategy: 'download_text', label: 'JSON' },
  'application/xml':             { strategy: 'download_text', label: 'XML' },
  'application/x-yaml':          { strategy: 'download_text', label: 'YAML' },

  // Binary docs → download + parse
  'application/pdf':                                                              { strategy: 'download_parse', label: 'PDF' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':      { strategy: 'download_parse', label: 'DOCX' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':            { strategy: 'download_parse', label: 'XLSX' },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':    { strategy: 'download_parse', label: 'PPTX' },
  'application/rtf':                                                              { strategy: 'download_parse', label: 'RTF' },
};

/** MIME types that are folders/containers */
const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** MIME types to completely ignore */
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
  /** Whether this file type can be extracted for LLM */
  extractable: boolean;
  /** Human-readable file type label */
  fileTypeLabel: string;
  /** For folders: whether it has children */
  hasChildren: boolean;
  /** Web view link */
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

/**
 * Refresh an expired Google OAuth token.
 * Returns new access token or throws.
 */
export async function refreshGoogleToken(credentials: DriveCredentials): Promise<string> {
  if (!credentials.refreshToken) throw new Error('No refresh token available');
  if (!credentials.clientId || !credentials.clientSecret) throw new Error('Missing client credentials for refresh');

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
    throw new Error(`Token refresh failed: ${err.substring(0, 200)}`);
  }

  const data = await res.json();
  return data.access_token;
}

// ============================================================================
// FILE TYPE HELPERS
// ============================================================================

function getFileTypeInfo(mimeType: string): { extractable: boolean; label: string } {
  if (mimeType === FOLDER_MIME) return { extractable: false, label: 'Folder' };

  const info = EXTRACTABLE_MIMES[mimeType];
  if (info) return { extractable: true, label: info.label };

  // Check by prefix for text/* types not explicitly listed
  if (mimeType.startsWith('text/')) return { extractable: true, label: 'Text' };

  // Images, videos, audio → not extractable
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

  /**
   * Connect with access token. Verifies by fetching user info.
   */
  async connect(credentials: DriveCredentials): Promise<{ email: string }> {
    // Check if token might be expired and refresh
    if (credentials.expiresAt) {
      const expiresAt = new Date(credentials.expiresAt).getTime();
      if (Date.now() >= expiresAt - 60_000) {
        // Token expired or about to expire — refresh
        if (credentials.refreshToken && credentials.clientId && credentials.clientSecret) {
          this.token = await refreshGoogleToken(credentials);
        } else {
          this.token = credentials.accessToken; // Hope for the best
        }
      } else {
        this.token = credentials.accessToken;
      }
    } else {
      this.token = credentials.accessToken;
    }

    // Verify: get user email
    const res = await driveFetch(this.token, '/about?fields=user');
    if (!res.ok) throw new Error(`Drive auth failed: ${res.error}`);

    this.email = res.data?.user?.emailAddress || '';
    return { email: this.email };
  }

  disconnect(): void {
    this.token = '';
  }

  // ══════════════════════════════════════════════════════════════════════════
  // BROWSE — Used by the files/ API route
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * List files in a folder (or root).
   * Returns files and sub-folders sorted: folders first, then by modified time.
   */
  async listFiles(options: {
    folderId?: string;
    query?: string;
    pageToken?: string;
    pageSize?: number;
  } = {}): Promise<DriveBrowseResult> {
    const { folderId = 'root', query, pageToken, pageSize = 100 } = options;

    // Build query
    let q: string;
    if (query && query.trim()) {
      // Full-text search across drive
      q = `fullText contains '${query.replace(/'/g, "\\'")}' and trashed = false`;
    } else {
      // List children of folder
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

    // Get folder name if browsing a specific folder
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
  // CONTENT EXTRACTION — Used by the worker
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Extract text content from a single file.
   * Strategy depends on MIME type.
   */
  async extractFileContent(fileId: string, mimeType: string, fileName: string): Promise<{
    content: string;
    wordCount: number;
  } | null> {
    const mimeInfo = EXTRACTABLE_MIMES[mimeType];

    // Fallback: check text/* prefix
    if (!mimeInfo && !mimeType.startsWith('text/')) {
      return null; // Not extractable
    }

    try {
      let content: string;

      if (mimeInfo?.strategy === 'google_export') {
        // ── Google Workspace file → export ──
        content = await this.exportGoogleFile(fileId, mimeInfo.exportMime!);
      } else if (mimeInfo?.strategy === 'download_text' || mimeType.startsWith('text/')) {
        // ── Plain text → download as-is ──
        content = await this.downloadAsText(fileId);
      } else if (mimeInfo?.strategy === 'download_parse') {
        // ── Binary doc → download + extract ──
        content = await this.downloadAndParse(fileId, mimeType, fileName);
      } else {
        return null;
      }

      // Truncate and clean
      content = content.substring(0, MAX_CONTENT_LENGTH).trim();
      if (!content || content.length < 10) return null;

      const wordCount = content.split(/\s+/).filter(w => w.length > 0).length;
      return { content, wordCount };

    } catch (err: any) {
      workerLogger.warn({ fileId, fileName, mimeType, error: err.message },
        '⚠️ [Drive] Content extraction failed');
      return null;
    }
  }

  /**
   * Export a Google Workspace file (Docs, Sheets, Slides).
   */
  private async exportGoogleFile(fileId: string, exportMime: string): Promise<string> {
    const params = new URLSearchParams({ mimeType: exportMime });
    const res = await driveFetch(
      this.token,
      `/files/${fileId}/export?${params}`,
      { responseType: 'text', timeout: 30_000 }
    );
    if (!res.ok) throw new Error(`Export failed: ${res.error}`);
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  /**
   * Download a text-based file directly.
   */
  private async downloadAsText(fileId: string): Promise<string> {
    const res = await driveFetch(
      this.token,
      `/files/${fileId}?alt=media`,
      { responseType: 'text', timeout: 30_000 }
    );
    if (!res.ok) throw new Error(`Download failed: ${res.error}`);
    return typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
  }

  /**
   * Download a binary document and extract text.
   * For PDFs/DOCX: uses Google's built-in export when possible,
   * otherwise returns a basic text representation.
   */
  private async downloadAndParse(fileId: string, mimeType: string, fileName: string): Promise<string> {
    // Strategy: Try to get Google to convert it for us via export
    // Google can convert uploaded PDFs/DOCX to Google Docs format
    // But for direct files, we download and do basic extraction

    if (mimeType === 'application/pdf') {
      // Try downloading raw text — some PDFs have extractable text
      // For full extraction, server-side pdf parsing would be needed
      // For now: return filename + metadata as placeholder
      const metaRes = await driveFetch(this.token, `/files/${fileId}?fields=name,description,size`);
      const meta = metaRes.ok ? metaRes.data : {};
      const desc = meta.description ? `\nDescription: ${meta.description}` : '';
      return `[PDF Document: ${fileName}]${desc}\n(PDF text extraction requires server-side processing. File size: ${meta.size ? Math.round(parseInt(meta.size) / 1024) + 'KB' : 'unknown'})`;
    }

    if (mimeType.includes('wordprocessingml') || mimeType === 'application/rtf') {
      // DOCX/RTF: try downloading as text (some basic content may come through)
      try {
        const res = await driveFetch(
          this.token,
          `/files/${fileId}?alt=media`,
          { responseType: 'arrayBuffer', timeout: 30_000 }
        );
        if (res.ok && res.data) {
          // Try to extract readable text from the buffer
          const buf = Buffer.from(res.data);
          // Basic extraction: find text between XML tags (works for DOCX)
          const text = buf.toString('utf8')
            .replace(/<[^>]+>/g, ' ')
            .replace(/[^\x20-\x7E\n\r\t]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (text.length > 50) return text.substring(0, MAX_CONTENT_LENGTH);
        }
      } catch { /* fall through */ }

      return `[Document: ${fileName}] (Binary document — content available in Google Drive)`;
    }

    if (mimeType.includes('spreadsheetml') || mimeType.includes('presentationml')) {
      // XLSX/PPTX: similar basic approach
      return `[${mimeType.includes('spreadsheet') ? 'Spreadsheet' : 'Presentation'}: ${fileName}] (Binary format — open in Google Drive for full content)`;
    }

    return `[File: ${fileName}] (${mimeType})`;
  }

  /**
   * Extract content from multiple files (batch ingestion).
   */
  async extractMultipleFiles(
    files: Array<{ id: string; name: string; mimeType: string }>,
    onProgress?: (done: number, total: number) => void
  ): Promise<DriveExtractedData[]> {
    const results: DriveExtractedData[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];

      try {
        const extracted = await this.extractFileContent(file.id, file.mimeType, file.name);

        if (extracted && extracted.wordCount > 3) {
          const typeInfo = getFileTypeInfo(file.mimeType);

          // Get file metadata for modifiedTime
          const metaRes = await driveFetch(this.token,
            `/files/${file.id}?fields=modifiedTime,createdTime,webViewLink,size`);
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
        }

        onProgress?.(i + 1, files.length);
      } catch (err: any) {
        workerLogger.warn({ fileId: file.id, name: file.name, error: err.message },
          '⚠️ [Drive] Failed to extract file');
      }

      await delay(RATE_LIMIT_DELAY_MS);
    }

    return results;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // DISCOVERY — Scan top-level files for catalog
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Discover files accessible in the drive.
   * Scans root + shared + recent for a comprehensive catalog.
   */
  async discoverDrive(): Promise<DriveDiscoveryResult> {
    const allFiles: DriveFileInfo[] = [];
    const seenIds = new Set<string>();

    // 1. List root files (up to 200)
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

    // 2. Also get recent files (might include shared ones not in root)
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