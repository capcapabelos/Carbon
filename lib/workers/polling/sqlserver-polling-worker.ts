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
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';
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
// CONSTANTS
// ============================================================================

const MSSQL_TIMESTAMP_TYPES = ['datetime', 'datetime2', 'date', 'smalldatetime', 'datetimeoffset'];
const MSSQL_NUMERIC_TYPES = ['int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney'];
const MSSQL_STRING_TYPES = ['varchar', 'nvarchar', 'char', 'nchar', 'text', 'ntext'];
const MSSQL_INTEGER_TYPES = ['int', 'bigint', 'smallint', 'tinyint'];

// ============================================================================
// SQL SERVER ADAPTER (COMPLETO)
// ============================================================================

class SQLServerAdapter extends BaseDatabaseAdapter {
  private pool: any = null;
  private mssql: any = null;

  get serviceName(): string {
    return 'SQL Server';
  }

  async connect(credentials: SQLServerCredentials): Promise<void> {
   const mssqlModule = await import('mssql');
this.mssql = mssqlModule.default || mssqlModule;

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
        // Capa 2: subido de 5 a 10 — prepara el terreno para Capa 3 (paralelismo
        // de tablas N=5 dentro del mismo sync). 10 conexiones dejan headroom
        // para queries auxiliares (count, recent rows) sin saturar.
        max: 10,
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
        const timestampCols = columns.filter((c: any) =>
          MSSQL_TIMESTAMP_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
        );
        const suggestedTimestamp = timestampCols.find((c: any) =>
          ['modified', 'updated', 'changed', 'updated_at', 'modified_at', 'modifieddate'].some(
            (name: string) => c.name.toLowerCase().includes(name)
          )
        ) || timestampCols.find((c: any) =>
          ['created', 'created_at', 'createddate'].some((name: string) => c.name.toLowerCase().includes(name))
        );

        // Detectar sequences (identity columns)
        const sequenceCols = columns.filter((c: any) =>
          c.isPrimaryKey && MSSQL_INTEGER_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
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
          // ─────────────────────────────────────────────────────────────
          // Capa 2 — full_scan with stable cursor via PK auto-discovery
          //
          // BUG fixed here: the previous version was `SELECT TOP N * FROM table`
          // ignoring lastValue, which made the streaming fetcher refetch the
          // same rows N times.
          //
          // SQL Server doesn't have a portable physical row cursor (no ctid).
          // We discover the PK on the fly via INFORMATION_SCHEMA and use it
          // as the implicit cursor column. Almost every real SQL Server table
          // has a PK; if not, we fall back to single-batch with a warning.
          // ─────────────────────────────────────────────────────────────
          {
            const pkRequest = this.pool.request();
            pkRequest.input('tableName', config.tableName);
            pkRequest.input('schemaName', schema);
            const pkResult = await pkRequest.query(`
              SELECT TOP (1) ku.COLUMN_NAME
              FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
              JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku
                ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
                AND tc.TABLE_SCHEMA = ku.TABLE_SCHEMA
              WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
                AND tc.TABLE_NAME = @tableName
                AND tc.TABLE_SCHEMA = @schemaName
              ORDER BY ku.ORDINAL_POSITION
            `);
            const pkCol = pkResult.recordset?.[0]?.COLUMN_NAME as string | undefined;

            if (pkCol) {
              if (config.lastValue) {
                query = `
                  SELECT TOP (@limit) *, [${pkCol}] AS __cursor_value
                  FROM ${qualifiedTable}
                  WHERE [${pkCol}] > @lastValue
                  ORDER BY [${pkCol}] ASC
                `;
                request.input('lastValue', config.lastValue);
              } else {
                query = `
                  SELECT TOP (@limit) *, [${pkCol}] AS __cursor_value
                  FROM ${qualifiedTable}
                  ORDER BY [${pkCol}] ASC
                `;
              }
            } else {
              workerLogger.warn(
                { tableName: config.tableName },
                `⚠️ [SQLServer] Table has no PK; full_scan will return at most one batch`
              );
              query = `SELECT TOP (@limit) * FROM ${qualifiedTable}`;
            }
            request.input('limit', limit);
          }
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
      } else if (config.strategy === 'full_scan' && lastRow.__cursor_value !== undefined) {
        // Capa 2: PK cursor for full_scan streaming
        lastValue = lastRow.__cursor_value;
      }
    }

    return {
      rows: rows.map((r: any) => this.safeRow(r)),
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  // =========================================================================
  // MÉTODOS PARA full_sync (CRÍTICOS)
  // =========================================================================

  /**
   * Obtiene el conteo de filas de una tabla
   */
  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const s = schema || 'dbo';
    try {
      const result = await this.pool.request().query(
        `SELECT COUNT(*) AS cnt FROM [${s}].[${tableName}]`
      );
      return result.recordset[0]?.cnt || 0;
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [SQL Server] Count failed');
      return 0;
    }
  }

  /**
   * Obtiene agregaciones estadísticas de una tabla
   */
  async getTableAggregations(tableName: string, columns: any[], schema?: string): Promise<string> {
    const s = schema || 'dbo';
    const qt = `[${s}].[${tableName}]`;
    const lines: string[] = [];

    try {
      // Total rows
      const countResult = await this.pool.request().query(`SELECT COUNT(*) AS cnt FROM ${qt}`);
      lines.push(`**Total Rows:** ${(countResult.recordset[0]?.cnt || 0).toLocaleString()}`);

      // Numeric columns - MIN, MAX, AVG, SUM
      const numericCols = columns.filter((c: any) =>
        MSSQL_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
      );

      for (const col of numericCols.slice(0, 8)) {
        try {
          const r = await this.pool.request().query(`
            SELECT 
              MIN([${col.name}]) AS min_val, 
              MAX([${col.name}]) AS max_val,
              ROUND(AVG(CAST([${col.name}] AS FLOAT)), 2) AS avg_val, 
              SUM(CAST([${col.name}] AS FLOAT)) AS sum_val,
              COUNT(DISTINCT [${col.name}]) AS distinct_count
            FROM ${qt}
          `);
          const row = r.recordset[0];
          if (row && row.min_val !== null) {
            lines.push(`**${col.name}:** min=${row.min_val}, max=${row.max_val}, avg=${row.avg_val}, sum=${row.sum_val}, distinct=${row.distinct_count}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [SQL Server] Numeric agg failed');
        }
      }

      // Date columns - ranges
      const dateCols = columns.filter((c: any) =>
        MSSQL_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t))
      );

      for (const col of dateCols.slice(0, 3)) {
        try {
          const r = await this.pool.request().query(`
            SELECT 
              CAST(MIN([${col.name}]) AS DATE) AS min_date, 
              CAST(MAX([${col.name}]) AS DATE) AS max_date 
            FROM ${qt}
          `);
          const d = r.recordset[0];
          if (d?.min_date) {
            lines.push(`**${col.name}:** from ${d.min_date} to ${d.max_date}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [SQL Server] Date agg failed');
        }
      }

      // String columns - top values
      const stringCols = columns.filter((c: any) =>
        MSSQL_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
      );

      for (const col of stringCols.slice(0, 5)) {
        try {
          const r = await this.pool.request().query(`
            SELECT TOP 5 [${col.name}] AS val, COUNT(*) AS cnt
            FROM ${qt} 
            WHERE [${col.name}] IS NOT NULL
            GROUP BY [${col.name}] 
            ORDER BY COUNT(*) DESC
          `);
          const topValues = (r.recordset || []).map((row: any) => `${row.val} (${row.cnt})`).join(', ');
          if (topValues) {
            lines.push(`**${col.name} (top values):** ${topValues}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [SQL Server] String agg failed');
        }
      }

    } catch (err: any) {
      workerLogger.error({ table: tableName, error: err.message }, '❌ [SQL Server] Aggregations failed');
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  /**
   * Obtiene filas de muestra de una tabla
   */
  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const s = schema || 'dbo';
    try {
      const result = await this.pool.request()
        .input('limit', Math.min(limit, 100))
        .query(`SELECT TOP (@limit) * FROM [${s}].[${tableName}]`);
      return (result.recordset || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [SQL Server] Sample rows failed');
      return [];
    }
  }

  /**
   * Obtiene filas recientes basadas en timestamp
   */
  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const { tableName, limit, timestampColumn, freshnessDate } = config;
    const s = config.schema || 'dbo';
    const qt = `[${s}].[${tableName}]`;

    try {
      const request = this.pool.request().input('limit', limit);
      let sql: string;

      if (timestampColumn) {
        if (freshnessDate) {
          sql = `SELECT TOP (@limit) * FROM ${qt} WHERE [${timestampColumn}] >= @freshDate ORDER BY [${timestampColumn}] DESC`;
          request.input('freshDate', freshnessDate);
        } else {
          sql = `SELECT TOP (@limit) * FROM ${qt} ORDER BY [${timestampColumn}] DESC`;
        }
      } else {
        sql = `SELECT TOP (@limit) * FROM ${qt}`;
      }

      const result = await request.query(sql);
      return (result.recordset || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [SQL Server] Fetch recent failed');
      return [];
    }
  }

  /**
   * Capa 2 — sanitiza valores de una fila para serialización segura.
   * Cambios respecto al legacy:
   *   • Buffer ya no se trunca a 100 chars + "..."
   *   • __cursor_value se elimina (cursor interno del full_scan streaming)
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
    const safe: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === '__cursor_value') continue;

      if (value === null || value === undefined) {
        safe[key] = null;
      } else if (value instanceof Date) {
        safe[key] = value.toISOString();
      } else if (Buffer.isBuffer(value)) {
        safe[key] = value.toString('base64');
      } else if (typeof value === 'bigint') {
        safe[key] = value.toString();
      } else {
        safe[key] = value;
      }
    }
    return safe;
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
    return POLLING_QUEUE_NAMES.SQLSERVER_POLLING;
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