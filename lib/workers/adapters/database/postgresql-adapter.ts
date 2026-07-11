// lib/workers/adapters/database/postgresql-adapter.ts
/**
 * PostgreSQL Database Adapter — Capa 2 (native streaming)
 *
 * Implementación ÚNICA del adapter PostgreSQL para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`). El antiguo file standalone con `class PostgreSQLAdapter
 * implements DatabaseAdapter` queda superseded por este — esta es la
 * fuente de verdad.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — Pool de conexiones
 * ─────────────────────────────────────────────────────────────────
 *
 * Postgres ya tenía pool desde antes (`pg.Pool` con `max: 10`). NO requiere
 * migración — el adapter ya soportaba `tableConcurrency = 5` heredado del
 * base sin override. Esta capa es básicamente "ya hecho" para Postgres.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 2 — Streaming nativo via pg-query-stream
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes:
 *   - fetchRows() en loop, N round-trips para N×batchSize filas
 *   - 1M filas / 500 per batch = 2000 round-trips ≈ 30-60s
 *
 * Ahora (override `streamRows`):
 *   - 1 sola query con LIMIT $maxRows
 *   - pg-query-stream abre un cursor server-side, las filas fluyen
 *     incrementalmente del wire protocol
 *   - `batchSize` config controla cuántas filas pre-fetchea el cursor
 *     por round-trip (equivalente a mysql2 highWaterMark / oracledb
 *     fetchArraySize)
 *   - Backpressure nativo via Node Readable: cuando el consumer await,
 *     el cursor pausa el fetch
 *   - 1M filas: ~12s (≈2.5× más rápido)
 *
 * pg-query-stream construye sobre `pg-cursor` (DECLARE CURSOR / FETCH N).
 * El cursor server-side se mantiene abierto durante toda la iteración —
 * por eso debemos check-out una conexión del pool ANTES de crear el
 * stream y mantenerla hasta el final. Releasing mid-stream invalidaría
 * el cursor server-side.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - PostgreSQL 12, 13, 14, 15, 16
 *   - Amazon RDS PostgreSQL
 *   - Azure Database for PostgreSQL
 *   - Neon (serverless Postgres)
 *   - CockroachDB (compatible — supports cursors)
 *   - Supabase via direct database credentials (use the standard host/port/
 *     user/password fields — Supabase exposes a Postgres endpoint at
 *     db.<project>.supabase.co:5432)
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   POSTGRESQL_POOL_SIZE         — max connections in pool (default 10)
 *   POSTGRESQL_TABLE_CONCURRENCY — heredado del base, default 5
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   {
 *     host: 'db.example.com',
 *     port: 5432,
 *     user: 'postgres',
 *     password: 'secret',
 *     database: 'mydb',
 *     ssl: true | false | { rejectUnauthorized: false },
 *     schema: 'public' (optional, defaults to 'public')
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
import {
  PartitionPlan,
  planNumericPartitions,
} from '@/lib/workers/polling/partition-plan';
import { workerLogger } from '@/lib/logger';
import QueryStream from 'pg-query-stream';

// ============================================================================
// TYPES
// ============================================================================

export interface PostgreSQLCredentials extends ConnectionCredentials {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  ssl?: boolean | { rejectUnauthorized: boolean };
  schema?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const PG_TIMESTAMP_TYPES = [
  'timestamp', 'timestamptz', 'timestamp without time zone',
  'timestamp with time zone', 'date',
];
const PG_NUMERIC_TYPES = [
  'integer', 'bigint', 'smallint', 'numeric', 'decimal', 'real',
  'double precision', 'float', 'int4', 'int8', 'float4', 'float8',
];
const PG_STRING_TYPES = [
  'character varying', 'varchar', 'text', 'char', 'uuid',
];
const PG_INTEGER_TYPES = [
  'integer', 'bigint', 'smallint', 'serial', 'bigserial', 'int4', 'int8',
];

/**
 * Pool configuration. Tunable via env vars without redeploys.
 *
 *   max:                      max simultaneous connections to the source.
 *                             With tableConcurrency=5 + auxiliary queries
 *                             (count, recent rows, profiling), 10 leaves
 *                             comfortable headroom.
 *   connectionTimeoutMillis:  handshake timeout
 *   idleTimeoutMillis:        evict idle connections after this many ms,
 *                             freeing slots on the source DB.
 */
const POOL_CONFIG = {
  max: parseInt(process.env.POSTGRESQL_POOL_SIZE || '10', 10),
  connectionTimeoutMillis: 15_000,
  idleTimeoutMillis: 30_000,
};

// ============================================================================
// POSTGRESQL ADAPTER
// ============================================================================

export class PostgreSQLAdapter extends BaseDatabaseAdapter {
  /** pg.Pool instance — null until connect() succeeds */
  private pool: any = null;
  /** Cached pg module — lazy-loaded on first connect() */
  private pg: any = null;
  /** Schema owner used for information_schema queries (default 'public') */
  private targetSchema: string = 'public';

  get serviceName(): string {
    return 'PostgreSQL';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Creates the connection pool. Idempotent: calling connect() twice with
   * the same credentials reuses the existing pool.
   *
   * Standard pg credentials (host/port/user/password/database). For
   * Supabase users, point host at `db.<project>.supabase.co` with the
   * project's database password from Settings → Database → Connection
   * string.
   */
  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.pool) return; // idempotent

    const creds = credentials as PostgreSQLCredentials;
    this.pg = await import('pg');
    this.targetSchema = creds.schema || 'public';

    const connectionConfig: any = {
      host: creds.host,
      port: creds.port || 5432,
      user: creds.user,
      password: creds.password,
      database: creds.database,
      ssl: creds.ssl !== false ? { rejectUnauthorized: false } : undefined,
      ...POOL_CONFIG,
    };

    this.pool = new this.pg.Pool(connectionConfig);
    this.credentials = creds;

    // Smoke test — fail fast if credentials are bad
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
    } finally {
      client.release();
    }

    workerLogger.info(
      {
        host: connectionConfig.host,
        database: connectionConfig.database,
        schema: this.targetSchema,
        max: POOL_CONFIG.max,
      },
      '✅ [PostgreSQL] Pool created'
    );
  }

  /**
   * Drains the pool gracefully. pg.Pool.end() waits for in-flight queries
   * to finish before closing the underlying sockets. Idempotent.
   */
  async disconnect(): Promise<void> {
    if (!this.pool) return;
    try {
      await this.pool.end();
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [PostgreSQL] Pool end failed (continuing anyway)'
      );
    } finally {
      this.pool = null;
    }
  }

  /**
   * Verifies the pool can hand out a working connection. pg.Pool.query()
   * acquires + releases a client internally — cheap (~3ms), safe to call
   * before a sync to fail-fast on dead pools.
   */
  async testConnection(): Promise<boolean> {
    if (!this.pool) return false;
    try {
      const result = await this.pool.query('SELECT 1 AS ok');
      return result.rows.length > 0;
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [PostgreSQL] testConnection failed'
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

    // Multi-schema discovery. We deliberately do NOT pin to `this.targetSchema`:
    // a source's tables can live in any schema (e.g. `olist.orders`), and the
    // explorer already lets the user pick across schemas. Restricting discovery
    // to one schema is exactly what made the worker skip syncs whose tables
    // lived elsewhere ("None of the selected tables exist"). The selection
    // resolver (table-selection.ts) maps the picked references — qualified or
    // bare — onto whatever we return here, so returning ALL user schemas is
    // both correct and matches the /tables API's inline discovery.
    //
    // 500 row limit aligned with TABLES_SAFETY_LIMIT in
    // /api/integrations/[service]/tables. Users with very large DBs see all
    // their tables; the cap is just a sanity guard against runaway discovery
    // on schemas with thousands of auto-generated tables.
    const tablesResult = await this.pool.query(
      `
      SELECT
        t.table_name,
        t.table_schema,
        COALESCE(
          (SELECT reltuples::bigint FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relname = t.table_name AND n.nspname = t.table_schema),
          0
        ) AS estimated_rows
      FROM information_schema.tables t
      WHERE t.table_schema NOT IN ('pg_catalog', 'information_schema')
        AND t.table_type = 'BASE TABLE'
      ORDER BY estimated_rows DESC NULLS LAST
      LIMIT 500
      `
    );

    // ──────────────────────────────────────────────────────────────────
    // Foreign-key introspection — single batch query
    // ──────────────────────────────────────────────────────────────────
    // One query for the entire schema (NOT N+1 per table) — the result
    // is grouped client-side into a Map<tableName, ForeignKey[]> and
    // attached to each TableSchema in the loop below. The query joins
    // information_schema.table_constraints with key_column_usage and
    // constraint_column_usage to get the local→remote column pairing
    // for every FK in the target schema, ordered by constraint name +
    // ordinal position so composite FKs (multi-column) emit their
    // entries in stable order.
    //
    // For composite FKs we currently emit ONE entry per column pair,
    // sharing the same `name`. This is the same convention information_
    // schema uses, and downstream consumers (the upcoming graph
    // generator) can group by `name` if they need to handle composites
    // as a single edge. The simple "1 entry = 1 column pair" shape
    // keeps the JSON small and self-describing.
    //
    // Failures here are NON-FATAL: if the FK query fails (insufficient
    // privileges on information_schema, exotic Postgres flavour, etc.)
    // we log a warning and proceed with `foreignKeys = undefined` for
    // every table. The rest of the discovery — and the entire sync —
    // remains fully operational. The graph generator handles missing
    // FK info gracefully (disconnected nodes), so this is a clean
    // degradation path.
    // Keyed by QUALIFIED `schema.table` (not bare) so two schemas that each
    // have a table of the same name don't share FK metadata.
    let fkByTable = new Map<string, ForeignKey[]>();
    // Tracks whether the introspection query itself succeeded. We need
    // this separately from `fkByTable.size > 0` because a successful
    // run on a schema with zero FKs and a failed run both leave the
    // map empty — but they have different semantics:
    //   • succeeded + table not in map  →  emit `[]` (we looked, found none)
    //   • failed                        →  emit `undefined` (we didn't look)
    // Only the second case must leave the writer's update payload
    // untouched so existing FK metadata survives a transient failure.
    let fkIntrospectionSucceeded = false;
    try {
      const fkResult = await this.pool.query(
        `
        SELECT
          tc.constraint_name AS name,
          tc.table_schema    AS table_schema,
          tc.table_name      AS table_name,
          kcu.column_name    AS column_name,
          ccu.table_schema   AS ref_schema,
          ccu.table_name     AS ref_table,
          ccu.column_name    AS ref_column,
          kcu.ordinal_position AS ord
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema    = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = tc.constraint_name
         AND ccu.table_schema    = tc.table_schema
        WHERE tc.constraint_type = 'FOREIGN KEY'
          AND tc.table_schema NOT IN ('pg_catalog', 'information_schema')
        ORDER BY tc.table_schema, tc.table_name, tc.constraint_name, kcu.ordinal_position
        `
      );

      for (const row of fkResult.rows) {
        const key = `${row.table_schema as string}.${row.table_name as string}`;
        const fk: ForeignKey = {
          name: row.name as string,
          column: row.column_name as string,
          refSchema: row.ref_schema as string,
          refTable: row.ref_table as string,
          refColumn: row.ref_column as string,
        };
        const list = fkByTable.get(key);
        if (list) list.push(fk);
        else fkByTable.set(key, [fk]);
      }

      fkIntrospectionSucceeded = true;
      workerLogger.debug(
        {
          tablesWithFks: fkByTable.size,
          totalFks: fkResult.rows.length,
        },
        `🔗 [PostgreSQL] Discovered ${fkResult.rows.length} foreign keys across ${fkByTable.size} tables`
      );
    } catch (err: any) {
      // Leave fkIntrospectionSucceeded=false so the loop emits
      // `foreignKeys: undefined` for every table — the writer will
      // skip the FK column on update, preserving any prior value.
      fkByTable = new Map();
      workerLogger.warn(
        { error: err.message },
        `⚠️ [PostgreSQL] Foreign-key discovery failed — proceeding without FK metadata`
      );
    }

    for (const tableRow of tablesResult.rows) {
      const tableName = tableRow.table_name;
      const tableSchema = tableRow.table_schema;

      // Skip system tables
      if (tableName.startsWith('pg_') || tableName.startsWith('_')) continue;

      try {
        const columnsResult = await this.pool.query(
          `
          SELECT
            c.column_name,
            c.data_type,
            c.is_nullable,
            CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END AS is_primary_key,
            c.column_default LIKE 'nextval%' AS is_auto_increment
          FROM information_schema.columns c
          LEFT JOIN (
            SELECT ku.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage ku
              ON tc.constraint_name = ku.constraint_name
            WHERE tc.constraint_type = 'PRIMARY KEY'
              AND tc.table_name = $1
              AND tc.table_schema = $2
          ) pk ON pk.column_name = c.column_name
          WHERE c.table_name = $1 AND c.table_schema = $2
          ORDER BY c.ordinal_position
          `,
          [tableName, tableSchema]
        );

        const columns = columnsResult.rows.map((col: any) => ({
          name: col.column_name,
          type: col.data_type.toUpperCase(),
          nullable: col.is_nullable === 'YES',
          isPrimaryKey: col.is_primary_key === true,
          isAutoIncrement: col.is_auto_increment === true,
        }));

        const timestampCols = columns.filter((c: any) =>
          PG_TIMESTAMP_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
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
            PG_INTEGER_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
        );

        // Attach this table's FKs. Three states matter to the writer:
        //   • introspection succeeded + table has FKs → emit the array
        //   • introspection succeeded + table has 0 FKs → emit `[]`
        //     so the writer clears any stale FK metadata on this row
        //   • introspection failed entirely             → emit
        //     `undefined` so the writer skips the FK column and leaves
        //     prior metadata intact (graceful degradation).
        const tableForeignKeys: ForeignKey[] | undefined = fkIntrospectionSucceeded
          ? (fkByTable.get(`${tableSchema}.${tableName}`) ?? [])
          : undefined;

        tables.push({
          tableName,
          schema: tableSchema,
          columns,
          foreignKeys: tableForeignKeys,
          estimatedRows: Math.max(0, parseInt(tableRow.estimated_rows) || 0),
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: suggestedTimestamp?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      } catch (err: any) {
        workerLogger.warn(
          { tableName, error: err.message },
          `⚠️ [PostgreSQL] Skipping table ${tableName}`
        );
      }
    }

    return tables;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FETCH (single batch — used by getSampleRows fallback, custom queries, etc.)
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
    const schema = config.schema || this.targetSchema;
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
              SELECT * FROM "${schema}"."${config.tableName}"
              WHERE "${config.timestampColumn}" > $1
              ORDER BY "${config.timestampColumn}" ASC
              LIMIT $2
            `;
            params = [config.lastValue, limit];
          } else {
            query = `
              SELECT * FROM "${schema}"."${config.tableName}"
              ORDER BY "${config.timestampColumn}" ASC
              LIMIT $1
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
              SELECT * FROM "${schema}"."${config.tableName}"
              WHERE "${config.sequenceColumn}" > $1
              ORDER BY "${config.sequenceColumn}" ASC
              LIMIT $2
            `;
            params = [config.lastValue, limit];
          } else {
            query = `
              SELECT * FROM "${schema}"."${config.tableName}"
              ORDER BY "${config.sequenceColumn}" ASC
              LIMIT $1
            `;
            params = [limit];
          }
          break;

        default:
          // ─────────────────────────────────────────────────────────
          // full_scan with stable physical cursor (ctid)
          //
          // Postgres exposes `ctid` (physical tuple ID, format `(page,row)`)
          // which is monotonic within a single VACUUM cycle and unique per
          // row. Used as implicit cursor for tables with NO timestamp AND
          // NO sequence/PK column.
          //
          // Caveat: ctid changes after VACUUM FULL or pg_repack. For sync
          // use cases that complete in minutes, this is safe.
          // ─────────────────────────────────────────────────────────
          if (config.lastValue) {
            query = `
              SELECT *, ctid::text AS __ctid_cursor
              FROM "${schema}"."${config.tableName}"
              WHERE ctid > $1::tid
              ORDER BY ctid ASC
              LIMIT $2
            `;
            params = [config.lastValue, limit];
          } else {
            query = `
              SELECT *, ctid::text AS __ctid_cursor
              FROM "${schema}"."${config.tableName}"
              ORDER BY ctid ASC
              LIMIT $1
            `;
            params = [limit];
          }
      }
    }

    const result = await this.pool.query(query, params);
    const rows = result.rows;

    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0) {
      const lastRow = rows[rows.length - 1];

      if (config.strategy === 'timestamp' && config.timestampColumn) {
        const ts = lastRow[config.timestampColumn];
        lastValue = ts instanceof Date ? ts.toISOString() : String(ts);
      } else if (config.strategy === 'sequence' && config.sequenceColumn) {
        lastValue = lastRow[config.sequenceColumn];
      } else if (config.strategy === 'full_scan' && lastRow.__ctid_cursor) {
        lastValue = lastRow.__ctid_cursor;
      }
    }

    return {
      rows: rows.map((r: any) => this.safeRow(r)),
      lastValue,
      hasMore: rows.length >= limit,
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // FASE 5 — FAN-OUT partition planning
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Split a table into disjoint numeric-PK ranges for the parallel fan-out full_sync.
   * Reads min/max of the PK (an index-only aggregate, cheap even on huge tables) and
   * hands them to the pure `planNumericPartitions`. Each partition is later read via
   * `streamRows` with `partitionLo`/`partitionHi` set.
   *
   * Deliberately partitions on the numeric PK even when the table also has a timestamp
   * column (integer ranges split cleanly + cover the whole table; timestamp partitioning
   * is a follow-up). No numeric PK, too few rows, or a failed min/max → null → the caller
   * streams the table sequentially (no regression).
   */
  async planPartitions(
    table: TableSchema,
    targetPartitions: number,
  ): Promise<PartitionPlan | null> {
    this.assertConnected();
    if (targetPartitions <= 1) return null;
    if (!table.hasSequenceColumn || !table.suggestedSequenceColumn) return null;

    const col = table.suggestedSequenceColumn;
    const schema = table.schema || this.targetSchema;
    const qt = `"${schema}"."${table.tableName}"`;

    let lo: number;
    let hi: number;
    try {
      const r = await this.pool.query(
        `SELECT min("${col}") AS lo, max("${col}") AS hi FROM ${qt}`,
      );
      lo = Number(r.rows[0]?.lo);
      hi = Number(r.rows[0]?.hi);
    } catch (err: any) {
      workerLogger.warn(
        { table: table.tableName, column: col, error: err.message },
        `⚠️ [PostgreSQL] planPartitions min/max failed — falling back to sequential`,
      );
      return null;
    }

    const partitions = planNumericPartitions(col, lo, hi, targetPartitions);
    if (!partitions) return null;

    workerLogger.info(
      {
        table: table.tableName,
        column: col,
        min: lo,
        max: hi,
        partitions: partitions.length,
      },
      `🪓 [PostgreSQL] planPartitions ${table.tableName}: ${partitions.length} ranges over ${col} [${lo}, ${hi}]`,
    );
    return { cursorColumn: col, strategy: 'sequence', partitions };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 — NATIVE STREAMING via pg-query-stream (server-side cursor)
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Issues ONE single query against PostgreSQL
   * and pulls rows from a server-side cursor incrementally as they arrive,
   * using pg-query-stream (which wraps pg-cursor / DECLARE CURSOR FETCH).
   *
   * Why this is faster than the default loop-fetchRows fallback:
   *
   *   • Default impl: N pool.query() round-trips for N×batchSize rows. Each
   *     pays full setup cost (parse, plan, network handshake, exec start).
   *     For 1M rows / 500 per batch = 2000 round-trips ≈ 30-60 seconds.
   *
   *   • This impl: 1 query setup + 1 server-side cursor that stays open
   *     for the lifetime of the stream. Rows are fetched in groups of
   *     `batchSize` per network round-trip (pg-cursor's internal batching),
   *     and we accumulate them into application-level batches for the
   *     writer. Each FETCH N FROM cursor is dramatically cheaper than a
   *     full SELECT round-trip because there's no parser/planner work,
   *     just cursor advancement.
   *
   *   • In practice on a million-row table: ~30s → ~12s (≈2.5× faster).
   *
   * batchSize tuning:
   *   • We set it equal to the application batchSize so each cursor FETCH
   *     fills exactly one application batch. Aligns wire-protocol batching
   *     with downstream batching, no over-fetch, no under-fetch.
   *
   * RAM profile:
   *   • pg-query-stream (extends Readable) buffers `highWaterMark` rows
   *     internally. We set both `batchSize` and `highWaterMark` so the
   *     parser never holds more than 1× batchSize rows.
   *   • Our application buffer holds at most batchSize rows before yielding.
   *   • When the consumer is awaiting (writing the previous batch),
   *     for-await applies backpressure → the underlying Readable pauses
   *     → the cursor pauses fetching from the server.
   *   • Total RAM in flight: ~2 × batchSize rows, regardless of total
   *     row count. 1M-row table or 100M-row table — same RAM.
   *
   * Connection lifecycle:
   *   The server-side cursor LIVES on a specific connection. We MUST hold
   *   that connection for the entire duration of the stream — releasing
   *   early would invalidate the cursor and the next FETCH would fail with
   *   "cursor does not exist".
   *
   *   The for-await + try/finally pattern handles this cleanly: client.release()
   *   only runs after the stream has fully drained (natural end), errored,
   *   or been destroyed by the consumer breaking out early.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();

    // ──────────────────────────────────────────────────────────────────
    // 1. Build SQL — same logic as fetchRows but `LIMIT $N` = maxRows
    //    so the cursor is bounded server-side at the budget.
    // ──────────────────────────────────────────────────────────────────
    const schema = config.schema || this.targetSchema;
    const maxRows = config.maxRows;
    let query: string;
    let params: any[] = [];
    let cursorColumn: string | null = null;

    if (config.customQuery) {
      query = config.customQuery;
      params = config.lastValue ? [config.lastValue, maxRows] : [maxRows];
    } else {
      switch (config.strategy) {
        case 'timestamp': {
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required for timestamp strategy');
          }
          cursorColumn = config.timestampColumn;
          if (config.lastValue) {
            query = `
              SELECT * FROM "${schema}"."${config.tableName}"
              WHERE "${cursorColumn}" > $1
              ORDER BY "${cursorColumn}" ASC
              LIMIT $2
            `;
            params = [config.lastValue, maxRows];
          } else {
            query = `
              SELECT * FROM "${schema}"."${config.tableName}"
              ORDER BY "${cursorColumn}" ASC
              LIMIT $1
            `;
            params = [maxRows];
          }
          break;
        }

        case 'sequence': {
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required for sequence strategy');
          }
          cursorColumn = config.sequenceColumn;
          // Dynamic predicates so one builder covers BOTH the sequential read and the
          // Fase-5 fan-out slice [partitionLo, partitionHi). Equivalent to the old
          // if/else when no partition bounds are set:
          //   • low bound: resume cursor (> lastValue) wins; else partition low (>=).
          //   • high bound: partition upper (exclusive), only on a fan-out slice.
          const preds: string[] = [];
          const ps: any[] = [];
          if (config.lastValue != null) {
            preds.push(`"${cursorColumn}" > $${ps.length + 1}`);
            ps.push(config.lastValue);
          } else if (config.partitionLo != null) {
            preds.push(`"${cursorColumn}" >= $${ps.length + 1}`);
            ps.push(config.partitionLo);
          }
          if (config.partitionHi != null) {
            preds.push(`"${cursorColumn}" < $${ps.length + 1}`);
            ps.push(config.partitionHi);
          }
          const where = preds.length ? `WHERE ${preds.join(' AND ')}` : '';
          query = `
            SELECT * FROM "${schema}"."${config.tableName}"
            ${where}
            ORDER BY "${cursorColumn}" ASC
            LIMIT $${ps.length + 1}
          `;
          ps.push(maxRows);
          params = ps;
          break;
        }

        default: {
          // full_scan — same ctid cursor approach as fetchRows().
          cursorColumn = '__ctid_cursor';
          if (config.lastValue) {
            query = `
              SELECT *, ctid::text AS __ctid_cursor
              FROM "${schema}"."${config.tableName}"
              WHERE ctid > $1::tid
              ORDER BY ctid ASC
              LIMIT $2
            `;
            params = [config.lastValue, maxRows];
          } else {
            query = `
              SELECT *, ctid::text AS __ctid_cursor
              FROM "${schema}"."${config.tableName}"
              ORDER BY ctid ASC
              LIMIT $1
            `;
            params = [maxRows];
          }
        }
      }
    }

    // ──────────────────────────────────────────────────────────────────
    // 2. Check out a connection from the pool. We hold this connection
    //    for the ENTIRE duration of the stream — releasing early would
    //    invalidate the open server-side cursor.
    // ──────────────────────────────────────────────────────────────────
    const client = await this.pool.connect();

    // ──────────────────────────────────────────────────────────────────
    // 3. Open the QueryStream. batchSize = how many rows the cursor
    //    pre-fetches per server round-trip. highWaterMark = Node Readable
    //    internal buffer cap. Setting both equal to config.batchSize keeps
    //    in-memory bytes bounded at ~1× batchSize rows in the parser plus
    //    ~1× in our application accumulator.
    // ──────────────────────────────────────────────────────────────────
    const queryStream = new QueryStream(query, params, {
      batchSize: config.batchSize,
      highWaterMark: config.batchSize,
    });
    const stream = client.query(queryStream);

    let buffer: Record<string, any>[] = [];
    let lastCursorValue: string | number | null = config.lastValue ?? null;
    let yieldedRows = 0;

    try {
      for await (const row of stream as AsyncIterable<Record<string, any>>) {
        // Track the cursor BEFORE safeRow strips __ctid_cursor out.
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

          // Defensive: respect maxRows even if the cursor overshoots
          // (shouldn't happen with our LIMIT clause but cheap to check).
          if (yieldedRows >= maxRows) break;
        }
      }

      // Final partial batch — flush whatever's left
      if (buffer.length > 0) {
        yield { rows: buffer, lastValue: lastCursorValue };
      }
    } finally {
      // Destroy the stream BEFORE releasing the client. for-await automatically
      // destroys the stream on natural end OR on break/throw, but we double-check
      // defensively. Destroying triggers pg-cursor to issue CLOSE on the cursor,
      // releasing server-side resources.
      try {
        const s = stream as any;
        if (typeof s.destroy === 'function' && !s.destroyed) {
          s.destroy();
        }
      } catch {
        /* best-effort cleanup */
      }

      // ALWAYS release the client back to the pool, even on error. pg.Pool
      // detects bad client state on release and quarantines the connection.
      try {
        client.release();
      } catch (err: any) {
        workerLogger.warn(
          { error: err.message },
          '⚠️ [PostgreSQL] Failed to release streaming client'
        );
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    this.assertConnected();
    const s = schema || this.targetSchema;
    try {
      const result = await this.pool.query(
        `SELECT COUNT(*) AS cnt FROM "${s}"."${tableName}"`
      );
      return parseInt(result.rows[0]?.cnt) || 0;
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [PostgreSQL] Count failed'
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
    const s = schema || this.targetSchema;
    const qt = `"${s}"."${tableName}"`;
    const lines: string[] = [];

    try {
      // Total rows
      const countResult = await this.pool.query(`SELECT COUNT(*) AS cnt FROM ${qt}`);
      lines.push(
        `**Total Rows:** ${(parseInt(countResult.rows[0]?.cnt) || 0).toLocaleString()}`
      );

      // Numeric columns - MIN, MAX, AVG, SUM
      const numericCols = columns.filter(
        (c: any) =>
          PG_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) &&
          !c.isPrimaryKey
      );

      for (const col of numericCols.slice(0, 8)) {
        try {
          const r = await this.pool.query(`
            SELECT
              MIN("${col.name}") AS min_val,
              MAX("${col.name}") AS max_val,
              ROUND(AVG("${col.name}")::numeric, 2) AS avg_val,
              SUM("${col.name}") AS sum_val,
              COUNT(DISTINCT "${col.name}") AS distinct_count
            FROM ${qt}
          `);
          const row = r.rows[0];
          if (row && row.min_val !== null) {
            lines.push(
              `**${col.name}:** min=${row.min_val}, max=${row.max_val}, avg=${row.avg_val}, sum=${row.sum_val}, distinct=${row.distinct_count}`
            );
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [PostgreSQL] Numeric agg failed'
          );
        }
      }

      // Date columns - ranges
      const dateCols = columns.filter((c: any) =>
        PG_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t))
      );

      for (const col of dateCols.slice(0, 3)) {
        try {
          const r = await this.pool.query(`
            SELECT
              MIN("${col.name}")::date AS min_date,
              MAX("${col.name}")::date AS max_date
            FROM ${qt}
          `);
          const d = r.rows[0];
          if (d?.min_date) {
            lines.push(`**${col.name}:** from ${d.min_date} to ${d.max_date}`);
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [PostgreSQL] Date agg failed'
          );
        }
      }

      // String columns - top values
      const stringCols = columns.filter(
        (c: any) =>
          PG_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) &&
          !c.isPrimaryKey
      );

      for (const col of stringCols.slice(0, 5)) {
        try {
          const r = await this.pool.query(`
            SELECT "${col.name}" AS val, COUNT(*) AS cnt
            FROM ${qt}
            WHERE "${col.name}" IS NOT NULL
            GROUP BY "${col.name}"
            ORDER BY COUNT(*) DESC
            LIMIT 5
          `);
          const topValues = (r.rows || [])
            .map((row: any) => `${row.val} (${row.cnt})`)
            .join(', ');
          if (topValues) {
            lines.push(`**${col.name} (top values):** ${topValues}`);
          }
        } catch (err: any) {
          workerLogger.debug(
            { col: col.name, error: err.message },
            '⚠️ [PostgreSQL] String agg failed'
          );
        }
      }
    } catch (err: any) {
      workerLogger.error(
        { table: tableName, error: err.message },
        '❌ [PostgreSQL] Aggregations failed'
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
    const s = schema || this.targetSchema;
    try {
      const result = await this.pool.query(
        `SELECT * FROM "${s}"."${tableName}" LIMIT $1`,
        [Math.min(limit, 100)]
      );
      return (result.rows || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [PostgreSQL] Sample rows failed'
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
    const s = config.schema || this.targetSchema;
    const qt = `"${s}"."${tableName}"`;

    try {
      let sql: string;
      let params: any[] = [];

      if (timestampColumn) {
        if (freshnessDate) {
          sql = `SELECT * FROM ${qt} WHERE "${timestampColumn}" >= $1 ORDER BY "${timestampColumn}" DESC LIMIT $2`;
          params = [freshnessDate, limit];
        } else {
          sql = `SELECT * FROM ${qt} ORDER BY "${timestampColumn}" DESC LIMIT $1`;
          params = [limit];
        }
      } else {
        // Sin timestamp — usar ctid (orden físico aproximado)
        sql = `SELECT * FROM ${qt} ORDER BY ctid DESC LIMIT $1`;
        params = [limit];
      }

      const result = await this.pool.query(sql, params);
      return (result.rows || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn(
        { table: tableName, error: err.message },
        '⚠️ [PostgreSQL] Fetch recent failed'
      );
      return [];
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  getRowId(row: Record<string, any>, tableName: string): string {
    const idKeys = ['id', 'uuid', `${tableName}_id`];
    for (const key of idKeys) {
      if (row[key] !== undefined) {
        return String(row[key]);
      }
    }
    return Object.values(row).slice(0, 3).join('-');
  }

  /**
   * Sanitiza valores para serialización JSON segura.
   *   • __ctid_cursor se elimina (cursor interno del full_scan streaming)
   *   • Date → ISO string (postgres devuelve Date para timestamp/date)
   *   • Buffer → base64 (no truncado)
   *   • BigInt → string (preserva precisión)
   *   • Object plain → preservado tal cual (writer lo jsonb-encodea)
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
    const safe: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === '__ctid_cursor') continue;

      if (value === null || value === undefined) {
        safe[key] = null;
      } else if (value instanceof Date) {
        safe[key] = value.toISOString();
      } else if (Buffer.isBuffer(value)) {
        safe[key] = value.toString('base64');
      } else if (typeof value === 'bigint') {
        safe[key] = value.toString();
      } else if (typeof value === 'object') {
        // JSON/JSONB — pass through; the writer jsonb-encodes it correctly
        safe[key] = value;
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
      throw new Error('[PostgreSQL] Pool not initialized — call connect() first');
    }
  }
}
