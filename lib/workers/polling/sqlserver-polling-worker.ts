// lib/workers/polling/sqlserver-polling-worker.ts
/**
 * SQL Server Database Polling Worker
 * 
 * Worker dedicado para sincronizar datos desde SQL Server.
 * 
 * SOPORTA:
 * - SQL Server 2012+
 * - Azure SQL Database
 * - Azure SQL Managed Instance
 * - Amazon RDS SQL Server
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
// SQL SERVER CREDENTIALS TYPE
// ============================================================================

interface SQLServerCredentials extends ConnectionCredentials {
  host?: string;
  server?: string;  // Alias de host (n8n usa 'server')
  port?: number;
  user: string;
  password: string;
  database: string;
  domain?: string;
  encrypt?: boolean;
  trustServerCertificate?: boolean;
}

// ============================================================================
// SQL SERVER ADAPTER
// ============================================================================

class SQLServerAdapter extends BaseDatabaseAdapter {
  private pool: any = null;
  private mssql: any = null;

  get serviceName(): string {
    return 'SQL Server';
  }

  async connect(credentials: SQLServerCredentials): Promise<void> {
    this.mssql = await import('mssql');

    const host = credentials.host || credentials.server;
    if (!host) {
      throw new Error('Host/Server is required');
    }

    const config = {
      server: host,
      port: parseInt(String(credentials.port)) || 1433,
      user: credentials.user,
      password: credentials.password,
      database: credentials.database,
      domain: credentials.domain || undefined,
      options: {
        encrypt: credentials.encrypt !== false, // true for Azure
        trustServerCertificate: credentials.trustServerCertificate !== false,
        connectTimeout: 15000,
        requestTimeout: 30000,
      },
      pool: {
        max: 5,
        min: 0,
        idleTimeoutMillis: 30000,
      },
    };

    this.pool = await this.mssql.connect(config);
    this.credentials = credentials;

    // Test connection
    await this.pool.request().query('SELECT 1');

    workerLogger.info({
      host,
      database: credentials.database,
    }, '✅ [SQL Server] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.close();
      this.pool = null;
    }
  }

  async testConnection(): Promise<boolean> {
    if (!this.pool) return false;

    try {
      const result = await this.pool.request().query('SELECT 1 AS test');
      return result.recordset.length > 0;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];

    // Obtener tablas del schema dbo (y otros schemas de usuario)
    const tablesResult = await this.pool.request().query(`
      SELECT 
        t.TABLE_NAME,
        t.TABLE_SCHEMA,
        ISNULL(p.rows, 0) AS estimated_rows
      FROM INFORMATION_SCHEMA.TABLES t
      LEFT JOIN sys.partitions p 
        ON p.object_id = OBJECT_ID(t.TABLE_SCHEMA + '.' + t.TABLE_NAME) 
        AND p.index_id IN (0, 1)
      WHERE t.TABLE_TYPE = 'BASE TABLE'
        AND t.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
      ORDER BY p.rows DESC
    `);

    for (const tableRow of tablesResult.recordset) {
      const tableName = tableRow.TABLE_NAME;
      const tableSchema = tableRow.TABLE_SCHEMA;

      // Skip system tables
      if (tableName.startsWith('sys') || tableName.startsWith('__') || tableName.startsWith('dt_')) {
        continue;
      }

      try {
        // Obtener columnas
        const columnsResult = await this.pool.request()
          .input('tableName', tableName)
          .input('tableSchema', tableSchema)
          .query(`
            SELECT 
              c.COLUMN_NAME,
              c.DATA_TYPE,
              c.IS_NULLABLE,
              CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS is_pk,
              COLUMNPROPERTY(OBJECT_ID(c.TABLE_SCHEMA + '.' + c.TABLE_NAME), c.COLUMN_NAME, 'IsIdentity') AS is_identity
            FROM INFORMATION_SCHEMA.COLUMNS c
            LEFT JOIN (
              SELECT ku.COLUMN_NAME
              FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
              JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku 
                ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
              WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
                AND tc.TABLE_NAME = @tableName 
                AND tc.TABLE_SCHEMA = @tableSchema
            ) pk ON pk.COLUMN_NAME = c.COLUMN_NAME
            WHERE c.TABLE_NAME = @tableName 
              AND c.TABLE_SCHEMA = @tableSchema
            ORDER BY c.ORDINAL_POSITION
          `);

        const columns = columnsResult.recordset.map((col: any) => ({
          name: col.COLUMN_NAME,
          type: col.DATA_TYPE.toUpperCase(),
          nullable: col.IS_NULLABLE === 'YES',
          isPrimaryKey: col.is_pk === 1,
          isAutoIncrement: col.is_identity === 1,
        }));

        // Detectar timestamps
        const timestampTypes = ['DATETIME', 'DATETIME2', 'DATE', 'SMALLDATETIME', 'DATETIMEOFFSET'];
        const timestampCols = columns.filter((c: any) =>
          timestampTypes.some((t: string) => c.type.includes(t))
        );
        const suggestedTimestamp = timestampCols.find((c: any) =>
          ['modified', 'updated', 'changed', 'updated_at', 'modified_at', 'modifieddate'].some(
            (name: string) => c.name.toLowerCase().includes(name)
          )
        ) || timestampCols.find((c: any) =>
          ['created', 'created_at', 'createddate'].some((name: string) => c.name.toLowerCase().includes(name))
        );

        // Detectar sequences (identity columns)
        const intTypes = ['INT', 'BIGINT', 'SMALLINT', 'TINYINT'];
        const sequenceCols = columns.filter((c: any) =>
          c.isPrimaryKey && intTypes.some((t: string) => c.type.includes(t))
        );

        tables.push({
          tableName,
          schema: tableSchema,
          columns,
          estimatedRows: tableRow.estimated_rows || 0,
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: suggestedTimestamp?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [SQL Server] Skipping table ${tableName}`);
      }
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
    const limit = config.limit || 1000;
    const schema = config.schema || 'dbo';
    const qualifiedTable = `[${schema}].[${config.tableName}]`;

    let query: string;
    const request = this.pool.request();

    if (config.customQuery) {
      query = config.customQuery;
      if (config.lastValue) {
        request.input('lastValue', config.lastValue);
      }
      request.input('limit', limit);
    } else {
      switch (config.strategy) {
        case 'timestamp':
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required for timestamp strategy');
          }

          if (config.lastValue) {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              WHERE [${config.timestampColumn}] > @lastValue
              ORDER BY [${config.timestampColumn}] ASC
            `;
            request.input('lastValue', config.lastValue);
          } else {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              ORDER BY [${config.timestampColumn}] ASC
            `;
          }
          request.input('limit', limit);
          break;

        case 'sequence':
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required for sequence strategy');
          }

          if (config.lastValue) {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              WHERE [${config.sequenceColumn}] > @lastValue
              ORDER BY [${config.sequenceColumn}] ASC
            `;
            request.input('lastValue', config.lastValue);
          } else {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              ORDER BY [${config.sequenceColumn}] ASC
            `;
          }
          request.input('limit', limit);
          break;

        default:
          query = `SELECT TOP (@limit) * FROM ${qualifiedTable}`;
          request.input('limit', limit);
      }
    }

    const result = await request.query(query);
    const rows = result.recordset || [];

    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0) {
      const lastRow = rows[rows.length - 1];

      if (config.strategy === 'timestamp' && config.timestampColumn) {
        const ts = lastRow[config.timestampColumn];
        lastValue = ts instanceof Date ? ts.toISOString() : String(ts);
      } else if (config.strategy === 'sequence' && config.sequenceColumn) {
        lastValue = lastRow[config.sequenceColumn];
      }
    }

    return {
      rows,
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    const idKeys = ['id', 'ID', 'Id', `${tableName}Id`, `${tableName}_id`, 'uuid', 'UUID'];

    for (const key of idKeys) {
      if (row[key] !== undefined) {
        return String(row[key]);
      }
    }

    // Fallback: usar primeros 3 valores
    return Object.values(row).slice(0, 3).join('-');
  }
}

// ============================================================================
// SQL SERVER POLLING WORKER
// ============================================================================

export class SQLServerPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return 'sqlserver-polling';
  }

  get serviceType(): string {
    return 'sqlserver';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new SQLServerAdapter();
  }
}

export function createSQLServerPollingWorker(): SQLServerPollingWorker {
  return new SQLServerPollingWorker();
}

export default createSQLServerPollingWorker;