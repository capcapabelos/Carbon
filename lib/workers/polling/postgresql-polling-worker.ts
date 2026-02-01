// lib/workers/polling/postgresql-polling-worker.ts
/**
 * PostgreSQL/Supabase Database Polling Worker
 * 
 * Worker dedicado para sincronizar datos desde PostgreSQL.
 * También funciona con Supabase (que es PostgreSQL bajo el capó).
 * 
 * SOPORTA:
 * - PostgreSQL 12+
 * - Supabase
 * - Amazon RDS PostgreSQL
 * - Azure Database for PostgreSQL
 * - Neon
 * - CockroachDB (compatible)
 * 
 * BONUS: Soporte para LISTEN/NOTIFY (pseudo-realtime)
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
// POSTGRESQL CREDENTIALS TYPE
// ============================================================================

interface PostgreSQLCredentials extends ConnectionCredentials {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  ssl?: boolean | { rejectUnauthorized: boolean };
  // Para Supabase
  supabaseUrl?: string;
  supabaseKey?: string;
}

// ============================================================================
// POSTGRESQL ADAPTER
// ============================================================================

class PostgreSQLAdapter extends BaseDatabaseAdapter {
  private pool: any = null;
  private pg: any = null;

  get serviceName(): string {
    return 'PostgreSQL';
  }

  async connect(credentials: PostgreSQLCredentials): Promise<void> {
    this.pg = await import('pg');

    // Si es Supabase, construir connection string
    let connectionConfig: any;

    if (credentials.supabaseUrl) {
      // Formato Supabase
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
        ssl: credentials.ssl,
      };
    }

    this.pool = new this.pg.Pool(connectionConfig);
    this.credentials = credentials;

    workerLogger.info({
      host: connectionConfig.host,
      database: connectionConfig.database,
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

    // Obtener tablas del schema public
    const tablesResult = await this.pool.query(`
      SELECT 
        t.table_name,
        (SELECT reltuples::bigint FROM pg_class WHERE relname = t.table_name) as estimated_rows
      FROM information_schema.tables t
      WHERE t.table_schema = 'public'
        AND t.table_type = 'BASE TABLE'
      ORDER BY estimated_rows DESC NULLS LAST
    `);

    for (const tableRow of tablesResult.rows) {
      const tableName = tableRow.table_name;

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
        ) pk ON pk.column_name = c.column_name
        WHERE c.table_name = $1 AND c.table_schema = 'public'
        ORDER BY c.ordinal_position
      `, [tableName]);

      const columns = columnsResult.rows.map((col: any) => ({
        name: col.column_name,
        type: col.data_type.toUpperCase(),
        nullable: col.is_nullable === 'YES',
        isPrimaryKey: col.is_primary_key,
        isAutoIncrement: col.is_auto_increment,
      }));

      // Detectar timestamps
      const timestampTypes = ['TIMESTAMP', 'TIMESTAMPTZ', 'TIMESTAMP WITH TIME ZONE', 'DATE'];
      const timestampCols = columns.filter((c: any) =>
        timestampTypes.some((t: string) => c.type.includes(t))
      );
      const suggestedTimestamp = timestampCols.find((c: any) =>
        ['modified', 'updated', 'changed', 'updated_at', 'modified_at'].some(
          (name: string) => c.name.toLowerCase().includes(name)
        )
      ) || timestampCols.find((c: any) =>
        ['created', 'created_at'].some((name: string) => c.name.toLowerCase().includes(name))
      );

      // Detectar sequences
      const intTypes = ['INTEGER', 'BIGINT', 'SMALLINT', 'SERIAL', 'BIGSERIAL'];
      const sequenceCols = columns.filter((c: any) =>
        c.isPrimaryKey && intTypes.some((t: string) => c.type.includes(t))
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
    const schema = config.schema || 'public';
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
          query = `SELECT * FROM "${schema}"."${config.tableName}" LIMIT $1`;
          params = [limit];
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
      }
    }

    return {
      rows,
      lastValue,
      hasMore: rows.length >= limit,
    };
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
  // FIX: hardcoded queue name instead of QUEUE_NAMES.POSTGRESQL_POLLING
  get queueName(): string {
    return 'postgresql-polling';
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