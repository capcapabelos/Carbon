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
  supabaseUrl: string;
  supabaseKey: string;  // Service Role Key
  // Opcional: conexión directa a PostgreSQL
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
}

// ============================================================================
// SUPABASE ADAPTER
// ============================================================================

class SupabaseAdapter extends BaseDatabaseAdapter {
  private supabase: any = null;
  private pool: any = null;  // Para conexión directa PostgreSQL
  private useDirectConnection: boolean = false;

  get serviceName(): string {
    return 'Supabase';
  }

  async connect(credentials: SupabaseCredentials): Promise<void> {
    // Determinar método de conexión
    if (credentials.host && credentials.password) {
      // Conexión directa a PostgreSQL
      this.useDirectConnection = true;
      const { Pool } = await import('pg');
      
      this.pool = new Pool({
        host: credentials.host,
        port: credentials.port || 5432,
        user: credentials.user || 'postgres',
        password: credentials.password,
        database: credentials.database || 'postgres',
        ssl: { rejectUnauthorized: false },
      });
      
      workerLogger.info({ host: credentials.host }, '✅ [Supabase] Connected via PostgreSQL');
    } else {
      // Usar Supabase JS Client
      const { createClient } = await import('@supabase/supabase-js');
      
      this.supabase = createClient(credentials.supabaseUrl, credentials.supabaseKey, {
        auth: { persistSession: false },
      });
      
      workerLogger.info({ url: credentials.supabaseUrl }, '✅ [Supabase] Connected via API');
    }

    this.credentials = credentials;
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    this.supabase = null;
  }

  async testConnection(): Promise<boolean> {
    try {
      if (this.useDirectConnection && this.pool) {
        const result = await this.pool.query('SELECT 1');
        return result.rows.length > 0;
      } else if (this.supabase) {
        // Test via Supabase API - listar tablas
        const { error } = await this.supabase.from('_').select('*').limit(1);
        // El error 42P01 significa que la tabla no existe, pero la conexión funciona
        return !error || error.code === '42P01' || error.code === 'PGRST116';
      }
      return false;
    } catch {
      return false;
    }
  }

  async discoverTables(): Promise<TableSchema[]> {
    const tables: TableSchema[] = [];

    if (this.useDirectConnection && this.pool) {
      // Consulta directa a PostgreSQL
      const tablesResult = await this.pool.query(`
        SELECT 
          t.table_name,
          (SELECT reltuples::bigint FROM pg_class WHERE relname = t.table_name) as estimated_rows
        FROM information_schema.tables t
        WHERE t.table_schema = 'public'
          AND t.table_type = 'BASE TABLE'
          AND t.table_name NOT LIKE '\\_%'
        ORDER BY estimated_rows DESC NULLS LAST
      `);

      for (const tableRow of tablesResult.rows) {
        const tableName = tableRow.table_name;

        const columnsResult = await this.pool.query(`
          SELECT 
            c.column_name,
            c.data_type,
            c.is_nullable,
            CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END as is_primary_key
          FROM information_schema.columns c
          LEFT JOIN (
            SELECT ku.column_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage ku ON tc.constraint_name = ku.constraint_name
            WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_name = $1
          ) pk ON pk.column_name = c.column_name
          WHERE c.table_name = $1 AND c.table_schema = 'public'
          ORDER BY c.ordinal_position
        `, [tableName]);

        const columns = columnsResult.rows.map((col: any) => ({
          name: col.column_name,
          type: col.data_type.toUpperCase(),
          nullable: col.is_nullable === 'YES',
          isPrimaryKey: col.is_primary_key,
        }));

        const timestampCols = columns.filter((c: any) =>
          ['TIMESTAMP', 'TIMESTAMPTZ', 'TIMESTAMP WITH TIME ZONE'].some(t => c.type.includes(t))
        );
        const suggestedTimestamp = timestampCols.find((c: any) =>
          ['updated_at', 'modified_at', 'changed_at'].includes(c.name.toLowerCase())
        ) || timestampCols.find((c: any) =>
          ['created_at'].includes(c.name.toLowerCase())
        );

        const sequenceCols = columns.filter((c: any) =>
          c.isPrimaryKey && ['INTEGER', 'BIGINT', 'SERIAL', 'BIGSERIAL'].some(t => c.type.includes(t))
        );

        tables.push({
          tableName,
          schema: 'public',
          columns,
          estimatedRows: parseInt(tableRow.estimated_rows) || 0,
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: suggestedTimestamp?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      }
    } else if (this.supabase) {
      // Usar Supabase API para obtener tablas (limitado)
      // Supabase no expone el schema directamente, pero podemos intentar
      workerLogger.warn({}, '[Supabase] API mode has limited schema discovery. Consider using direct PostgreSQL connection.');
      
      // Intentar obtener tablas conocidas comunes de Supabase
      const commonTables = ['profiles', 'users', 'posts', 'comments', 'orders', 'products'];
      
      for (const tableName of commonTables) {
        try {
          const { data, error } = await this.supabase
            .from(tableName)
            .select('*')
            .limit(1);
          
          if (!error && data) {
            const columns = data.length > 0 
              ? Object.keys(data[0]).map(name => ({
                  name,
                  type: typeof data[0][name] === 'number' ? 'NUMBER' : 'TEXT',
                  nullable: true,
                  isPrimaryKey: name === 'id',
                }))
              : [];

            tables.push({
              tableName,
              schema: 'public',
              columns,
              estimatedRows: 0,
              hasTimestampColumn: columns.some(c => c.name.includes('_at')),
              suggestedTimestampColumn: columns.find(c => c.name === 'updated_at')?.name || columns.find(c => c.name === 'created_at')?.name,
              hasSequenceColumn: columns.some(c => c.name === 'id'),
              suggestedSequenceColumn: 'id',
            });
          }
        } catch {
          // Tabla no existe, continuar
        }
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

    if (this.useDirectConnection && this.pool) {
      // Consulta directa a PostgreSQL
      let query: string;
      let params: any[] = [];

      switch (config.strategy) {
        case 'timestamp':
          if (!config.timestampColumn) throw new Error('timestampColumn required');
          if (config.lastValue) {
            query = `SELECT * FROM "${config.tableName}" WHERE "${config.timestampColumn}" > $1 ORDER BY "${config.timestampColumn}" ASC LIMIT $2`;
            params = [config.lastValue, limit];
          } else {
            query = `SELECT * FROM "${config.tableName}" ORDER BY "${config.timestampColumn}" ASC LIMIT $1`;
            params = [limit];
          }
          break;

        case 'sequence':
          if (!config.sequenceColumn) throw new Error('sequenceColumn required');
          if (config.lastValue) {
            query = `SELECT * FROM "${config.tableName}" WHERE "${config.sequenceColumn}" > $1 ORDER BY "${config.sequenceColumn}" ASC LIMIT $2`;
            params = [config.lastValue, limit];
          } else {
            query = `SELECT * FROM "${config.tableName}" ORDER BY "${config.sequenceColumn}" ASC LIMIT $1`;
            params = [limit];
          }
          break;

        default:
          query = `SELECT * FROM "${config.tableName}" LIMIT $1`;
          params = [limit];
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
        }
      }

      return { rows, lastValue, hasMore: rows.length >= limit };

    } else if (this.supabase) {
      // Usar Supabase API
      let query = this.supabase.from(config.tableName).select('*');

      if (config.strategy === 'timestamp' && config.timestampColumn && config.lastValue) {
        query = query.gt(config.timestampColumn, config.lastValue);
        query = query.order(config.timestampColumn, { ascending: true });
      } else if (config.strategy === 'sequence' && config.sequenceColumn && config.lastValue) {
        query = query.gt(config.sequenceColumn, config.lastValue);
        query = query.order(config.sequenceColumn, { ascending: true });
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
        }
      }

      return {
        rows: rows || [],
        lastValue,
        hasMore: (rows?.length || 0) >= limit,
      };
    }

    return { rows: [], lastValue: null, hasMore: false };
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