// lib/workers/adapters/database/mysql-adapter.ts
/**
 * MySQL Database Adapter — Capa 1 (connection pool)
 *
 * Implementación ÚNICA del adapter MySQL para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`). El antiguo `DatabaseAdapter` de `../types.ts`
 * queda superseded para MySQL — esta es la fuente de verdad.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — Pool de conexiones
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes (legacy, inline en mysql-polling-worker.ts):
 *   - mysql2/promise.createConnection()  → UNA sola conexión TCP
 *   - tableConcurrency = 1 forzado       → tablas en serie
 *   - 10 tablas grandes ≈ 10 × T
 *
 * Ahora:
 *   - mysql2/promise.createPool({ connectionLimit, ... })
 *   - tableConcurrency = 5 (heredado del base)
 *   - 10 tablas en 2 oleadas paralelas ≈ 2 × T
 *   - Speedup esperado en multi-tabla: ~5×
 *
 * El pool resuelve la concurrencia internamente: cada `pool.query()`
 * adquiere una conexión libre, ejecuta, y la devuelve al pool. mysql2
 * garantiza que no hay corrupción del wire protocol entre llamadas
 * concurrentes porque cada una usa su propia conexión.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - MySQL 5.7+, 8.0+, MariaDB 10.x+
 *   - Amazon RDS MySQL, Azure Database for MySQL
 *   - Google Cloud SQL, PlanetScale
 *
 * Nota PlanetScale / serverless: si tu plan tiene un cap bajo de
 * conexiones por usuario, baja MYSQL_POOL_SIZE a 5 (o 3) vía env.
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   MYSQL_POOL_SIZE          — max connections in pool (default 10)
 *   MYSQL_TABLE_CONCURRENCY  — heredado del base, default 5
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   {
 *     host: 'your-server.com',
 *     port: 3306,
 *     user: 'root',
 *     password: 'your-password',
 *     database: 'my_database',
 *     ssl: false        (or true, or { rejectUnauthorized, ca, ... })
 *   }
 */

import {
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  ForeignKey,
  FetchResult,
  PollingStrategy,
  RowBatch,
  StreamRowsConfig,
} from '@/lib/workers/polling/base-polling-worker';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONSTANTS
// ============================================================================

const MYSQL_TIMESTAMP_TYPES = ['datetime', 'timestamp', 'date'];
const MYSQL_NUMERIC_TYPES = [
  'int', 'bigint', 'smallint', 'tinyint', 'mediumint',
  'decimal', 'float', 'double', 'numeric',
];
const MYSQL_STRING_TYPES = [
  'varchar', 'char', 'text', 'tinytext', 'mediumtext', 'longtext',
  'enum', 'set',
];

/**
 * Pool configuration. Tunable via env vars without redeploys.
 *
 *   connectionLimit:        max in-flight connections to the source
 *   waitForConnections:     queue overflow requests instead of erroring
 *   queueLimit: 0:          unbounded queue (orchestrator caps in-flight
 *                           requests via tableConcurrency, so the queue
 *                           stays empty in practice)
 *   idleTimeout:            release connections idle >60s, freeing slots
 *                           on the source DB
 *   connectTimeout:         initial TCP+handshake timeout
 *   enableKeepAlive:        TCP keepalive — important for long-running
 *                           syncs over WAN where idle connections may
 *                           be killed by intermediate firewalls/NATs
 */
const POOL_CONFIG = {
  connectionLimit: parseInt(process.env.MYSQL_POOL_SIZE || '10', 10),
  waitForConnections: true,
  queueLimit: 0,
  idleTimeout: 60_000,
  connectTimeout: 15_000,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10_000,
};

// ============================================================================
// TYPES
// ============================================================================

interface MySQLCredentials extends ConnectionCredentials {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  /**
   * SSL config. Accepts:
   *   - false / undefined → no SSL
   *   - true              → SSL with mysql2 defaults (rejectUnauthorized:true)
   *   - string            → preset name (e.g. 'Amazon RDS')
   *   - object            → full SslOptions passthrough
   */
  ssl?: boolean | string | object;
}

/**
 * Normalises the user-supplied `ssl` field into the shape mysql2's
 * PoolOptions actually accepts (`string | SslOptions | undefined`).
 *
 * The legacy adapter passed `boolean` straight through; it only worked
 * because the mysql import was typed as `any`, hiding the type error.
 * mysql2 at runtime DOES coerce `true` to "use defaults", so we mirror
 * that intent explicitly here.
 */
function normalizeSsl(
  ssl: boolean | string | object | undefined
): string | object | undefined {
  if (ssl === true) return {}; // enable SSL with mysql2 defaults
  if (ssl === false || ssl == null) return undefined;
  return ssl; // string preset or full SslOptions object
}

// ============================================================================
// MYSQL ADAPTER
// ============================================================================

export class MySQLAdapter extends BaseDatabaseAdapter {
  /** mysql2 Pool instance — null until connect() succeeds */
  private pool: any = null;

  get serviceName(): string {
    return 'MySQL';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Creates the connection pool. Idempotent: calling connect() twice with
   * the same credentials reuses the existing pool.
   *
   * Note: createPool() does NOT actually open any TCP connection. The first
   * `pool.query()` call lazily establishes the first connection. Use
   * `testConnection()` after `connect()` to verify the credentials work.
   */
  async connect(credentials: MySQLCredentials): Promise<void> {
    if (this.pool) return;

    const mysql = await import('mysql2/promise');

    this.pool = mysql.createPool({
      host: credentials.host,
      port: credentials.port || 3306,
      user: credentials.user,
      password: credentials.password,
      database: credentials.database,
      ssl: normalizeSsl(credentials.ssl),

      // CRÍTICO: estos dos opts evitaban los errores de prepared statements
      // que tenía el legacy con LIMIT como placeholder. Mantenemos el
      // comportamiento exacto del adapter inline para no introducir
      // regresiones en queries con LIMIT.
      namedPlaceholders: false,
      dateStrings: true,

      ...POOL_CONFIG,
    });

    this.credentials = credentials;

    workerLogger.info(
      {
        host: credentials.host,
        database: credentials.database,
        connectionLimit: POOL_CONFIG.connectionLimit,
      },
      '✅ [MySQL] Pool created'
    );
  }

  /**
   * Drains the pool gracefully. Idempotent: calling disconnect() twice is
   * safe — the second call is a no-op. mysql2 waits for in-flight queries
   * to finish before closing the underlying sockets.
   */
  async disconnect(): Promise<void> {
    if (!this.pool) return;
    try {
      await this.pool.end();
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [MySQL] Pool end failed (continuing anyway)'
      );
    } finally {
      this.pool = null;
    }
  }

  /**
   * Verifies the pool can establish a real connection and run a query.
   * This forces the lazy connection to materialize.
   */
  async testConnection(): Promise<boolean> {
    if (!this.pool) return false;
    try {
      const [rows] = await this.pool.query('SELECT 1 AS ok');
      return Array.isArray(rows) && rows.length > 0;
    } catch (err: any) {
      workerLogger.warn({ error: err.message }, '⚠️ [MySQL] testConnection failed');
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const tables: TableSchema[] = [];
    const database = (this.credentials as MySQLCredentials).database;

    const [tablesResult] = await this.pool.query(
      `
      SELECT TABLE_NAME, TABLE_ROWS
      FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
        AND TABLE_TYPE = 'BASE TABLE'
      ORDER BY TABLE_ROWS DESC
      `,
      [database]
    );

    // ──────────────────────────────────────────────────────────────────
    // Foreign-key introspection — single batch query
    // ──────────────────────────────────────────────────────────────────
    // MySQL exposes FK metadata directly on `INFORMATION_SCHEMA.KEY_COLUMN_USAGE`:
    // every row where REFERENCED_TABLE_NAME is non-NULL is one FK column
    // pair. Composite FKs emit N rows sharing the same CONSTRAINT_NAME,
    // ordered by ORDINAL_POSITION — same shape as the postgres path so
    // the downstream grouping logic in the generator works unchanged.
    //
    // Mirror of the postgres adapter's design:
    //   • Single batch query for the entire database (NOT N+1 per table).
    //   • Result indexed by tableName into a Map for O(1) lookup in the
    //     loop below.
    //   • Try/catch makes failures non-fatal: if KEY_COLUMN_USAGE is
    //     unavailable (extremely rare on MySQL — it's part of the SQL
    //     standard surface) we fall through to `foreignKeys = undefined`
    //     and the writer leaves the foreign_keys column unchanged.
    //   • Tracks `fkIntrospectionSucceeded` separately from `Map.size > 0`
    //     so the writer can distinguish "looked + found nothing" (emit
    //     `[]`, clears stale state) from "didn't look at all" (emit
    //     undefined, preserves prior FK metadata on the row).
    let fkByTable = new Map<string, ForeignKey[]>();
    let fkIntrospectionSucceeded = false;
    try {
      const [fkResult] = await this.pool.query(
        `
        SELECT
          CONSTRAINT_NAME       AS name,
          TABLE_NAME            AS table_name,
          COLUMN_NAME           AS column_name,
          REFERENCED_TABLE_SCHEMA AS ref_schema,
          REFERENCED_TABLE_NAME AS ref_table,
          REFERENCED_COLUMN_NAME AS ref_column
        FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA = ?
          AND REFERENCED_TABLE_NAME IS NOT NULL
        ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION
        `,
        [database]
      );

      for (const row of fkResult as any[]) {
        const tableName = row.table_name as string;
        const fk: ForeignKey = {
          name: row.name as string,
          column: row.column_name as string,
          // Fallback to the local database when REFERENCED_TABLE_SCHEMA
          // is null — happens on cross-database FKs that point at a
          // schema mysql can't introspect from this connection. Most
          // FKs stay inside the same database and `ref_schema` matches
          // `database`.
          refSchema: (row.ref_schema as string) || database,
          refTable: row.ref_table as string,
          refColumn: row.ref_column as string,
        };
        const list = fkByTable.get(tableName);
        if (list) list.push(fk);
        else fkByTable.set(tableName, [fk]);
      }

      fkIntrospectionSucceeded = true;
      workerLogger.debug(
        {
          database,
          tablesWithFks: fkByTable.size,
          totalFks: (fkResult as any[]).length,
        },
        `🔗 [MySQL] Discovered ${(fkResult as any[]).length} foreign keys across ${fkByTable.size} tables`
      );
    } catch (err: any) {
      // Leave fkIntrospectionSucceeded=false → loop emits
      // foreignKeys=undefined → writer skips the column → existing
      // FK metadata on the dataset row survives the failure.
      fkByTable = new Map();
      workerLogger.warn(
        { database, error: err.message },
        `⚠️ [MySQL] Foreign-key discovery failed — proceeding without FK metadata`
      );
    }

    for (const tableRow of tablesResult as any[]) {
      const tableName = tableRow.TABLE_NAME;

      const [columnsResult] = await this.pool.query(
        `
        SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE, COLUMN_KEY, EXTRA
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
        ORDER BY ORDINAL_POSITION
        `,
        [database, tableName]
      );

      const columns = (columnsResult as any[]).map((col: any) => ({
        name: col.COLUMN_NAME,
        type: col.DATA_TYPE.toUpperCase(),
        nullable: col.IS_NULLABLE === 'YES',
        isPrimaryKey: col.COLUMN_KEY === 'PRI',
        isAutoIncrement: col.EXTRA?.includes('auto_increment'),
      }));

      const timestampCols = columns.filter((c: any) =>
        ['DATETIME', 'TIMESTAMP', 'DATE'].includes(c.type)
      );
      const suggestedTimestamp =
        timestampCols.find((c: any) =>
          ['modified', 'updated', 'changed', 'updated_at', 'modified_at'].some(
            (name: string) => c.name.toLowerCase().includes(name)
          )
        ) ||
        timestampCols.find((c: any) =>
          ['created', 'created_at'].some((name: string) =>
            c.name.toLowerCase().includes(name)
          )
        );

      const sequenceCols = columns.filter(
        (c: any) =>
          c.isPrimaryKey &&
          ['INT', 'BIGINT', 'SMALLINT', 'MEDIUMINT'].includes(c.type)
      );

      // Attach this table's FKs. Three states matter to the writer:
      //   • introspection succeeded + table has FKs → emit the array
      //   • introspection succeeded + table has 0 FKs → emit `[]`
      //     so the writer clears any stale FK metadata on this row
      //   • introspection failed entirely → emit `undefined` so the
      //     writer skips the FK column and leaves prior metadata
      //     intact (graceful degradation).
      const tableForeignKeys: ForeignKey[] | undefined = fkIntrospectionSucceeded
        ? (fkByTable.get(tableName) ?? [])
        : undefined;

      tables.push({
        tableName,
        schema: database,
        columns,
        foreignKeys: tableForeignKeys,
        estimatedRows: tableRow.TABLE_ROWS || 0,
        hasTimestampColumn: timestampCols.length > 0,
        suggestedTimestampColumn: suggestedTimestamp?.name,
        hasSequenceColumn: sequenceCols.length > 0,
        suggestedSequenceColumn: sequenceCols[0]?.name,
      });
    }

    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FETCH (core of the streaming pipeline)
  // ──────────────────────────────────────────────────────────────────────────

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
    this.assertConnected();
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
          // full_scan with stable cursor via PRIMARY KEY auto-discovery
          //
          // MySQL no expone un cursor físico portable como ctid en
          // postgres. Usamos el PK de la tabla como cursor implícito —
          // las tablas InnoDB SIEMPRE tienen un PK (real o autogenerado
          // _rowid). Lo descubrimos al vuelo y lo usamos en WHERE/ORDER BY.
          //
          // Si la tabla no tiene PK utilizable (extremadamente raro),
          // hacemos fallback a LIMIT-only y aceptamos que streaming
          // devuelve solo un batch (con un warning explícito).
          //
          // Heredado de Capa 2 del legacy. Documentación completa allá.
          // ─────────────────────────────────────────────────────────────
          {
            const [pkRows] = await this.pool.query(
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

    // Use query() (not execute()) to avoid prepared-statement quirks with
    // numeric LIMITs and dynamic identifiers. Same choice as the legacy.
    const [rows] = await this.pool.query(query, params);
    const rowArr = rows as any[];

    let lastValue: string | number | null = config.lastValue || null;
    if (rowArr.length > 0) {
      const lastRow = rowArr[rowArr.length - 1];

      if (config.strategy === 'timestamp' && config.timestampColumn) {
        const ts = lastRow[config.timestampColumn];
        lastValue = ts instanceof Date ? ts.toISOString() : String(ts);
      } else if (config.strategy === 'sequence' && config.sequenceColumn) {
        lastValue = lastRow[config.sequenceColumn];
      } else if (
        config.strategy === 'full_scan' &&
        lastRow.__cursor_value !== undefined
      ) {
        lastValue = lastRow.__cursor_value;
      }
    }

    return {
      rows: rowArr.map(r => this.safeRow(r)),
      lastValue,
      hasMore: rowArr.length >= limit,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    this.assertConnected();
    try {
      const [rows] = await this.pool.query(
        `SELECT COUNT(*) AS cnt FROM \`${tableName}\``
      );
      return (rows as any[])[0]?.cnt || 0;
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [MySQL] Count failed'
      );
      return 0;
    }
  }

  async getTableAggregations(
    tableName: string,
    columns: any[],
    _schema?: string
  ): Promise<string> {
    this.assertConnected();
    const lines: string[] = [];

    try {
      // Total rows
      const [countRows] = await this.pool.query(
        `SELECT COUNT(*) AS cnt FROM \`${tableName}\``
      );
      lines.push(
        `**Total Rows:** ${((countRows as any[])[0]?.cnt || 0).toLocaleString()}`
      );

      // Numeric: MIN, MAX, AVG, SUM, distinct count
      const numericCols = columns.filter(
        (c: any) =>
          MYSQL_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) &&
          !c.isPrimaryKey
      );
      for (const col of numericCols.slice(0, 8)) {
        try {
          const [r] = await this.pool.query(`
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
            lines.push(
              `**${col.name}:** min=${s.min_val}, max=${s.max_val}, avg=${s.avg_val}, sum=${s.sum_val}, distinct=${s.distinct_count}`
            );
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [MySQL] Numeric agg failed'
          );
        }
      }

      // Date columns: ranges
      const dateCols = columns.filter((c: any) =>
        MYSQL_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t))
      );
      for (const col of dateCols.slice(0, 3)) {
        try {
          const [r] = await this.pool.query(`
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
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [MySQL] Date agg failed'
          );
        }
      }

      // String columns: top values
      const stringCols = columns.filter(
        (c: any) =>
          MYSQL_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) &&
          !c.isPrimaryKey
      );
      for (const col of stringCols.slice(0, 5)) {
        try {
          const [r] = await this.pool.query(`
            SELECT \`${col.name}\` AS val, COUNT(*) AS cnt
            FROM \`${tableName}\`
            WHERE \`${col.name}\` IS NOT NULL
            GROUP BY \`${col.name}\`
            ORDER BY COUNT(*) DESC
            LIMIT 5
          `);
          const topValues = (r as any[])
            .map(row => `${row.val} (${row.cnt})`)
            .join(', ');
          if (topValues) {
            lines.push(`**${col.name} (top values):** ${topValues}`);
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [MySQL] String agg failed'
          );
        }
      }
    } catch (err: any) {
      workerLogger.error(
        { table: tableName, error: err.message },
        '❌ [MySQL] Aggregations failed'
      );
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  async getSampleRows(
    tableName: string,
    _schema?: string,
    limit: number = 5
  ): Promise<Record<string, any>[]> {
    this.assertConnected();
    try {
      const [rows] = await this.pool.query(
        `SELECT * FROM \`${tableName}\` LIMIT ${Math.min(limit, 100)}`
      );
      return (rows as any[]).map(row => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [MySQL] Sample rows failed'
      );
      return [];
    }
  }

  async fetchRecentRows(config: {
    tableName: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    this.assertConnected();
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
        sql = `SELECT * FROM \`${tableName}\` ORDER BY 1 DESC LIMIT ${limit}`;
      }

      const [rows] = await this.pool.query(sql, params);
      return (rows as any[]).map(row => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [MySQL] Fetch recent failed'
      );
      return [];
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 — NATIVE STREAMING via mysql2 query().stream()
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Issues ONE single query against MySQL and
   * pulls rows from the wire protocol incrementally as they arrive.
   *
   * Why this is faster than the default loop-fetchRows fallback:
   *
   *   • Default impl: N query round-trips for N×batchSize rows. Each one
   *     pays the full setup cost (parser, planner, network handshake).
   *     For 1M rows / 500 per batch = 2000 round-trips.
   *
   *   • This impl: 1 query round-trip total. Rows stream from MySQL on the
   *     same connection while we accumulate them into application-level
   *     batches just for downstream chunking. Network round-trips drop
   *     from 2000 to 1, throughput typically doubles on large tables.
   *
   * RAM profile:
   *   • mysql2 stream() with `highWaterMark: batchSize` buffers at most
   *     `batchSize` rows in the wire-protocol parser before pausing.
   *   • Our buffer holds at most `batchSize` rows before yielding.
   *   • When the consumer is awaiting (writing the previous batch),
   *     for-await applies backpressure → mysql2 pauses → wire pauses.
   *   • Total RAM: ~2 × batchSize rows in flight, regardless of total
   *     row count. 1M-row table or 100M-row table — same RAM.
   *
   * Implementation note:
   *   The promise pool wrapper does NOT expose `.stream()` on its
   *   `query()` result (it returns a Promise). To reach the streamable
   *   `Query` object, we drop down to the raw mysql2 connection via
   *   `(promiseConn as any).connection`. This is the documented escape
   *   hatch and the only way to combine streaming with the promise pool.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();

    // ──────────────────────────────────────────────────────────────────
    // 1. Build query — same logic as fetchRows, but LIMIT = maxRows so
    //    MySQL stops the scan as soon as the budget is hit (rather than
    //    streaming the entire table).
    // ──────────────────────────────────────────────────────────────────
    let query: string;
    let params: any[] = [];
    let cursorColumn: string | null = null;
    const maxRows = config.maxRows;

    if (config.customQuery) {
      query = config.customQuery;
      params = config.lastValue ? [config.lastValue, maxRows] : [maxRows];
    } else {
      switch (config.strategy) {
        case 'timestamp': {
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required');
          }
          cursorColumn = config.timestampColumn;
          if (config.lastValue) {
            query = `
              SELECT * FROM \`${config.tableName}\`
              WHERE \`${cursorColumn}\` > ?
              ORDER BY \`${cursorColumn}\` ASC
              LIMIT ${maxRows}
            `;
            params = [config.lastValue];
          } else {
            query = `
              SELECT * FROM \`${config.tableName}\`
              ORDER BY \`${cursorColumn}\` ASC
              LIMIT ${maxRows}
            `;
            params = [];
          }
          break;
        }

        case 'sequence': {
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required');
          }
          cursorColumn = config.sequenceColumn;
          if (config.lastValue) {
            query = `
              SELECT * FROM \`${config.tableName}\`
              WHERE \`${cursorColumn}\` > ?
              ORDER BY \`${cursorColumn}\` ASC
              LIMIT ${maxRows}
            `;
            params = [config.lastValue];
          } else {
            query = `
              SELECT * FROM \`${config.tableName}\`
              ORDER BY \`${cursorColumn}\` ASC
              LIMIT ${maxRows}
            `;
            params = [];
          }
          break;
        }

        default: {
          // full_scan — discover the PK once, use it as the cursor.
          // Same approach as fetchRows() to keep cursor semantics
          // identical between the two paths.
          const [pkRows] = await this.pool.query(
            `SHOW KEYS FROM \`${config.tableName}\` WHERE Key_name = 'PRIMARY' ORDER BY Seq_in_index LIMIT 1`
          );
          const pkCol = (pkRows as any[])[0]?.Column_name as string | undefined;
          if (pkCol) {
            cursorColumn = '__cursor_value';
            if (config.lastValue) {
              query = `
                SELECT *, \`${pkCol}\` AS __cursor_value
                FROM \`${config.tableName}\`
                WHERE \`${pkCol}\` > ?
                ORDER BY \`${pkCol}\` ASC
                LIMIT ${maxRows}
              `;
              params = [config.lastValue];
            } else {
              query = `
                SELECT *, \`${pkCol}\` AS __cursor_value
                FROM \`${config.tableName}\`
                ORDER BY \`${pkCol}\` ASC
                LIMIT ${maxRows}
              `;
              params = [];
            }
          } else {
            workerLogger.warn(
              { tableName: config.tableName },
              `⚠️ [MySQL] Table has no PK; streaming will return at most one batch`
            );
            query = `SELECT * FROM \`${config.tableName}\` LIMIT ${maxRows}`;
            params = [];
          }
        }
      }
    }

    // ──────────────────────────────────────────────────────────────────
    // 2. Check out a connection from the pool. We hold this connection
    //    for the ENTIRE duration of the stream — releasing it early
    //    would corrupt the wire protocol of in-flight bytes.
    // ──────────────────────────────────────────────────────────────────
    const promiseConn = await this.pool.getConnection();
    const rawConn = (promiseConn as any).connection;

    if (!rawConn || typeof rawConn.query !== 'function') {
      promiseConn.release();
      throw new Error(
        '[MySQL] streamRows: could not access raw connection for streaming. ' +
        'mysql2 promise pool internals may have changed — falling back to ' +
        'BaseDatabaseAdapter.streamRows() (loop fetchRows) is recommended.'
      );
    }

    // ──────────────────────────────────────────────────────────────────
    // 3. Open the streaming query. highWaterMark caps the in-memory
    //    row buffer mysql2 holds before applying backpressure to the
    //    wire. Setting it to batchSize means we never buffer more
    //    than ~1× batchSize rows in the parser.
    // ──────────────────────────────────────────────────────────────────
    const queryObj = rawConn.query(query, params);
    const stream = queryObj.stream({ highWaterMark: config.batchSize });

    let buffer: Record<string, any>[] = [];
    let lastCursorValue: string | number | null = config.lastValue ?? null;
    let yieldedRows = 0;

    try {
      for await (const row of stream as AsyncIterable<Record<string, any>>) {
        // Track the cursor BEFORE safeRow strips __cursor_value out.
        if (cursorColumn) {
          const raw = row[cursorColumn];
          if (raw !== undefined && raw !== null) {
            if (raw instanceof Date) {
              lastCursorValue = raw.toISOString();
            } else if (typeof raw === 'bigint') {
              lastCursorValue = raw.toString();
            } else {
              lastCursorValue = raw as string | number;
            }
          }
        }

        buffer.push(this.safeRow(row));

        if (buffer.length >= config.batchSize) {
          yield { rows: buffer, lastValue: lastCursorValue };
          yieldedRows += buffer.length;
          buffer = [];

          // Defensive: respect maxRows even if MySQL streams beyond
          // (shouldn't happen with our LIMIT clause, but cheap to check).
          if (yieldedRows >= maxRows) break;
        }
      }

      // Final partial batch — flush whatever's left
      if (buffer.length > 0) {
        yield { rows: buffer, lastValue: lastCursorValue };
      }
    } finally {
      // Ensure stream is destroyed BEFORE releasing the connection.
      // If the consumer broke out early (write error, manual cancel),
      // for-await already called the iterator's return() which destroys
      // the stream — but we double-check to be defensive.
      try {
        if (typeof stream.destroy === 'function' && !stream.destroyed) {
          stream.destroy();
        }
      } catch {
        // Best-effort cleanup; the pool will quarantine the connection
        // if it's in a weird state.
      }

      // ALWAYS release the connection back to the pool, even on error.
      // mysql2's pool will detect a corrupted connection and remove it
      // from rotation rather than serving it to the next caller.
      try {
        promiseConn.release();
      } catch (err: any) {
        workerLogger.warn(
          { error: err.message },
          '⚠️ [MySQL] Failed to release streaming connection'
        );
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, tableName: string): string {
    const idKeys = ['id', 'ID', `${tableName}_id`, 'uuid', 'UUID'];
    for (const key of idKeys) {
      if (row[key] !== undefined) {
        return String(row[key]);
      }
    }
    return Object.values(row).slice(0, 3).join('-');
  }

  /**
   * Sanitiza valores para serialización JSON segura.
   *   • __cursor_value se elimina (cursor interno del full_scan streaming)
   *   • Date → ISO string
   *   • Buffer → base64 (no truncado)
   *   • BigInt → string (preserva precisión)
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

  // ──────────────────────────────────────────────────────────────────────────
  // INTERNAL
  // ──────────────────────────────────────────────────────────────────────────

  private assertConnected(): void {
    if (!this.pool) {
      throw new Error('[MySQL] Pool not initialized — call connect() first');
    }
  }
}
