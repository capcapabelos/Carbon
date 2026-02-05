// lib/workers/polling/box-polling-worker.ts
/**
 * Box Cloud Storage Polling Worker - v3.1
 *
 * Extends BasePollingWorker — inherits ALL v3.0 features:
 * - Adaptive backoff (interval grows/shrinks based on change patterns)
 * - Incremental sync without rediscovery (uses cached metadata.tables[])
 * - Full sync with column metadata refresh
 * - Credential management (decrypt, metadata updates)
 * - Scheduling (next incremental with adaptive interval)
 * - Document generation (table profiles)
 * - Cleanup handling
 *
 * Box-specific:
 * - Folders = "Tables", Files = "Rows"
 * - OAuth2 or JWT Enterprise authentication
 * - Text content extraction for small files (<1MB)
 * - File type distribution & size aggregations
 * - hasChangesSince → default true (no efficient check via REST API)
 *
 * STRATEGIES:
 * - timestamp: Files modified since lastPoll (via Box Search API)
 * - full_scan: List all files in folder
 *
 * NOTE: Box has webhooks but requires an enterprise app.
 * This worker uses polling and works with any Box account.
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
} from './base-polling-worker';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// BOX CREDENTIALS TYPE
// ============================================================================

interface BoxCredentials extends ConnectionCredentials {
  accessToken: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  /** JWT config JSON for enterprise apps */
  boxConfigJson?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/** File extensions that we can extract text content from */
const TEXT_EXTENSIONS = [
  '.txt', '.md', '.json', '.csv', '.xml', '.html', '.htm',
  '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf',
  '.js', '.ts', '.py', '.rb', '.java', '.go', '.rs',
  '.css', '.scss', '.less', '.sql', '.sh', '.bash',
  '.log', '.env', '.gitignore', '.dockerfile',
];

/** Max file size for text content extraction (1MB) */
const MAX_TEXT_FILE_SIZE = 1024 * 1024;

/** Max characters to extract from text files */
const MAX_CONTENT_LENGTH = 10_000;

/** Standard columns for Box file "rows" */
const BOX_FILE_COLUMNS: TableSchema['columns'] = [
  { name: 'id', type: 'STRING', nullable: false, isPrimaryKey: true },
  { name: 'name', type: 'STRING', nullable: false, isPrimaryKey: false },
  { name: 'type', type: 'STRING', nullable: false, isPrimaryKey: false },
  { name: 'size', type: 'NUMBER', nullable: true, isPrimaryKey: false },
  { name: 'modified_at', type: 'TIMESTAMP', nullable: false, isPrimaryKey: false },
  { name: 'created_at', type: 'TIMESTAMP', nullable: false, isPrimaryKey: false },
  { name: 'parent_folder', type: 'STRING', nullable: true, isPrimaryKey: false },
  { name: 'parent_folder_id', type: 'STRING', nullable: true, isPrimaryKey: false },
  { name: 'extension', type: 'STRING', nullable: true, isPrimaryKey: false },
  { name: 'content', type: 'TEXT', nullable: true, isPrimaryKey: false },
];

// ============================================================================
// BOX ADAPTER (extends BaseDatabaseAdapter)
// ============================================================================

class BoxAdapter extends BaseDatabaseAdapter {
  private boxClient: any = null;

  get serviceName(): string {
    return 'Box';
  }

  // ==========================================================================
  // CONNECTION
  // ==========================================================================

  async connect(credentials: ConnectionCredentials): Promise<void> {
    const creds = credentials as BoxCredentials;
    this.credentials = creds;

    // Lazy load box-node-sdk (ESM compat)
    const BoxSDK = (await import('box-node-sdk' as string)) as any;
    const SDK = BoxSDK.default || BoxSDK;

    if (creds.boxConfigJson) {
      // JWT authentication (enterprise)
      const config = JSON.parse(creds.boxConfigJson);
      const sdk =
        typeof SDK.getPreconfiguredInstance === 'function'
          ? SDK.getPreconfiguredInstance(config)
          : new SDK(config);
      this.boxClient = sdk.getAppAuthClient('enterprise');
    } else {
      // OAuth2 authentication
      const sdk =
        typeof SDK === 'function'
          ? new SDK({
              clientID: creds.clientId || process.env.BOX_CLIENT_ID!,
              clientSecret: creds.clientSecret || process.env.BOX_CLIENT_SECRET!,
            })
          : SDK;
      this.boxClient = sdk.getBasicClient(creds.accessToken);
    }

    workerLogger.info({}, '✅ [Box] Connected');
  }

  async disconnect(): Promise<void> {
    this.boxClient = null;
  }

  async testConnection(): Promise<boolean> {
    if (!this.boxClient) return false;
    try {
      await this.boxClient.users.get(this.boxClient.CURRENT_USER_ID);
      return true;
    } catch {
      return false;
    }
  }

  // ==========================================================================
  // DISCOVERY — Root folders as "tables"
  // ==========================================================================

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];
    if (!this.boxClient) return tables;

    try {
      workerLogger.info({}, '🔍 [Box] Discovering root folders...');

      const rootFolder = await this.boxClient.folders.get('0', {
        fields: 'item_collection',
      });

      const items = rootFolder.item_collection?.entries || [];

      // __all_files__ virtual table — represents entire Box account
      tables.push({
        tableName: '__all_files__',
        schema: '0',
        columns: BOX_FILE_COLUMNS,
        estimatedRows: rootFolder.item_collection?.total_count || 0,
        hasTimestampColumn: true,
        suggestedTimestampColumn: 'modified_at',
        hasSequenceColumn: false,
        suggestedSequenceColumn: undefined,
      });

      // Each root folder as a "table"
      for (const item of items) {
        if (item.type !== 'folder') continue;

        try {
          const folderInfo = await this.boxClient.folders.get(item.id, {
            fields: 'name,item_collection,modified_at,created_at',
          });

          tables.push({
            tableName: item.name,
            schema: item.id, // Folder ID as schema
            columns: BOX_FILE_COLUMNS,
            estimatedRows: folderInfo.item_collection?.total_count || 0,
            hasTimestampColumn: true,
            suggestedTimestampColumn: 'modified_at',
            hasSequenceColumn: false,
            suggestedSequenceColumn: undefined,
          });
        } catch (err: any) {
          workerLogger.warn(
            { folder: item.name, error: err.message?.substring(0, 100) },
            `⚠️ [Box] Skipping folder ${item.name}`
          );
        }
      }

      workerLogger.info(
        { foldersFound: tables.length },
        '✅ [Box] Discovery complete'
      );
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Box] Discovery failed');
    }

    return tables;
  }

  // ==========================================================================
  // hasChangesSince — Default: return true (no efficient check via REST)
  // Box doesn't support a single lightweight "any changes?" query.
  // The base default (return true) is the correct behavior.
  // ==========================================================================

  // ==========================================================================
  // ROW COUNT — File count in folder (override: avoids rediscovery)
  // ==========================================================================

  async getRowCount(tableName: string, folderId?: string): Promise<number> {
    if (!this.boxClient) return 0;

    const id = folderId || '0';
    try {
      const folder = await this.boxClient.folders.get(id, {
        fields: 'item_collection',
      });
      return folder.item_collection?.total_count || 0;
    } catch {
      return 0;
    }
  }

  // ==========================================================================
  // SAMPLE ROWS — First N files in folder (override: direct API call)
  // ==========================================================================

  async getSampleRows(
    tableName: string,
    folderId?: string,
    limit: number = 5
  ): Promise<Record<string, any>[]> {
    if (!this.boxClient) return [];

    const id = folderId || '0';
    const rows: Record<string, any>[] = [];

    try {
      const folderItems = await this.boxClient.folders.getItems(id, {
        fields: 'id,name,type,size,modified_at,created_at,extension',
        limit,
      });

      for (const item of folderItems.entries || []) {
        if (item.type === 'file') {
          rows.push(await this.extractFileData(item));
        }
      }
    } catch (err: any) {
      workerLogger.warn(
        { folderId: id, error: err.message },
        '⚠️ [Box] getSampleRows failed'
      );
    }

    return rows;
  }

  // ==========================================================================
  // FETCH RECENT ROWS — Recently modified files (override: Box Search API)
  // ==========================================================================

  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    if (!this.boxClient) return [];

    const folderId = config.schema || '0';
    const rows: Record<string, any>[] = [];

    try {
      if (config.freshnessDate) {
        // Use Box Search API with updated_at_range filter
        const searchResults = await this.boxClient.search.query('', {
          ancestor_folder_ids: folderId === '0' ? undefined : folderId,
          updated_at_range: `${config.freshnessDate}T00:00:00Z,`,
          type: 'file',
          limit: config.limit,
          fields: 'id,name,type,size,modified_at,created_at,parent,extension',
        });

        for (const item of searchResults.entries || []) {
          rows.push(await this.extractFileData(item));
        }
      } else {
        // List folder items sorted by date (most recent first)
        const folderItems = await this.boxClient.folders.getItems(folderId, {
          fields: 'id,name,type,size,modified_at,created_at,extension',
          limit: config.limit,
          sort: 'date',
          direction: 'DESC',
        });

        for (const item of folderItems.entries || []) {
          if (item.type === 'file') {
            rows.push(await this.extractFileData(item));
          }
        }
      }
    } catch (err: any) {
      workerLogger.error(
        { error: err.message, folderId },
        '❌ [Box] fetchRecentRows failed'
      );
    }

    return rows;
  }

  // ==========================================================================
  // AGGREGATIONS — File type distribution, size stats (override: Box-specific)
  // ==========================================================================

  async getTableAggregations(
    tableName: string,
    _columns: TableSchema['columns'],
    folderId?: string
  ): Promise<string> {
    if (!this.boxClient) return 'Aggregations unavailable';

    const id = folderId || '0';
    const lines: string[] = [];

    try {
      const folder = await this.boxClient.folders.get(id, {
        fields: 'item_collection',
      });
      const totalItems = folder.item_collection?.total_count || 0;
      lines.push(`**Total Items:** ${totalItems.toLocaleString()}`);

      // Fetch sample of files for stats
      const items = await this.boxClient.folders.getItems(id, {
        fields: 'id,name,type,size,modified_at,created_at,extension',
        limit: Math.min(totalItems, 100),
      });

      const files = (items.entries || []).filter((i: any) => i.type === 'file');
      const folders = (items.entries || []).filter((i: any) => i.type === 'folder');

      lines.push(`**Files:** ${files.length}`);
      lines.push(`**Subfolders:** ${folders.length}`);

      if (files.length > 0) {
        // Size stats
        const sizes = files.map((f: any) => f.size || 0).filter((s: number) => s > 0);
        if (sizes.length > 0) {
          const totalSize = sizes.reduce((a: number, b: number) => a + b, 0);
          const avgSize = Math.round(totalSize / sizes.length);
          lines.push(`**Total Size:** ${formatFileSize(totalSize)}`);
          lines.push(`**Avg File Size:** ${formatFileSize(avgSize)}`);
          lines.push(
            `**Size Range:** ${formatFileSize(Math.min(...sizes))} — ${formatFileSize(Math.max(...sizes))}`
          );
        }

        // Extension distribution
        const extCounts: Record<string, number> = {};
        for (const f of files) {
          const ext = (f.extension || getExtension(f.name) || 'unknown').toLowerCase();
          extCounts[ext] = (extCounts[ext] || 0) + 1;
        }
        const topExts = Object.entries(extCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([ext, count]) => `${ext} (${count})`)
          .join(', ');
        if (topExts) lines.push(`**File Types:** ${topExts}`);

        // Date range
        const dates = files
          .map((f: any) => new Date(f.modified_at).getTime())
          .filter((d: number) => !isNaN(d));
        if (dates.length > 0) {
          const oldest = new Date(Math.min(...dates)).toISOString().split('T')[0];
          const newest = new Date(Math.max(...dates)).toISOString().split('T')[0];
          lines.push(`**Modified Range:** ${oldest} to ${newest}`);
        }
      }
    } catch (err: any) {
      lines.push(`(Partial aggregation: ${err.message?.substring(0, 80)})`);
    }

    return lines.join('\n') || 'No aggregations available';
  }

  // ==========================================================================
  // fetchRows — Required by abstract class
  // ==========================================================================

  async fetchRows(config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    limit?: number;
    customQuery?: string;
  }): Promise<FetchResult> {
    if (!this.boxClient) return { rows: [], lastValue: null, hasMore: false };

    const limit = config.limit || 100;
    const folderId = config.schema || '0';
    const rows: Record<string, any>[] = [];

    try {
      if (config.strategy === 'timestamp' && config.lastValue) {
        // Search for files modified since lastValue
        const searchResults = await this.boxClient.search.query('', {
          ancestor_folder_ids: folderId === '0' ? undefined : folderId,
          updated_at_range: `${config.lastValue},`,
          type: 'file',
          limit,
          fields: 'id,name,type,size,modified_at,created_at,parent,extension',
        });

        for (const item of searchResults.entries || []) {
          rows.push(await this.extractFileData(item));
        }
      } else {
        // Full scan of folder
        const folderItems = await this.boxClient.folders.getItems(folderId, {
          fields: 'id,name,type,size,modified_at,created_at,extension',
          limit,
        });

        for (const item of folderItems.entries || []) {
          if (item.type === 'file') {
            rows.push(await this.extractFileData(item));
          }
        }
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Box] fetchRows failed');
    }

    // Determine last value (most recent modification date)
    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0) {
      const sorted = [...rows].sort(
        (a, b) =>
          new Date(b.modified_at).getTime() - new Date(a.modified_at).getTime()
      );
      lastValue = sorted[0].modified_at;
    }

    return { rows, lastValue, hasMore: rows.length >= limit };
  }

  // ==========================================================================
  // ROW ID
  // ==========================================================================

  getRowId(row: Record<string, any>, _tableName: string): string {
    return row.id ? String(row.id) : row.name || 'unknown';
  }

  // ==========================================================================
  // FILE DATA EXTRACTION
  // ==========================================================================

  private async extractFileData(item: any): Promise<Record<string, any>> {
    const fileData: Record<string, any> = {
      id: item.id,
      name: item.name,
      type: item.type || 'file',
      size: item.size || 0,
      modified_at: item.modified_at,
      created_at: item.created_at,
      parent_folder: item.parent?.name || 'root',
      parent_folder_id: item.parent?.id || '0',
      extension: item.extension || getExtension(item.name) || '',
    };

    // Extract text content from small text files
    const isTextFile = TEXT_EXTENSIONS.some(ext =>
      item.name.toLowerCase().endsWith(ext)
    );
    const isSmallFile = (item.size || 0) < MAX_TEXT_FILE_SIZE;

    if (isTextFile && isSmallFile && this.boxClient) {
      try {
        const readStream = await this.boxClient.files.getReadStream(item.id);
        const chunks: Buffer[] = [];

        await new Promise<void>((resolve, reject) => {
          readStream.on('data', (chunk: Buffer) => chunks.push(chunk));
          readStream.on('end', resolve);
          readStream.on('error', reject);
        });

        fileData.content = Buffer.concat(chunks)
          .toString('utf-8')
          .substring(0, MAX_CONTENT_LENGTH);
      } catch {
        // Content extraction is best-effort
      }
    }

    return fileData;
  }
}

// ============================================================================
// HELPERS (module-level)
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
// BOX POLLING WORKER (extends BasePollingWorker)
// ============================================================================

export class BoxPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.BOX_POLLING;
  }

  get serviceType(): string {
    return 'box';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new BoxAdapter();
  }

  /**
   * Override: Generates Box-specific Markdown for file rows.
   * Includes content preview for text files.
   */
  protected generateRowMarkdown(
    tableName: string,
    row: Record<string, any>
  ): string {
    const lines = [
      `## Box File: ${row.name}`,
      `- **ID:** ${row.id}`,
      `- **Folder:** ${row.parent_folder || 'root'}`,
      `- **Size:** ${formatFileSize(row.size || 0)}`,
      `- **Extension:** ${row.extension || 'unknown'}`,
      `- **Modified:** ${row.modified_at}`,
      `- **Created:** ${row.created_at}`,
    ];

    if (row.content) {
      lines.push(
        '',
        '### Content Preview:',
        '```',
        row.content.substring(0, 2000),
        '```'
      );
    }

    return lines.join('\n');
  }
}

// ============================================================================
// FACTORY
// ============================================================================

export function createBoxPollingWorker(): BoxPollingWorker {
  return new BoxPollingWorker();
}

export default createBoxPollingWorker;