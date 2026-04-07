// lib/workers/adapters/database/mysql-adapter.ts
/**
 * MySQL Database Adapter
 * 
 * CREDENTIALS FORMAT:
 * {
 *   host: 'your-server.com',
 *   port: 3306,
 *   user: 'root',
 *   password: 'your-password',
 *   database: 'my_database',
 *   ssl: false (optional)
 * }
 */

import {
  DatabaseAdapter, DatabaseInfo, TableInfo, ColumnInfo,
  FetchRecentConfig, safeRow, findTimestampColumn, findSequenceColumn,
} from '../types';
import { workerLogger } from '@/lib/logger';

const MYSQL_TIMESTAMP_TYPES = ['datetime', 'timestamp', 'date'];
const MYSQL_INTEGER_TYPES = ['int', 'bigint', 'smallint', 'tinyint', 'mediumint'];
const MYSQL_NUMERIC_TYPES = ['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double', 'numeric'];
const MYSQL_STRING_TYPES = ['varchar', 'char', 'text', 'tinytext', 'mediumtext', 'longtext', 'enum', 'set'];

const SYSTEM_TABLE_PREFIXES = ['sys_', 'mysql_', 'innodb_', 'performance_'];

export class MySQLAdapter implements DatabaseAdapter {
  private connection: any = null;
  private databaseName: string = '';

  get serviceName(): string { return 'MySQL'; }

  async connect(credentials: Record<string, any>): Promise<void> {
    const mysql = await import('mysql2/promise');

    this.databaseName = credentials.database;

    this.connection = await mysql.createConnection({
      host: credentials.host,
      port: parseInt(credentials.port) || 3306,
      user: credentials.user || 'root',
      password: credentials.password,
      database: credentials.database,
      ssl: credentials.ssl ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 15000,
    });

    // Test
    await this.connection.execute('SELECT 1');
    workerLogger.info({ host: credentials.host, database: credentials.database }, '✅ [MySQL] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.connection) { await this.connection.end(); this.connection = null; }
  }

  async getDatabaseInfo(): Promise<DatabaseInfo> {
    const [rows] = await this.connection.execute('SELECT VERSION() AS version, DATABASE() AS db_name, @@hostname AS hostname');
    return {
      version: `MySQL ${rows[0]?.version || 'Unknown'}`,
      serviceName: rows[0]?.db_name || 'unknown',
      instanceName: rows[0]?.hostname || 'unknown',
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const dbName = schema || this.databaseName;
    const tables: TableInfo[] = [];

    // Capa 1: discovery limit elevado de 50 a 500 — alineado con
    // TABLES_SAFETY_LIMIT y los demás adapters.
    const [tableRows] = await this.connection.execute(`
      SELECT TABLE_NAME, TABLE_SCHEMA, TABLE_ROWS
      FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_ROWS DESC
      LIMIT 500
    `, [dbName]);

    for (const row of tableRows as any[]) {
      const tableName = row.TABLE_NAME;
      if (SYSTEM_TABLE_PREFIXES.some(p => tableName.toLowerCase().startsWith(p))) continue;

      try {
        const [colRows] = await this.connection.execute(`
          SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY
          FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
          ORDER BY ORDINAL_POSITION
        `, [dbName, tableName]);

        const columns: ColumnInfo[] = (colRows as any[]).map(c => ({
          name: c.COLUMN_NAME,
          type: c.DATA_TYPE,
          nullable: c.IS_NULLABLE === 'YES',
          isPrimaryKey: c.COLUMN_KEY === 'PRI',
        }));

        const tsCol = findTimestampColumn(columns, MYSQL_TIMESTAMP_TYPES);
        const seqCol = findSequenceColumn(columns, MYSQL_INTEGER_TYPES);

        tables.push({
          tableName, schema: row.TABLE_SCHEMA, columns,
          estimatedRows: row.TABLE_ROWS || 0,
          hasTimestampColumn: !!tsCol,
          suggestedTimestampColumn: tsCol?.name,
          hasSequenceColumn: !!seqCol,
          suggestedSequenceColumn: seqCol?.name,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [MySQL] Skipping table ${tableName}`);
      }
    }

    return tables;
  }

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    try {
      const [rows] = await this.connection.execute(`SELECT COUNT(*) AS cnt FROM \`${tableName}\``);
      return (rows as any[])[0]?.cnt || 0;
    } catch { return 0; }
  }

  async fetchRecentRows(config: FetchRecentConfig): Promise<Record<string, any>[]> {
    let sql: string;
    let params: any[] = [];

    if (config.timestampColumn) {
      if (config.freshnessDate) {
        sql = `SELECT * FROM \`${config.tableName}\` WHERE \`${config.timestampColumn}\` >= ? ORDER BY \`${config.timestampColumn}\` DESC LIMIT ?`;
        params = [config.freshnessDate, config.limit];
      } else {
        sql = `SELECT * FROM \`${config.tableName}\` ORDER BY \`${config.timestampColumn}\` DESC LIMIT ?`;
        params = [config.limit];
      }
    } else {
      // No timestamp → most recent by auto-increment PK or just last rows
      sql = `SELECT * FROM \`${config.tableName}\` ORDER BY 1 DESC LIMIT ?`;
      params = [config.limit];
    }

    const [rows] = await this.connection.execute(sql, params);
    return (rows as any[]).map(row => safeRow(row));
  }

  async getTableAggregations(tableName: string, columns: ColumnInfo[], schema?: string): Promise<string> {
    const lines: string[] = [];

    const [countRows] = await this.connection.execute(`SELECT COUNT(*) AS cnt FROM \`${tableName}\``);
    lines.push(`**Total Rows:** ${((countRows as any[])[0]?.cnt || 0).toLocaleString()}`);

    // Numeric
    const numericCols = columns.filter(c =>
      MYSQL_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
    );
    for (const col of numericCols.slice(0, 10)) {
      try {
        const [r] = await this.connection.execute(
          `SELECT MIN(\`${col.name}\`) AS min_val, MAX(\`${col.name}\`) AS max_val,
                  ROUND(AVG(\`${col.name}\`), 2) AS avg_val, SUM(\`${col.name}\`) AS sum_val,
                  COUNT(DISTINCT \`${col.name}\`) AS distinct_count
           FROM \`${tableName}\``
        );
        const s = (r as any[])[0];
        if (s) lines.push(`**${col.name}:** min=${s.min_val}, max=${s.max_val}, avg=${s.avg_val}, sum=${s.sum_val}, distinct=${s.distinct_count}`);
      } catch {}
    }

    // Dates
    const dateCols = columns.filter(c => MYSQL_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t)));
    for (const col of dateCols.slice(0, 5)) {
      try {
        const [r] = await this.connection.execute(
          `SELECT DATE(MIN(\`${col.name}\`)) AS min_date, DATE(MAX(\`${col.name}\`)) AS max_date FROM \`${tableName}\``
        );
        const d = (r as any[])[0];
        if (d?.min_date) lines.push(`**${col.name}:** from ${d.min_date} to ${d.max_date}`);
      } catch {}
    }

    // String top values
    const stringCols = columns.filter(c =>
      MYSQL_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
    );
    for (const col of stringCols.slice(0, 5)) {
      try {
        const [r] = await this.connection.execute(
          `SELECT \`${col.name}\` AS val, COUNT(*) AS cnt
           FROM \`${tableName}\` WHERE \`${col.name}\` IS NOT NULL
           GROUP BY \`${col.name}\` ORDER BY COUNT(*) DESC LIMIT 5`
        );
        const topValues = (r as any[]).map(row => `${row.val} (${row.cnt})`).join(', ');
        if (topValues) lines.push(`**${col.name} (top values):** ${topValues}`);
      } catch {}
    }

    return lines.join('\n');
  }

  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const [rows] = await this.connection.execute(`SELECT * FROM \`${tableName}\` LIMIT ?`, [limit]);
    return (rows as any[]).map(row => safeRow(row));
  }
}