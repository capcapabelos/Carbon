// lib/workers/polling/postgresql-polling-worker.ts
/**
 * PostgreSQL/Supabase Database Polling Worker
 * 
 * Worker dedicado para sincronizar datos desde PostgreSQL.
 * También funciona con Supabase (que es PostgreSQL bajo el capó).
 * 
 * SOPORTA:
 * - PostgreSQL 12+
 * - Supabase (direct connection)
 * - Amazon RDS PostgreSQL
 * - Azure Database for PostgreSQL
 * - Neon
 * - CockroachDB (compatible)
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
// POSTGRESQL CREDENTIALS TYPE
// ============================================================================

interface PostgreSQLCredentials extends ConnectionCredentials {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  ssl?: boolean | { rejectUnauthorized: boolean };
  schema?: string;
  // Para Supabase direct connection
  supabaseUrl?: string;
  supabaseKey?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const PG_TIMESTAMP_TYPES = ['timestamp', 'timestamptz', 'timestamp without time zone', 'timestamp with time zone', 'date'];
const PG_NUMERIC_TYPES = ['integer', 'bigint', 'smallint', 'numeric', 'decimal', 'real', 'double precision', 'float', 'int4', 'int8', 'float4', 'float8'];
const PG_STRING_TYPES = ['character varying', 'varchar', 'text', 'char', 'uuid'];
const PG_INTEGER_TYPES = ['integer', 'bigint', 'smallint', 'serial', 'bigserial', 'int4', 'int8'];

// ============================================================================
// POSTGRESQL ADAPTER (COMPLETO)
// ============================================================================

class PostgreSQLAdapter extends BaseDatabaseAdapter {
  private pool: any = null;
  private pg: any = null;
  private targetSchema: string = 'public';

  get serviceName(): string {
    return 'PostgreSQL';
  }

  async connect(credentials: PostgreSQLCredentials): Promise<void> {
    this.pg = await import('pg');

    this.targetSchema = credentials.schema || 'public';

    // Si es Supabase direct connection, construir config
    let connectionConfig: any;

    if (credentials.supabaseUrl) {
      // Formato Supabase direct
      const url = new URL(credentials.supabaseUrl);
      connectionConfig = {
        host: `db.${url.hostname.replace('.supabase.co', '')}.supabase.co`,
        port: 5432,
        user: 'postgres',
        password: credentials.supabaseKey,
        database: 'postgres',
        ssl: { rejectUnauthorized: false },
      };
    } else {
      connectionConfig = {
        host: credentials.host,
        port: credentials.port || 5432,
        user: credentials.user,
        password: credentials.password,
        database: credentials.database,
        ssl: credentials.ssl !== false ? { rejectUnauthorized: false } : undefined,
        // Capa 2: subido de 5 a 10 — prepara el terreno para Capa 3 (paralelismo
        // de tablas N=5 dentro del mismo sync). 10 conexiones dejan headroom
        // para las queries auxiliares (count, recent rows) sin saturar el pool.
        max: 10,
        connectionTimeoutMillis: 15000,
        idleTimeoutMillis: 30000,
      };
    }

    this.pool = new this.pg.Pool(connectionConfig);
    this.credentials = credentials;

    // Test connection
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
    } finally {
      client.release();
    }

    workerLogger.info({
      host: connectionConfig.host,
      database: connectionConfig.database,
      schema: this.targetSchema,
    }, '✅ [PostgreSQL] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
  }

  async testConnection(): Promise<boolean> {
    if (!this.pool) return false;

    try {
      const result = await this.pool.query('SELECT 1');
      return result.rows.length > 0;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];

    // Obtener tablas del schema
    // Capa 1: subido de 50 a 500 — alineado con TABLES_SAFETY_LIMIT del PUT
    // /api/integrations/[service]/tables. Users con DBs grandes ahora ven
    // todas sus tablas sin que el adapter las recorte arbitrariamente.
    const tablesResult = await this.pool.query(`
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
      WHERE t.table_schema = $1
        AND t.table_type = 'BASE TABLE'
      ORDER BY estimated_rows DESC NULLS LAST
      LIMIT 500
    `, [this.targetSchema]);

    for (const tableRow of tablesResult.rows) {
      const tableName = tableRow.table_name;
      const tableSchema = tableRow.table_schema;

      // Skip system tables
      if (tableName.startsWith('pg_') || tableName.startsWith('_')) continue;

      try {
        // Obtener columnas
        const columnsResult = await this.pool.query(`
          SELECT 
            c.column_name,
            c.data_type,
            c.is_nullable,
            CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END as is_primary_key,
            c.column_default LIKE 'nextval%' as is_auto_increment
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
        `, [tableName, tableSchema]);

        const columns = columnsResult.rows.map((col: any) => ({
          name: col.column_name,
          type: col.data_type.toUpperCase(),
          nullable: col.is_nullable === 'YES',
          isPrimaryKey: col.is_primary_key === true,
          isAutoIncrement: col.is_auto_increment === true,
        }));

        // Detectar timestamps
        const timestampCols = columns.filter((c: any) =>
          PG_TIMESTAMP_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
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
          c.isPrimaryKey && PG_INTEGER_TYPES.some((t: string) => c.type.toLowerCase().includes(t))
        );

        tables.push({
          tableName,
          schema: tableSchema,
          columns,
          estimatedRows: Math.max(0, parseInt(tableRow.estimated_rows) || 0),
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: suggestedTimestamp?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [PostgreSQL] Skipping table ${tableName}`);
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
          // ─────────────────────────────────────────────────────────────
          // Capa 2 — full_scan with stable physical cursor (ctid)
          //
          // BUG fixed here: the previous version was `LIMIT $1` ignoring
          // lastValue entirely. The streaming fetcher iterated and refetched
          // the same first N rows over and over, then UPSERTed them N times.
          //
          // Postgres exposes `ctid` (physical tuple ID, format `(page,row)`)
          // which is monotonic within a single VACUUM cycle and unique per
          // row. We use it as an implicit cursor for tables that have NO
          // timestamp column AND NO sequence/PK column to use.
          //
          // Caveat: ctid changes after VACUUM FULL or pg_repack. For our
          // sync use case (each run is independent and lastValue lives only
          // within one run's StreamingFetcher iteration), this is safe.
          //
          // We select ctid::text into a special column so the worker can
          // pass it back as lastValue for the next batch — and we strip it
          // from the row data before returning so it doesn't pollute the
          // dataset.
          // ─────────────────────────────────────────────────────────────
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
        // Capa 2: ctid cursor for full_scan streaming
        lastValue = lastRow.__ctid_cursor;
      }
    }

    return {
      // safeRow strips the internal __ctid_cursor field before exposing the row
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
    const s = schema || this.targetSchema;
    try {
      const result = await this.pool.query(
        `SELECT COUNT(*) AS cnt FROM "${s}"."${tableName}"`
      );
      return parseInt(result.rows[0]?.cnt) || 0;
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [PostgreSQL] Count failed');
      return 0;
    }
  }

  /**
   * Obtiene agregaciones estadísticas de una tabla
   */
  async getTableAggregations(tableName: string, columns: any[], schema?: string): Promise<string> {
    const s = schema || this.targetSchema;
    const qt = `"${s}"."${tableName}"`;
    const lines: string[] = [];

    try {
      // Total rows
      const countResult = await this.pool.query(`SELECT COUNT(*) AS cnt FROM ${qt}`);
      lines.push(`**Total Rows:** ${(parseInt(countResult.rows[0]?.cnt) || 0).toLocaleString()}`);

      // Numeric columns - MIN, MAX, AVG, SUM
      const numericCols = columns.filter((c: any) =>
        PG_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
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
            lines.push(`**${col.name}:** min=${row.min_val}, max=${row.max_val}, avg=${row.avg_val}, sum=${row.sum_val}, distinct=${row.distinct_count}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [PostgreSQL] Numeric agg failed');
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
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [PostgreSQL] Date agg failed');
        }
      }

      // String columns - top values
      const stringCols = columns.filter((c: any) =>
        PG_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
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
          const topValues = (r.rows || []).map((row: any) => `${row.val} (${row.cnt})`).join(', ');
          if (topValues) {
            lines.push(`**${col.name} (top values):** ${topValues}`);
          }
        } catch (err: any) {
          workerLogger.debug({ col: col.name, error: err.message }, '⚠️ [PostgreSQL] String agg failed');
        }
      }

    } catch (err: any) {
      workerLogger.error({ table: tableName, error: err.message }, '❌ [PostgreSQL] Aggregations failed');
      return 'Aggregations unavailable';
    }

    return lines.join('\n') || 'No aggregations available';
  }

  /**
   * Obtiene filas de muestra de una tabla
   */
  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const s = schema || this.targetSchema;
    try {
      const result = await this.pool.query(
        `SELECT * FROM "${s}"."${tableName}" LIMIT $1`,
        [Math.min(limit, 100)]
      );
      return (result.rows || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [PostgreSQL] Sample rows failed');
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
        // Sin timestamp - usar ctid (orden físico aproximado)
        sql = `SELECT * FROM ${qt} ORDER BY ctid DESC LIMIT $1`;
        params = [limit];
      }

      const result = await this.pool.query(sql, params);
      return (result.rows || []).map((row: any) => this.safeRow(row));
    } catch (err: any) {
      workerLogger.warn({ table: tableName, error: err.message }, '⚠️ [PostgreSQL] Fetch recent failed');
      return [];
    }
  }

  /**
   * Capa 2 — sanitiza valores de una fila para serialización segura.
   *
   * Reglas:
   *   • null/undefined → null
   *   • Date           → ISO string (postgres devuelve Date para timestamp/date)
   *   • Buffer         → base64 COMPLETO (sin truncar). Las columnas BYTEA
   *                       grandes se pasan tal cual; el guard de tamaño está
   *                       en el writer (RAM-bound, no aquí).
   *   • bigint         → string (JSON.stringify no soporta bigint nativo)
   *   • object         → se pasa tal cual. Postgres ya devolvió JSON/JSONB
   *                       como objeto JS parseado; re-serializarlo en el
   *                       adapter sería redundante (el writer hace JSON.stringify
   *                       al meter en jsonb) y truncar pierde data silenciosamente.
   *   • __ctid_cursor  → strip. Es un campo interno del adapter para el cursor
   *                       streaming en full_scan, no debe acabar en el dataset.
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
    const safe: Record<string, any> = {};
    for (const [key, value] of Object.entries(row)) {
      // Strip the internal full_scan cursor column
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
        // JSON/JSONB — pass through; the writer will jsonb-encode it correctly
        safe[key] = value;
      } else {
        safe[key] = value;
      }
    }
    return safe;
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    const idKeys = ['id', 'uuid', `${tableName}_id`];

    for (const key of idKeys) {
      if (row[key] !== undefined) {
        return String(row[key]);
      }
    }

    return Object.values(row).slice(0, 3).join('-');
  }
}

// ============================================================================
// POSTGRESQL POLLING WORKER
// ============================================================================

export class PostgreSQLPollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.POSTGRESQL_POLLING;
  }

  get serviceType(): string {
    return 'postgresql';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new PostgreSQLAdapter();
  }
}

export function createPostgreSQLPollingWorker(): PostgreSQLPollingWorker {
  return new PostgreSQLPollingWorker();
}

export default createPostgreSQLPollingWorker;