// lib/workers/polling/oracle-polling-worker.ts
/**
 * Oracle Polling Worker - v3.2 (Direct Persist + TNS Auto-Parse)
 *
 * Now extends BasePollingWorker — inherits ALL v3.2 features:
 * - Direct persist to data_signals (bypasses ingestion queue)
 * - Adaptive backoff (interval grows/shrinks based on change patterns)
 * - Incremental sync without table rediscovery (uses cached metadata.tables[])
 * - Quick change detection via hasChangesSince()
 * - Full sync with column metadata refresh
 * - Credential management (decrypt, metadata updates)
 * - Scheduling (next incremental with adaptive interval)
 * - Document generation (table profiles)
 * - Cleanup handling
 *
 * v3.2 CHANGES:
 * - Direct persist to data_signals (no more ingestion queue dependency)
 * - TNS descriptor auto-parsing: Oracle Cloud connection strings are
 *   automatically converted to Easy Connect Plus format when needed.
 *   Users can paste ANY format from Oracle Cloud and it just works.
 * - handleSyncTableJob migrated to use persistToDataSignals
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
import { DatasetWriter } from './dataset-writer';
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
// TNS DESCRIPTOR AUTO-PARSING
// ============================================================================

/**
 * Oracle Cloud gives users TNS descriptors like:
 *   (description= (retry_count=20)(retry_delay=3)(address=(protocol=tcps)(port=1522)
 *   (host=adb.us-phoenix-1.oraclecloud.com))(connect_data=(service_name=xxx_medium.adb.oraclecloud.com))
 *   (security=(ssl_server_dn_match=yes)))
 *
 * The oracledb thin driver CAN parse these, but some environments (Vercel edge,
 * certain Node versions) hit NJS-515. This function extracts the components and
 * builds an Easy Connect Plus string that always works:
 *   tcps://host:port/service_name
 *
 * We ONLY do this as a fallback — first we try the original string.
 */
function parseTNSDescriptor(tns: string): {
  host: string;
  port: number;
  serviceName: string;
  protocol: string;
} | null {
  try {
    // Normalize: remove newlines, compress spaces
    const normalized = tns.replace(/\s+/g, '').toLowerCase();

    // Extract host
    const hostMatch = normalized.match(/\(host=([^)]+)\)/);
    if (!hostMatch) return null;

    // Extract port
    const portMatch = normalized.match(/\(port=(\d+)\)/);
    if (!portMatch) return null;

    // Extract service_name
    const serviceMatch = normalized.match(/\(service_name=([^)]+)\)/);
    if (!serviceMatch) return null;

    // Extract protocol (default to tcps for Oracle Cloud)
    const protocolMatch = normalized.match(/\(protocol=([^)]+)\)/);
    const protocol = protocolMatch ? protocolMatch[1] : 'tcps';

    return {
      host: hostMatch[1],
      port: parseInt(portMatch[1]),
      serviceName: serviceMatch[1],
      protocol,
    };
  } catch {
    return null;
  }
}

/**
 * Converts a TNS descriptor to Easy Connect Plus format.
 * Returns null if the input isn't a TNS descriptor.
 */
function tnsToEasyConnect(connectionString: string): string | null {
  // Only process TNS descriptors
  const trimmed = connectionString.trim();
  if (!trimmed.toLowerCase().startsWith('(description')) return null;

  const parsed = parseTNSDescriptor(trimmed);
  if (!parsed) return null;

  // Build Easy Connect Plus: protocol://host:port/service_name
  return `${parsed.protocol}://${parsed.host}:${parsed.port}/${parsed.serviceName}`;
}

// ============================================================================
// SAFE ROW SANITIZATION
//
// Capa 2 simplification: el helper safeStringify legacy (~60 lines) hacía
// truncate de strings, objects y arrays. Después de Capa 2 ya no truncamos
// nada — la integridad de datos está preservada — y safeRow pasa los objetos
// y arrays tal cual al writer, que los jsonb-encodea correctamente.
//
// Dropeado: safeStringify (no callers).
// ============================================================================

/**
 * Capa 2 — sanitiza valores de una fila Oracle.
 *
 * Cambios respecto al legacy:
 *   • Buffer/Uint8Array → base64 COMPLETO (sin "[Binary: N bytes]" placeholder)
 *   • Object → preserva el objeto tal cual (no truncate a 500 chars)
 *   • String → preserva completo (no truncate a 2000 chars)
 *   • LOB stub se mantiene porque oracledb LOBs requieren `getData()` async
 *     que no se puede llamar dentro de safeRow sin convertirlo en async
 *   • __rowid_cursor se elimina (cursor interno del full_scan streaming)
 */
function safeRow(row: Record<string, any>): Record<string, any> {
  const safe: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === '__rowid_cursor') continue;

    try {
      if (value === null || value === undefined) {
        safe[key] = null;
      } else if (value instanceof Date) {
        safe[key] = value.toISOString();
      } else if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        safe[key] = Buffer.from(value).toString('base64');
      } else if (typeof value === 'bigint') {
        safe[key] = value.toString();
      } else if (typeof value === 'object') {
        if (typeof value.getData === 'function') {
          // Oracle LOB — requires async fetch which is out of scope for safeRow
          safe[key] = '[LOB]';
        } else {
          // Plain object — preserve as-is so the writer can jsonb-encode it
          safe[key] = value;
        }
      } else {
        safe[key] = value;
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
  if (message.includes('NJS-515'))
    return 'Formato de connection string no reconocido. Intentando conversión automática...';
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
  // CONNECTION (with TNS auto-parse fallback)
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
      /* thin mode — this is fine */
    }
    this.oracledb.default.outFormat = this.oracledb.default.OUT_FORMAT_OBJECT;
    this.oracledb.default.autoCommit = true;
    this.oracledb.default.fetchAsString = [this.oracledb.default.CLOB];
    this.oracledb.default.fetchAsBuffer = [this.oracledb.default.BLOB];

    const originalConnStr = this.buildConnectionString(creds);
    this.connectedUser = creds.user.toUpperCase();

    workerLogger.info({
      connectionString: originalConnStr.substring(0, 80) + '...',
      user: this.connectedUser,
    }, '[Oracle] Connecting...');

    // ── ATTEMPT 1: Try original connection string as-is ──
    try {
      this.connection = await this.oracledb.default.getConnection({
        user: creds.user,
        password: creds.password,
        connectionString: originalConnStr,
      });
      workerLogger.info({ user: this.connectedUser }, '✅ [Oracle] Connected successfully');
      return;
    } catch (firstError: any) {
      // If it's NOT an NJS-515 (format error), don't retry — it's a real connection error
      if (!firstError.message?.includes('NJS-515')) {
        throw firstError;
      }

      workerLogger.info({
        error: firstError.message?.substring(0, 100),
      }, '⚠️ [Oracle] TNS format rejected by thin driver, attempting auto-conversion...');
    }

    // ── ATTEMPT 2: Auto-convert TNS descriptor to Easy Connect Plus ──
    const easyConnect = tnsToEasyConnect(originalConnStr);
    if (!easyConnect) {
      throw new Error(
        `Oracle connection string format not recognized. ` +
        `Please use Easy Connect format: tcps://host:port/service_name ` +
        `or a valid TNS descriptor starting with (description=...)`
      );
    }

    workerLogger.info({
      easyConnect: easyConnect.substring(0, 80),
    }, '🔄 [Oracle] Converted TNS to Easy Connect Plus');

    try {
      this.connection = await this.oracledb.default.getConnection({
        user: creds.user,
        password: creds.password,
        connectionString: easyConnect,
      });
      workerLogger.info({ user: this.connectedUser }, '✅ [Oracle] Connected successfully (via auto-converted Easy Connect)');
    } catch (secondError: any) {
      throw new Error(
        `Oracle connection failed with both TNS and Easy Connect formats. ` +
        `TNS: ${originalConnStr.substring(0, 60)}... ` +
        `Easy Connect: ${easyConnect} ` +
        `Error: ${secondError.message}`
      );
    }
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
  // ORACLE-SPECIFIC: Database Info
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
      return true;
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
  // DATA ACCESS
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

    // Numeric columns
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

    // Date columns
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

    // String columns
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
  // fetchRows — Required by abstract class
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

      default:
        // ─────────────────────────────────────────────────────────────
        // Capa 2 — full_scan with stable physical cursor (ROWID)
        //
        // BUG fixed here: the previous version was `FETCH FIRST :limit ROWS ONLY`
        // ignoring lastValue, causing the streaming fetcher to refetch the
        // same first N rows over and over.
        //
        // Oracle's ROWID is the canonical physical-tuple identifier — every
        // row has a unique ROWID and we can compare them with `>`. It is
        // stable within a single VACUUM-equivalent cycle (Oracle calls it
        // segment shrink). For sync use cases that complete in minutes, this
        // is perfectly safe.
        // ─────────────────────────────────────────────────────────────
        if (config.lastValue) {
          sql = `SELECT t.*, ROWIDTOCHAR(t.ROWID) AS __rowid_cursor
                 FROM ${qt} t
                 WHERE t.ROWID > CHARTOROWID(:lastVal)
                 ORDER BY t.ROWID ASC
                 FETCH FIRST :limit ROWS ONLY`;
          binds.lastVal = config.lastValue;
        } else {
          sql = `SELECT t.*, ROWIDTOCHAR(t.ROWID) AS __rowid_cursor
                 FROM ${qt} t
                 ORDER BY t.ROWID ASC
                 FETCH FIRST :limit ROWS ONLY`;
        }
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
      } else if (config.strategy === 'full_scan' && lastRow.__rowid_cursor) {
        // Capa 2: ROWID cursor for full_scan streaming
        lastValue = lastRow.__rowid_cursor;
      }
    }

    return { rows, lastValue, hasMore: rows.length >= limit };
  }

  // ==========================================================================
  // ROW ID
  // ==========================================================================

  getRowId(row: Record<string, any>, tableName: string): string {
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

  /**
   * Capa 3 — MUST stay at 1.
   *
   * OracleAdapter holds a single `oracledb.getConnection()` connection (not a
   * pool). The oracledb driver does NOT support multiple statements running
   * concurrently on the same connection — they get serialized internally,
   * and bind variable conflicts are possible. Until we migrate Oracle to a
   * connection pool (oracledb.createPool), we run tables sequentially.
   */
  get tableConcurrency(): number {
    return 1;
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

    let dbInfo = {
      version: 'Unknown',
      serviceName: 'Unknown',
      instanceName: 'Unknown',
    };
    try {
      dbInfo = await adapter.getDatabaseInfo();
    } catch {}

    // Run base discovery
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

    if (jobType === 'sync_table') {
      return this.handleSyncTableJob(job);
    }

    try {
      await super.processJob(job);
    } catch (err: any) {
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
  // sync_table: Single-table on-demand profiling (v3.2: direct persist)
  // ==========================================================================

   private async handleSyncTableJob(job: Job<PollingJobData>): Promise<void> {
    const { userId } = job.data;
    const connectionId = job.data.credentialId || job.data.connectionId;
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

      const allTables = await this.adapter.discoverTables();
      const tableInfo = allTables.find(t => t.tableName === tableName);
      if (!tableInfo) throw new Error(`Table ${tableName} not found`);

      const totalRows = await this.adapter.getRowCount(
        tableName, tableInfo.schema
      );
      const recentRows = await this.adapter.fetchRecentRows({
        tableName,
        schema: tableInfo.schema,
        limit: 100,
        timestampColumn: tableInfo.suggestedTimestampColumn,
      });

      // ── v6.0: Write via DatasetWriter instead of data_signals ──
      if (recentRows.length > 0) {
        const metadata = await this.getCredentialMetadata(connectionId);
        const writer = new DatasetWriter(userId, connectionId, this.serviceType);
        await writer.init(metadata);

        const schema = this.columnsToSchema(tableInfo.columns);
        await writer.writeDataset(
          tableName,
          schema,
          recentRows,
          'SNAPSHOT',
          {
            ingestion_source: 'oracle_polling',
            job_type: 'table_profile',
            table_name: tableName,
            total_rows: totalRows,
            recent_rows_ingested: recentRows.length,
          }
        );
      }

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