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
// DYNAMODB ADAPTER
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
    this.docClient = DynamoDBDocumentClient.from(this.client);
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

    // Describir cada tabla
    for (const tableName of tableNames) {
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
    const { ScanCommand, QueryCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');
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
    const rows = response.Items || [];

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

  getRowId(row: Record<string, any>, tableName: string): string {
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
  // FIX: hardcoded queue name instead of QUEUE_NAMES.DYNAMODB_POLLING
  get queueName(): string {
    return 'dynamodb-polling';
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