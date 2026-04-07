// lib/workers/polling/supabase-polling-worker.ts
/**
 * Supabase Polling Worker
 * 
 * Worker dedicado para sincronizar datos desde Supabase.
 * Supabase es PostgreSQL bajo el capó, pero tiene su propia API y auth.
 * 
 * SOPORTA:
 * - Supabase Projects
 * - Conexión via Service Role Key
 * - Conexión via PostgreSQL directa
 * 
 * NOTA: Supabase tiene Realtime (websockets), pero este worker
 * usa polling para casos donde Realtime no está habilitado.
 */

import {
  BasePollingWorker,
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
} from './base-polling-worker';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { POLLING_QUEUE_NAMES } from '@/lib/queues/polling-definitions';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// SUPABASE CREDENTIALS TYPE
// ============================================================================

interface SupabaseCredentials extends ConnectionCredentials {
  host: string;           // Project URL: https://xxx.supabase.co
  serviceRole: string;    // Service Role Key
}

// ============================================================================
// SUPABASE ADAPTER
// ============================================================================

class SupabaseAdapter extends BaseDatabaseAdapter {
  private supabase: any = null;

  get serviceName(): string {
    return 'Supabase';
  }

  async connect(credentials: SupabaseCredentials): Promise<void> {
    const { createClient } = await import('@supabase/supabase-js');
    
    // host = project URL (https://xxx.supabase.co)
    // serviceRole = service_role key (bypasses RLS)
    this.supabase = createClient(credentials.host, credentials.serviceRole, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    
    workerLogger.info({ url: credentials.host }, '✅ [Supabase] Connected via REST API');
    this.credentials = credentials;
  }

  async disconnect(): Promise<void> {
    this.supabase = null;
  }

  async testConnection(): Promise<boolean> {
    try {
      if (!this.supabase) return false;
      const { error } = await this.supabase.from('_test_').select('*').limit(0);
      // 42P01 = relation doesn't exist, PGRST116 = 0 rows — both mean connection works
      return !error || error.code === '42P01' || error.code === 'PGRST116';
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];

    if (!this.supabase || !this.credentials) return tables;

    const creds = this.credentials as SupabaseCredentials;

    try {
      // PostgREST exposes OpenAPI spec at /rest/v1/ which lists all tables
      const res = await fetch(`${creds.host}/rest/v1/`, {
        headers: {
          'apikey': creds.serviceRole,
          'Authorization': `Bearer ${creds.serviceRole}`,
        },
      });

      if (!res.ok) {
        workerLogger.warn({ status: res.status }, '⚠️ [Supabase] Failed to get OpenAPI spec');
        return tables;
      }

      const spec = await res.json();
      const definitions = spec.definitions || {};
      const tableNames = Object.keys(definitions).filter(name => {
        const lower = name.toLowerCase();
        return !lower.startsWith('pg_') && !lower.startsWith('_');
      });

      workerLogger.info({ count: tableNames.length }, '📊 [Supabase] Tables discovered');

      // Capa 2: discovery limit elevado de 50 a 500 — alineado con
      // TABLES_SAFETY_LIMIT y los demás adapters.
      for (const tableName of tableNames.slice(0, 500)) {
        const definition = definitions[tableName];
        const properties = definition?.properties || {};
        const required = definition?.required || [];

        const columns = Object.entries(properties).map(([colName, colDef]: [string, any]) => ({
          name: colName,
          type: (colDef.format || colDef.type || 'TEXT').toUpperCase(),
          nullable: !required.includes(colName),
          isPrimaryKey: colName === 'id',
        }));

        // Get row count
        const { count } = await this.supabase
          .from(tableName)
          .select('*', { count: 'exact', head: true });

        const timestampCols = columns.filter(c =>
          ['TIMESTAMP', 'TIMESTAMPTZ', 'DATE'].some(t => c.type.includes(t))
        );
        const suggestedTimestamp = timestampCols.find(c =>
          ['updated_at', 'modified_at'].includes(c.name)
        ) || timestampCols.find(c => c.name === 'created_at');

        tables.push({
          tableName,
          schema: 'public',
          columns,
          estimatedRows: count || 0,
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: suggestedTimestamp?.name,
          hasSequenceColumn: columns.some(c => c.name === 'id'),
          suggestedSequenceColumn: 'id',
        });
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message }, '❌ [Supabase] Discovery failed');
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
    if (!this.supabase) return { rows: [], lastValue: null, hasMore: false };

    const limit = config.limit || 1000;
    let query = this.supabase.from(config.tableName).select('*');

    // Capa 2: full_scan now uses an explicit cursor instead of returning the
    // same first N rows on every iteration.
    //
    // BUG fixed here: previously the default branch had no ORDER BY and no
    // cursor logic, so the streaming fetcher refetched the same rows N times
    // and the UPSERT path silently overwrote them with themselves.
    //
    // For Supabase tables we always have an `id` column (PostgREST convention).
    // We use it as the implicit cursor when neither timestamp nor sequence
    // are explicitly requested.
    if (config.strategy === 'timestamp' && config.timestampColumn) {
      if (config.lastValue) query = query.gt(config.timestampColumn, config.lastValue);
      query = query.order(config.timestampColumn, { ascending: true });
    } else if (config.strategy === 'sequence' && config.sequenceColumn) {
      if (config.lastValue) query = query.gt(config.sequenceColumn, config.lastValue);
      query = query.order(config.sequenceColumn, { ascending: true });
    } else {
      // full_scan with implicit `id` cursor
      if (config.lastValue) query = query.gt('id', config.lastValue);
      query = query.order('id', { ascending: true });
    }

    query = query.limit(limit);
    const { data: rows, error } = await query;

    if (error) {
      throw new Error(`Supabase query error: ${error.message}`);
    }

    let lastValue: string | number | null = config.lastValue || null;
    if (rows && rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      if (config.strategy === 'timestamp' && config.timestampColumn) {
        lastValue = lastRow[config.timestampColumn];
      } else if (config.strategy === 'sequence' && config.sequenceColumn) {
        lastValue = lastRow[config.sequenceColumn];
      } else if (lastRow.id !== undefined) {
        // Capa 2: full_scan cursor
        lastValue = lastRow.id;
      }
    }

    return {
      rows: rows || [],
      lastValue,
      hasMore: (rows?.length || 0) >= limit,
    };
  }

  getRowId(row: Record<string, any>, tableName: string): string {
    // Supabase usa UUID por defecto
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
// SUPABASE POLLING WORKER
// ============================================================================

export class SupabasePollingWorker extends BasePollingWorker {
  get queueName(): string {
    return POLLING_QUEUE_NAMES.SUPABASE_POLLING;
  }

  get serviceType(): string {
    return 'supabase';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new SupabaseAdapter();
  }
}

export function createSupabasePollingWorker(): SupabasePollingWorker {
  return new SupabasePollingWorker();
}

export default createSupabasePollingWorker;