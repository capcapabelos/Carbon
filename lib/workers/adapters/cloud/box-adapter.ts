// lib/workers/polling/adapters/box-adapter.ts
/**
 * Box Cloud Storage Adapter
 *
 * Box es diferente a las DBs — sincronizamos ARCHIVOS, no filas.
 * Mapeo conceptual:
 *   - "Tablas" = Carpetas raíz de Box
 *   - "Filas"  = Archivos dentro de cada carpeta
 *   - "Columns" = Metadatos del archivo (id, name, size, modified_at, content)
 *
 * Soporta:
 * - OAuth2 (access token + refresh token)
 * - JWT Enterprise (boxConfigJson)
 * - Detección de archivos nuevos/modificados via search API
 * - Extracción de contenido de archivos de texto pequeños (<1MB)
 *
 * 8 métodos = soporte completo para smart ingestion:
 * connect, disconnect, getDatabaseInfo, discoverTables,
 * getRowCount, fetchRecentRows, getTableAggregations, getSampleRows
 */

import { workerLogger } from '@/lib/logger';
import type {
  DatabaseAdapter,
  DatabaseInfo,
  TableInfo,
  ColumnInfo,
  FetchRecentConfig,
} from '../types';
import { safeRow } from '../types';

// ============================================================================
// TYPES
// ============================================================================

export interface BoxCredentials {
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
const BOX_FILE_COLUMNS: ColumnInfo[] = [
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
// BOX ADAPTER
// ============================================================================

export class BoxAdapter implements DatabaseAdapter {
  private boxClient: any = null;
  private credentials: BoxCredentials | null = null;

  readonly serviceName = 'Box';

  // ==========================================================================
  // CONNECTION
  // ==========================================================================

  async connect(credentials: BoxCredentials): Promise<void> {
    this.credentials = credentials;

    // Lazy load box-node-sdk (ESM compat)
    const BoxSDK = (await import('box-node-sdk' as string)) as any;
    const SDK = BoxSDK.default || BoxSDK;

    if (credentials.boxConfigJson) {
      // JWT authentication (enterprise)
      const config = JSON.parse(credentials.boxConfigJson);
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
              clientID:
                credentials.clientId || process.env.BOX_CLIENT_ID!,
              clientSecret:
                credentials.clientSecret || process.env.BOX_CLIENT_SECRET!,
            })
          : SDK;
      this.boxClient = sdk.getBasicClient(credentials.accessToken);
    }

    workerLogger.info({}, '✅ [Box] Connected');
  }

  async disconnect(): Promise<void> {
    this.boxClient = null;
    this.credentials = null;
  }

  // ==========================================================================
  // DATABASE INFO (Box Account Info)
  // ==========================================================================

  async getDatabaseInfo(): Promise<DatabaseInfo> {
    if (!this.boxClient) {
      return {
        version: 'Unknown',
        serviceName: 'Box',
        instanceName: 'Unknown',
      };
    }

    try {
      const user = await this.boxClient.users.get(
        this.boxClient.CURRENT_USER_ID
      );
      return {
        version: 'Box Cloud Storage',
        serviceName: user.login || 'Box',
        instanceName: user.name || 'Unknown',
      };
    } catch {
      return {
        version: 'Box Cloud Storage',
        serviceName: 'Box',
        instanceName: 'Unknown',
      };
    }
  }

  // ==========================================================================
  // DISCOVERY — Root folders as "tables"
  // ==========================================================================

  async discoverTables(): Promise<TableInfo[]> {
    const tables: TableInfo[] = [];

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
            estimatedRows:
              folderInfo.item_collection?.total_count || 0,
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
      workerLogger.error(
        { error: err.message },
        '❌ [Box] Discovery failed'
      );
    }

    return tables;
  }

  // ==========================================================================
  // ROW COUNT — File count in a folder
  // ==========================================================================

  async getRowCount(
    tableName: string,
    folderId?: string
  ): Promise<number> {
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
  // FETCH RECENT ROWS — Recently modified files
  // ==========================================================================

  async fetchRecentRows(
    config: FetchRecentConfig
  ): Promise<Record<string, any>[]> {
    if (!this.boxClient) return [];

    const folderId = config.schema || '0';
    const rows: Record<string, any>[] = [];

    try {
      if (config.freshnessDate) {
        // Use Box Search API with updated_at_range filter
        const searchResults = await this.boxClient.search.query('', {
          ancestor_folder_ids:
            folderId === '0' ? undefined : folderId,
          updated_at_range: `${config.freshnessDate}T00:00:00Z,`,
          type: 'file',
          limit: config.limit,
          fields:
            'id,name,type,size,modified_at,created_at,parent,extension',
        });

        for (const item of searchResults.entries || []) {
          rows.push(await this.extractFileData(item));
        }
      } else {
        // List folder items sorted by date (most recent first)
        const folderItems = await this.boxClient.folders.getItems(
          folderId,
          {
            fields:
              'id,name,type,size,modified_at,created_at,extension',
            limit: config.limit,
            sort: 'date',
            direction: 'DESC',
          }
        );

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

    return rows.map(r => safeRow(r));
  }

  // ==========================================================================
  // SAMPLE ROWS — First N files in folder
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
        fields:
          'id,name,type,size,modified_at,created_at,extension',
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

    return rows.map(r => safeRow(r));
  }

  // ==========================================================================
  // AGGREGATIONS — File type distribution, size stats
  // ==========================================================================

  async getTableAggregations(
    tableName: string,
    _columns: ColumnInfo[],
    folderId?: string
  ): Promise<string> {
    if (!this.boxClient) return 'Aggregations unavailable';

    const id = folderId || '0';
    const lines: string[] = [];

    try {
      // Get folder info for total count
      const folder = await this.boxClient.folders.get(id, {
        fields: 'item_collection',
      });
      const totalItems = folder.item_collection?.total_count || 0;
      lines.push(`**Total Items:** ${totalItems.toLocaleString()}`);

      // Fetch a sample of files to compute stats
      const items = await this.boxClient.folders.getItems(id, {
        fields: 'id,name,type,size,modified_at,created_at,extension',
        limit: Math.min(totalItems, 100),
      });

      const files = (items.entries || []).filter(
        (i: any) => i.type === 'file'
      );
      const folders = (items.entries || []).filter(
        (i: any) => i.type === 'folder'
      );

      lines.push(`**Files:** ${files.length}`);
      lines.push(`**Subfolders:** ${folders.length}`);

      if (files.length > 0) {
        // Size stats
        const sizes = files
          .map((f: any) => f.size || 0)
          .filter((s: number) => s > 0);
        if (sizes.length > 0) {
          const totalSize = sizes.reduce(
            (a: number, b: number) => a + b,
            0
          );
          const avgSize = Math.round(totalSize / sizes.length);
          const maxSize = Math.max(...sizes);
          const minSize = Math.min(...sizes);
          lines.push(
            `**Total Size:** ${this.formatFileSize(totalSize)}`
          );
          lines.push(
            `**Avg File Size:** ${this.formatFileSize(avgSize)}`
          );
          lines.push(
            `**Size Range:** ${this.formatFileSize(minSize)} — ${this.formatFileSize(maxSize)}`
          );
        }

        // Extension distribution
        const extCounts: Record<string, number> = {};
        for (const f of files) {
          const ext =
            (f.extension || this.getExtension(f.name) || 'unknown')
              .toLowerCase();
          extCounts[ext] = (extCounts[ext] || 0) + 1;
        }
        const topExts = Object.entries(extCounts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([ext, count]) => `${ext} (${count})`)
          .join(', ');
        if (topExts) {
          lines.push(`**File Types:** ${topExts}`);
        }

        // Date range
        const dates = files
          .map((f: any) => new Date(f.modified_at).getTime())
          .filter((d: number) => !isNaN(d));
        if (dates.length > 0) {
          const oldest = new Date(Math.min(...dates))
            .toISOString()
            .split('T')[0];
          const newest = new Date(Math.max(...dates))
            .toISOString()
            .split('T')[0];
          lines.push(`**Modified Range:** ${oldest} to ${newest}`);
        }
      }
    } catch (err: any) {
      workerLogger.warn(
        { folderId: id, error: err.message },
        '⚠️ [Box] Aggregations partial failure'
      );
      lines.push(`(Partial aggregation: ${err.message?.substring(0, 80)})`);
    }

    return lines.join('\n') || 'No aggregations available';
  }

  // ==========================================================================
  // FILE DATA EXTRACTION
  // ==========================================================================

  /**
   * Extracts metadata (and optionally text content) from a Box file item.
   */
  async extractFileData(
    item: any
  ): Promise<Record<string, any>> {
    const fileData: Record<string, any> = {
      id: item.id,
      name: item.name,
      type: item.type || 'file',
      size: item.size || 0,
      modified_at: item.modified_at,
      created_at: item.created_at,
      parent_folder: item.parent?.name || 'root',
      parent_folder_id: item.parent?.id || '0',
      extension:
        item.extension || this.getExtension(item.name) || '',
    };

    // Extract text content from small text files
    const isTextFile = TEXT_EXTENSIONS.some(ext =>
      item.name.toLowerCase().endsWith(ext)
    );
    const isSmallFile = (item.size || 0) < MAX_TEXT_FILE_SIZE;

    if (isTextFile && isSmallFile && this.boxClient) {
      try {
        const readStream = await this.boxClient.files.getReadStream(
          item.id
        );
        const chunks: Buffer[] = [];

        await new Promise<void>((resolve, reject) => {
          readStream.on('data', (chunk: Buffer) =>
            chunks.push(chunk)
          );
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

  // ==========================================================================
  // ROW ID
  // ==========================================================================

  getRowId(row: Record<string, any>, _tableName: string): string {
    return row.id ? String(row.id) : row.name || 'unknown';
  }

  // ==========================================================================
  // HELPERS
  // ==========================================================================

  private getExtension(filename: string): string {
    const dot = filename.lastIndexOf('.');
    return dot >= 0 ? filename.substring(dot + 1) : '';
  }

  private formatFileSize(bytes: number): string {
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
}

export default BoxAdapter;