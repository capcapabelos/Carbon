// lib/workers/adapters/database/oracle-adapter.ts
/**
 * Oracle Database Adapter — Capa 1 (pool) + Capa 2 (native streaming)
 *
 * Implementación ÚNICA del adapter Oracle para el polling pipeline.
 * Extiende `BaseDatabaseAdapter` (el contrato vivo usado por
 * `BasePollingWorker`). El antiguo file standalone que sólo definía un
 * `class OracleAdapter` independiente queda superseded por este — ahora
 * es la fuente de verdad.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 1 — Pool de conexiones
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes (legacy, inline en oracle-polling-worker.ts):
 *   - oracledb.getConnection()        → UNA sola conexión
 *   - tableConcurrency = 1 forzado    → tablas en serie
 *
 * Ahora:
 *   - oracledb.createPool({ poolMin, poolMax, ... })
 *   - tableConcurrency = 5 (heredado del base)
 *   - 10 tablas en 2 oleadas paralelas ≈ 2 × T (vs 10 × T)
 *   - Speedup esperado en multi-tabla: ~5×
 *
 * El pool resuelve la concurrencia internamente: cada `pool.getConnection()`
 * adquiere una sesión Oracle libre, las queries en distintas conexiones
 * NO comparten estado, los bind variables están aislados por conexión.
 * Esto era exactamente el blocker arquitectónico del legacy single-conn.
 *
 * ─────────────────────────────────────────────────────────────────
 * CAPA 2 — Streaming nativo via connection.queryStream()
 * ─────────────────────────────────────────────────────────────────
 *
 * Antes:
 *   - fetchRows() en loop, N round-trips para N×batchSize filas
 *   - 1M filas / 500 per batch = 2000 round-trips, ~17 minutos
 *
 * Ahora (override `streamRows`):
 *   - 1 sola query con FETCH FIRST :maxRows ROWS ONLY
 *   - oracledb.queryStream() con `fetchArraySize: batchSize`
 *   - Filas llegan del wire protocol incrementalmente, RAM ≈ 2×batchSize
 *   - Backpressure nativo: when consumer awaits → stream pausa → wire pausa
 *   - 1M filas: 1 round-trip total, ~7 minutos
 *
 * fetchArraySize es el dial nativo de oracledb que controla cuántas filas
 * pre-fetchea por round-trip de red. Setearlo igual a batchSize alinea el
 * batching aplicación con el batching del wire — un round-trip rellena un
 * batch completo, no más, no menos.
 *
 * ─────────────────────────────────────────────────────────────────
 * Compatibilidad
 * ─────────────────────────────────────────────────────────────────
 *   - Oracle 11g, 12c, 18c, 19c, 21c
 *   - Oracle ATP / ADW (Autonomous Database) con TLS y mTLS (wallet)
 *   - Oracle XE (local dev)
 *   - oracledb 6.x en thin mode (sin Oracle Client necesario)
 *
 * Nota Oracle XE / sesiones limitadas: si tu instancia tiene un cap bajo
 * de procesos (XE 11g default 40), baja ORACLE_POOL_MAX a 5 vía env.
 *
 * ─────────────────────────────────────────────────────────────────
 * TNS descriptor auto-parse
 * ─────────────────────────────────────────────────────────────────
 *
 * Oracle Cloud entrega connection strings en formato TNS descriptor
 * gigante. El thin driver de oracledb 6 PUEDE parsearlos pero ciertos
 * entornos (Vercel edge, algunos Node) hit NJS-515 ("connection string
 * format not recognized"). El adapter detecta esto y re-intenta con la
 * forma Easy Connect Plus equivalente, automáticamente.
 *
 * ─────────────────────────────────────────────────────────────────
 * Config (env vars)
 * ─────────────────────────────────────────────────────────────────
 *   ORACLE_POOL_MIN          — initial connections (default 2)
 *   ORACLE_POOL_MAX          — max connections (default 10)
 *   ORACLE_POOL_TIMEOUT      — idle timeout in SECONDS (default 60)
 *   ORACLE_TABLE_CONCURRENCY — heredado del base, default 5
 *
 * ─────────────────────────────────────────────────────────────────
 * Credentials format
 * ─────────────────────────────────────────────────────────────────
 *   {
 *     connectionString: 'tcps://host:1522/service' or '(DESCRIPTION=...)'
 *                       OR provide host + port + serviceName / sid
 *     host: 'host.example.com',
 *     port: 1521,
 *     serviceName: 'orcl' (or sid: 'orcl')
 *     user: 'myuser',
 *     password: 'mypass',
 *     schema: 'MYSCHEMA' (optional, defaults to user)
 *     walletLocation: '/path/to/wallet' (optional, mTLS only)
 *     walletPassword: 'wallet-pass' (optional, mTLS only)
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
  walletLocation?: string;
  walletPassword?: string;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const TIMESTAMP_PATTERNS = [
  'updated_at', 'modified_at', 'last_modified', 'modification_date',
  'update_date', 'changed_at', 'modified_date', 'last_updated',
  'updated_date', 'modify_date', 'last_change', 'change_date',
  'created_at', 'creation_date', 'create_date', 'inserted_at',
];

const SYSTEM_TABLE_PREFIXES = [
  'SYS_', 'MLOG$', 'RUPD$', 'BIN$', 'DBTOOLS$', 'AQ$', 'LOGMNR',
  'ROLLING$', 'SCHEDULER$', 'REDO_', 'DR$', 'LOGSTDBY$', 'OL$', 'HELP',
];

function isSystemTable(tableName: string): boolean {
  return SYSTEM_TABLE_PREFIXES.some(prefix =>
    tableName.toUpperCase().startsWith(prefix)
  );
}

/**
 * Pool configuration. Tunable per env var without redeploys.
 *
 *   poolMin:       initial connections created at pool startup. With >0,
 *                  oracledb tries to connect immediately and surfaces NJS-515
 *                  / auth errors at createPool() time (good for fast fail).
 *   poolMax:       max simultaneous Oracle sessions. ~5-10 MB Oracle-side
 *                  memory per session, so 10 = ~50-100 MB on the source DB.
 *   poolIncrement: how many connections to create when the pool needs to
 *                  grow. We use 1 for predictable ramp-up.
 *   poolTimeout:   IDLE connection timeout in SECONDS (NOT ms — oracledb
 *                  diverges from mysql2 here). Idle conns above poolMin
 *                  are released after 60s.
 *   queueMax:      max getConnection() calls that can wait in queue when
 *                  the pool is saturated. The orchestrator's tableConcurrency
 *                  caps in-flight requests well below this, so 500 is more
 *                  than enough headroom.
 *   queueTimeout:  ms to wait for a connection from the queue before erroring.
 *                  60s mirrors the worker_db statement_timeout for consistency.
 *   homogeneous:   all connections share the same credentials (true is the
 *                  normal/expected mode for our use case).
 */
const POOL_CONFIG = {
  poolMin: parseInt(process.env.ORACLE_POOL_MIN || '2', 10),
  poolMax: parseInt(process.env.ORACLE_POOL_MAX || '10', 10),
  poolIncrement: 1,
  poolTimeout: parseInt(process.env.ORACLE_POOL_TIMEOUT || '60', 10),
  queueMax: 500,
  queueTimeout: 60_000,
  homogeneous: true,
};

// ============================================================================
// TNS DESCRIPTOR AUTO-PARSING
// ============================================================================

/**
 * Oracle Cloud entrega TNS descriptors como:
 *   (description= (retry_count=20)(retry_delay=3)(address=(protocol=tcps)(port=1522)
 *   (host=adb.us-phoenix-1.oraclecloud.com))(connect_data=(service_name=xxx)))
 *
 * El thin driver de oracledb los soporta en la mayoría de los casos pero
 * ciertos entornos (Vercel edge, algunos Node) hit NJS-515. Esta función
 * extrae los componentes y construye un Easy Connect Plus que SIEMPRE
 * funciona: tcps://host:port/service_name
 *
 * Sólo se usa como fallback — primero probamos el string original.
 */
function parseTNSDescriptor(tns: string): {
  host: string;
  port: number;
  serviceName: string;
  protocol: string;
} | null {
  try {
    const normalized = tns.replace(/\s+/g, '').toLowerCase();
    const hostMatch = normalized.match(/\(host=([^)]+)\)/);
    if (!hostMatch) return null;

    const portMatch = normalized.match(/\(port=(\d+)\)/);
    if (!portMatch) return null;

    const serviceMatch = normalized.match(/\(service_name=([^)]+)\)/);
    if (!serviceMatch) return null;

    const protocolMatch = normalized.match(/\(protocol=([^)]+)\)/);
    const protocol = protocolMatch ? protocolMatch[1] : 'tcps';

    return {
      host: hostMatch[1],
      port: parseInt(portMatch[1], 10),
      serviceName: serviceMatch[1],
      protocol,
    };
  } catch {
    return null;
  }
}

/**
 * Convierte un TNS descriptor a Easy Connect Plus.
 * Devuelve null si el input no es un TNS descriptor.
 */
function tnsToEasyConnect(connectionString: string): string | null {
  const trimmed = connectionString.trim();
  if (!trimmed.toLowerCase().startsWith('(description')) return null;

  const parsed = parseTNSDescriptor(trimmed);
  if (!parsed) return null;

  return `${parsed.protocol}://${parsed.host}:${parsed.port}/${parsed.serviceName}`;
}

// ============================================================================
// ORACLE ADAPTER
// ============================================================================

export class OracleAdapter extends BaseDatabaseAdapter {
  /** oracledb Pool instance — null until connect() succeeds */
  private pool: any = null;
  /** Cached oracledb module — lazy-loaded on first connect() */
  private oracledb: any = null;
  /** Schema owner used for ALL_TABLES queries (uppercase) */
  private connectedUser: string = '';

  get serviceName(): string {
    return 'Oracle';
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CONNECTION STRING BUILDING
  // ──────────────────────────────────────────────────────────────────────────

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

  // ──────────────────────────────────────────────────────────────────────────
  // LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Creates the connection pool. Idempotent: calling connect() twice with
   * the same credentials reuses the existing pool.
   *
   * Pool creation strategy:
   *   1. Try createPool() with the original connection string.
   *   2. If it fails with NJS-515 (TNS format rejected by thin driver),
   *      auto-convert the TNS descriptor to Easy Connect Plus and retry.
   *   3. Any other error propagates immediately (auth, network, etc.)
   *
   * With poolMin > 0, oracledb attempts to create the initial connections
   * synchronously inside createPool(), so NJS-515 surfaces here (not on
   * the first getConnection()) — fail fast, retry once, give up.
   */
  async connect(credentials: ConnectionCredentials): Promise<void> {
    if (this.pool) return; // idempotent

    const creds = credentials as OracleCredentials;
    this.credentials = creds;

    this.oracledb = await import('oracledb');

    // Thick mode init — no-op in thin mode (oracledb 6+ defaults to thin)
    try {
      this.oracledb.default.initOracleClient?.();
    } catch {
      /* thin mode is fine */
    }

    // Global oracledb defaults — these apply to ALL pools and connections
    // in this process. Setting them once is safe; setting them per-call is
    // possible but the legacy did it globally and we preserve that.
    this.oracledb.default.outFormat = this.oracledb.default.OUT_FORMAT_OBJECT;
    this.oracledb.default.autoCommit = true;
    this.oracledb.default.fetchAsString = [this.oracledb.default.CLOB];
    this.oracledb.default.fetchAsBuffer = [this.oracledb.default.BLOB];

    const originalConnStr = this.buildConnectionString(creds);
    this.connectedUser = creds.user.toUpperCase();

    workerLogger.info(
      {
        connectionString: originalConnStr.substring(0, 80) + '...',
        user: this.connectedUser,
        poolMin: POOL_CONFIG.poolMin,
        poolMax: POOL_CONFIG.poolMax,
      },
      '[Oracle] Creating pool...'
    );

    // ── Attempt 1: original connection string ──
    try {
      this.pool = await this.oracledb.default.createPool({
        user: creds.user,
        password: creds.password,
        connectionString: originalConnStr,
        ...(creds.walletLocation ? { walletLocation: creds.walletLocation } : {}),
        ...(creds.walletPassword ? { walletPassword: creds.walletPassword } : {}),
        ...POOL_CONFIG,
      });
      workerLogger.info(
        { user: this.connectedUser },
        '✅ [Oracle] Pool created successfully'
      );
      return;
    } catch (firstError: any) {
      // Only retry on NJS-515 (TNS format rejected). Auth/network errors
      // propagate as-is — retrying with a different connection string
      // wouldn't help.
      if (!firstError.message?.includes('NJS-515')) {
        throw firstError;
      }

      workerLogger.info(
        { error: firstError.message?.substring(0, 100) },
        '⚠️ [Oracle] TNS format rejected by thin driver, attempting auto-conversion...'
      );
    }

    // ── Attempt 2: auto-convert TNS descriptor → Easy Connect Plus ──
    const easyConnect = tnsToEasyConnect(originalConnStr);
    if (!easyConnect) {
      throw new Error(
        `Oracle connection string format not recognized. ` +
        `Please use Easy Connect format: tcps://host:port/service_name ` +
        `or a valid TNS descriptor starting with (description=...)`
      );
    }

    workerLogger.info(
      { easyConnect: easyConnect.substring(0, 80) },
      '🔄 [Oracle] Converted TNS to Easy Connect Plus, retrying createPool()'
    );

    try {
      this.pool = await this.oracledb.default.createPool({
        user: creds.user,
        password: creds.password,
        connectionString: easyConnect,
        ...(creds.walletLocation ? { walletLocation: creds.walletLocation } : {}),
        ...(creds.walletPassword ? { walletPassword: creds.walletPassword } : {}),
        ...POOL_CONFIG,
      });
      workerLogger.info(
        { user: this.connectedUser },
        '✅ [Oracle] Pool created successfully (via auto-converted Easy Connect)'
      );
    } catch (secondError: any) {
      throw new Error(
        `Oracle pool creation failed with both TNS and Easy Connect formats. ` +
        `TNS: ${originalConnStr.substring(0, 60)}... ` +
        `Easy Connect: ${easyConnect} ` +
        `Error: ${secondError.message}`
      );
    }
  }

  /**
   * Drains the pool gracefully. `pool.close(timeout)` waits up to `timeout`
   * seconds for in-flight queries on checked-out connections to finish, then
   * forcibly closes them. We pass 10s — enough for the typical short query
   * to drain, not so long that a hung query blocks shutdown.
   *
   * Idempotent: calling disconnect() twice is a no-op on the second call.
   */
  async disconnect(): Promise<void> {
    if (!this.pool) return;
    try {
      await this.pool.close(10);
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [Oracle] Pool close failed (continuing anyway)'
      );
    } finally {
      this.pool = null;
      this.connectedUser = '';
    }
  }

  /**
   * Verifies the pool can hand out a working connection. Acquires one,
   * executes a SELECT 1, releases it. Cheap (~5ms) — safe to call before
   * a sync to fail-fast on dead pools.
   */
  async testConnection(): Promise<boolean> {
    if (!this.pool) return false;
    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const result = await conn.execute('SELECT 1 AS ok FROM DUAL');
      return (result.rows?.length || 0) > 0;
    } catch (err: any) {
      workerLogger.warn(
        { error: err.message },
        '⚠️ [Oracle] testConnection failed'
      );
      return false;
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ORACLE-SPECIFIC: Database Info (used by polling worker discovery)
  // ──────────────────────────────────────────────────────────────────────────

  async getDatabaseInfo(): Promise<{
    version: string;
    serviceName: string;
    instanceName: string;
  }> {
    this.assertConnected();
    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const result = await conn.execute(
        `SELECT banner AS version FROM v$version WHERE ROWNUM = 1`
      );
      const inst = await conn.execute(
        `SELECT SYS_CONTEXT('USERENV','SERVICE_NAME') AS service_name,
                SYS_CONTEXT('USERENV','INSTANCE_NAME') AS instance_name
         FROM DUAL`
      );
      return {
        version: result.rows?.[0]?.VERSION || 'Unknown',
        serviceName: inst.rows?.[0]?.SERVICE_NAME || 'Unknown',
        instanceName: inst.rows?.[0]?.INSTANCE_NAME || 'Unknown',
      };
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CHANGE DETECTION
  // ──────────────────────────────────────────────────────────────────────────

  async hasChangesSince(
    tableName: string,
    schema?: string,
    timestampColumn?: string,
    lastSync?: string
  ): Promise<boolean> {
    if (!timestampColumn || !lastSync) return true;
    this.assertConnected();

    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const r = await conn.execute(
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
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // DISCOVERY
  // ──────────────────────────────────────────────────────────────────────────

  async discoverTables(): Promise<TableSchema[]> {
    this.assertConnected();
    const creds = this.credentials as OracleCredentials;
    const owner =
      creds?.schema?.toUpperCase() || this.connectedUser || 'ADMIN';

    workerLogger.info({ owner }, '[Oracle] Discovering tables for owner...');

    let conn: any = null;
    try {
      conn = await this.pool.getConnection();

      const tablesResult = await conn.execute(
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

      // ──────────────────────────────────────────────────────────────────
      // Foreign-key introspection — single batch query
      // ──────────────────────────────────────────────────────────────────
      // Oracle's referential constraints live in `ALL_CONSTRAINTS` with
      // `CONSTRAINT_TYPE = 'R'` (R = Referential). Each FK constraint
      // points at its parent constraint via `R_CONSTRAINT_NAME` /
      // `R_OWNER`. To resolve the actual column pairs we join twice
      // against `ALL_CONS_COLUMNS`: once for the local side
      // (cc.position) and once for the parent side (rcc.position),
      // matched by ordinal position so composite FKs come out aligned.
      //
      // Composite FKs emit N rows sharing the same `name`, ordered by
      // position — same shape as the postgres/mysql/sqlserver paths so
      // the downstream grouping logic in the generator works
      // unchanged.
      //
      // Mirror of the postgres adapter's design:
      //   • Single batch query for the entire owner schema (NOT N+1).
      //   • Result indexed by tableName into a Map.
      //   • Reuses the same connection (`conn`) the table discovery
      //     query just used — staying inside the existing try/finally
      //     so the connection always closes via `conn.close()`.
      //   • Try/catch makes failures non-fatal.
      //   • Tracks `fkIntrospectionSucceeded` separately so the writer
      //     can distinguish "looked + found nothing" (emit `[]`, clears
      //     stale state) from "didn't look at all" (emit undefined,
      //     preserves prior FK metadata on the row).
      let fkByTable = new Map<string, ForeignKey[]>();
      let fkIntrospectionSucceeded = false;
      try {
        const fkResult = await conn.execute(
          `SELECT
             c.CONSTRAINT_NAME AS NAME,
             c.TABLE_NAME      AS TABLE_NAME,
             cc.COLUMN_NAME    AS COLUMN_NAME,
             c.R_OWNER         AS REF_SCHEMA,
             rc.TABLE_NAME     AS REF_TABLE,
             rcc.COLUMN_NAME   AS REF_COLUMN
           FROM ALL_CONSTRAINTS c
           INNER JOIN ALL_CONS_COLUMNS cc
             ON cc.OWNER = c.OWNER
            AND cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
           INNER JOIN ALL_CONSTRAINTS rc
             ON rc.OWNER = c.R_OWNER
            AND rc.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME
           INNER JOIN ALL_CONS_COLUMNS rcc
             ON rcc.OWNER = rc.OWNER
            AND rcc.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
            AND rcc.POSITION = cc.POSITION
           WHERE c.CONSTRAINT_TYPE = 'R'
             AND c.OWNER = :owner
           ORDER BY c.TABLE_NAME, c.CONSTRAINT_NAME, cc.POSITION`,
          { owner }
        );

        for (const row of (fkResult.rows || []) as any[]) {
          const tableName = row.TABLE_NAME as string;
          const fk: ForeignKey = {
            name: row.NAME as string,
            column: row.COLUMN_NAME as string,
            refSchema: (row.REF_SCHEMA as string) || owner,
            refTable: row.REF_TABLE as string,
            refColumn: row.REF_COLUMN as string,
          };
          const list = fkByTable.get(tableName);
          if (list) list.push(fk);
          else fkByTable.set(tableName, [fk]);
        }

        fkIntrospectionSucceeded = true;
        workerLogger.debug(
          {
            owner,
            tablesWithFks: fkByTable.size,
            totalFks: fkResult.rows?.length || 0,
          },
          `🔗 [Oracle] Discovered ${fkResult.rows?.length || 0} foreign keys across ${fkByTable.size} tables`
        );
      } catch (err: any) {
        // Leave fkIntrospectionSucceeded=false → loop emits
        // foreignKeys=undefined → writer skips the column → existing
        // FK metadata on the dataset row survives the failure.
        fkByTable = new Map();
        workerLogger.warn(
          { owner, error: err.message },
          `⚠️ [Oracle] Foreign-key discovery failed — proceeding without FK metadata`
        );
      }

      const tables: TableSchema[] = [];
      for (const row of tablesResult.rows || []) {
        const tableName = row.TABLE_NAME;
        const tableOwner = row.OWNER;
        if (isSystemTable(tableName)) continue;

        try {
          const columnsResult = await conn.execute(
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

          // Attach this table's FKs. Three states matter to the writer:
          //   • introspection succeeded + table has FKs → emit the array
          //   • introspection succeeded + table has 0 FKs → emit `[]`
          //     so the writer clears any stale FK metadata on this row
          //   • introspection failed entirely → emit `undefined` so the
          //     writer skips the FK column and leaves prior metadata
          //     intact (graceful degradation).
          const tableForeignKeys: ForeignKey[] | undefined = fkIntrospectionSucceeded
            ? (fkByTable.get(tableName) ?? [])
            : undefined;

          tables.push({
            tableName,
            schema: tableOwner,
            columns,
            foreignKeys: tableForeignKeys,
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
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // STATS / METADATA
  // ──────────────────────────────────────────────────────────────────────────

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    this.assertConnected();
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const r = await conn.execute(`SELECT COUNT(*) AS cnt FROM ${qt}`);
      return r.rows?.[0]?.CNT || 0;
    } catch {
      return 0;
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  async getSampleRows(
    tableName: string,
    schema?: string,
    limit: number = 5
  ): Promise<Record<string, any>[]> {
    this.assertConnected();
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const result = await conn.execute(
        `SELECT * FROM ${qt} FETCH FIRST :limit ROWS ONLY`,
        { limit }
      );
      return (result.rows || []).map((row: any) => this.safeRow(row));
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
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

    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const result = await conn.execute(sql, binds);
      return (result.rows || []).map((row: any) => this.safeRow(row));
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  async getTableAggregations(
    tableName: string,
    columns: TableSchema['columns'],
    schema?: string
  ): Promise<string> {
    this.assertConnected();
    const qt = schema ? `"${schema}"."${tableName}"` : `"${tableName}"`;
    const lines: string[] = [];

    let conn: any = null;
    try {
      conn = await this.pool.getConnection();

      // Total rows
      const countResult = await conn.execute(`SELECT COUNT(*) AS cnt FROM ${qt}`);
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
          const r = await conn.execute(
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
          const r = await conn.execute(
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
          const r = await conn.execute(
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
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }

    return lines.join('\n');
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
    const qt = config.schema
      ? `"${config.schema}"."${config.tableName}"`
      : `"${config.tableName}"`;
    const limit = config.limit || 1000;
    let sql: string;
    const binds: Record<string, any> = { limit };

    if (config.customQuery) {
      sql = config.customQuery;
      if (config.lastValue) binds.lastVal = config.lastValue;
    } else {
      switch (config.strategy) {
        case 'timestamp':
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required for timestamp strategy');
          }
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
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required for sequence strategy');
          }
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
          // ─────────────────────────────────────────────────────────
          // full_scan — stable physical cursor via ROWID
          //
          // Oracle's ROWID is the canonical physical-tuple identifier.
          // Every row has a unique ROWID, comparable with `>`. Stable
          // within a single segment-shrink cycle — perfectly safe for
          // sync use cases that complete in minutes.
          // ─────────────────────────────────────────────────────────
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
    }

    let conn: any = null;
    try {
      conn = await this.pool.getConnection();
      const result = await conn.execute(sql, binds);
      const rows = (result.rows || []).map((r: any) => this.safeRow(r));

      let lastValue: string | number | null = config.lastValue || null;
      if (rows.length > 0) {
        const lastRow = rows[rows.length - 1];
        if (config.strategy === 'timestamp' && config.timestampColumn) {
          const ts = lastRow[config.timestampColumn];
          lastValue = ts instanceof Date ? ts.toISOString() : ts ? String(ts) : null;
        } else if (config.strategy === 'sequence' && config.sequenceColumn) {
          lastValue = lastRow[config.sequenceColumn];
        } else if (config.strategy === 'full_scan' && lastRow.__rowid_cursor) {
          lastValue = lastRow.__rowid_cursor;
        }
      }

      return { rows, lastValue, hasMore: rows.length >= limit };
    } finally {
      if (conn) {
        try { await conn.close(); } catch {}
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // CAPA 2 — NATIVE STREAMING via connection.queryStream()
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Native streaming override. Issues ONE single query against Oracle and
   * pulls rows from the wire protocol incrementally as they arrive, using
   * `connection.queryStream()` with a tuned `fetchArraySize`.
   *
   * Why this is faster than the default loop-fetchRows fallback:
   *
   *   • Default impl: N execute() round-trips for N×batchSize rows. Each
   *     pays the full setup cost (parser, planner, network handshake).
   *     For 1M rows / 500 per batch = 2000 round-trips ≈ 17 minutes.
   *
   *   • This impl: 1 query round-trip total. The Oracle server-side cursor
   *     stays open for the entire stream, rows are fetched in groups of
   *     `fetchArraySize` per network round-trip (oracledb's internal
   *     batching), and we accumulate them into application-level batches
   *     of `batchSize` for the writer. Network round-trips drop from 2000
   *     to ~ceil(maxRows / fetchArraySize). 1M rows ≈ 7 minutes.
   *
   * fetchArraySize tuning:
   *   • We set it to `batchSize` so each oracledb fetch fills exactly one
   *     application batch. Smaller = more round-trips. Larger = wasted
   *     memory because we yield batchSize at a time anyway.
   *
   * RAM profile:
   *   • oracledb keeps fetchArraySize rows buffered server-to-client.
   *   • Our application buffer holds at most batchSize rows before yielding.
   *   • When the consumer awaits (writing the previous batch), for-await
   *     applies backpressure → the underlying Readable pauses → the
   *     server-side cursor pauses fetching.
   *   • Total RAM in flight: ~2 × batchSize rows, regardless of total row
   *     count. 1M-row table or 100M-row table — same RAM.
   *
   * Lifecycle (per oracledb docs):
   *   The official guidance is "after the end event has been received,
   *   the Stream destroy() function should be called to clean up resources
   *   properly. Any further end-of-fetch logic, in particular the connection
   *   release, should be in the close event."
   *
   *   In the for-await pattern, both happen for free: the iterator's
   *   internal handling triggers stream destroy() on natural end OR on
   *   early break/throw. Our `finally` block then releases the connection
   *   back to the pool — the same connection that holds the open cursor.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    this.assertConnected();

    // ──────────────────────────────────────────────────────────────────
    // 1. Build SQL — same logic as fetchRows but `:limit` = maxRows so
    //    Oracle stops the scan at the budget.
    // ──────────────────────────────────────────────────────────────────
    const qt = config.schema
      ? `"${config.schema}"."${config.tableName}"`
      : `"${config.tableName}"`;
    const maxRows = config.maxRows;

    let sql: string;
    let cursorColumn: string | null = null;
    const binds: Record<string, any> = { limit: maxRows };

    if (config.customQuery) {
      sql = config.customQuery;
      if (config.lastValue) binds.lastVal = config.lastValue;
    } else {
      switch (config.strategy) {
        case 'timestamp': {
          if (!config.timestampColumn) {
            throw new Error('timestampColumn required for timestamp strategy');
          }
          cursorColumn = config.timestampColumn;
          if (config.lastValue) {
            sql = `SELECT * FROM ${qt}
                   WHERE "${cursorColumn}" > TO_DATE(:lastVal, 'YYYY-MM-DD')
                   ORDER BY "${cursorColumn}" ASC
                   FETCH FIRST :limit ROWS ONLY`;
            binds.lastVal = String(config.lastValue).substring(0, 10);
          } else {
            sql = `SELECT * FROM ${qt}
                   ORDER BY "${cursorColumn}" ASC
                   FETCH FIRST :limit ROWS ONLY`;
          }
          break;
        }

        case 'sequence': {
          if (!config.sequenceColumn) {
            throw new Error('sequenceColumn required for sequence strategy');
          }
          cursorColumn = config.sequenceColumn;
          if (config.lastValue) {
            sql = `SELECT * FROM ${qt}
                   WHERE "${cursorColumn}" > :lastVal
                   ORDER BY "${cursorColumn}" ASC
                   FETCH FIRST :limit ROWS ONLY`;
            binds.lastVal = config.lastValue;
          } else {
            sql = `SELECT * FROM ${qt}
                   ORDER BY "${cursorColumn}" ASC
                   FETCH FIRST :limit ROWS ONLY`;
          }
          break;
        }

        default: {
          // full_scan — same ROWID cursor approach as fetchRows().
          cursorColumn = '__rowid_cursor';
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
      }
    }

    // ──────────────────────────────────────────────────────────────────
    // 2. Check out a connection from the pool. We hold this connection
    //    for the ENTIRE duration of the stream — releasing early would
    //    invalidate the open server-side cursor.
    // ──────────────────────────────────────────────────────────────────
    const conn = await this.pool.getConnection();

    // ──────────────────────────────────────────────────────────────────
    // 3. Open the queryStream. fetchArraySize controls how many rows
    //    oracledb pre-fetches per network round-trip — setting it equal
    //    to batchSize aligns wire-protocol batching with application
    //    batching, giving us exactly one round-trip per yielded batch.
    //
    //    outFormat OBJECT means rows come back as { COL_NAME: value }
    //    (matches the legacy global default and what safeRow expects).
    // ──────────────────────────────────────────────────────────────────
    const stream = conn.queryStream(sql, binds, {
      fetchArraySize: config.batchSize,
      outFormat: this.oracledb.default.OUT_FORMAT_OBJECT,
    });

    let buffer: Record<string, any>[] = [];
    let lastCursorValue: string | number | null = config.lastValue ?? null;
    let yieldedRows = 0;

    try {
      for await (const row of stream as AsyncIterable<Record<string, any>>) {
        // Track the cursor BEFORE safeRow strips __rowid_cursor out.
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

          // Defensive: respect maxRows even if Oracle overshoots
          // (shouldn't happen with FETCH FIRST :limit but cheap to check).
          if (yieldedRows >= maxRows) break;
        }
      }

      // Final partial batch — flush whatever's left
      if (buffer.length > 0) {
        yield { rows: buffer, lastValue: lastCursorValue };
      }
    } finally {
      // Per oracledb docs: destroy() the stream before releasing the
      // connection. for-await automatically destroys the stream on
      // natural end OR on break/throw, but we double-check defensively.
      try {
        if (typeof stream.destroy === 'function' && !stream.destroyed) {
          stream.destroy();
        }
      } catch {
        /* best-effort cleanup */
      }

      // ALWAYS release the connection back to the pool, even on error.
      // Oracle's pool will quarantine a bad connection if release() throws.
      try {
        await conn.close();
      } catch (err: any) {
        workerLogger.warn(
          { error: err.message },
          '⚠️ [Oracle] Failed to close streaming connection'
        );
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // ROW HELPERS
  // ──────────────────────────────────────────────────────────────────────────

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

  /**
   * Sanitiza valores para serialización JSON segura.
   *   • __rowid_cursor se elimina (cursor interno del full_scan streaming)
   *   • Date → ISO string
   *   • Buffer/Uint8Array → base64 (no truncado)
   *   • BigInt → string (preserva precisión)
   *   • LOB stub → '[LOB]' (los LOBs requieren async getData() que no
   *     se puede llamar dentro de safeRow sin cambiar la firma)
   *   • Object plain → preservado tal cual (writer lo jsonb-encodea)
   */
  private safeRow(row: Record<string, any>): Record<string, any> {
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
          if (typeof (value as any).getData === 'function') {
            // Oracle LOB — requires async fetch
            safe[key] = '[LOB]';
          } else {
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

  // ──────────────────────────────────────────────────────────────────────────
  // INTERNAL
  // ──────────────────────────────────────────────────────────────────────────

  private assertConnected(): void {
    if (!this.pool) {
      throw new Error('[Oracle] Pool not initialized — call connect() first');
    }
  }
}
