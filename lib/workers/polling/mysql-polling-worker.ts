// lib/workers/polling/mysql-polling-worker.ts
/**
 * MySQL Database Polling Worker
 * 
 * Worker dedicado para sincronizar datos desde MySQL/MariaDB.
 * 
 * SOPORTA:
 * - MySQL 5.7+
 * - MySQL 8.0+
 * - MariaDB 10.x+
 * - Amazon RDS MySQL
 * - Azure Database for MySQL
 * - PlanetScale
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
// MYSQL CREDENTIALS TYPE
// ============================================================================

interface MySQLCredentials extends ConnectionCredentials {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  ssl?: boolean | object;
}

// ============================================================================
// MYSQL ADAPTER
// ============================================================================

class MySQLAdapter extends BaseDatabaseAdapter {
  private connection: any = null;
  private mysql: any = null;

  get serviceName(): string {
    return 'MySQL';
  }

  async connect(credentials: MySQLCredentials): Promise<void> {
    this.mysql = await import('mysql2/promise');

    this.connection = await this.mysql.createConnection({
      host: credentials.host,
      port: credentials.port || 3306,
      user: credentials.user,
      password: credentials.password,
      database: credentials.database,
      ssl: credentials.ssl,
    });

    this.credentials = credentials;

    workerLogger.info({
      host: credentials.host,
      database: credentials.database,
    }, '✅ [MySQL] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.connection) {
      await this.connection.end();
      this.connection = null;
    }
  }

  async testConnection(): Promise<boolean> {
    if (!this.connection) return false;

    try {
      const [rows] = await this.connection.execute('SELECT 1');
      return rows.length > 0;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];
    const database = (this.credentials as MySQLCredentials).database;

    // Obtener tablas
    const [tablesResult] = await this.connection.execute(`
      SELECT 
        TABLE_NAME,
        TABLE_ROWS
      FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_ROWS DESC
    `, [database]);

    for (const tableRow of tablesResult) {
      const tableName = tableRow.TABLE_NAME;

      // Obtener columnas
      const [columnsResult] = await this.connection.execute(`
        SELECT 
          COLUMN_NAME,
          DATA_TYPE,
          IS_NULLABLE,
          COLUMN_KEY,
          EXTRA
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION
      `, [database, tableName]);

      const columns = columnsResult.map((col: any) => ({
        name: col.COLUMN_NAME,
        type: col.DATA_TYPE.toUpperCase(),
        nullable: col.IS_NULLABLE === 'YES',
        isPrimaryKey: col.COLUMN_KEY === 'PRI',
        isAutoIncrement: col.EXTRA?.includes('auto_increment'),
      }));

      // Detectar timestamps
      const timestampCols = columns.filter((c: any) =>
        ['DATETIME', 'TIMESTAMP', 'DATE'].includes(c.type)
      );
      const suggestedTimestamp = timestampCols.find((c: any) =>
        ['modified', 'updated', 'changed', 'updated_at', 'modified_at'].some(
          (name: string) => c.name.toLowerCase().includes(name)
        )
      ) || timestampCols.find((c: any) =>
        ['created', 'created_at'].some((name: string) => c.name.toLowerCase().includes(name))
      );

      // Detectar sequences
      const sequenceCols = columns.filter((c: any) =>
        c.isPrimaryKey && ['INT', 'BIGINT', 'SMALLINT', 'MEDIUMINT'].includes(c.type)
      );

      tables.push({
        tableName,
        schema: database,
        columns,
        estimatedRows: tableRow.TABLE_ROWS || 0,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: suggestedTimestamp?.name,
        hasSequenceColumn: sequenceCols.length > 0,
        suggestedSequenceColumn: sequenceCols[0]?.name,
      });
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
    let query: string;
    let params: any[] = [];

    if (config.customQuery) {
      query = config.customQuery;
      params = config.lastValue ? [config.lastValue, limit] : [limit];
    } else {
      switch (config.strategy) {
        case 'timestamp':
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required');
          }

          if (config.lastValue) {
            query = `
              SELECT * FROM \`${config.tableName}\`
              WHERE \`${config.timestampColumn}\` > ?
              ORDER BY \`${config.timestampColumn}\` ASC
              LIMIT ?
            `;
            params = [config.lastValue, limit];
          } else {
            query = `
              SELECT * FROM \`${config.tableName}\`
              ORDER BY \`${config.timestampColumn}\` ASC
              LIMIT ?
            `;
            params = [limit];
          }
          break;

        case 'sequence':
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required');
          }

          if (config.lastValue) {
            query = `
              SELECT * FROM \`${config.tableName}\`
              WHERE \`${config.sequenceColumn}\` > ?
              ORDER BY \`${config.sequenceColumn}\` ASC
              LIMIT ?
            `;
            params = [config.lastValue, limit];
          } else {
            query = `
              SELECT * FROM \`${config.tableName}\`
              ORDER BY \`${config.sequenceColumn}\` ASC
              LIMIT ?
            `;
            params = [limit];
          }
          break;

        default:
          query = `SELECT * FROM \`${config.tableName}\` LIMIT ?`;
          params = [limit];
      }
    }

    const [rows] = await this.connection.execute(query, params);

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
    const idKeys = ['id', 'ID', `${tableName}_id`, 'uuid', 'UUID'];

    for (const key of idKeys) {
      if (row[key] !== undefined) {
        return String(row[key]);
      }
    }

    return Object.values(row).slice(0, 3).join('-');
  }
}

// ============================================================================
// MYSQL POLLING WORKER
// ============================================================================

export class MySQLPollingWorker extends BasePollingWorker {
  // FIX: hardcoded queue name instead of QUEUE_NAMES.MYSQL_POLLING
  get queueName(): string {
    return 'mysql-polling';
  }

  get serviceType(): string {
    return 'mysql';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new MySQLAdapter();
  }
}

export function createMySQLPollingWorker(): MySQLPollingWorker {
  return new MySQLPollingWorker();
}

export default createMySQLPollingWorker;