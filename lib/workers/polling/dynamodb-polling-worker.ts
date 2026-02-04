// lib/workers/polling/dynamodb-polling-worker.ts
/**
 * AWS DynamoDB Polling Worker
 * 
 * Worker dedicado para sincronizar datos desde Amazon DynamoDB.
 * DynamoDB es NoSQL, así que el "schema discovery" es diferente.
 * 
 * SOPORTA:
 * - DynamoDB Tables
 * - DynamoDB Global Tables
 * - On-Demand y Provisioned capacity
 * 
 * ESTRATEGIAS:
 * - timestamp: Usando un atributo de timestamp (si existe)
 * - sequence: Usando Sort Key numérico
 * - full_scan: Scan completo de la tabla
 * 
 * NOTA: DynamoDB tiene DynamoDB Streams para cambios en tiempo real,
 * pero requiere configuración adicional. Este worker usa polling.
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
// DYNAMODB CREDENTIALS TYPE
// ============================================================================

interface DynamoDBCredentials extends ConnectionCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  sessionToken?: string;  // Para credenciales temporales
  endpoint?: string;      // Para DynamoDB Local
}

// ============================================================================
// DYNAMODB ADAPTER (COMPLETO)
// ============================================================================

class DynamoDBAdapter extends BaseDatabaseAdapter {
  private client: any = null;
  private docClient: any = null;
  private region: string = '';

  get serviceName(): string {
    return 'DynamoDB';
  }

  async connect(credentials: DynamoDBCredentials): Promise<void> {
    const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');

    const config: any = {
      region: credentials.region,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken: credentials.sessionToken,
      },
    };

    if (credentials.endpoint) {
      config.endpoint = credentials.endpoint;
    }

    this.client = new DynamoDBClient(config);
    this.docClient = DynamoDBDocumentClient.from(this.client, {
      marshallOptions: { removeUndefinedValues: true },
    });
    this.credentials = credentials;
    this.region = credentials.region;

    workerLogger.info({
      region: credentials.region,
    }, '✅ [DynamoDB] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      this.client.destroy();
      this.client = null;
      this.docClient = null;
    }
  }

  async testConnection(): Promise<boolean> {
    if (!this.client) return false;

    try {
      const { ListTablesCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
      await this.client.send(new ListTablesCommand({ Limit: 1 }));
      return true;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];
    const { ListTablesCommand, DescribeTableCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');

    // Listar todas las tablas
    let lastEvaluatedTableName: string | undefined;
    const tableNames: string[] = [];

    do {
      const response = await this.client.send(
        new ListTablesCommand({
          ExclusiveStartTableName: lastEvaluatedTableName,
        })
      );

      tableNames.push(...(response.TableNames || []));
      lastEvaluatedTableName = response.LastEvaluatedTableName;
    } while (lastEvaluatedTableName);

    // Describir cada tabla (max 50)
    for (const tableName of tableNames.slice(0, 50)) {
      try {
        const describeResponse = await this.client.send(
          new DescribeTableCommand({ TableName: tableName })
        );

        const table = describeResponse.Table;
        if (!table) continue;

        // Construir "columnas" desde KeySchema y AttributeDefinitions
        const columns = (table.AttributeDefinitions || []).map((attr: any) => ({
          name: attr.AttributeName,
          type: this.mapDynamoType(attr.AttributeType),
          nullable: !table.KeySchema?.some((k: any) => k.AttributeName === attr.AttributeName),
          isPrimaryKey: table.KeySchema?.some(
            (k: any) => k.AttributeName === attr.AttributeName && k.KeyType === 'HASH'
          ),
        }));

        // DynamoDB no tiene timestamps nativos, pero podemos sugerir
        // atributos comunes como 'createdAt', 'updatedAt'
        const possibleTimestamps = ['updatedAt', 'updated_at', 'modifiedAt', 'modified_at', 'createdAt', 'created_at'];
        const suggestedTimestamp = possibleTimestamps.find(name =>
          columns.some((c: any) => c.name.toLowerCase() === name.toLowerCase())
        );

        // El Sort Key podría ser un sequence
        const sortKey = table.KeySchema?.find((k: any) => k.KeyType === 'RANGE');

        tables.push({
          tableName,
          schema: this.region,
          columns,
          estimatedRows: table.ItemCount || 0,
          hasTimestampColumn: !!suggestedTimestamp,
          suggestedTimestampColumn: suggestedTimestamp,
          hasSequenceColumn: !!sortKey,
          suggestedSequenceColumn: sortKey?.AttributeName,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [DynamoDB] Skipping table ${tableName}`);
      }
    }

    return tables;
  }

  private mapDynamoType(type: string): string {
    const typeMap: Record<string, string> = {
      'S': 'STRING',
      'N': 'NUMBER',
      'B': 'BINARY',
      'SS': 'STRING_SET',
      'NS': 'NUMBER_SET',
      'BS': 'BINARY_SET',
      'M': 'MAP',
      'L': 'LIST',
      'NULL': 'NULL',
      'BOOL': 'BOOLEAN',
    };
    return typeMap[type] || type;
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
    const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');
    const limit = config.limit || 1000;

    let command: any;

    if (config.strategy === 'timestamp' && config.timestampColumn && config.lastValue) {
      // Usar Scan con FilterExpression (no es eficiente, pero funciona)
      command = new ScanCommand({
        TableName: config.tableName,
        FilterExpression: '#ts > :lastValue',
        ExpressionAttributeNames: { '#ts': config.timestampColumn },
        ExpressionAttributeValues: { ':lastValue': config.lastValue },
        Limit: limit,
      });
    } else if (config.strategy === 'sequence' && config.sequenceColumn && config.lastValue) {
      command = new ScanCommand({
        TableName: config.tableName,
        FilterExpression: '#seq > :lastValue',
        ExpressionAttributeNames: { '#seq': config.sequenceColumn },
        ExpressionAttributeValues: { ':lastValue': Number(config.lastValue) },
        Limit: limit,
      });
    } else {
      // Full scan
      command = new ScanCommand({
        TableName: config.tableName,
        Limit: limit,
      });
    }

    const response = await this.docClient.send(command);
    const rows = (response.Items || []).map((item: Record<string, any>) => this.safeRow(item));

    // Determinar último valor
    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0 && config.timestampColumn) {
      const lastRow = rows[rows.length - 1];
      lastValue = lastRow[config.timestampColumn];
    } else if (rows.length > 0 && config.sequenceColumn) {
      const lastRow = rows[rows.length - 1];
      lastValue = lastRow[config.sequenceColumn];
    }

    return {
      rows,
      lastValue,
      hasMore: !!response.LastEvaluatedKey,
    };
  }

  // =========================================================================
  // MÉTODOS PARA full_sync (CRÍTICOS)
  // =========================================================================

  /**
   * Obtiene el conteo de filas de una tabla
   * DynamoDB DescribeTable devuelve ItemCount (eventual consistency)
   */
  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    try {
      const { DescribeTableCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
      const response = await this.client.send(
        new DescribeTableCommand({ TableName: tableName })
      );
      return response.Table?.ItemCount || 0;
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [DynamoDB] Count failed');
      return 0;
    }
  }

  /**
   * Obtiene agregaciones estadísticas de una tabla
   * DynamoDB no soporta agregaciones SQL, así que hacemos sampling
   */
  async getTableAggregations(tableName: string, _columns: any[], _schema?: string): Promise<string> {
    const lines: string[] = [];

    try {
      // Get table info
      const { DescribeTableCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
      const describeResponse = await this.client.send(
        new DescribeTableCommand({ TableName: tableName })
      );

      const table = describeResponse.Table;
      if (!table) return 'Table info unavailable';

      lines.push(`**Total Items:** ${(table.ItemCount || 0).toLocaleString()}`);
      lines.push(`**Table Size:** ${this.formatBytes(table.TableSizeBytes || 0)}`);
      lines.push(`**Table Status:** ${table.TableStatus}`);

      // Key Schema info
      const hashKey = table.KeySchema?.find((k: any) => k.KeyType === 'HASH');
      const rangeKey = table.KeySchema?.find((k: any) => k.KeyType === 'RANGE');
      if (hashKey) lines.push(`**Partition Key:** ${hashKey.AttributeName}`);
      if (rangeKey) lines.push(`**Sort Key:** ${rangeKey.AttributeName}`);

      // Billing mode
      const billingMode = table.BillingModeSummary?.BillingMode || 'PROVISIONED';
      lines.push(`**Billing Mode:** ${billingMode}`);

      // GSI count
      if (table.GlobalSecondaryIndexes?.length) {
        lines.push(`**Global Secondary Indexes:** ${table.GlobalSecondaryIndexes.length}`);
      }

      // Sample data analysis (scan pequeño para inferir tipos de datos)
      const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');
      const scanResponse = await this.docClient.send(
        new ScanCommand({ TableName: tableName, Limit: 100 })
      );

      if (scanResponse.Items && scanResponse.Items.length > 0) {
        // Inferir tipos de atributos del sample
        const attributeTypes: Record<string, Set<string>> = {};
        for (const item of scanResponse.Items as Record<string, any>[]) {
          for (const [key, value] of Object.entries(item)) {
            if (!attributeTypes[key]) attributeTypes[key] = new Set();
            attributeTypes[key].add(typeof value);
          }
        }

        lines.push('');
        lines.push(`**Discovered Attributes (from ${scanResponse.Items.length} samples):**`);
        for (const [attr, types] of Object.entries(attributeTypes).slice(0, 15)) {
          lines.push(`- ${attr}: ${Array.from(types).join(', ')}`);
        }

        // Numeric attribute stats
        const numericAttrs = Object.keys(attributeTypes).filter(
          k => attributeTypes[k].has('number')
        );
        for (const attr of numericAttrs.slice(0, 5)) {
          const values = (scanResponse.Items as Record<string, any>[])
            .map((item: Record<string, any>) => item[attr])
            .filter((v: unknown): v is number => typeof v === 'number');
          if (values.length > 0) {
            const min = Math.min(...values);
            const max = Math.max(...values);
            const avg = (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2);
            lines.push(`**${attr}:** min=${min}, max=${max}, avg=${avg} (from sample)`);
          }
        }
      }

    } catch (err: any) {
      workerLogger.error({ table: tableName, error: err.message }, '❌ [DynamoDB] Aggregations failed');
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  /**
   * Obtiene filas de muestra de una tabla
   */
  async getSampleRows(tableName: string, _schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    try {
      const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');
      const response = await this.docClient.send(
        new ScanCommand({
          TableName: tableName,
          Limit: Math.min(limit, 100),
        })
      );
      return (response.Items || []).map((item: Record<string, any>) => this.safeRow(item));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [DynamoDB] Sample rows failed');
      return [];
    }
  }

  /**
   * Obtiene filas recientes basadas en timestamp
   * DynamoDB no garantiza orden, así que filtramos por timestamp si existe
   */
  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const { tableName, limit, timestampColumn, freshnessDate } = config;

    try {
      const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');

      let command: any;

      if (timestampColumn && freshnessDate) {
        // Filter by timestamp
        command = new ScanCommand({
          TableName: tableName,
          FilterExpression: '#ts >= :freshDate',
          ExpressionAttributeNames: { '#ts': timestampColumn },
          ExpressionAttributeValues: { ':freshDate': freshnessDate },
          Limit: limit,
        });
      } else {
        // Full scan (no ordering guaranteed in DynamoDB)
        command = new ScanCommand({
          TableName: tableName,
          Limit: limit,
        });
      }

      const response = await this.docClient.send(command);
      const rows = (response.Items || []).map((item: Record<string, any>) => this.safeRow(item));

      // Sort client-side if we have timestamp
      if (timestampColumn && rows.length > 0) {
        rows.sort((a: Record<string, any>, b: Record<string, any>) => {
          const aVal = a[timestampColumn];
          const bVal = b[timestampColumn];
          if (aVal && bVal) {
            return String(bVal).localeCompare(String(aVal)); // DESC
          }
          return 0;
        });
      }

      return rows;
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [DynamoDB] Fetch recent failed');
      return [];
    }
  }

  /**
   * Limpia valores de una fila para serialización segura
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
    const safe: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      if (value === null || value === undefined) {
        safe[key] = null;
      } else if (Buffer.isBuffer(value)) {
        safe[key] = value.toString('base64').substring(0, 100) + '...';
      } else if (value instanceof Uint8Array) {
        safe[key] = Buffer.from(value).toString('base64').substring(0, 100) + '...';
      } else if (typeof value === 'bigint') {
        safe[key] = value.toString();
      } else if (typeof value === 'object') {
        // Maps, Lists, Sets
        safe[key] = JSON.stringify(value).substring(0, 500);
      } else {
        safe[key] = value;
      }
    }
    return safe;
  }

  /**
   * Helper para formatear bytes
   */
  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  getRowId(row: Record<string, any>, _tableName: string): string {
    const idKeys = ['pk', 'PK', 'id', 'ID', 'uuid', 'UUID'];

    for (const key of idKeys) {
      if (row[key] !== undefined) {
        const skKeys = ['sk', 'SK', 'sortKey'];
        for (const skKey of skKeys) {
          if (row[skKey] !== undefined) {
            return `${row[key]}#${row[skKey]}`;
          }
        }
        return String(row[key]);
      }
    }

    return JSON.stringify(row).substring(0, 100);
  }
}

// ============================================================================
// DYNAMODB POLLING WORKER
// ============================================================================

export class DynamoDBPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.DYNAMODB_POLLING;
  }

  get serviceType(): string {
    return 'dynamodb';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new DynamoDBAdapter();
  }
}

export function createDynamoDBPollingWorker(): DynamoDBPollingWorker {
  return new DynamoDBPollingWorker();
}

export default createDynamoDBPollingWorker;