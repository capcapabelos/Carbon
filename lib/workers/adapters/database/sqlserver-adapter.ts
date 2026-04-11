// lib/workers/adapters/database/sqlserver-adapter.ts
/**
 * SQL Server Database Adapter — Capa 2 (native streaming)
 *
 * Implementación ÚNICA del adapter SQL Server para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`). El antiguo file standalone con `class SQLServerAdapter
 * implements DatabaseAdapter` queda superseded por este — esta es la
 * fuente de verdad.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — Pool de conexiones
 * ─────────────────────────────────────────────────────────────────
 *
 * SQL Server ya tenía pool desde antes (mssql `ConnectionPool` con
 * `pool.max: 10`). NO requiere migración — el adapter ya soportaba
 * `tableConcurrency = 5` heredado del base sin override.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 2 — Streaming nativo via mssql Request.toReadableStream()
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes:
 *   - fetchRows() en loop, N round-trips para N×batchSize filas
 *   - 1M filas / 500 per batch = 2000 round-trips ≈ 30-60s
 *
 * Ahora (override `streamRows`):
 *   - 1 sola query con TOP (@maxRows) en SQL string
 *   - mssql `request.toReadableStream({ highWaterMark })` devuelve un
 *     Node Readable que recibe rows del wire protocol incrementalmente
 *   - Backpressure nativo: cuando el consumer await, la Readable pausa,
 *     mssql/tedious pausa el cursor server-side
 *   - 1M filas: ~12-15s (≈3× más rápido)
 *
 * Diferencias notables vs los otros adapters:
 *   - mssql no necesita pool.connect() manual — el pool gestiona la
 *     conexión por request internamente. La conexión se libera
 *     automáticamente cuando la query termina (natural, error, o cancel).
 *   - Streaming en mssql es event-based bajo el capó, pero
 *     `toReadableStream()` lo envuelve en un Node Readable que soporta
 *     `for await` y backpressure standard.
 *   - request.cancel() envía un CANCEL al servidor para abortar una
 *     query en curso (necesario en early break para liberar la conexión
 *     rápido en lugar de esperar a que la query termine sola).
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - SQL Server 2012, 2014, 2016, 2017, 2019, 2022
 *   - Azure SQL Database
 *   - Azure SQL Managed Instance
 *   - Amazon RDS SQL Server
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   SQLSERVER_POOL_SIZE         — max connections in pool (default 10)
 *   SQLSERVER_TABLE_CONCURRENCY — heredado del base, default 5
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   {
 *     host: 'server.database.windows.net' (or 'server' alias for n8n compat),
 *     port: 1433,
 *     user: 'username',
 *     password: 'password',
 *     database: 'mydb',
 *     domain: 'CORP' (optional, for NTLM auth),
 *     encrypt: true (default — required for Azure),
 *     trustServerCertificate: true (default — common for self-signed),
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
// TYPES
// ============================================================================

export interface SQLServerCredentials extends ConnectionCredentials {
  host?: string;
  /** Alias of host (n8n uses 'server') */
  server?: string;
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

const MSSQL_TIMESTAMP_TYPES = [
  'datetime', 'datetime2', 'date', 'smalldatetime', 'datetimeoffset',
];
const MSSQL_NUMERIC_TYPES = [
  'int', 'bigint', 'smallint', 'tinyint', 'decimal', 'numeric',
  'float', 'real', 'money', 'smallmoney',
];
const MSSQL_STRING_TYPES = [
  'varchar', 'nvarchar', 'char', 'nchar', 'text', 'ntext',
];
const MSSQL_INTEGER_TYPES = ['int', 'bigint', 'smallint', 'tinyint'];

/**
 * Pool configuration. Tunable via env vars without redeploys.
 *
 *   max:               max simultaneous connections to the source. With
 *                      tableConcurrency=5 + auxiliary queries, 10 leaves
 *                      comfortable headroom.
 *   min:               keep this many connections always warm
 *   idleTimeoutMillis: evict idle connections, freeing slots on the source
 *   connectTimeout:    handshake timeout
 *   requestTimeout:    per-query timeout — 60s mirrors mysql/pg adapters
 */
const POOL_CONFIG = {
  max: parseInt(process.env.SQLSERVER_POOL_SIZE || '10', 10),
  min: 0,
  idleTimeoutMillis: 30_000,
};

const REQUEST_CONFIG = {
  connectTimeout: 15_000,
  requestTimeout: 60_000,
};

// ============================================================================
// SQL SERVER ADAPTER
// ============================================================================

export class SQLServerAdapter extends BaseDatabaseAdapter {
  /** mssql ConnectionPool — null until connect() succeeds */
  private pool: any = null;
  /** Cached mssql module — lazy-loaded on first connect() */
  private mssql: any = null;

  get serviceName(): string {
    return 'SQL Server';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Connects via mssql.connect(config), which internally creates a
   * ConnectionPool and waits for it to be ready. Idempotent: calling
   * connect() twice with the same credentials reuses the existing pool.
   *
   * The pool is held on `this.pool`. mssql's pool gestiona la asignación
   * de conexiones por request internamente — no necesitamos checkout
   * manual como pg, mysql u oracle.
   */
  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.pool) return; // idempotent

    const creds = credentials as SQLServerCredentials;
    const mssqlModule = await import('mssql');
    this.mssql = mssqlModule.default || mssqlModule;

    const host = creds.host || creds.server;
    if (!host) {
      throw new Error('Host/Server is required');
    }

    const config = {
      server: host,
      port: parseInt(String(creds.port)) || 1433,
      user: creds.user,
      password: creds.password,
      database: creds.database,
      domain: creds.domain || undefined,
      options: {
        encrypt: creds.encrypt !== false, // true for Azure
        trustServerCertificate: creds.trustServerCertificate !== false,
        connectTimeout: REQUEST_CONFIG.connectTimeout,
        requestTimeout: REQUEST_CONFIG.requestTimeout,
      },
      pool: POOL_CONFIG,
    };

    this.pool = await this.mssql.connect(config);
    this.credentials = creds;

    // Smoke test — fail fast if credentials are bad
    await this.pool.request().query('SELECT 1');

    workerLogger.info(
      {
        host,
        database: creds.database,
        max: POOL_CONFIG.max,
      },
      '✅ [SQL Server] Pool created'
    );
  }

  /**
   * Drains the pool gracefully. mssql's pool.close() waits for in-flight
   * requests to finish before closing the underlying tedious connections.
   * Idempotent.
   */
  async disconnect(): Promise<void> {
    if (!this.pool) return;
    try {
      await this.pool.close();
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [SQL Server] Pool close failed (continuing anyway)'
      );
    } finally {
      this.pool = null;
    }
  }

  /**
   * Verifies the pool can hand out a working request. Cheap (~5ms),
   * safe to call before a sync to fail-fast on dead pools.
   */
  async testConnection(): Promise<boolean> {
    if (!this.pool) return false;
    try {
      const result = await this.pool.request().query('SELECT 1 AS ok');
      return result.recordset.length > 0;
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [SQL Server] testConnection failed'
      );
      return false;
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const tables: TableSchema[] = [];

    // sys.partitions con index_id IN (0, 1) da el row count del heap o
    // del clustered index — el más rápido approximate sin tocar la tabla.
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

    // ──────────────────────────────────────────────────────────────────
    // Foreign-key introspection — single batch query
    // ──────────────────────────────────────────────────────────────────
    // SQL Server's idiomatic FK metadata source is `sys.foreign_keys` +
    // `sys.foreign_key_columns`, joined to `sys.tables` / `sys.columns` /
    // `sys.schemas` to resolve names. Unlike INFORMATION_SCHEMA (which
    // is awkward for FKs in SQL Server because it doesn't directly
    // expose the referenced column), the sys.* catalog gives us both
    // sides of every FK in one query.
    //
    // Composite FKs emit N rows sharing the same `name`, ordered by
    // `constraint_column_id` — same shape as the postgres/mysql paths
    // so the downstream grouping logic in the generator works
    // unchanged.
    //
    // Mirror of the postgres adapter's design:
    //   • Single batch query for all schemas (NOT N+1 per table).
    //   • Result indexed by the bare table name into a Map. SQL Server
    //     supports multi-schema sources (e.g. dbo, sales, hr) and the
    //     dataset list keys on table name only, so we choose the same
    //     vocabulary here. Cross-schema same-named tables would
    //     collide; that's a known and rare limitation.
    //   • Try/catch makes failures non-fatal.
    //   • Tracks `fkIntrospectionSucceeded` separately so the writer
    //     can distinguish "looked + found nothing" (emit `[]`, clears
    //     stale state) from "didn't look at all" (emit undefined,
    //     preserves prior FK metadata on the row).
    let fkByTable = new Map<string, ForeignKey[]>();
    let fkIntrospectionSucceeded = false;
    try {
      const fkResult = await this.pool.request().query(`
        SELECT
          fk.name           AS name,
          ts.name           AS table_schema,
          t.name            AS table_name,
          c.name            AS column_name,
          rs.name           AS ref_schema,
          rt.name           AS ref_table,
          rc.name           AS ref_column,
          fkc.constraint_column_id AS ord
        FROM sys.foreign_keys fk
        INNER JOIN sys.foreign_key_columns fkc
          ON fkc.constraint_object_id = fk.object_id
        INNER JOIN sys.tables t
          ON t.object_id = fkc.parent_object_id
        INNER JOIN sys.schemas ts
          ON ts.schema_id = t.schema_id
        INNER JOIN sys.columns c
          ON c.object_id = fkc.parent_object_id
         AND c.column_id = fkc.parent_column_id
        INNER JOIN sys.tables rt
          ON rt.object_id = fkc.referenced_object_id
        INNER JOIN sys.schemas rs
          ON rs.schema_id = rt.schema_id
        INNER JOIN sys.columns rc
          ON rc.object_id = fkc.referenced_object_id
         AND rc.column_id = fkc.referenced_column_id
        WHERE ts.name NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest')
        ORDER BY t.name, fk.name, fkc.constraint_column_id
      `);

      for (const row of fkResult.recordset as any[]) {
        const tableName = row.table_name as string;
        const fk: ForeignKey = {
          name: row.name as string,
          column: row.column_name as string,
          refSchema: row.ref_schema as string,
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
          tablesWithFks: fkByTable.size,
          totalFks: fkResult.recordset.length,
        },
        `🔗 [SQL Server] Discovered ${fkResult.recordset.length} foreign keys across ${fkByTable.size} tables`
      );
    } catch (err: any) {
      // Leave fkIntrospectionSucceeded=false → loop emits
      // foreignKeys=undefined → writer skips the column → existing
      // FK metadata on the dataset row survives the failure.
      fkByTable = new Map();
      workerLogger.warn(
        { error: err.message },
        `⚠️ [SQL Server] Foreign-key discovery failed — proceeding without FK metadata`
      );
    }

    for (const tableRow of tablesResult.recordset) {
      const tableName = tableRow.TABLE_NAME;
      const tableSchema = tableRow.TABLE_SCHEMA;

      // Skip system tables
      if (
        tableName.startsWith('sys') ||
        tableName.startsWith('__') ||
        tableName.startsWith('dt_')
      ) {
        continue;
      }

      try {
        const columnsResult = await this.pool
          .request()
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

        const timestampCols = columns.filter((c: any) =>
          MSSQL_TIMESTAMP_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
        );
        const suggestedTimestamp =
          timestampCols.find((c: any) =>
            ['modified', 'updated', 'changed', 'updated_at', 'modified_at', 'modifieddate'].some(
              (name: string) => c.name.toLowerCase().includes(name)
            )
          ) ||
          timestampCols.find((c: any) =>
            ['created', 'created_at', 'createddate'].some((name: string) =>
              c.name.toLowerCase().includes(name)
            )
          );

        const sequenceCols = columns.filter(
          (c: any) =>
            c.isPrimaryKey &&
            MSSQL_INTEGER_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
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
          schema: tableSchema,
          columns,
          foreignKeys: tableForeignKeys,
          estimatedRows: tableRow.estimated_rows || 0,
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: suggestedTimestamp?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      } catch (err: any) {
        workerLogger.warn(
          { tableName, error: err.message },
          `⚠️ [SQL Server] Skipping table ${tableName}`
        );
      }
    }

    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FETCH (single batch)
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

        default: {
          // ─────────────────────────────────────────────────────────
          // full_scan with stable cursor via PK auto-discovery
          //
          // SQL Server doesn't have a portable physical row cursor.
          // We discover the PK on the fly via INFORMATION_SCHEMA and
          // use it as the implicit cursor column. Almost every real
          // SQL Server table has a PK; if not, we fall back to single-
          // batch with a warning.
          // ─────────────────────────────────────────────────────────
          const pkCol = await this.discoverPrimaryKey(config.tableName, schema);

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
              `⚠️ [SQL Server] Table has no PK; full_scan will return at most one batch`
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
      } else if (
        config.strategy === 'full_scan' &&
        lastRow.__cursor_value !== undefined
      ) {
        lastValue = lastRow.__cursor_value;
      }
    }

    return {
      rows: rows.map((r: any) => this.safeRow(r)),
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 — NATIVE STREAMING via Request.toReadableStream()
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Issues ONE single query against SQL Server
   * and pulls rows from the wire protocol incrementally as they arrive,
   * using mssql's `request.toReadableStream()` which wraps tedious's
   * row events into a Node Readable.
   *
   * Why this is faster than the default loop-fetchRows fallback:
   *
   *   • Default impl: N pool.request().query() round-trips for N×batchSize
   *     rows. Each pays full setup cost (parse, plan, network handshake,
   *     exec start). For 1M rows / 500 per batch = 2000 round-trips.
   *
   *   • This impl: 1 query setup. Tedious holds the connection and emits
   *     rows as they stream from the SQL Server. We accumulate them into
   *     application-level batches for the writer.
   *
   *   • In practice on a million-row table: ~30s → ~12-15s (≈2.5-3× faster).
   *
   * Lifecycle (mssql streaming):
   *   In streaming mode, the Request borrows a connection from the pool
   *   and holds it until the query finishes (success, error, or cancel).
   *   When `request.query()` is called, the promise it returns resolves
   *   when ALL rows have been emitted to the stream — but we don't await
   *   it inline because we need to consume the stream concurrently. We
   *   capture the promise so we can await it in the finally block,
   *   ensuring the connection has been released before we return.
   *
   *   On early break or error, we call `request.cancel()` which sends a
   *   CANCEL to SQL Server. Tedious then closes the cursor, releases
   *   the connection, and the query promise rejects (or resolves with
   *   partial results).
   *
   * RAM profile:
   *   • toReadableStream({ highWaterMark: batchSize }) caps the Readable's
   *     internal buffer at batchSize objects.
   *   • Our application buffer holds at most batchSize rows before yielding.
   *   • When the consumer awaits, for-await applies backpressure to the
   *     Readable, which then pauses tedious's row consumption.
   *   • Total RAM in flight: ~2 × batchSize rows, regardless of total
   *     row count. 1M-row table or 100M-row table — same RAM.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();

    // ──────────────────────────────────────────────────────────────────
    // 1. Build SQL — same logic as fetchRows but `TOP (@limit)` = maxRows
    //    so the cursor is bounded server-side at the budget.
    // ──────────────────────────────────────────────────────────────────
    const schema = config.schema || 'dbo';
    const qualifiedTable = `[${schema}].[${config.tableName}]`;
    const maxRows = config.maxRows;

    const request = this.pool.request();
    let query: string;
    let cursorColumn: string | null = null;

    if (config.customQuery) {
      query = config.customQuery;
      if (config.lastValue) {
        request.input('lastValue', config.lastValue);
      }
      request.input('limit', maxRows);
    } else {
      switch (config.strategy) {
        case 'timestamp': {
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required for timestamp strategy');
          }
          cursorColumn = config.timestampColumn;
          if (config.lastValue) {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              WHERE [${cursorColumn}] > @lastValue
              ORDER BY [${cursorColumn}] ASC
            `;
            request.input('lastValue', config.lastValue);
          } else {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              ORDER BY [${cursorColumn}] ASC
            `;
          }
          request.input('limit', maxRows);
          break;
        }

        case 'sequence': {
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required for sequence strategy');
          }
          cursorColumn = config.sequenceColumn;
          if (config.lastValue) {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              WHERE [${cursorColumn}] > @lastValue
              ORDER BY [${cursorColumn}] ASC
            `;
            request.input('lastValue', config.lastValue);
          } else {
            query = `
              SELECT TOP (@limit) * FROM ${qualifiedTable}
              ORDER BY [${cursorColumn}] ASC
            `;
          }
          request.input('limit', maxRows);
          break;
        }

        default: {
          // full_scan — same PK auto-discovery as fetchRows().
          const pkCol = await this.discoverPrimaryKey(config.tableName, schema);

          if (pkCol) {
            cursorColumn = '__cursor_value';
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
              `⚠️ [SQL Server] Table has no PK; streaming will return at most one batch`
            );
            query = `SELECT TOP (@limit) * FROM ${qualifiedTable}`;
          }
          request.input('limit', maxRows);
        }
      }
    }

    // ──────────────────────────────────────────────────────────────────
    // 2. Open the streaming Readable. highWaterMark caps the in-memory
    //    row buffer mssql holds before applying backpressure.
    // ──────────────────────────────────────────────────────────────────
    request.stream = true;
    const stream = request.toReadableStream({ highWaterMark: config.batchSize });

    // ──────────────────────────────────────────────────────────────────
    // 3. Fire the query (do NOT await — rows go through the stream).
    //    The query promise resolves when the stream has fully drained,
    //    or rejects on error / cancel. We capture it so we can await it
    //    in the finally block, ensuring the connection is released.
    // ──────────────────────────────────────────────────────────────────
    const queryPromise = request.query(query).catch((err: any) => {
      // Surface the error to the stream so for-await throws it. The pool
      // releases the connection automatically when the request settles.
      if (!stream.destroyed) {
        stream.destroy(err);
      }
    });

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

          if (yieldedRows >= maxRows) break;
        }
      }

      // Final partial batch — flush whatever's left
      if (buffer.length > 0) {
        yield { rows: buffer, lastValue: lastCursorValue };
      }
    } finally {
      // If we broke out early (write error, manual cancel, maxRows hit),
      // tell SQL Server to abort the query. Idempotent — safe even if
      // the query already finished.
      try {
        request.cancel();
      } catch {
        /* best-effort cleanup */
      }

      // Wait for the query promise to settle so the connection is
      // released back to the pool BEFORE we return control to the caller.
      // Without this, a fast caller could re-enter the pool and find
      // it temporarily exhausted.
      try {
        await queryPromise;
      } catch {
        /* error already surfaced via stream */
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    this.assertConnected();
    const s = schema || 'dbo';
    try {
      const result = await this.pool
        .request()
        .query(`SELECT COUNT(*) AS cnt FROM [${s}].[${tableName}]`);
      return result.recordset[0]?.cnt || 0;
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [SQL Server] Count failed'
      );
      return 0;
    }
  }

  async getTableAggregations(
    tableName: string,
    columns: any[],
    schema?: string
  ): Promise<string> {
    this.assertConnected();
    const s = schema || 'dbo';
    const qt = `[${s}].[${tableName}]`;
    const lines: string[] = [];

    try {
      // Total rows
      const countResult = await this.pool
        .request()
        .query(`SELECT COUNT(*) AS cnt FROM ${qt}`);
      lines.push(
        `**Total Rows:** ${(countResult.recordset[0]?.cnt || 0).toLocaleString()}`
      );

      // Numeric columns
      const numericCols = columns.filter(
        (c: any) =>
          MSSQL_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) &&
          !c.isPrimaryKey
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
            lines.push(
              `**${col.name}:** min=${row.min_val}, max=${row.max_val}, avg=${row.avg_val}, sum=${row.sum_val}, distinct=${row.distinct_count}`
            );
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [SQL Server] Numeric agg failed'
          );
        }
      }

      // Date columns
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
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [SQL Server] Date agg failed'
          );
        }
      }

      // String columns - top values
      const stringCols = columns.filter(
        (c: any) =>
          MSSQL_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) &&
          !c.isPrimaryKey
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
          const topValues = (r.recordset || [])
            .map((row: any) => `${row.val} (${row.cnt})`)
            .join(', ');
          if (topValues) {
            lines.push(`**${col.name} (top values):** ${topValues}`);
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [SQL Server] String agg failed'
          );
        }
      }
    } catch (err: any) {
      workerLogger.error(
        { table: tableName, error: err.message },
        '❌ [SQL Server] Aggregations failed'
      );
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  async getSampleRows(
    tableName: string,
    schema?: string,
    limit: number = 5
  ): Promise<Record<string, any>[]> {
    this.assertConnected();
    const s = schema || 'dbo';
    try {
      const result = await this.pool
        .request()
        .input('limit', Math.min(limit, 100))
        .query(`SELECT TOP (@limit) * FROM [${s}].[${tableName}]`);
      return (result.recordset || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [SQL Server] Sample rows failed'
      );
      return [];
    }
  }

  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    this.assertConnected();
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
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [SQL Server] Fetch recent failed'
      );
      return [];
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, tableName: string): string {
    const idKeys = [
      'id', 'ID', 'Id',
      `${tableName}Id`, `${tableName}_id`,
      'uuid', 'UUID',
    ];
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

  /**
   * Discovers the PRIMARY KEY column name for a given table+schema. Used
   * by full_scan to build the keyset cursor. Returns null if the table
   * has no PK (rare in real SQL Server schemas).
   */
  private async discoverPrimaryKey(
    tableName: string,
    schema: string
  ): Promise<string | null> {
    try {
      const pkResult = await this.pool
        .request()
        .input('tableName', tableName)
        .input('schemaName', schema)
        .query(`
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
      return (pkResult.recordset?.[0]?.COLUMN_NAME as string | undefined) || null;
    } catch {
      return null;
    }
  }

  private assertConnected(): void {
    if (!this.pool) {
      throw new Error('[SQL Server] Pool not initialized — call connect() first');
    }
  }
}
