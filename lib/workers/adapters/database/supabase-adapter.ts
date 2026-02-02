/**
 * Supabase Database Adapter
 * * Uses Supabase REST API via @supabase/supabase-js
 * Credentials: { host, serviceRole } — same as n8n
 * * For table discovery and aggregations, we use supabase.rpc()
 * to call PostgreSQL functions, or query information_schema
 * through the PostgREST interface.
 * * NOTE: service_role key bypasses RLS — we see ALL data.
 */

import {
  DatabaseAdapter, DatabaseInfo, TableInfo, ColumnInfo,
  FetchRecentConfig, safeRow, findTimestampColumn, findSequenceColumn,
} from '../types';
import { workerLogger } from '@/lib/logger';

// Tables to exclude from Supabase
const EXCLUDED_SCHEMAS = [
  'pg_catalog', 'information_schema', 'pg_toast',
  'extensions', 'graphql', 'graphql_public',
  'realtime', 'supabase_functions', 'supabase_migrations',
  'storage', 'vault', 'pgsodium', 'pgsodium_masks',
  'auth', '_analytics', 'pgbouncer', 'cron', 'net',
];

const EXCLUDED_TABLE_PREFIXES = [
  'pg_', '_prisma', '_drizzle', 'schema_migrations',
  'knex_', 'typeorm_', 'sequelize_',
];

const NUMERIC_PG_TYPES = ['integer', 'bigint', 'smallint', 'numeric', 'decimal', 'real', 'double precision', 'float', 'int4', 'int8', 'float4', 'float8'];
const TIMESTAMP_PG_TYPES = ['timestamp', 'timestamptz', 'timestamp without time zone', 'timestamp with time zone', 'date'];
const STRING_PG_TYPES = ['character varying', 'varchar', 'text', 'char', 'uuid'];

export class SupabaseAdapter implements DatabaseAdapter {
  private client: any = null;
  private host: string = '';
  private serviceRole: string = '';

  get serviceName(): string { return 'Supabase'; }

  async connect(credentials: Record<string, any>): Promise<void> {
    this.host = credentials.host;
    this.serviceRole = credentials.serviceRole;

    const { createClient } = await import('@supabase/supabase-js');
    this.client = createClient(this.host, this.serviceRole, {
      auth: { persistSession: false, autoRefreshToken: false },
      db: { schema: 'public' },
    });

    // Test connection
    const { error } = await this.client.from('_test_connection_dummy_').select('*').limit(0);
    // Error 42P01 (relation does not exist) is FINE — it means the connection works
    // but that table doesn't exist. Any auth error would be different.
    if (error && !error.code?.startsWith('42') && error.code !== 'PGRST116') {
      if (error.message?.includes('Invalid API key') || error.code === '401') {
        throw new Error('Service Role Secret inválido');
      }
      // PGRST116 = "The result contains 0 rows" which is fine
      // 42P01 = relation does not exist, which is fine
    }

    workerLogger.info({ host: this.host }, '✅ [Supabase] Connected via REST API');
  }

  async disconnect(): Promise<void> {
    this.client = null;
    workerLogger.info('🔌 [Supabase] Disconnected');
  }

  async getDatabaseInfo(): Promise<DatabaseInfo> {
    // Use rpc to get PostgreSQL version
    const { data, error } = await this.client.rpc('version');
    
    // Extract project ref from host URL
    const projectRef = this.host.replace(/^https?:\/\//, '').split('.')[0];

    return {
      version: data || 'PostgreSQL (Supabase)',
      serviceName: projectRef,
      instanceName: 'Supabase',
    };
  }

  async discoverTables(schema?: string): Promise<TableInfo[]> {
    const targetSchema = schema || 'public';

    workerLogger.info({ schema: targetSchema }, '🔍 [Supabase] Discovering tables...');

    // Query information_schema through PostgREST
    // Supabase exposes information_schema if queried via service_role
    // We use a raw SQL query via rpc if available, or fall back to listing tables

    const tables: TableInfo[] = [];

    // Method: Call the REST API to get table list
    // PostgREST exposes / which returns OpenAPI spec with all tables
    try {
      const res = await fetch(`${this.host}/rest/v1/`, {
        headers: {
          'apikey': this.serviceRole,
          'Authorization': `Bearer ${this.serviceRole}`,
        },
      });

      if (!res.ok) throw new Error(`REST API error: ${res.status}`);

      const spec = await res.json();
      const definitions = spec.definitions || {};
      const tableNames = Object.keys(definitions).filter(name => {
        const lower = name.toLowerCase();
        return !EXCLUDED_TABLE_PREFIXES.some(prefix => lower.startsWith(prefix));
      });

      workerLogger.info({ tables: tableNames.length }, '📊 [Supabase] Tables discovered from OpenAPI spec');

      for (const tableName of tableNames.slice(0, 50)) {
        const definition = definitions[tableName];
        const properties = definition?.properties || {};
        const required = definition?.required || [];

        const columns: ColumnInfo[] = Object.entries(properties).map(([colName, colDef]: [string, any]) => ({
          name: colName,
          type: colDef.format || colDef.type || 'unknown',
          nullable: !required.includes(colName),
          isPrimaryKey: false, // OpenAPI spec doesn't expose PKs directly
        }));

        // Try to get row count
        const { count } = await this.client
          .from(tableName)
          .select('*', { count: 'exact', head: true });

        // CORRECCIÓN: Se pasan los arrays de tipos y se extrae el .name para TableInfo
        const timestampCol = findTimestampColumn(columns, TIMESTAMP_PG_TYPES);
        const seqCol = findSequenceColumn(columns, NUMERIC_PG_TYPES);

        tables.push({
          tableName,
          schema: targetSchema,
          columns,
          estimatedRows: count || 0,
          hasTimestampColumn: !!timestampCol,
          suggestedTimestampColumn: timestampCol?.name,
          hasSequenceColumn: !!seqCol,
          suggestedSequenceColumn: seqCol?.name,
        });
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Supabase] Discovery failed, trying fallback');
      // Fallback: empty tables — worker will handle gracefully
    }

    workerLogger.info({
      totalTables: tables.length,
      withTimestamp: tables.filter(t => t.hasTimestampColumn).length,
    }, '✅ [Supabase] Discovery complete');

    return tables;
  }

  async getRowCount(tableName: string, _schema?: string): Promise<number> {
    const { count, error } = await this.client
      .from(tableName)
      .select('*', { count: 'exact', head: true });

    if (error) {
      workerLogger.warn({ table: tableName, error: error.message }, '⚠️ [Supabase] Count failed');
      return 0;
    }
    return count || 0;
  }

  async fetchRecentRows(config: FetchRecentConfig): Promise<Record<string, any>[]> {
    const { tableName, limit, timestampColumn, freshnessDate } = config;

    let query = this.client.from(tableName).select('*').limit(limit);

    if (timestampColumn && freshnessDate) {
      query = query.gte(timestampColumn, freshnessDate).order(timestampColumn, { ascending: false });
    } else if (timestampColumn) {
      query = query.order(timestampColumn, { ascending: false });
    }

    const { data, error } = await query;

    if (error) {
      workerLogger.warn({ table: tableName, error: error.message }, '⚠️ [Supabase] Fetch failed');
      return [];
    }

    return (data || []).map(safeRow);
  }

  async getTableAggregations(tableName: string, columns: ColumnInfo[], _schema?: string): Promise<string> {
    const lines: string[] = [];

    const numericCols = columns.filter(c => 
      NUMERIC_PG_TYPES.some(t => c.type.toLowerCase().includes(t))
    );
    const stringCols = columns.filter(c =>
      STRING_PG_TYPES.some(t => c.type.toLowerCase().includes(t))
    );
    const timestampCols = columns.filter(c =>
      TIMESTAMP_PG_TYPES.some(t => c.type.toLowerCase().includes(t))
    );

    // Numeric aggregations — use individual queries since REST API doesn't support raw SQL
    for (const col of numericCols.slice(0, 8)) {
      try {
        // Get min
        const { data: minData } = await this.client
          .from(tableName).select(col.name).order(col.name, { ascending: true }).limit(1).single();
        // Get max
        const { data: maxData } = await this.client
          .from(tableName).select(col.name).order(col.name, { ascending: false }).limit(1).single();

        if (minData && maxData) {
          lines.push(`${col.name.toUpperCase()}: min=${minData[col.name]}, max=${maxData[col.name]}`);
        }
      } catch {
        // Skip failed columns
      }
    }

    // String columns — top values via sampling
    for (const col of stringCols.slice(0, 5)) {
      try {
        // Get sample of values and count manually
        const { data } = await this.client
          .from(tableName).select(col.name).limit(500);

        if (data && data.length > 0) {
          const counts: Record<string, number> = {};
          for (const row of data) {
            const val = String(row[col.name] || '').substring(0, 50);
            if (val) counts[val] = (counts[val] || 0) + 1;
          }
          const top = Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([v, c]) => `${v} (${c})`)
            .join(', ');

          if (top) lines.push(`${col.name.toUpperCase()} top values: ${top}`);
        }
      } catch {
        // Skip
      }
    }

    // Date ranges
    for (const col of timestampCols.slice(0, 3)) {
      try {
        const { data: oldest } = await this.client
          .from(tableName).select(col.name).order(col.name, { ascending: true }).limit(1).single();
        const { data: newest } = await this.client
          .from(tableName).select(col.name).order(col.name, { ascending: false }).limit(1).single();

        if (oldest && newest) {
          lines.push(`${col.name.toUpperCase()}: from ${oldest[col.name]} to ${newest[col.name]}`);
        }
      } catch {
        // Skip
      }
    }

    return lines.join('\n') || 'No aggregations available';
  }

  async getSampleRows(tableName: string, _schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const { data, error } = await this.client
      .from(tableName)
      .select('*')
      .limit(limit);

    if (error) {
      workerLogger.warn({ table: tableName, error: error.message }, '⚠️ [Supabase] Sample rows failed');
      return [];
    }

    return (data || []).map(safeRow);
  }
}