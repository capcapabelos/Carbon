// lib/workers/polling/adapters/types.ts
/**
 * Shared Database Adapter Interface
 * 
 * Cada base de datos implementa esta interfaz.
 * El smart-polling-worker usa cualquier adapter de forma genérica.
 * 
 * 7 métodos = soporte completo para smart ingestion:
 * connect, disconnect, getDatabaseInfo, discoverTables,
 * getRowCount, fetchRecentRows, getTableAggregations, getSampleRows
 */

// ============================================================================
// TYPES
// ============================================================================

export interface TableInfo {
  tableName: string;
  schema: string;
  columns: ColumnInfo[];
  estimatedRows: number;
  hasTimestampColumn: boolean;
  suggestedTimestampColumn?: string;
  hasSequenceColumn: boolean;
  suggestedSequenceColumn?: string;
}

export interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  isPrimaryKey: boolean;
}

export interface DatabaseInfo {
  version: string;
  serviceName: string;
  instanceName: string;
}

export interface FetchRecentConfig {
  tableName: string;
  schema?: string;
  limit: number;
  timestampColumn?: string;
  freshnessDate?: string; // 'YYYY-MM-DD'
}

// ============================================================================
// ADAPTER INTERFACE
// ============================================================================

export interface DatabaseAdapter {
  /** Human-readable name: 'Oracle', 'PostgreSQL', 'MySQL', etc. */
  readonly serviceName: string;

  /** Connect to the database */
  connect(credentials: Record<string, any>): Promise<void>;

  /** Disconnect cleanly */
  disconnect(): Promise<void>;

  /** Get database version and instance info */
  getDatabaseInfo(): Promise<DatabaseInfo>;

  /** Discover user tables (excludes system tables) */
  discoverTables(schema?: string): Promise<TableInfo[]>;

  /** Get exact row count for a table */
  getRowCount(tableName: string, schema?: string): Promise<number>;

  /** Fetch N most recent rows (by timestamp or insertion order) */
  fetchRecentRows(config: FetchRecentConfig): Promise<Record<string, any>[]>;

  /** Generate aggregation stats (min/max/avg/sum, top values, date ranges) */
  getTableAggregations(tableName: string, columns: ColumnInfo[], schema?: string): Promise<string>;

  /** Get N sample rows from a table */
  getSampleRows(tableName: string, schema?: string, limit?: number): Promise<Record<string, any>[]>;
}

// ============================================================================
// COMMON TIMESTAMP PATTERNS
// ============================================================================

export const TIMESTAMP_PATTERNS = [
  'updated_at', 'modified_at', 'last_modified', 'modification_date',
  'update_date', 'changed_at', 'modified_date', 'last_updated',
  'updated_date', 'modify_date', 'last_change', 'change_date',
  'created_at', 'creation_date', 'create_date', 'inserted_at',
];

// ============================================================================
// SAFE ROW SERIALIZATION (shared across all adapters)
// ============================================================================

export function safeRow(row: Record<string, any>): Record<string, any> {
  const safe: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    try {
      if (value === null || value === undefined) safe[key] = null;
      else if (value instanceof Date) safe[key] = value.toISOString();
      else if (Buffer.isBuffer(value) || value instanceof Uint8Array) safe[key] = `[Binary: ${value.length} bytes]`;
      else if (typeof value === 'bigint') safe[key] = value.toString();
      else if (typeof value === 'object') {
        try {
          const str = JSON.stringify(value);
          safe[key] = str.length > 500 ? str.substring(0, 500) + '...' : str;
        } catch { safe[key] = '[Complex Object]'; }
      } else {
        const str = String(value);
        safe[key] = str.length > 2000 ? str.substring(0, 2000) + '...' : str;
      }
    } catch { safe[key] = '[Error reading value]'; }
  }
  return safe;
}

/**
 * Find timestamp column from a list of columns.
 * Matches against common patterns like updated_at, created_at, etc.
 */
export function findTimestampColumn(columns: ColumnInfo[], dbTimestampTypes: string[]): ColumnInfo | undefined {
  const timestampCols = columns.filter(c =>
    dbTimestampTypes.some(t => c.type.toUpperCase().includes(t.toUpperCase()))
  );

  // Priority: update timestamps > creation timestamps > any timestamp
  for (const pattern of TIMESTAMP_PATTERNS) {
    const match = timestampCols.find(c => c.name.toLowerCase() === pattern);
    if (match) return match;
  }
  // Partial match
  for (const pattern of TIMESTAMP_PATTERNS) {
    const match = timestampCols.find(c => c.name.toLowerCase().includes(pattern.split('_')[0]));
    if (match) return match;
  }
  return timestampCols[0];
}

/**
 * Find sequence/auto-increment column (usually PK + integer)
 */
export function findSequenceColumn(columns: ColumnInfo[], integerTypes: string[]): ColumnInfo | undefined {
  return columns.find(c =>
    c.isPrimaryKey && integerTypes.some(t => c.type.toUpperCase().includes(t.toUpperCase()))
  );
}
