// lib/workers/adapters/cloud/notion-adapter.ts
/**
 * Notion API Adapter v1.0
 *
 * Extracts page content from Notion workspaces for LLM consumption.
 *
 * KEY DIFFERENCES FROM OTHER ADAPTERS:
 * - Notion has NO "list all pages" endpoint — we use POST /v1/search
 * - Pages are hierarchical (pages contain sub-pages via child blocks)
 * - Content is stored as "blocks" (paragraphs, headings, lists, etc.)
 * - Rich text is normalized to plain text for LLM readability
 *
 * NAVIGATION MODEL:
 * ┌─────────────────────────────────────────┐
 * │ Search workspace (root level)           │
 * │  → Pages + Databases                    │
 * │    → Sub-pages (child_page blocks)      │
 * │      → Sub-sub-pages (recursive)        │
 * └─────────────────────────────────────────┘
 *
 * CONTENT EXTRACTION:
 * Each page → read all blocks → convert to clean text.
 * Block types handled: paragraph, heading_1/2/3, bulleted_list_item,
 * numbered_list_item, to_do, toggle, code, quote, callout, divider,
 * table, child_page (noted as sub-page link), child_database.
 *
 * DEDUPLICATION:
 * sourceId = notion:{userId}:page:{pageId}
 * Each page = ONE data_signal row, UPSERTed on sync.
 */

import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_BLOCKS_PER_PAGE = 500;        // Safety limit
const MAX_SEARCH_RESULTS = 200;          // Max pages from search
const MAX_CONTENT_LENGTH = 15_000;       // Chars per page document
const RATE_LIMIT_DELAY_MS = 350;         // ~3 req/s to stay under 3 req/s limit

// ============================================================================
// TYPES
// ============================================================================

export interface NotionCredentials {
  accessToken: string;
  workspaceId?: string;
  workspaceName?: string;
}

export interface NotionPageInfo {
  id: string;
  title: string;
  type: 'page' | 'database';
  icon?: string;
  parentType: 'workspace' | 'page' | 'database';
  parentId?: string;
  lastEditedAt: string;
  createdAt: string;
  url: string;
  hasChildren: boolean;
  /** For databases: number of entries */
  entryCount?: number;
}

export interface NotionBrowseResult {
  pages: NotionPageInfo[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface NotionPageContent {
  pageId: string;
  title: string;
  content: string;          // Clean text extracted from blocks
  wordCount: number;
  blockCount: number;
  subPages: Array<{ id: string; title: string }>;
  metadata: Record<string, any>;
}

export interface NotionDiscoveryResult {
  workspaceId: string;
  workspaceName: string;
  botId?: string;
  totalPages: number;
  totalDatabases: number;
  pages: NotionPageInfo[];
}

export interface NotionExtractedData {
  pageId: string;
  title: string;
  content: string;
  wordCount: number;
  metadata: Record<string, any>;
}

// ============================================================================
// HELPER: SAFE FETCH
// ============================================================================

async function notionFetch(
  token: string,
  path: string,
  options: {
    method?: string;
    body?: any;
    timeout?: number;
  } = {}
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const { method = 'GET', body, timeout = REQUEST_TIMEOUT_MS } = options;

  const url = `${NOTION_API}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Notion-Version': NOTION_VERSION,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      if (res.status === 401) return { ok: false, status: 401, data: null, error: 'unauthorized' };
      if (res.status === 403) return { ok: false, status: 403, data: null, error: 'no_permission' };
      if (res.status === 404) return { ok: false, status: 404, data: null, error: 'not_found' };
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after');
        return { ok: false, status: 429, data: null, error: `rate_limited:${retryAfter || '1'}` };
      }
      const errBody = await res.text().catch(() => '');
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}: ${errBody.substring(0, 200)}` };
    }

    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err: any) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      return { ok: false, status: 0, data: null, error: 'timeout' };
    }
    return { ok: false, status: 0, data: null, error: err.message?.substring(0, 200) };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ============================================================================
// BLOCK → TEXT CONVERSION
// ============================================================================

/**
 * Extract plain text from a Notion rich_text array.
 */
function richTextToPlain(richTextArray: any[] | undefined): string {
  if (!richTextArray || !Array.isArray(richTextArray)) return '';
  return richTextArray.map(rt => rt.plain_text || '').join('');
}

/**
 * Convert a single Notion block to clean text.
 * Returns empty string for blocks with no text content.
 */
function blockToText(block: any, depth: number = 0): string {
  const type = block.type;
  if (!type) return '';

  const indent = '  '.repeat(depth);
  const content = block[type];
  if (!content) return '';

  switch (type) {
    case 'paragraph':
      return richTextToPlain(content.rich_text);

    case 'heading_1':
      return richTextToPlain(content.rich_text);

    case 'heading_2':
      return richTextToPlain(content.rich_text);

    case 'heading_3':
      return richTextToPlain(content.rich_text);

    case 'bulleted_list_item':
    case 'numbered_list_item':
      return `${indent}- ${richTextToPlain(content.rich_text)}`;

    case 'to_do': {
      const checked = content.checked ? '[x]' : '[ ]';
      return `${indent}${checked} ${richTextToPlain(content.rich_text)}`;
    }

    case 'toggle':
      return richTextToPlain(content.rich_text);

    case 'code': {
      const code = richTextToPlain(content.rich_text);
      const lang = content.language || '';
      // For LLM: include code content inline, truncated
      return code.length > 500
        ? `Code (${lang}): ${code.substring(0, 500)}...`
        : `Code (${lang}): ${code}`;
    }

    case 'quote':
      return `"${richTextToPlain(content.rich_text)}"`;

    case 'callout':
      return richTextToPlain(content.rich_text);

    case 'divider':
      return '---';

    case 'table_of_contents':
      return ''; // Skip — adds no semantic value

    case 'child_page':
      return `[Sub-page: ${content.title || 'Untitled'}]`;

    case 'child_database':
      return `[Database: ${content.title || 'Untitled'}]`;

    case 'bookmark':
      return content.url ? `Bookmark: ${content.url}` : '';

    case 'link_preview':
      return content.url ? `Link: ${content.url}` : '';

    case 'equation':
      return content.expression || '';

    case 'table': {
      // Tables are tricky — rows are child blocks. We'll mark it.
      return '[Table]';
    }

    case 'table_row': {
      const cells = (content.cells || []).map((cell: any[]) => richTextToPlain(cell));
      return cells.join(' | ');
    }

    case 'column_list':
    case 'column':
    case 'synced_block':
    case 'template':
      return ''; // Container blocks — children handled separately

    case 'image':
    case 'video':
    case 'file':
    case 'pdf':
    case 'audio':
      // Media blocks — note existence but skip content
      return `[${type}]`;

    case 'embed':
      return content.url ? `[Embed: ${content.url}]` : '[Embed]';

    case 'breadcrumb':
    case 'unsupported':
      return '';

    default:
      // Try to extract rich_text from unknown block types
      if (content.rich_text) return richTextToPlain(content.rich_text);
      return '';
  }
}

// ============================================================================
// ADAPTER CLASS
// ============================================================================

export class NotionAdapter {
  private token: string = '';
  private workspaceId: string = '';
  private workspaceName: string = '';

  /**
   * Connect and verify the token.
   */
  async connect(credentials: NotionCredentials): Promise<{
    workspaceId: string;
    workspaceName: string;
    botId: string;
  }> {
    this.token = credentials.accessToken;

    // Verify by fetching bot user info
    const res = await notionFetch(this.token, '/users/me');
    if (!res.ok) {
      throw new Error(`Notion auth failed: ${res.error}`);
    }

    // The /users/me endpoint returns the bot user — workspace info is in the owner
    this.workspaceId = credentials.workspaceId || res.data?.bot?.workspace_name || '';
    this.workspaceName = credentials.workspaceName || res.data?.name || 'Notion Workspace';

    return {
      workspaceId: this.workspaceId,
      workspaceName: this.workspaceName,
      botId: res.data?.id || '',
    };
  }

  disconnect(): void {
    this.token = '';
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SEARCH / BROWSE — Used by the pages/ API route
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Search workspace for pages and databases.
   * Used by the pages/ API route for browsing.
   *
   * @param parentId - If provided, returns only children of this page
   * @param cursor - Pagination cursor
   */
  async searchPages(options: {
    query?: string;
    parentId?: string;
    cursor?: string;
    pageSize?: number;
    filter?: 'page' | 'database';
  } = {}): Promise<NotionBrowseResult> {
    const { query, parentId, cursor, pageSize = 50, filter } = options;

    if (parentId) {
      // Get children of a specific page via blocks endpoint
      return this.getChildPages(parentId, cursor);
    }

    // Search entire workspace
    const body: any = {
      page_size: Math.min(pageSize, 100),
    };

    if (query && query.trim()) {
      body.query = query.trim();
    }

    if (filter) {
      body.filter = { value: filter, property: 'object' };
    }

    if (cursor) {
      body.start_cursor = cursor;
    }

    // Sort by last edited
    body.sort = { direction: 'descending', timestamp: 'last_edited_time' };

    const res = await notionFetch(this.token, '/search', { method: 'POST', body });
    if (!res.ok) {
      throw new Error(`Notion search failed: ${res.error}`);
    }

    const pages: NotionPageInfo[] = [];
    for (const item of (res.data.results || [])) {
      const pageInfo = this.parsePageOrDatabase(item);
      if (pageInfo) pages.push(pageInfo);
    }

    return {
      pages,
      hasMore: res.data.has_more || false,
      nextCursor: res.data.next_cursor || undefined,
    };
  }

  /**
   * Get child pages/databases of a specific page.
   * Uses the blocks endpoint to find child_page and child_database blocks.
   */
  private async getChildPages(
    parentId: string,
    cursor?: string
  ): Promise<NotionBrowseResult> {
    const path = `/blocks/${parentId}/children${cursor ? `?start_cursor=${cursor}` : ''}`;
    const res = await notionFetch(this.token, path);
    if (!res.ok) {
      throw new Error(`Failed to get children: ${res.error}`);
    }

    const pages: NotionPageInfo[] = [];
    for (const block of (res.data.results || [])) {
      if (block.type === 'child_page') {
        // Fetch the actual page to get full metadata
        const pageRes = await notionFetch(this.token, `/pages/${block.id}`);
        await delay(RATE_LIMIT_DELAY_MS);
        if (pageRes.ok) {
          const info = this.parsePageOrDatabase(pageRes.data);
          if (info) pages.push(info);
        } else {
          // Fallback: create minimal info from block
          pages.push({
            id: block.id,
            title: block.child_page?.title || 'Untitled',
            type: 'page',
            parentType: 'page',
            parentId,
            lastEditedAt: block.last_edited_time || '',
            createdAt: block.created_time || '',
            url: `https://notion.so/${block.id.replace(/-/g, '')}`,
            hasChildren: block.has_children || false,
          });
        }
      } else if (block.type === 'child_database') {
        pages.push({
          id: block.id,
          title: block.child_database?.title || 'Untitled Database',
          type: 'database',
          parentType: 'page',
          parentId,
          lastEditedAt: block.last_edited_time || '',
          createdAt: block.created_time || '',
          url: `https://notion.so/${block.id.replace(/-/g, '')}`,
          hasChildren: true,
        });
      }
    }

    return {
      pages,
      hasMore: res.data.has_more || false,
      nextCursor: res.data.next_cursor || undefined,
    };
  }

  /**
   * Parse a Notion page or database object into NotionPageInfo.
   */
  private parsePageOrDatabase(item: any): NotionPageInfo | null {
    if (!item || !item.id) return null;

    const isDatabase = item.object === 'database';
    const isPage = item.object === 'page';

    if (!isDatabase && !isPage) return null;

    // Extract title
    let title = 'Untitled';
    if (isDatabase) {
      const titleProp = item.title;
      if (Array.isArray(titleProp) && titleProp.length > 0) {
        title = richTextToPlain(titleProp);
      }
    } else {
      // Page — title is in properties.title or properties.Name
      const props = item.properties || {};
      for (const [, val] of Object.entries(props) as [string, any][]) {
        if (val.type === 'title' && val.title) {
          title = richTextToPlain(val.title);
          break;
        }
      }
    }

    if (!title) title = 'Untitled';

    // Extract icon
    let icon: string | undefined;
    if (item.icon) {
      if (item.icon.type === 'emoji') icon = item.icon.emoji;
    }

    // Parent info
    let parentType: 'workspace' | 'page' | 'database' = 'workspace';
    let parentId: string | undefined;
    if (item.parent) {
      if (item.parent.type === 'page_id') {
        parentType = 'page';
        parentId = item.parent.page_id;
      } else if (item.parent.type === 'database_id') {
        parentType = 'database';
        parentId = item.parent.database_id;
      } else if (item.parent.type === 'block_id') {
        parentType = 'page';
        parentId = item.parent.block_id;
      }
    }

    return {
      id: item.id,
      title,
      type: isDatabase ? 'database' : 'page',
      icon,
      parentType,
      parentId,
      lastEditedAt: item.last_edited_time || '',
      createdAt: item.created_time || '',
      url: item.url || `https://notion.so/${item.id.replace(/-/g, '')}`,
      hasChildren: item.has_children !== false, // Default true for pages
    };
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CONTENT EXTRACTION — Used by the worker
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Extract full text content from a single page.
   * Reads all blocks recursively (up to MAX_BLOCKS_PER_PAGE).
   */
  async extractPageContent(pageId: string): Promise<NotionPageContent> {
    // 1. Get page metadata
    const pageRes = await notionFetch(this.token, `/pages/${pageId}`);
    if (!pageRes.ok) {
      throw new Error(`Failed to fetch page ${pageId}: ${pageRes.error}`);
    }

    const pageInfo = this.parsePageOrDatabase(pageRes.data);
    const title = pageInfo?.title || 'Untitled';

    // 2. Get all blocks (paginated)
    const allBlocks: any[] = [];
    let cursor: string | undefined;
    let blocksFetched = 0;

    while (blocksFetched < MAX_BLOCKS_PER_PAGE) {
      const path = `/blocks/${pageId}/children${cursor ? `?start_cursor=${cursor}` : ''}`;
      const blocksRes = await notionFetch(this.token, path);
      await delay(RATE_LIMIT_DELAY_MS);

      if (!blocksRes.ok) break;

      const blocks = blocksRes.data.results || [];
      allBlocks.push(...blocks);
      blocksFetched += blocks.length;

      if (!blocksRes.data.has_more) break;
      cursor = blocksRes.data.next_cursor;
    }

    // 3. Convert blocks to text
    const textParts: string[] = [];
    const subPages: Array<{ id: string; title: string }> = [];

    for (const block of allBlocks) {
      // Track sub-pages
      if (block.type === 'child_page') {
        subPages.push({
          id: block.id,
          title: block.child_page?.title || 'Untitled',
        });
      }
      if (block.type === 'child_database') {
        subPages.push({
          id: block.id,
          title: block.child_database?.title || 'Untitled Database',
        });
      }

      const text = blockToText(block);
      if (text) textParts.push(text);

      // If block has children (nested content), fetch one level deep
      if (block.has_children && !['child_page', 'child_database'].includes(block.type)) {
        const childRes = await notionFetch(this.token, `/blocks/${block.id}/children`);
        await delay(RATE_LIMIT_DELAY_MS);

        if (childRes.ok) {
          for (const child of (childRes.data.results || [])) {
            const childText = blockToText(child, 1);
            if (childText) textParts.push(childText);
          }
        }
      }
    }

    // 4. Build clean text content
    let content = textParts
      .filter(t => t.trim().length > 0)
      .join('\n')
      .substring(0, MAX_CONTENT_LENGTH);

    // Count words
    const wordCount = content.split(/\s+/).filter(w => w.length > 0).length;

    return {
      pageId,
      title,
      content,
      wordCount,
      blockCount: allBlocks.length,
      subPages,
      metadata: {
        lastEditedAt: pageRes.data.last_edited_time,
        createdAt: pageRes.data.created_time,
        url: pageRes.data.url,
        parentType: pageInfo?.parentType,
        icon: pageInfo?.icon,
      },
    };
  }

  /**
   * Extract content from multiple pages (for batch ingestion).
   */
  async extractMultiplePages(
    pageIds: string[],
    onProgress?: (done: number, total: number) => void
  ): Promise<NotionExtractedData[]> {
    const results: NotionExtractedData[] = [];

    for (let i = 0; i < pageIds.length; i++) {
      try {
        const content = await this.extractPageContent(pageIds[i]);

        if (content.wordCount > 5) {
          results.push({
            pageId: content.pageId,
            title: content.title,
            content: content.content,
            wordCount: content.wordCount,
            metadata: {
              ...content.metadata,
              block_count: content.blockCount,
              sub_pages: content.subPages.length,
              sub_page_titles: content.subPages.map(s => s.title).slice(0, 10),
            },
          });
        }

        onProgress?.(i + 1, pageIds.length);
      } catch (err: any) {
        workerLogger.warn({ pageId: pageIds[i], error: err.message },
          `⚠️ [Notion] Failed to extract page`);
      }

      // Rate limiting between pages
      await delay(RATE_LIMIT_DELAY_MS);
    }

    return results;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // DISCOVERY — Full workspace scan
  // ══════════════════════════════════════════════════════════════════════════

  /**
   * Discover all accessible pages and databases in the workspace.
   * Used by the worker for initial discovery.
   */
  async discoverWorkspace(): Promise<NotionDiscoveryResult> {
    const allPages: NotionPageInfo[] = [];
    let cursor: string | undefined;
    let totalFetched = 0;

    while (totalFetched < MAX_SEARCH_RESULTS) {
      const body: any = {
        page_size: 100,
        sort: { direction: 'descending', timestamp: 'last_edited_time' },
      };
      if (cursor) body.start_cursor = cursor;

      const res = await notionFetch(this.token, '/search', { method: 'POST', body });
      await delay(RATE_LIMIT_DELAY_MS);

      if (!res.ok) break;

      for (const item of (res.data.results || [])) {
        const info = this.parsePageOrDatabase(item);
        if (info) allPages.push(info);
      }

      totalFetched += (res.data.results || []).length;
      if (!res.data.has_more) break;
      cursor = res.data.next_cursor;
    }

    const pages = allPages.filter(p => p.type === 'page');
    const databases = allPages.filter(p => p.type === 'database');

    return {
      workspaceId: this.workspaceId,
      workspaceName: this.workspaceName,
      totalPages: pages.length,
      totalDatabases: databases.length,
      pages: allPages,
    };
  }
}