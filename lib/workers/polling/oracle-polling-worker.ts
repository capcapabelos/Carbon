// lib/workers/polling/oracle-polling-worker.ts
/**
 * Oracle Polling Worker - v3.1 (Refactored)
 *
 * Now extends BasePollingWorker — inherits ALL v3.0 features:
 * - Adaptive backoff (interval grows/shrinks based on change patterns)
 * - Incremental sync without table rediscovery (uses cached metadata.tables[])
 * - Quick change detection via hasChangesSince()
 * - Full sync with column metadata refresh
 * - Credential management (decrypt, metadata updates)
 * - Scheduling (next incremental with adaptive interval)
 * - Document generation (table profiles)
 * - Cleanup handling
 *
 * Oracle-specific additions:
 * - OracleDB thin/thick client connection
 * - SQL-based hasChangesSince: SELECT CASE WHEN MAX(ts) > lastSync ...
 * - Safe serialization for LOBs, BLOBs, CLOBs
 * - System table exclusion (SYS_, MLOG$, BIN$, etc.)
 * - Oracle aggregations (numeric stats, date ranges, string top-values)
 * - getDatabaseInfo for metadata enrichment at discovery
 * - sync_table job type for single-table on-demand profiling
 *
 * DEDUPLICACIÓN:
 * - sourceId basado en userId + tableName (NOT credentialId)
 * - Si el usuario reconecta, se ACTUALIZAN los mismos documentos
 * - Al desconectar, se LIMPIAN los data_signals de Oracle (inherited cleanup)
 *
 * LIMITS (inherited from base):
 * - Max 50 tables per discovery
 * - Max 100 recent rows per table
 * - Max 10,000 total rows per sync
 * - Freshness window: last 90 days
 */

import { Job, Worker } from 'bullmq';
import {
  BasePollingWorker,
  BaseDatabaseAdapter,
  ConnectionCredentials,
  TableSchema,
  FetchResult,
  PollingStrategy,
  PollingJobData,
} from './base-polling-worker';
import { getDataIngestionQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface OracleCredentials extends ConnectionCredentials {
  connectionString?: string;
  host?: string;
  port?: number;
  serviceName?: string;
  sid?: string;
  user: string;
  password: string;
  schema?: string;
}

// ============================================================================
// SAFE SERIALIZATION (Oracle-specific: LOBs, BLOBs, CLOBs)
// ============================================================================

function safeStringify(obj: any, maxDepth: number = 5): string {
  const seen = new WeakSet();

  function serialize(value: any, depth: number): any {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return value.length > 2000 ? value.substring(0, 2000) + '...[truncated]' : value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'bigint') return value.toString();
    if (typeof value === 'symbol') return value.toString();
    if (typeof value === 'function') return '[Function]';
    if (value instanceof Date) return value.toISOString();
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
      return value.length <= 100
        ? `[Binary: ${Buffer.from(value).toString('hex')}]`
        : `[Binary: ${value.length} bytes]`;
    }
    if (depth >= maxDepth) return '[Object: max depth]';
    if (typeof value === 'object') {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    if (Array.isArray(value)) {
      if (value.length > 50) {
        return [
          ...value.slice(0, 50).map(v => serialize(v, depth + 1)),
          `...[${value.length - 50} more]`,
        ];
      }
      return value.map(v => serialize(v, depth + 1));
    }
    // Oracle LOB objects
    if (
      value &&
      typeof value === 'object' &&
      (typeof value.getData === 'function' || typeof value.read === 'function')
    ) {
      return '[LOB Object]';
    }
    if (value?.constructor && !['Object', 'Array'].includes(value.constructor.name)) {
      return `[${value.constructor.name}]`;
    }
    const result: Record<string, any> = {};
    try {
      const keys = Object.keys(value);
      for (const key of keys.slice(0, 100)) {
        try {
          result[key] = serialize(value[key], depth + 1);
        } catch {
          result[key] = '[Unserializable]';
        }
      }
    } catch {
      return '[Unserializable Object]';
    }
    return result;
  }

  try {
    return JSON.stringify(serialize(obj, 0));
  } catch {
    return JSON.stringify({ error: 'Failed to serialize' });
  }
}

function safeRow(row: Record<string, any>): Record<string, any> {
  const safe: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    try {
      if (value === null || value === undefined) {
        safe[key] = null;
      } else if (value instanceof Date) {
        safe[key] = value.toISOString();
      } else if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        safe[key] = `[Binary: ${value.length} bytes]`;
      } else if (typeof value === 'bigint') {
        safe[key] = value.toString();
      } else if (typeof value === 'object') {
        if (typeof value.getData === 'function') {
          safe[key] = '[LOB]';
        } else {
          try {
            const str = safeStringify(value, 3);
            safe[key] = str.length > 500 ? str.substring(0, 500) + '...' : str;
          } catch {
            safe[key] = '[Complex Object]';
          }
        }
      } else {
        const str = String(value);
        safe[key] = str.length > 2000 ? str.substring(0, 2000) + '...' : str;
      }
    } catch {
      safe[key] = '[Error reading value]';
    }
  }
  return safe;
}

// ============================================================================
// SYSTEM TABLE EXCLUSION
// ============================================================================

const SYSTEM_TABLE_PREFIXES = [
  'SYS_', 'MLOG$', 'RUPD$', 'BIN$', 'DBTOOLS$', 'AQ$', 'LOGMNR',
  'ROLLING$', 'SCHEDULER$', 'REDO_', 'DR$', 'LOGSTDBY$', 'OL$', 'HELP',
];

function isSystemTable(tableName: string): boolean {
  return SYSTEM_TABLE_PREFIXES.some(prefix =>
    tableName.toUpperCase().startsWith(prefix)
  );
}

// ============================================================================
// TIMESTAMP DETECTION PATTERNS
// ============================================================================

const TIMESTAMP_PATTERNS = [
  'updated_at', 'modified_at', 'last_modified', 'modification_date',
  'update_date', 'changed_at', 'modified_date', 'last_updated',
  'updated_date', 'modify_date', 'last_change', 'change_date',
  'created_at', 'creation_date', 'create_date', 'inserted_at',
];

// ============================================================================
// FRIENDLY ERROR MESSAGES
// ============================================================================

function getFriendlyError(message: string): string {
  if (message.includes('ORA-01017')) return 'Usuario o contraseña incorrectos.';
  if (message.includes('ORA-12506') || message.includes('NJS-511'))
    return 'No se pudo conectar al servidor Oracle.';
  if (message.includes('ORA-12541')) return 'Servidor Oracle no encontrado.';
  if (message.includes('ORA-12514')) return 'Service name no encontrado.';
  if (message.includes('NJS-500') || message.includes('timeout'))
    return 'Tiempo de conexión agotado.';
  if (message.includes('decrypt') || message.includes('cipher'))
    return 'Error al descifrar credenciales. Reconecta Oracle.';
  return message.length > 200 ? message.substring(0, 200) + '...' : message;
}

// ============================================================================
// ORACLE ADAPTER (extends BaseDatabaseAdapter)
// ============================================================================

class OracleAdapter extends BaseDatabaseAdapter {
  private connection: any = null;
  private oracledb: any = null;
  private connectedUser: string = '';

  get serviceName(): string {
    return 'Oracle';
  }

  // ==========================================================================
  // CONNECTION
  // ==========================================================================

  private buildConnectionString(creds: OracleCredentials): string {
    if (creds.connectionString) return creds.connectionString;
    const host = creds.host || 'localhost';
    const port = creds.port || 1521;
    if (creds.serviceName) return `${host}:${port}/${creds.serviceName}`;
    if (creds.sid) {
      return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${creds.sid})))`;
    }
    return `${host}:${port}/ORCL`;
  }

  async connect(credentials: ConnectionCredentials): Promise<void> {
    const creds = credentials as OracleCredentials;
    this.credentials = creds;

    this.oracledb = await import('oracledb');
    try {
      this.oracledb.default.initOracleClient?.();
    } catch {
      /* thin mode */
    }
    this.oracledb.default.outFormat = this.oracledb.default.OUT_FORMAT_OBJECT;
    this.oracledb.default.autoCommit = true;
    this.oracledb.default.fetchAsString = [this.oracledb.default.CLOB];
    this.oracledb.default.fetchAsBuffer = [this.oracledb.default.BLOB];

    const connStr = this.buildConnectionString(creds);
    this.connectedUser = creds.user.toUpperCase();

    workerLogger.info(
      {
        connectionString: connStr.substring(0, 60) + '...',
        user: this.connectedUser,
      },
      '[Oracle] Connecting...'
    );

    this.connection = await this.oracledb.default.getConnection({
      user: creds.user,
      password: creds.password,
      connectionString: connStr,
    });

    workerLogger.info({ user: this.connectedUser }, '[Oracle] Connected successfully');
  }

  async disconnect(): Promise<void> {
    if (this.connection) {
      try {
        await this.connection.close();
      } catch {}
      this.connection = null;
    }
    this.connectedUser = '';
  }

  async testConnection(): Promise<boolean> {
    if (!this.connection) return false;
    try {
      const result = await this.connection.execute('SELECT 1 FROM DUAL');
      return (result.rows?.length || 0) > 0;
    } catch {
      return false;
    }
  }

  // ==========================================================================
  // ORACLE-SPECIFIC: Database Info (used by worker's handleDiscovery override)
  // ==========================================================================

  async getDatabaseInfo(): Promise<{
    version: string;
    serviceName: string;
    instanceName: string;
  }> {
    const result = await this.connection.execute(
      `SELECT banner AS version FROM v$version WHERE ROWNUM = 1`
    );
    const inst = await this.connection.execute(
      `SELECT SYS_CONTEXT('USERENV','SERVICE_NAME') AS service_name,
              SYS_CONTEXT('USERENV','INSTANCE_NAME') AS instance_name
       FROM DUAL`
    );
    return {
      version: result.rows?.[0]?.VERSION || 'Unknown',
      serviceName: inst.rows?.[0]?.SERVICE_NAME || 'Unknown',
      instanceName: inst.rows?.[0]?.INSTANCE_NAME || 'Unknown',
    };
  }

  // ==========================================================================
  // QUICK CHANGE DETECTION (v3.0 override)
  // Single lightweight query: SELECT MAX(ts) > lastSync
  // Base default returns true — Oracle uses actual SQL check
  // ==========================================================================

  async hasChangesSince(
    tableName: string,
    schema?: string,
    timestampColumn?: string,
    lastSync?: string
  ): Promise<boolean> {
    if (!timestampColumn || !lastSync) return true;

    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    try {
      const r = await this.connection.execute(
        `SELECT CASE WHEN MAX("${timestampColumn}") > TO_DATE(:lastSync, 'YYYY-MM-DD')
                THEN 1 ELSE 0 END AS has_changes FROM ${qt}`,
        { lastSync: lastSync.split('T')[0] }
      );
      return (r.rows?.[0]?.HAS_CHANGES ?? 1) === 1;
    } catch (err: any) {
      workerLogger.debug(
        { tableName, error: err.message?.substring(0, 100) },
        `[Oracle] hasChangesSince check failed, assuming changes`
      );
      return true; // On error, assume changes (safe fallback)
    }
  }

  // ==========================================================================
  // DISCOVERY
  // ==========================================================================

  async discoverTables(): Promise<TableSchema[]> {
    const creds = this.credentials as OracleCredentials;
    const owner =
      creds?.schema?.toUpperCase() || this.connectedUser || 'ADMIN';

    workerLogger.info({ owner }, '[Oracle] Discovering tables for owner...');

    const tablesResult = await this.connection.execute(
      `SELECT t.TABLE_NAME, t.OWNER, NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
       FROM ALL_TABLES t
       WHERE t.OWNER = :schema
         AND t.TABLE_NAME NOT LIKE 'SYS_%'  AND t.TABLE_NAME NOT LIKE 'MLOG$%'
         AND t.TABLE_NAME NOT LIKE 'RUPD$%' AND t.TABLE_NAME NOT LIKE 'BIN$%'
         AND t.TABLE_NAME NOT LIKE 'DBTOOLS$%' AND t.TABLE_NAME NOT LIKE 'AQ$%'
         AND t.TABLE_NAME NOT LIKE 'LOGMNR%' AND t.TABLE_NAME NOT LIKE 'ROLLING$%'
         AND t.TABLE_NAME NOT LIKE 'SCHEDULER$%' AND t.TABLE_NAME NOT LIKE 'REDO_%'
         AND t.TABLE_NAME NOT LIKE 'DR$%' AND t.TABLE_NAME NOT LIKE 'OL$%'
       ORDER BY t.NUM_ROWS DESC NULLS LAST
       FETCH FIRST 50 ROWS ONLY`,
      { schema: owner }
    );

    workerLogger.info(
      { owner, tablesFound: tablesResult.rows?.length || 0 },
      '[Oracle] Tables query result'
    );

    const tables: TableSchema[] = [];
    for (const row of tablesResult.rows || []) {
      const tableName = row.TABLE_NAME;
      const tableOwner = row.OWNER;
      if (isSystemTable(tableName)) continue;

      try {
        const columnsResult = await this.connection.execute(
          `SELECT c.COLUMN_NAME, c.DATA_TYPE, c.NULLABLE,
                  CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
           FROM ALL_TAB_COLUMNS c
           LEFT JOIN (
             SELECT cc.COLUMN_NAME FROM ALL_CONS_COLUMNS cc
             JOIN ALL_CONSTRAINTS con
               ON cc.CONSTRAINT_NAME = con.CONSTRAINT_NAME
              AND cc.OWNER = con.OWNER
             WHERE con.CONSTRAINT_TYPE = 'P'
               AND con.OWNER = :owner
               AND con.TABLE_NAME = :tableName
           ) pk ON c.COLUMN_NAME = pk.COLUMN_NAME
           WHERE c.OWNER = :owner AND c.TABLE_NAME = :tableName
           ORDER BY c.COLUMN_ID`,
          { owner: tableOwner, tableName }
        );

        const columns = (columnsResult.rows || []).map((col: any) => ({
          name: col.COLUMN_NAME,
          type: col.DATA_TYPE,
          nullable: col.NULLABLE === 'Y',
          isPrimaryKey: col.IS_PK === 1,
        }));

        const timestampCols = columns.filter(
          (c: any) =>
            (c.type.includes('DATE') || c.type.includes('TIMESTAMP')) &&
            TIMESTAMP_PATTERNS.some(p => c.name.toLowerCase().includes(p))
        );
        const sequenceCols = columns.filter(
          (c: any) =>
            c.isPrimaryKey &&
            (c.type.includes('NUMBER') || c.type.includes('INTEGER'))
        );

        tables.push({
          tableName,
          schema: tableOwner,
          columns,
          estimatedRows: row.ESTIMATED_ROWS || 0,
          hasTimestampColumn: timestampCols.length > 0,
          suggestedTimestampColumn: timestampCols[0]?.name,
          hasSequenceColumn: sequenceCols.length > 0,
          suggestedSequenceColumn: sequenceCols[0]?.name,
        });
      } catch (err: any) {
        workerLogger.warn(
          { tableName, error: err.message },
          `⚠️ [Oracle] Skipping table ${tableName}`
        );
      }
    }

    return tables;
  }

  // ==========================================================================
  // DATA ACCESS — Overrides for Oracle SQL performance
  // ==========================================================================

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    try {
      const r = await this.connection.execute(
        `SELECT COUNT(*) AS cnt FROM ${qt}`
      );
      return r.rows?.[0]?.CNT || 0;
    } catch {
      return 0;
    }
  }

  async getSampleRows(
    tableName: string,
    schema?: string,
    limit: number = 5
  ): Promise<Record<string, any>[]> {
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    const result = await this.connection.execute(
      `SELECT * FROM ${qt} FETCH FIRST :limit ROWS ONLY`,
      { limit }
    );
    return (result.rows || []).map((row: any) => safeRow(row));
  }

  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const qt = config.schema
      ? `"${config.schema}"."${config.tableName}"`
      : `"${config.tableName}"`;
    let sql: string;
    const binds: Record<string, any> = { limit: config.limit };

    if (config.timestampColumn) {
      if (config.freshnessDate) {
        sql = `SELECT * FROM ${qt}
               WHERE "${config.timestampColumn}" >= TO_DATE(:freshDate, 'YYYY-MM-DD')
               ORDER BY "${config.timestampColumn}" DESC
               FETCH FIRST :limit ROWS ONLY`;
        binds.freshDate = config.freshnessDate;
      } else {
        sql = `SELECT * FROM ${qt}
               ORDER BY "${config.timestampColumn}" DESC
               FETCH FIRST :limit ROWS ONLY`;
      }
    } else {
      sql = `SELECT * FROM ${qt}
             ORDER BY ROWID DESC
             FETCH FIRST :limit ROWS ONLY`;
    }

    const result = await this.connection.execute(sql, binds);
    return (result.rows || []).map((row: any) => safeRow(row));
  }

  async getTableAggregations(
    tableName: string,
    columns: TableSchema['columns'],
    schema?: string
  ): Promise<string> {
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    const lines: string[] = [];

    // Total rows
    const countResult = await this.connection.execute(
      `SELECT COUNT(*) AS cnt FROM ${qt}`
    );
    lines.push(
      `**Total Rows:** ${(countResult.rows?.[0]?.CNT || 0).toLocaleString()}`
    );

    // Numeric columns — min, max, avg, sum, distinct
    const numericCols = columns.filter(
      (c: any) =>
        (c.type.includes('NUMBER') ||
          c.type.includes('FLOAT') ||
          c.type.includes('INTEGER') ||
          c.type.includes('DECIMAL')) &&
        !c.isPrimaryKey
    );
    for (const col of numericCols.slice(0, 10)) {
      try {
        const r = await this.connection.execute(
          `SELECT MIN("${col.name}") AS min_val, MAX("${col.name}") AS max_val,
                  ROUND(AVG("${col.name}"), 2) AS avg_val, SUM("${col.name}") AS sum_val,
                  COUNT(DISTINCT "${col.name}") AS distinct_count
           FROM ${qt}`
        );
        const s = r.rows?.[0];
        if (s) {
          lines.push(
            `**${col.name}:** min=${s.MIN_VAL}, max=${s.MAX_VAL}, avg=${s.AVG_VAL}, sum=${s.SUM_VAL}, distinct=${s.DISTINCT_COUNT}`
          );
        }
      } catch {}
    }

    // Date columns — ranges
    const dateCols = columns.filter(
      (c: any) => c.type.includes('DATE') || c.type.includes('TIMESTAMP')
    );
    for (const col of dateCols.slice(0, 5)) {
      try {
        const r = await this.connection.execute(
          `SELECT MIN("${col.name}") AS min_date, MAX("${col.name}") AS max_date FROM ${qt}`
        );
        const d = r.rows?.[0];
        if (d?.MIN_DATE) {
          const minD =
            d.MIN_DATE instanceof Date
              ? d.MIN_DATE.toISOString().split('T')[0]
              : String(d.MIN_DATE);
          const maxD =
            d.MAX_DATE instanceof Date
              ? d.MAX_DATE.toISOString().split('T')[0]
              : String(d.MAX_DATE);
          lines.push(`**${col.name}:** from ${minD} to ${maxD}`);
        }
      } catch {}
    }

    // String columns — top values
    const stringCols = columns.filter(
      (c: any) =>
        (c.type.includes('VARCHAR') || c.type.includes('CHAR')) &&
        !c.isPrimaryKey
    );
    for (const col of stringCols.slice(0, 5)) {
      try {
        const r = await this.connection.execute(
          `SELECT "${col.name}" AS val, COUNT(*) AS cnt
           FROM ${qt}
           WHERE "${col.name}" IS NOT NULL
           GROUP BY "${col.name}"
           ORDER BY COUNT(*) DESC
           FETCH FIRST 5 ROWS ONLY`
        );
        const topValues = (r.rows || [])
          .map((row: any) => `${row.VAL} (${row.CNT})`)
          .join(', ');
        if (topValues) {
          lines.push(`**${col.name} (top values):** ${topValues}`);
        }
      } catch {}
    }

    return lines.join('\n');
  }

  // ==========================================================================
  // fetchRows — Required by abstract class, used by legacy handlers
  // ==========================================================================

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
    const qt = config.schema
      ? `"${config.schema}"."${config.tableName}"`
      : `"${config.tableName}"`;
    const limit = config.limit || 1000;
    let sql: string;
    const binds: Record<string, any> = { limit };

    switch (config.strategy) {
      case 'timestamp':
        if (!config.timestampColumn)
          throw new Error('timestampColumn required for timestamp strategy');
        if (config.lastValue) {
          sql = `SELECT * FROM ${qt}
                 WHERE "${config.timestampColumn}" > TO_DATE(:lastVal, 'YYYY-MM-DD')
                 ORDER BY "${config.timestampColumn}" ASC
                 FETCH FIRST :limit ROWS ONLY`;
          binds.lastVal = String(config.lastValue).substring(0, 10);
        } else {
          sql = `SELECT * FROM ${qt}
                 ORDER BY "${config.timestampColumn}" ASC
                 FETCH FIRST :limit ROWS ONLY`;
        }
        break;

      case 'sequence':
        if (!config.sequenceColumn)
          throw new Error('sequenceColumn required for sequence strategy');
        if (config.lastValue) {
          sql = `SELECT * FROM ${qt}
                 WHERE "${config.sequenceColumn}" > :lastVal
                 ORDER BY "${config.sequenceColumn}" ASC
                 FETCH FIRST :limit ROWS ONLY`;
          binds.lastVal = config.lastValue;
        } else {
          sql = `SELECT * FROM ${qt}
                 ORDER BY "${config.sequenceColumn}" ASC
                 FETCH FIRST :limit ROWS ONLY`;
        }
        break;

      default: // full_scan, hash, cdc
        sql = `SELECT * FROM ${qt} FETCH FIRST :limit ROWS ONLY`;
    }

    const result = await this.connection.execute(sql, binds);
    const rows = (result.rows || []).map((r: any) => safeRow(r));

    let lastValue: string | number | null = config.lastValue || null;
    if (rows.length > 0) {
      const lastRow = rows[rows.length - 1];
      if (config.strategy === 'timestamp' && config.timestampColumn) {
        const ts = lastRow[config.timestampColumn];
        lastValue = ts instanceof Date ? ts.toISOString() : ts ? String(ts) : null;
      } else if (config.strategy === 'sequence' && config.sequenceColumn) {
        lastValue = lastRow[config.sequenceColumn];
      }
    }

    return { rows, lastValue, hasMore: rows.length >= limit };
  }

  // ==========================================================================
  // ROW ID
  // ==========================================================================

  getRowId(row: Record<string, any>, tableName: string): string {
    // Oracle columns are typically UPPERCASE
    const idKeys = [
      'ID', 'id',
      `${tableName}_ID`, `${tableName.toLowerCase()}_id`,
      'UUID', 'uuid',
    ];
    for (const key of idKeys) {
      if (row[key] !== undefined && row[key] !== null) {
        return String(row[key]);
      }
    }
    // Fallback: first 3 non-null values
    return Object.values(row)
      .filter(v => v != null)
      .slice(0, 3)
      .map(String)
      .join('-');
  }
}

// ============================================================================
// ORACLE POLLING WORKER (extends BasePollingWorker)
// ============================================================================

export class OraclePollingWorker extends BasePollingWorker {
  get queueName(): string {
    return 'oracle-polling';
  }

  get serviceType(): string {
    return 'oracle';
  }

  createAdapter(): BaseDatabaseAdapter {
    return new OracleAdapter();
  }

  // ==========================================================================
  // Override: Discovery — enrich metadata with Oracle database info
  // ==========================================================================

  protected async handleDiscovery(
    userId: string,
    connectionId: string
  ): Promise<void> {
    const adapter = this.adapter as OracleAdapter;

    // Get Oracle-specific database info
    let dbInfo = {
      version: 'Unknown',
      serviceName: 'Unknown',
      instanceName: 'Unknown',
    };
    try {
      dbInfo = await adapter.getDatabaseInfo();
    } catch {}

    // Run base discovery (discovers tables, stores metadata with columns)
    await super.handleDiscovery(userId, connectionId);

    // Enrich metadata with Oracle-specific database info
    await this.updateCredentialMetadata(connectionId, {
      database_info: dbInfo,
    });
  }

  // ==========================================================================
  // Override: processJob — handle Oracle-specific 'sync_table' + friendly errors
  // ==========================================================================

  protected async processJob(job: Job<PollingJobData>): Promise<void> {
    const jobType = job.data.jobType as string;

    // Handle Oracle-specific sync_table job type
    if (jobType === 'sync_table') {
      return this.handleSyncTableJob(job);
    }

    // Delegate everything else to base (discovery, full_sync, incremental_sync, etc.)
    try {
      await super.processJob(job);
    } catch (err: any) {
      // Re-throw with friendly Oracle error message
      const connectionId = job.data.credentialId || job.data.connectionId;
      if (connectionId) {
        await this.updateCredentialMetadata(connectionId, {
          status: 'error',
          error: getFriendlyError(err.message),
        });
      }
      throw err;
    }
  }

  // ==========================================================================
  // sync_table: Single-table on-demand profiling
  // Triggered from API (e.g. PUT /api/integrations/oracle/tables)
  // ==========================================================================

  private async handleSyncTableJob(job: Job<PollingJobData>): Promise<void> {
    const { userId } = job.data;
    const connectionId = job.data.credentialId || job.data.connectionId;
    // Support both PollingJobData.tableConfig.tableName and legacy OracleJobData.tableName
    const tableName =
      (job.data as any).tableName || job.data.tableConfig?.tableName;

    if (!connectionId) throw new Error('Missing credentialId');
    if (!tableName) throw new Error('tableName required for sync_table');

    const credentials = await this.getCredentials(userId, connectionId);
    if (!credentials) throw new Error('Credentials not found');

    try {
      await this.adapter.connect(credentials);
      await this.updateCredentialMetadata(connectionId, { status: 'verified' });

      workerLogger.info(
        { userId, tableName },
        `📊 [Oracle] Single table profile: ${tableName}`
      );

      // Discover to get fresh table info
      const allTables = await this.adapter.discoverTables();
      const tableInfo = allTables.find(t => t.tableName === tableName);
      if (!tableInfo) throw new Error(`Table ${tableName} not found`);

      const totalRows = await this.adapter.getRowCount(
        tableName,
        tableInfo.schema
      );
      const aggregations = await this.adapter.getTableAggregations(
        tableName,
        tableInfo.columns,
        tableInfo.schema
      );
      const sampleRows = await this.adapter.getSampleRows(
        tableName,
        tableInfo.schema,
        5
      );
      const recentRows = await this.adapter.fetchRecentRows({
        tableName,
        schema: tableInfo.schema,
        limit: 100,
        timestampColumn: tableInfo.suggestedTimestampColumn,
      });

      const profileDoc = this.generateTableProfile(
        tableName,
        tableInfo.schema,
        tableInfo.columns,
        aggregations,
        sampleRows,
        recentRows,
        totalRows
      );

      await getDataIngestionQueue().add('ingest', {
        userId,
        sourceTable: this.stableSourceTable('profile', tableName),
        sourceId: this.stableSourceId(userId, 'profile', tableName),
        content: profileDoc,
        metadata: {
          ingestion_source: 'oracle_polling',
          job_type: 'table_profile',
          table_name: tableName,
          total_rows: totalRows,
        },
      });

      workerLogger.info(
        { userId, tableName, totalRows, recentRows: recentRows.length },
        `✅ [Oracle] Single table profile complete`
      );
    } catch (err: any) {
      await this.updateCredentialMetadata(connectionId, {
        status: 'error',
        error: getFriendlyError(err.message),
      });
      throw err;
    } finally {
      await this.adapter.disconnect();
    }
  }
}

// ============================================================================
// FACTORY
// ============================================================================

export function createOraclePollingWorker(): Worker {
  const instance = new OraclePollingWorker();
  return instance.start();
}

export default createOraclePollingWorker;