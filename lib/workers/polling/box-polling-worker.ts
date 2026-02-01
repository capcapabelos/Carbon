// lib/workers/polling/box-polling-worker.ts
/**
 * Box Cloud Storage Polling Worker
 * 
 * Worker dedicado para sincronizar archivos desde Box.
 * Box es diferente a las DBs - sincronizamos ARCHIVOS, no filas.
 * 
 * SOPORTA:
 * - Listar archivos y carpetas
 * - Detectar archivos nuevos/modificados
 * - Descargar contenido de archivos de texto
 * - Extraer metadata de archivos
 * 
 * ESTRATEGIAS:
 * - timestamp: Archivos modificados desde lastPoll
 * - full_scan: Listar todos los archivos
 * 
 * NOTA: Box tiene webhooks, pero requieren una app enterprise.
 * Este worker funciona con cualquier cuenta de Box.
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
} from './base-polling-worker';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// BOX CREDENTIALS TYPE
// ============================================================================

interface BoxCredentials extends ConnectionCredentials {
  accessToken: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  // O usando JWT (enterprise)
  boxConfigJson?: string;
}

// ============================================================================
// BOX ADAPTER
// ============================================================================

class BoxAdapter extends BaseDatabaseAdapter {
  private boxClient: any = null;

  get serviceName(): string {
    return 'Box';
  }

  async connect(credentials: BoxCredentials): Promise<void> {
    // FIX: cast import to any — box-node-sdk ESM types don't match runtime API
    const BoxSDK = (await import('box-node-sdk' as string)) as any;
    const SDK = BoxSDK.default || BoxSDK;

    if (credentials.boxConfigJson) {
      // JWT authentication (enterprise)
      const config = JSON.parse(credentials.boxConfigJson);
      const sdk = typeof SDK.getPreconfiguredInstance === 'function'
        ? SDK.getPreconfiguredInstance(config)
        : new SDK(config);
      this.boxClient = sdk.getAppAuthClient('enterprise');
    } else {
      // OAuth2 authentication
      const sdk = typeof SDK === 'function'
        ? new SDK({
            clientID: credentials.clientId || process.env.BOX_CLIENT_ID!,
            clientSecret: credentials.clientSecret || process.env.BOX_CLIENT_SECRET!,
          })
        : SDK;

      this.boxClient = sdk.getBasicClient(credentials.accessToken);
    }

    this.credentials = credentials;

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

  async discoverTables(): Promise<TableSchema[]> {
    // En Box, las "tablas" son carpetas raíz
    const tables: TableSchema[] = [];

    try {
      const rootFolder = await this.boxClient.folders.get('0', {
        fields: 'item_collection',
      });

      const items = rootFolder.item_collection?.entries || [];

      // Listar carpetas como "tablas"
      for (const item of items) {
        if (item.type === 'folder') {
          const folderInfo = await this.boxClient.folders.get(item.id, {
            fields: 'name,item_collection,modified_at,created_at',
          });

          tables.push({
            tableName: item.name,
            schema: item.id,  // Folder ID como schema
            columns: [
              { name: 'id', type: 'STRING', nullable: false, isPrimaryKey: true },
              { name: 'name', type: 'STRING', nullable: false, isPrimaryKey: false },
              { name: 'type', type: 'STRING', nullable: false, isPrimaryKey: false },
              { name: 'size', type: 'NUMBER', nullable: true, isPrimaryKey: false },
              { name: 'modified_at', type: 'TIMESTAMP', nullable: false, isPrimaryKey: false },
              { name: 'created_at', type: 'TIMESTAMP', nullable: false, isPrimaryKey: false },
              { name: 'content', type: 'TEXT', nullable: true, isPrimaryKey: false },
            ],
            estimatedRows: folderInfo.item_collection?.total_count || 0,
            hasTimestampColumn: true,
            suggestedTimestampColumn: 'modified_at',
            hasSequenceColumn: false,
            suggestedSequenceColumn: undefined,
          });
        }
      }

      // También agregar "All Files" como opción
      tables.unshift({
        tableName: '__all_files__',
        schema: '0',
        columns: [
          { name: 'id', type: 'STRING', nullable: false, isPrimaryKey: true },
          { name: 'name', type: 'STRING', nullable: false, isPrimaryKey: false },
          { name: 'type', type: 'STRING', nullable: false, isPrimaryKey: false },
          { name: 'modified_at', type: 'TIMESTAMP', nullable: false, isPrimaryKey: false },
        ],
        estimatedRows: 0,
        hasTimestampColumn: true,
        suggestedTimestampColumn: 'modified_at',
        hasSequenceColumn: false,
        suggestedSequenceColumn: undefined,
      });

    } catch (error: any) {
      workerLogger.error({ error: error.message }, '[Box] Error discovering folders');
    }

    return tables;
  }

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
    const limit = config.limit || 100;
    const folderId = config.schema || '0';
    const rows: Record<string, any>[] = [];

    try {
      if (config.strategy === 'timestamp' && config.lastValue) {
        // Buscar archivos modificados desde lastValue
        const searchResults = await this.boxClient.search.query('', {
          ancestor_folder_ids: folderId === '0' ? undefined : folderId,
          updated_at_range: `${config.lastValue},`,
          type: 'file',
          limit: limit,
          fields: 'id,name,type,size,modified_at,created_at,parent',
        });

        for (const item of searchResults.entries || []) {
          const fileData = await this.extractFileData(item);
          rows.push(fileData);
        }
      } else {
        // Full scan de la carpeta
        const folderItems = await this.boxClient.folders.getItems(folderId, {
          fields: 'id,name,type,size,modified_at,created_at',
          limit: limit,
        });

        for (const item of folderItems.entries || []) {
          if (item.type === 'file') {
            const fileData = await this.extractFileData(item);
            rows.push(fileData);
          }
        }
      }
    } catch (error: any) {
      workerLogger.error({ error: error.message }, '[Box] Error fetching files');
    }

    // Determinar último valor (última fecha de modificación)
    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0) {
      const sortedRows = [...rows].sort((a, b) =>
        new Date(b.modified_at).getTime() - new Date(a.modified_at).getTime()
      );
      lastValue = sortedRows[0].modified_at;
    }

    return {
      rows,
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  /**
   * Extrae datos de un archivo, incluyendo contenido si es texto
   */
  private async extractFileData(item: any): Promise<Record<string, any>> {
    const fileData: Record<string, any> = {
      id: item.id,
      name: item.name,
      type: item.type,
      size: item.size,
      modified_at: item.modified_at,
      created_at: item.created_at,
      parent_folder: item.parent?.name || 'root',
      parent_folder_id: item.parent?.id || '0',
    };

    // Intentar extraer contenido de archivos de texto pequeños
    const textExtensions = ['.txt', '.md', '.json', '.csv', '.xml', '.html', '.yml', '.yaml'];
    const isTextFile = textExtensions.some(ext => item.name.toLowerCase().endsWith(ext));
    const isSmallFile = (item.size || 0) < 1024 * 1024;  // < 1MB

    if (isTextFile && isSmallFile) {
      try {
        const readStream = await this.boxClient.files.getReadStream(item.id);
        const chunks: Buffer[] = [];

        await new Promise((resolve, reject) => {
          readStream.on('data', (chunk: Buffer) => chunks.push(chunk));
          readStream.on('end', resolve);
          readStream.on('error', reject);
        });

        fileData.content = Buffer.concat(chunks).toString('utf-8').substring(0, 10000);
      } catch {
        // Si falla, no pasa nada
      }
    }

    return fileData;
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    return row.id || row.name;
  }
}

// ============================================================================
// BOX POLLING WORKER
// ============================================================================

export class BoxPollingWorker extends BasePollingWorker {
  // FIX: hardcoded queue name instead of QUEUE_NAMES.BOX_POLLING
  get queueName(): string {
    return 'box-polling';
  }

  get serviceType(): string {
    return 'box';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new BoxAdapter();
  }

  /**
   * Override: Genera Markdown específico para archivos
   */
  protected generateRowMarkdown(tableName: string, row: Record<string, any>): string {
    const lines = [
      `## Box File: ${row.name}`,
      `- **ID:** ${row.id}`,
      `- **Folder:** ${row.parent_folder}`,
      `- **Size:** ${this.formatFileSize(row.size)}`,
      `- **Modified:** ${row.modified_at}`,
      `- **Created:** ${row.created_at}`,
    ];

    if (row.content) {
      lines.push('', '### Content Preview:', '```', row.content.substring(0, 2000), '```');
    }

    return lines.join('\n');
  }

  private formatFileSize(bytes: number): string {
    if (!bytes) return 'Unknown';
    const units = ['B', 'KB', 'MB', 'GB'];
    let unitIndex = 0;
    let size = bytes;

    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024;
      unitIndex++;
    }

    return `${size.toFixed(1)} ${units[unitIndex]}`;
  }
}

export function createBoxPollingWorker(): BoxPollingWorker {
  return new BoxPollingWorker();
}

export default createBoxPollingWorker;