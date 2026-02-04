// lib/workers/adapters/database/dynamodb-adapter.ts
/**
 * AWS DynamoDB Database Adapter
 * 
 * DynamoDB es NoSQL, así que los conceptos de "schema" y "aggregations"
 * son diferentes a las bases de datos relacionales.
 * 
 * CREDENTIALS FORMAT:
 * {
 *   accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
 *   secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
 *   region: 'us-east-1',
 *   sessionToken: 'optional-for-temp-creds',
 *   endpoint: 'http://localhost:8000' // optional, for DynamoDB Local
 * }
 */

import {
  DatabaseAdapter, DatabaseInfo, TableInfo, ColumnInfo,
  FetchRecentConfig, safeRow,
} from '../types';
import { workerLogger } from '@/lib/logger';

export class DynamoDBAdapter implements DatabaseAdapter {
  private client: any = null;
  private docClient: any = null;
  private region: string = '';

  get serviceName(): string { return 'DynamoDB'; }

  async connect(credentials: Record<string, any>): Promise<void> {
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
    this.region = credentials.region;

    // Test connection
    const { ListTablesCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
    await this.client.send(new ListTablesCommand({ Limit: 1 }));

    workerLogger.info({ region: credentials.region }, '✅ [DynamoDB] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      this.client.destroy();
      this.client = null;
      this.docClient = null;
    }
  }

  async getDatabaseInfo(): Promise<DatabaseInfo> {
    return {
      version: 'Amazon DynamoDB',
      serviceName: `DynamoDB (${this.region})`,
      instanceName: this.region,
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const tables: TableInfo[] = [];
    const { ListTablesCommand, DescribeTableCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');

    // List all tables
    let lastEvaluatedTableName: string | undefined;
    const tableNames: string[] = [];

    do {
      const response = await this.client.send(
        new ListTablesCommand({ ExclusiveStartTableName: lastEvaluatedTableName })
      );
      tableNames.push(...(response.TableNames || []));
      lastEvaluatedTableName = response.LastEvaluatedTableName;
    } while (lastEvaluatedTableName);

    // Describe each table (max 50)
    for (const tableName of tableNames.slice(0, 50)) {
      try {
        const describeResponse = await this.client.send(
          new DescribeTableCommand({ TableName: tableName })
        );

        const table = describeResponse.Table;
        if (!table) continue;

        const columns: ColumnInfo[] = (table.AttributeDefinitions || []).map((attr: any) => ({
          name: attr.AttributeName,
          type: this.mapDynamoType(attr.AttributeType),
          nullable: !table.KeySchema?.some((k: any) => k.AttributeName === attr.AttributeName),
          isPrimaryKey: table.KeySchema?.some(
            (k: any) => k.AttributeName === attr.AttributeName && k.KeyType === 'HASH'
          ),
        }));

        // Suggest timestamp columns
        const possibleTimestamps = ['updatedAt', 'updated_at', 'modifiedAt', 'modified_at', 'createdAt', 'created_at'];
        const suggestedTimestamp = possibleTimestamps.find(name =>
          columns.some((c: any) => c.name.toLowerCase() === name.toLowerCase())
        );

        // Sort key as potential sequence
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
      'S': 'string', 'N': 'number', 'B': 'binary',
      'SS': 'string_set', 'NS': 'number_set', 'BS': 'binary_set',
      'M': 'map', 'L': 'list', 'NULL': 'null', 'BOOL': 'boolean',
    };
    return typeMap[type] || type;
  }

  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    try {
      const { DescribeTableCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
      const response = await this.client.send(
        new DescribeTableCommand({ TableName: tableName })
      );
      return response.Table?.ItemCount || 0;
    } catch { return 0; }
  }

  async fetchRecentRows(config: FetchRecentConfig): Promise<Record<string, any>[]> {
    const { tableName, limit, timestampColumn, freshnessDate } = config;

    try {
      const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');

      let command: any;
      if (timestampColumn && freshnessDate) {
        command = new ScanCommand({
          TableName: tableName,
          FilterExpression: '#ts >= :freshDate',
          ExpressionAttributeNames: { '#ts': timestampColumn },
          ExpressionAttributeValues: { ':freshDate': freshnessDate },
          Limit: limit,
        });
      } else {
        command = new ScanCommand({ TableName: tableName, Limit: limit });
      }

      const response = await this.docClient.send(command);
      return (response.Items || []).map((item: any) => safeRow(item));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [DynamoDB] Fetch recent failed');
      return [];
    }
  }

  async getTableAggregations(tableName: string, columns: ColumnInfo[], _schema?: string): Promise<string> {
    const lines: string[] = [];

    try {
      const { DescribeTableCommand } = await import('@aws-sdk/client-dynamodb' as string) as typeof import('@aws-sdk/client-dynamodb');
      const describeResponse = await this.client.send(
        new DescribeTableCommand({ TableName: tableName })
      );

      const table = describeResponse.Table;
      if (!table) return 'Table info unavailable';

      lines.push(`**Total Items:** ${(table.ItemCount || 0).toLocaleString()}`);
      lines.push(`**Table Size:** ${this.formatBytes(table.TableSizeBytes || 0)}`);
      lines.push(`**Status:** ${table.TableStatus}`);

      const hashKey = table.KeySchema?.find((k: any) => k.KeyType === 'HASH');
      const rangeKey = table.KeySchema?.find((k: any) => k.KeyType === 'RANGE');
      if (hashKey) lines.push(`**Partition Key:** ${hashKey.AttributeName}`);
      if (rangeKey) lines.push(`**Sort Key:** ${rangeKey.AttributeName}`);

      // Sample for attribute discovery
      const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');
      const scanResponse = await this.docClient.send(
        new ScanCommand({ TableName: tableName, Limit: 100 })
      );

      if (scanResponse.Items && scanResponse.Items.length > 0) {
        const attributeTypes: Record<string, Set<string>> = {};
        for (const item of scanResponse.Items) {
          for (const [key, value] of Object.entries(item)) {
            if (!attributeTypes[key]) attributeTypes[key] = new Set();
            attributeTypes[key].add(typeof value);
          }
        }

        lines.push('');
        lines.push(`**Discovered Attributes (${scanResponse.Items.length} samples):**`);
        for (const [attr, types] of Object.entries(attributeTypes).slice(0, 15)) {
          lines.push(`- ${attr}: ${Array.from(types).join(', ')}`);
        }
      }

    } catch (err: any) {
      workerLogger.error({ table: tableName, error: err.message }, '❌ [DynamoDB] Aggregations failed');
      return 'Aggregations unavailable';
    }

    return lines.join('\n');
  }

  async getSampleRows(tableName: string, _schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    try {
      const { ScanCommand } = await import('@aws-sdk/lib-dynamodb' as string) as typeof import('@aws-sdk/lib-dynamodb');
      const response = await this.docClient.send(
        new ScanCommand({ TableName: tableName, Limit: Math.min(limit, 100) })
      );
      return (response.Items || []).map((item: any) => safeRow(item));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [DynamoDB] Sample rows failed');
      return [];
    }
  }

  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }
}