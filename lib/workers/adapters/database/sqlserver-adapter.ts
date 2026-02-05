// lib/workers/adapters/database/sqlserver-adapter.ts
/**
 * SQL Server Database Adapter
 * 
 * Supports: SQL Server, Azure SQL Database, Azure SQL Managed Instance
 * 
 * CREDENTIALS FORMAT:
 * {
 *   host: 'your-server.database.windows.net' or 'localhost',
 *   port: 1433,
 *   user: 'sa',
 *   password: 'your-password',
 *   database: 'my_database',
 *   encrypt: true (for Azure, default true)
 * }
 */

import {
  DatabaseAdapter, DatabaseInfo, TableInfo, ColumnInfo,
  FetchRecentConfig, safeRow, findTimestampColumn, findSequenceColumn,
} from '../types';
import { workerLogger } from '@/lib/logger';

const MSSQL_TIMESTAMP_TYPES = ['datetime', 'datetime2', 'date', 'smalldatetime', 'datetimeoffset'];
const MSSQL_INTEGER_TYPES = ['int', 'bigint', 'smallint', 'tinyint'];
const MSSQL_NUMERIC_TYPES = ['int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric', 'float', 'real', 'money', 'smallmoney'];
const MSSQL_STRING_TYPES = ['varchar', 'nvarchar', 'char', 'nchar', 'text', 'ntext'];

const SYSTEM_SCHEMAS = ['sys', 'INFORMATION_SCHEMA', 'guest', 'db_owner', 'db_accessadmin'];
const SYSTEM_TABLE_PREFIXES = ['sys', '__', 'dt_', 'aspnet_'];

export class SQLServerAdapter implements DatabaseAdapter {
  private pool: any = null;
  private mssql: any = null;

  get serviceName(): string { return 'SQL Server'; }

  async connect(credentials: Record<string, any>): Promise<void> {
    const mssqlModule = await import('mssql');
this.mssql = mssqlModule.default || mssqlModule;

    const config = {
      server: credentials.host,
      port: parseInt(credentials.port) || 1433,
      user: credentials.user,
      password: credentials.password,
      database: credentials.database,
      options: {
        encrypt: credentials.encrypt !== false, // true for Azure
        trustServerCertificate: true,
        connectTimeout: 15000,
        requestTimeout: 30000,
      },
      pool: { max: 5, min: 0, idleTimeoutMillis: 30000 },
    };

    this.pool = await this.mssql.connect(config);

    // Test
    await this.pool.request().query('SELECT 1');
    workerLogger.info({ host: credentials.host, database: credentials.database }, '✅ [SQL Server] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.pool) { await this.pool.close(); this.pool = null; }
  }

  async getDatabaseInfo(): Promise<DatabaseInfo> {
    const result = await this.pool.request().query(`
      SELECT @@VERSION AS version, DB_NAME() AS db_name, @@SERVERNAME AS server_name
    `);
    const row = result.recordset[0];
    return {
      version: row?.version?.split('\n')[0] || 'SQL Server',
      serviceName: row?.db_name || 'unknown',
      instanceName: row?.server_name || 'unknown',
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const targetSchema = schema || 'dbo';
    const tables: TableInfo[] = [];

    const tablesResult = await this.pool.request().input('schema', targetSchema).query(`
      SELECT 
        t.TABLE_NAME, t.TABLE_SCHEMA,
        ISNULL(p.rows, 0) AS estimated_rows
      FROM INFORMATION_SCHEMA.TABLES t
      LEFT JOIN sys.partitions p ON p.object_id = OBJECT_ID(t.TABLE_SCHEMA + '.' + t.TABLE_NAME) AND p.index_id IN (0, 1)
      WHERE t.TABLE_TYPE = 'BASE TABLE'
        AND t.TABLE_SCHEMA = @schema
      ORDER BY p.rows DESC
    `);

    for (const row of tablesResult.recordset) {
      const tableName = row.TABLE_NAME;
      const tableSchema = row.TABLE_SCHEMA;
      if (SYSTEM_TABLE_PREFIXES.some(p => tableName.toLowerCase().startsWith(p))) continue;

      try {
        const colsResult = await this.pool.request()
          .input('tableName', tableName)
          .input('tableSchema', tableSchema)
          .query(`
            SELECT 
              c.COLUMN_NAME, c.DATA_TYPE, c.IS_NULLABLE,
              CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS is_pk
            FROM INFORMATION_SCHEMA.COLUMNS c
            LEFT JOIN (
              SELECT ku.COLUMN_NAME
              FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
              JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
              WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
                AND tc.TABLE_NAME = @tableName AND tc.TABLE_SCHEMA = @tableSchema
            ) pk ON pk.COLUMN_NAME = c.COLUMN_NAME
            WHERE c.TABLE_NAME = @tableName AND c.TABLE_SCHEMA = @tableSchema
            ORDER BY c.ORDINAL_POSITION
          `);

        const columns: ColumnInfo[] = colsResult.recordset.map((c: any) => ({
          name: c.COLUMN_NAME,
          type: c.DATA_TYPE,
          nullable: c.IS_NULLABLE === 'YES',
          isPrimaryKey: c.is_pk === 1,
        }));

        const tsCol = findTimestampColumn(columns, MSSQL_TIMESTAMP_TYPES);
        const seqCol = findSequenceColumn(columns, MSSQL_INTEGER_TYPES);

        tables.push({
          tableName, schema: tableSchema, columns,
          estimatedRows: row.estimated_rows || 0,
          hasTimestampColumn: !!tsCol,
          suggestedTimestampColumn: tsCol?.name,
          hasSequenceColumn: !!seqCol,
          suggestedSequenceColumn: seqCol?.name,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [SQL Server] Skipping table ${tableName}`);
      }
    }

    return tables;
  }

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const s = schema || 'dbo';
    try {
      const r = await this.pool.request().query(`SELECT COUNT(*) AS cnt FROM [${s}].[${tableName}]`);
      return r.recordset[0]?.cnt || 0;
    } catch { return 0; }
  }

  async fetchRecentRows(config: FetchRecentConfig): Promise<Record<string, any>[]> {
    const s = config.schema || 'dbo';
    const qt = `[${s}].[${config.tableName}]`;
    let sql: string;
    const request = this.pool.request();

    if (config.timestampColumn) {
      if (config.freshnessDate) {
        sql = `SELECT TOP (@limit) * FROM ${qt} WHERE [${config.timestampColumn}] >= @freshDate ORDER BY [${config.timestampColumn}] DESC`;
        request.input('freshDate', config.freshnessDate);
      } else {
        sql = `SELECT TOP (@limit) * FROM ${qt} ORDER BY [${config.timestampColumn}] DESC`;
      }
    } else {
      sql = `SELECT TOP (@limit) * FROM ${qt}`;
    }
    request.input('limit', config.limit);

    const result = await request.query(sql);
    return (result.recordset || []).map((row: any) => safeRow(row));
  }

  async getTableAggregations(tableName: string, columns: ColumnInfo[], schema?: string): Promise<string> {
    const s = schema || 'dbo';
    const qt = `[${s}].[${tableName}]`;
    const lines: string[] = [];

    const countResult = await this.pool.request().query(`SELECT COUNT(*) AS cnt FROM ${qt}`);
    lines.push(`**Total Rows:** ${(countResult.recordset[0]?.cnt || 0).toLocaleString()}`);

    const numericCols = columns.filter(c =>
      MSSQL_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
    );
    for (const col of numericCols.slice(0, 10)) {
      try {
        const r = await this.pool.request().query(
          `SELECT MIN([${col.name}]) AS min_val, MAX([${col.name}]) AS max_val,
                  ROUND(AVG(CAST([${col.name}] AS FLOAT)), 2) AS avg_val, SUM(CAST([${col.name}] AS FLOAT)) AS sum_val,
                  COUNT(DISTINCT [${col.name}]) AS distinct_count
           FROM ${qt}`
        );
        const row = r.recordset[0];
        if (row) lines.push(`**${col.name}:** min=${row.min_val}, max=${row.max_val}, avg=${row.avg_val}, sum=${row.sum_val}, distinct=${row.distinct_count}`);
      } catch {}
    }

    const dateCols = columns.filter(c => MSSQL_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t)));
    for (const col of dateCols.slice(0, 5)) {
      try {
        const r = await this.pool.request().query(
          `SELECT CAST(MIN([${col.name}]) AS DATE) AS min_date, CAST(MAX([${col.name}]) AS DATE) AS max_date FROM ${qt}`
        );
        const d = r.recordset[0];
        if (d?.min_date) lines.push(`**${col.name}:** from ${d.min_date} to ${d.max_date}`);
      } catch {}
    }

    const stringCols = columns.filter(c =>
      MSSQL_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
    );
    for (const col of stringCols.slice(0, 5)) {
      try {
        const r = await this.pool.request().query(
          `SELECT TOP 5 [${col.name}] AS val, COUNT(*) AS cnt
           FROM ${qt} WHERE [${col.name}] IS NOT NULL
           GROUP BY [${col.name}] ORDER BY COUNT(*) DESC`
        );
        const topValues = (r.recordset || []).map((row: any) => `${row.val} (${row.cnt})`).join(', ');
        if (topValues) lines.push(`**${col.name} (top values):** ${topValues}`);
      } catch {}
    }

    return lines.join('\n');
  }

  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const s = schema || 'dbo';
    const r = await this.pool.request().input('limit', limit).query(`SELECT TOP (@limit) * FROM [${s}].[${tableName}]`);
    return (r.recordset || []).map((row: any) => safeRow(row));
  }
}