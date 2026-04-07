// lib/workers/adapters/databse/postgresql-adapter.ts
/**
 * PostgreSQL Database Adapter
 * 
 * Used for both 'postgresql' and 'supabase' service types.
 * Supabase IS PostgreSQL — every Supabase project exposes a
 * direct PostgreSQL connection that gives full access to
 * information_schema, aggregation queries, etc.
 * 
 * CREDENTIALS FORMAT:
 * {
 *   host: 'db.xxxx.supabase.co' or 'your-server.com',
 *   port: 5432 (or 6543 for Supabase pooler),
 *   user: 'postgres',
 *   password: 'your-password',
 *   database: 'postgres',
 *   ssl: true,
 *   schema: 'public' (optional, defaults to 'public')
 * }
 */

import {
  DatabaseAdapter, DatabaseInfo, TableInfo, ColumnInfo,
  FetchRecentConfig, safeRow, findTimestampColumn, findSequenceColumn,
} from '../types';
import { workerLogger } from '@/lib/logger';

// System schemas to exclude
const SYSTEM_SCHEMAS = [
  'pg_catalog', 'information_schema', 'pg_toast', 'pg_temp_1',
  'pg_toast_temp_1', 'extensions', 'graphql', 'graphql_public',
  'realtime', 'supabase_functions', 'supabase_migrations',
  'storage', 'vault', 'pgsodium', 'pgsodium_masks',
  'auth', '_analytics', 'pgbouncer', 'cron', 'net',
];

// System tables to exclude within public schema
const SYSTEM_TABLE_PREFIXES = [
  'pg_', '_prisma', '_drizzle', 'schema_migrations',
  'knex_', 'typeorm_', 'sequelize_',
];

const PG_TIMESTAMP_TYPES = ['timestamp', 'timestamptz', 'date'];
const PG_INTEGER_TYPES = ['integer', 'bigint', 'smallint', 'serial', 'bigserial'];
const PG_NUMERIC_TYPES = ['integer', 'bigint', 'smallint', 'numeric', 'decimal', 'real', 'double precision', 'float'];
const PG_STRING_TYPES = ['character varying', 'varchar', 'text', 'char'];

export class PostgreSQLAdapter implements DatabaseAdapter {
  private pool: any = null;
  private targetSchema: string = 'public';

  get serviceName(): string { return 'PostgreSQL'; }

  async connect(credentials: Record<string, any>): Promise<void> {
    const { Pool } = await import('pg');

    this.targetSchema = credentials.schema || 'public';

    this.pool = new Pool({
      host: credentials.host,
      port: parseInt(credentials.port) || 5432,
      user: credentials.user || 'postgres',
      password: credentials.password,
      database: credentials.database || 'postgres',
      ssl: credentials.ssl !== false ? { rejectUnauthorized: false } : undefined,
      max: 5,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 30000,
    });

    // Test connection
    const client = await this.pool.connect();
    try { await client.query('SELECT 1'); }
    finally { client.release(); }

    workerLogger.info({ host: credentials.host, schema: this.targetSchema }, '✅ [PostgreSQL] Connected');
  }

  async disconnect(): Promise<void> {
    if (this.pool) { await this.pool.end(); this.pool = null; }
  }

  async getDatabaseInfo(): Promise<DatabaseInfo> {
    const versionResult = await this.pool.query('SELECT version()');
    const dbResult = await this.pool.query('SELECT current_database(), current_schema()');
    return {
      version: versionResult.rows[0]?.version?.split(',')[0] || 'PostgreSQL',
      serviceName: dbResult.rows[0]?.current_database || 'unknown',
      instanceName: dbResult.rows[0]?.current_schema || 'public',
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const targetSchema = schema || this.targetSchema;
    const tables: TableInfo[] = [];

    // Capa 1: discovery limit elevado de 50 a 500 — aligned with the polling
    // worker variant. Users with large databases ahora ven todas sus tablas.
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
    `, [targetSchema]);

    for (const row of tablesResult.rows) {
      const tableName = row.table_name;
      const tableSchema = row.table_schema;

      // Skip system tables
      if (SYSTEM_TABLE_PREFIXES.some(p => tableName.toLowerCase().startsWith(p))) continue;
      if (tableName.startsWith('_')) continue;

      try {
        const columnsResult = await this.pool.query(`
          SELECT 
            c.column_name, c.data_type, c.is_nullable,
            CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END AS is_pk
          FROM information_schema.columns c
          LEFT JOIN (
            SELECT ku.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage ku 
              ON tc.constraint_name = ku.constraint_name AND tc.table_schema = ku.table_schema
            WHERE tc.constraint_type = 'PRIMARY KEY'
              AND tc.table_name = $1 AND tc.table_schema = $2
          ) pk ON pk.column_name = c.column_name
          WHERE c.table_name = $1 AND c.table_schema = $2
          ORDER BY c.ordinal_position
        `, [tableName, tableSchema]);

        const columns: ColumnInfo[] = columnsResult.rows.map((col: any) => ({
          name: col.column_name,
          type: col.data_type,
          nullable: col.is_nullable === 'YES',
          isPrimaryKey: col.is_pk === true,
        }));

        const tsCol = findTimestampColumn(columns, PG_TIMESTAMP_TYPES);
        const seqCol = findSequenceColumn(columns, PG_INTEGER_TYPES);

        tables.push({
          tableName, schema: tableSchema, columns,
          estimatedRows: Math.max(0, parseInt(row.estimated_rows) || 0),
          hasTimestampColumn: !!tsCol,
          suggestedTimestampColumn: tsCol?.name,
          hasSequenceColumn: !!seqCol,
          suggestedSequenceColumn: seqCol?.name,
        });
      } catch (err: any) {
        workerLogger.warn({ tableName, error: err.message }, `⚠️ [PostgreSQL] Skipping table ${tableName}`);
      }
    }

    return tables;
  }

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const s = schema || this.targetSchema;
    try {
      const result = await this.pool.query(`SELECT COUNT(*) AS cnt FROM "${s}"."${tableName}"`);
      return parseInt(result.rows[0]?.cnt) || 0;
    } catch { return 0; }
  }

  async fetchRecentRows(config: FetchRecentConfig): Promise<Record<string, any>[]> {
    const s = config.schema || this.targetSchema;
    const qt = `"${s}"."${config.tableName}"`;
    let sql: string;
    let params: any[] = [];

    if (config.timestampColumn) {
      if (config.freshnessDate) {
        sql = `SELECT * FROM ${qt} WHERE "${config.timestampColumn}" >= $1 ORDER BY "${config.timestampColumn}" DESC LIMIT $2`;
        params = [config.freshnessDate, config.limit];
      } else {
        sql = `SELECT * FROM ${qt} ORDER BY "${config.timestampColumn}" DESC LIMIT $1`;
        params = [config.limit];
      }
    } else {
      // No timestamp → use ctid (physical order, approximate insertion order)
      sql = `SELECT * FROM ${qt} ORDER BY ctid DESC LIMIT $1`;
      params = [config.limit];
    }

    const result = await this.pool.query(sql, params);
    return (result.rows || []).map((row: any) => safeRow(row));
  }

  async getTableAggregations(tableName: string, columns: ColumnInfo[], schema?: string): Promise<string> {
    const s = schema || this.targetSchema;
    const qt = `"${s}"."${tableName}"`;
    const lines: string[] = [];

    // Row count
    const countResult = await this.pool.query(`SELECT COUNT(*) AS cnt FROM ${qt}`);
    lines.push(`**Total Rows:** ${(parseInt(countResult.rows[0]?.cnt) || 0).toLocaleString()}`);

    // Numeric columns
    const numericCols = columns.filter(c =>
      PG_NUMERIC_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
    );
    for (const col of numericCols.slice(0, 10)) {
      try {
        const r = await this.pool.query(
          `SELECT MIN("${col.name}") AS min_val, MAX("${col.name}") AS max_val,
                  ROUND(AVG("${col.name}")::numeric, 2) AS avg_val, SUM("${col.name}") AS sum_val,
                  COUNT(DISTINCT "${col.name}") AS distinct_count
           FROM ${qt}`
        );
        const s = r.rows[0];
        if (s) lines.push(`**${col.name}:** min=${s.min_val}, max=${s.max_val}, avg=${s.avg_val}, sum=${s.sum_val}, distinct=${s.distinct_count}`);
      } catch {}
    }

    // Date columns → range
    const dateCols = columns.filter(c => PG_TIMESTAMP_TYPES.some(t => c.type.toLowerCase().includes(t)));
    for (const col of dateCols.slice(0, 5)) {
      try {
        const r = await this.pool.query(
          `SELECT MIN("${col.name}")::date AS min_date, MAX("${col.name}")::date AS max_date FROM ${qt}`
        );
        const d = r.rows[0];
        if (d?.min_date) lines.push(`**${col.name}:** from ${d.min_date} to ${d.max_date}`);
      } catch {}
    }

    // String columns → top values
    const stringCols = columns.filter(c =>
      PG_STRING_TYPES.some(t => c.type.toLowerCase().includes(t)) && !c.isPrimaryKey
    );
    for (const col of stringCols.slice(0, 5)) {
      try {
        const r = await this.pool.query(
          `SELECT "${col.name}" AS val, COUNT(*) AS cnt
           FROM ${qt} WHERE "${col.name}" IS NOT NULL
           GROUP BY "${col.name}" ORDER BY COUNT(*) DESC LIMIT 5`
        );
        const topValues = (r.rows || []).map((row: any) => `${row.val} (${row.cnt})`).join(', ');
        if (topValues) lines.push(`**${col.name} (top values):** ${topValues}`);
      } catch {}
    }

    return lines.join('\n');
  }

  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const s = schema || this.targetSchema;
    const result = await this.pool.query(`SELECT * FROM "${s}"."${tableName}" LIMIT $1`, [limit]);
    return (result.rows || []).map((row: any) => safeRow(row));
  }
}