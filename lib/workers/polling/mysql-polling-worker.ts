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
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';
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
// CONSTANTS
// ============================================================================

const MYSQL_TIMESTAMP_TYPES = ['datetime', 'timestamp', 'date'];
const MYSQL_NUMERIC_TYPES = ['int', 'bigint', 'smallint', 'tinyint', 'mediumint', 'decimal', 'float', 'double', 'numeric'];
const MYSQL_STRING_TYPES = ['varchar', 'char', 'text', 'tinytext', 'mediumtext', 'longtext', 'enum', 'set'];

// ============================================================================
// MYSQL ADAPTER (COMPLETO)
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
      // IMPORTANTE: Configuración para evitar errores de prepared statements
      namedPlaceholders: false,
      dateStrings: true,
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
              LIMIT ${limit}
            `;
            params = [config.lastValue];
          } else {
            query = `
              SELECT * FROM \`${config.tableName}\`
              ORDER BY \`${config.timestampColumn}\` ASC
              LIMIT ${limit}
            `;
            params = [];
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
              LIMIT ${limit}
            `;
            params = [config.lastValue];
          } else {
            query = `
              SELECT * FROM \`${config.tableName}\`
              ORDER BY \`${config.sequenceColumn}\` ASC
              LIMIT ${limit}
            `;
            params = [];
          }
          break;

        default:
          // ─────────────────────────────────────────────────────────────
          // Capa 2 — full_scan with stable cursor via PRIMARY KEY auto-discovery
          //
          // BUG fixed here: the previous version was `LIMIT N` ignoring
          // lastValue, causing the streaming fetcher to refetch the same
          // rows over and over.
          //
          // MySQL doesn't have a portable physical row cursor like postgres
          // ctid. The robust approach is to use the table's PRIMARY KEY as
          // an implicit cursor — InnoDB tables ALWAYS have a PK (real or
          // auto-generated _rowid). We discover it on the fly and use it
          // for the WHERE / ORDER BY.
          //
          // If the table truly has no usable PK (extremely rare), we fall
          // back to LIMIT-only and accept that streaming for tables without
          // a stable cursor will only return up to one batch.
          // ─────────────────────────────────────────────────────────────
          {
            const [pkRows] = await this.connection.query(
              `SHOW KEYS FROM \`${config.tableName}\` WHERE Key_name = 'PRIMARY' ORDER BY Seq_in_index LIMIT 1`
            );
            const pkCol = (pkRows as any[])[0]?.Column_name as string | undefined;
            if (pkCol) {
              if (config.lastValue) {
                query = `
                  SELECT *, \`${pkCol}\` AS __cursor_value
                  FROM \`${config.tableName}\`
                  WHERE \`${pkCol}\` > ?
                  ORDER BY \`${pkCol}\` ASC
                  LIMIT ${limit}
                `;
                params = [config.lastValue];
              } else {
                query = `
                  SELECT *, \`${pkCol}\` AS __cursor_value
                  FROM \`${config.tableName}\`
                  ORDER BY \`${pkCol}\` ASC
                  LIMIT ${limit}
                `;
                params = [];
              }
            } else {
              // No usable PK — single batch only, log a warning
              workerLogger.warn(
                { tableName: config.tableName },
                `⚠️ [MySQL] Table has no PK; full_scan will return at most one batch`
              );
              query = `SELECT * FROM \`${config.tableName}\` LIMIT ${limit}`;
              params = [];
            }
          }
      }
    }

    // Usar query() en lugar de execute() para evitar problemas con prepared statements
    const [rows] = await this.connection.query(query, params);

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
      rows: (rows as any[]).map(r => this.safeRow(r)),
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  // =========================================================================
  // MÉTODOS FALTANTES PARA full_sync (AGREGADOS)
  // =========================================================================

  /**
   * Obtiene el conteo de filas de una tabla
   */
  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    try {
      const [rows] = await this.connection.query(
        `SELECT COUNT(*) AS cnt FROM \`${tableName}\``
      );
      return (rows as any[])[0]?.cnt || 0;
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [MySQL] Count failed');
      return 0;
    }
  }

  /**
   * Obtiene agregaciones estadísticas de una tabla
   * Este es el método crítico que faltaba y causaba el error de profiling
   */
  async getTableAggregations(tableName: string, columns: any[], _schema?: string): Promise<string> {
    const lines: string[] = [];

    try {
      // Total rows
      const [countRows] = await this.connection.query(
        `SELECT COUNT(*) AS cnt FROM \`${tableName}\``
      );
      lines.push(`**Total Rows:** ${((countRows as any[])[0]?.cnt || 0).toLocaleString()}`);

      // Numeric columns - MIN, MAX, AVG, SUM
      const numericCols = columns.filter((c: any) =>
        MYSQL_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
      );

      for (const col of numericCols.slice(0, 8)) {
        try {
          const [r] = await this.connection.query(`
            SELECT 
              MIN(\`${col.name}\`) AS min_val, 
              MAX(\`${col.name}\`) AS max_val,
              ROUND(AVG(\`${col.name}\`), 2) AS avg_val, 
              SUM(\`${col.name}\`) AS sum_val,
              COUNT(DISTINCT \`${col.name}\`) AS distinct_count
            FROM \`${tableName}\`
          `);
          const s = (r as any[])[0];
          if (s && s.min_val !== null) {
            lines.push(`**${col.name}:** min=${s.min_val}, max=${s.max_val}, avg=${s.avg_val}, sum=${s.sum_val}, distinct=${s.distinct_count}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [MySQL] Numeric agg failed');
        }
      }

      // Date columns - ranges
      const dateCols = columns.filter((c: any) =>
        MYSQL_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t))
      );

      for (const col of dateCols.slice(0, 3)) {
        try {
          const [r] = await this.connection.query(`
            SELECT 
              DATE(MIN(\`${col.name}\`)) AS min_date, 
              DATE(MAX(\`${col.name}\`)) AS max_date 
            FROM \`${tableName}\`
          `);
          const d = (r as any[])[0];
          if (d?.min_date) {
            lines.push(`**${col.name}:** from ${d.min_date} to ${d.max_date}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [MySQL] Date agg failed');
        }
      }

      // String columns - top values
      const stringCols = columns.filter((c: any) =>
        MYSQL_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
      );

      for (const col of stringCols.slice(0, 5)) {
        try {
          const [r] = await this.connection.query(`
            SELECT \`${col.name}\` AS val, COUNT(*) AS cnt
            FROM \`${tableName}\` 
            WHERE \`${col.name}\` IS NOT NULL
            GROUP BY \`${col.name}\` 
            ORDER BY COUNT(*) DESC 
            LIMIT 5
          `);
          const topValues = (r as any[]).map(row => `${row.val} (${row.cnt})`).join(', ');
          if (topValues) {
            lines.push(`**${col.name} (top values):** ${topValues}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [MySQL] String agg failed');
        }
      }

    } catch (err: any) {
      workerLogger.error({ table: tableName, error: err.message }, '❌ [MySQL] Aggregations failed');
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  /**
   * Obtiene filas de muestra de una tabla
   */
  async getSampleRows(tableName: string, _schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    try {
      // Usar LIMIT como literal, no como placeholder para evitar errores de prepared statements
      const [rows] = await this.connection.query(
        `SELECT * FROM \`${tableName}\` LIMIT ${Math.min(limit, 100)}`
      );
      return (rows as any[]).map(row => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [MySQL] Sample rows failed');
      return [];
    }
  }

  /**
   * Obtiene filas recientes basadas en timestamp
   */
  async fetchRecentRows(config: {
    tableName: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const { tableName, limit, timestampColumn, freshnessDate } = config;

    try {
      let sql: string;
      let params: any[] = [];

      if (timestampColumn) {
        if (freshnessDate) {
          sql = `SELECT * FROM \`${tableName}\` WHERE \`${timestampColumn}\` >= ? ORDER BY \`${timestampColumn}\` DESC LIMIT ${limit}`;
          params = [freshnessDate];
        } else {
          sql = `SELECT * FROM \`${tableName}\` ORDER BY \`${timestampColumn}\` DESC LIMIT ${limit}`;
        }
      } else {
        // Sin timestamp - ordenar por primera columna (usualmente PK)
        sql = `SELECT * FROM \`${tableName}\` ORDER BY 1 DESC LIMIT ${limit}`;
      }

      const [rows] = await this.connection.query(sql, params);
      return (rows as any[]).map(row => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [MySQL] Fetch recent failed');
      return [];
    }
  }

  /**
   * Capa 2 — sanitiza valores de una fila para serialización segura.
   * Ver doc en postgresql-polling-worker.ts:safeRow para el rationale completo.
   * Cambios respecto al legacy:
   *   • Buffer ya no se trunca a 100 chars + "..."
   *   • __cursor_value se elimina (es el cursor interno del full_scan streaming)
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
  // FIX: Usar constante en lugar de hardcoded
  get queueName(): string {
    return POLLING_QUEUE_NAMES.MYSQL_POLLING;
  }

  get serviceType(): string {
    return 'mysql';
  }

  /**
   * Capa 3 — MUST stay at 1.
   *
   * MySQLAdapter holds a single `mysql2/promise` Connection (not a Pool).
   * Concurrent `connection.query()` calls on the same connection corrupt
   * the wire protocol — mysql2 explicitly forbids it. Migrating to a pool
   * would be a Capa 4 conversation; for now we run tables sequentially.
   */
  get tableConcurrency(): number {
    return 1;
  }

  createAdapter(): BaseDatabaseAdapter {
    return new MySQLAdapter();
  }
}

export function createMySQLPollingWorker(): MySQLPollingWorker {
  return new MySQLPollingWorker();
}

export default createMySQLPollingWorker;