// ═══════════════════════════════════════════════════════════════════
// lib/services/oracle/schema.ts — Fase 18.1
//
// Schema introspection for Oracle Database via `oracledb` driver
// (thin mode by default). Tres capabilities expuestas:
//
//   · listSchemas(creds)
//       Lista user schemas (= owners). Filtra system users (SYS, SYSTEM,
//       OUTLN, etc.). Sort alphabetic asc.
//       Query: ALL_USERS.
//
//   · listTables(creds, schema, opts?)
//       Lista TABLE + VIEW del owner. UNION ALL_TABLES + ALL_VIEWS para
//       resource discovery completo. `opts.tableTypes` permite filtrar.
//       Sort alphabetic asc.
//       Query: ALL_TABLES UNION ALL_VIEWS, parametrized por `:owner`.
//
//   · getTableSchema(creds, schema, table)
//       Devuelve metadata + columns con tipos Oracle nativos resueltos +
//       identity column + primary key. 3 round-trips desde día 1
//       (lección cross-fase 16.6 M.5 / 17.6 M.4):
//         1. PREFLIGHT — UNION ALL_TABLES + ALL_VIEWS para confirmar
//            existencia + capturar tableType real
//         2. ALL_TAB_COLUMNS — todo column metadata inline (incluye
//            DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE,
//            NULLABLE, IDENTITY_COLUMN — 12c+, DATA_DEFAULT)
//         3. ALL_CONSTRAINTS ⨝ ALL_CONS_COLUMNS — PK cols ordered por
//            POSITION (composite-aware)
//
// Schema source: explicit (Oracle es schema-on-write strict)
// ──────────────────────────────────────────────────────────
// Oracle columns tienen tipos enforced por el server. ALL_TAB_COLUMNS
// retorna `DATA_TYPE` (uppercase, ej. 'NUMBER', 'VARCHAR2') + métadata
// adicional (DATA_LENGTH, DATA_PRECISION, DATA_SCALE). Compound types
// (TIMESTAMP WITH TIME ZONE, etc.) se reportan como single string —
// requiere prefix-match para resolver al native type catalog.
//
// Schema = Owner concept
// ──────────────────────
// Oracle NO tiene "databases" distintos como MySQL/Mssql. La instancia
// es una; los "schemas" son los users/owners (= cuentas con objects
// asignados). `listSchemas` query a ALL_USERS. Locator chain UI 2-level
// (schema → table) vs 3-level (database → schema → table) de los otros.
//
// Identity capture (Fase 18.4 Path A baseline)
// ────────────────────────────────────────────
// Oracle 12c+ soporta `GENERATED [ALWAYS|BY DEFAULT] AS IDENTITY`.
// ALL_TAB_COLUMNS expone `IDENTITY_COLUMN = 'YES'` para flag. Path A
// implementation viene Fase 18.2: `INSERT INTO t (...) VALUES (...)
// RETURNING <pk> INTO :__externalId__` con bind output mode `BIND_OUT`.
// 11g sin IDENTITY usa sequence+trigger — fallback a PK echoback.
//
// Auth (paridad executor + polling adapter)
// ─────────────────────────────────────────
//   · `creds.connectionString` (TNS descriptor o Easy Connect tcps://...)
//   · `creds.host` + `creds.port` + `creds.serviceName`/`creds.sid`
//     (alternativa structured — buildConnectionString lo arma)
//   · `creds.user` (mapped a UPPER en queries vs ALL_USERS)
//   · `creds.password`
//   · `creds.walletLocation` + `creds.walletPassword` (mTLS para ATP/ADW)
//   · `creds.ssl` (boolean — TLS encryption hint)
//
// TNS auto-parse fallback (NJS-515)
// ──────────────────────────────────
// Oracle Cloud entrega TNS descriptors como `(description=(retry_count=
// 20)...)`. El thin driver de oracledb 6+ los soporta en mayoría, pero
// ciertos entornos (Vercel edge, Node sin Oracle Client) hit NJS-515.
// Fallback: extraer protocol/host/port/service_name del descriptor y
// re-intentar con Easy Connect Plus (`tcps://host:port/service`).
// Pattern portado del polling adapter [oracle-adapter.ts] sin
// duplicación lógica core — convergencia futura via shared module
// si se materializa el necesidad cross-service.
//
// LOB auto-materialize
// ────────────────────
// Oracle LOBs (CLOB/BLOB/NCLOB) por default vienen como Lob stub que
// requiere async `getData()`. Para schema queries, los rows nunca
// contienen LOBs (system tables son varchar). El handshake adapter
// Fase 18.4 setea `oracledb.fetchAsString = [oracledb.CLOB]` y
// `fetchAsBuffer = [oracledb.BLOB]` globalmente para auto-materialize
// — schema layer NO lo hace para evitar side effects en el process global.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';

const ORA = 'oracle:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface OracleSchemaInfo {
  /** Owner / username (uppercase as Oracle stores it). */
  name:               string;
  /** Default tablespace (ej. 'USERS'). */
  defaultTablespace?: string;
  /** Account creation date (ISO). */
  created?:           string;
}

export interface OracleTableInfo {
  /** Table or view name (uppercase). */
  name:        string;
  /** Owner (uppercase). */
  schema:      string;
  /** 'TABLE' | 'VIEW'. */
  tableType:   'TABLE' | 'VIEW';
  /** Estimated row count from ALL_TABLES.NUM_ROWS. Undefined para VIEWs. */
  estimatedRows?: number;
}

/**
 * Native types canonical set. ALL_TAB_COLUMNS DATA_TYPE column reports
 * compound types as single strings (ej. 'TIMESTAMP(6) WITH TIME ZONE'),
 * que collapse aquí a una clave fija para mapeo al catalog handshake.
 */
export type OracleNativeType =
  // Numeric (5)
  | 'number' | 'integer' | 'float' | 'binary_float' | 'binary_double'
  // String single-byte (3)
  | 'char' | 'varchar2' | 'long'
  // String UTF-16 (2)
  | 'nchar' | 'nvarchar2'
  // LOB (4)
  | 'clob' | 'nclob' | 'blob' | 'bfile'
  // Binary (2)
  | 'raw' | 'long_raw'
  // Temporal (6)
  | 'date' | 'timestamp' | 'timestamp_with_tz' | 'timestamp_with_local_tz'
  | 'interval_year_to_month' | 'interval_day_to_second'
  // Identifiers (2)
  | 'rowid' | 'urowid'
  // Other (4)
  | 'xmltype' | 'json' | 'boolean' | 'vector'
  // Spatial umbrella (1)
  | 'sdo_geometry';

export interface OracleColumnInfo {
  /** Column name (uppercase as Oracle stores it). */
  name:                 string;
  /** 1-indexed column position. */
  ordinalPosition:      number;
  /** Canonical Oracle data type (lowercase, post-normalize). */
  dataType:             OracleNativeType;
  /** Namespaced — ej. 'oracle:varchar2'. */
  nativeType:           string;
  /**
   * Raw DATA_TYPE from ALL_TAB_COLUMNS (uppercase, includes precision
   * suffix when present, ej. 'TIMESTAMP(6) WITH TIME ZONE'). Útil para
   * UI display y debug — preserves the server's verbatim type label.
   */
  rawDataType:          string;
  /** True si la column acepta NULL. */
  nullable:             boolean;
  /** Length para char/varchar2/raw (DATA_LENGTH bytes). */
  characterMaxLength?:  number;
  /** Precision para number/float/binary_float/binary_double (DATA_PRECISION). */
  numericPrecision?:    number;
  /** Scale para number (DATA_SCALE). */
  numericScale?:        number;
  /** Default value declaration raw (ej. 'SYSDATE', 'NULL', '0'). */
  columnDefault?:       string;
  /** True si IDENTITY_COLUMN = 'YES' (Oracle 12c+ GENERATED AS IDENTITY). */
  isIdentity:           boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:         boolean;
}

export interface OracleTableSchema {
  schema:           string;
  table:            OracleTableInfo;
  columns:          OracleColumnInfo[];
  /** Primary key column names (ordered, accurate para composite PKs). */
  primaryKey:       string[];
  /**
   * Identity column name (max 1 per table en 12c+). Cuando presente, es
   * el target preferido para Path A `RETURNING <col> INTO :__externalId__`
   * en el adapter Fase 18.2.
   */
  identityColumn?:  string;
}

export interface ListTablesOptions {
  /** Tipos a incluir. Default ['TABLE', 'VIEW']. */
  tableTypes?: ReadonlyArray<'TABLE' | 'VIEW'>;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — Oracle DATA_TYPE → namespaced
// ────────────────────────────────────────────────────────────────────

const KNOWN_BASE_TYPES: ReadonlyMap<string, OracleNativeType> = new Map([
  // Numeric
  ['number', 'number'],
  ['integer', 'integer'],
  ['int', 'integer'],
  ['smallint', 'integer'],
  ['numeric', 'number'],
  ['decimal', 'number'],
  ['dec', 'number'],
  ['float', 'float'],
  ['real', 'float'],
  ['double precision', 'float'],
  ['binary_float', 'binary_float'],
  ['binary_double', 'binary_double'],

  // String single-byte
  ['char', 'char'],
  ['character', 'char'],
  ['varchar', 'varchar2'],          // Oracle treats VARCHAR as VARCHAR2
  ['varchar2', 'varchar2'],
  ['long', 'long'],

  // String UTF-16
  ['nchar', 'nchar'],
  ['national character', 'nchar'],
  ['national char', 'nchar'],
  ['nvarchar2', 'nvarchar2'],
  ['national character varying', 'nvarchar2'],
  ['national char varying', 'nvarchar2'],
  ['nchar varying', 'nvarchar2'],

  // LOB
  ['clob', 'clob'],
  ['nclob', 'nclob'],
  ['blob', 'blob'],
  ['bfile', 'bfile'],

  // Binary
  ['raw', 'raw'],
  ['long raw', 'long_raw'],

  // Temporal — base
  ['date', 'date'],

  // Identifiers
  ['rowid', 'rowid'],
  ['urowid', 'urowid'],

  // Other
  ['xmltype', 'xmltype'],
  ['json', 'json'],
  ['boolean', 'boolean'],
  ['vector', 'vector'],
  ['sdo_geometry', 'sdo_geometry'],
]) as ReadonlyMap<string, OracleNativeType>;

/**
 * Mapea un Oracle data type a `oracle:<canonical>`. Maneja compound
 * types (TIMESTAMP WITH TIME ZONE, INTERVAL YEAR TO MONTH, etc.) via
 * normalization heuristics. Returns null si el tipo no está supported.
 *
 * Examples:
 *   'NUMBER'                              → 'oracle:number'
 *   'VARCHAR2'                            → 'oracle:varchar2'
 *   'TIMESTAMP(6)'                        → 'oracle:timestamp'
 *   'TIMESTAMP(6) WITH TIME ZONE'         → 'oracle:timestamp_with_tz'
 *   'TIMESTAMP(6) WITH LOCAL TIME ZONE'   → 'oracle:timestamp_with_local_tz'
 *   'INTERVAL YEAR(2) TO MONTH'           → 'oracle:interval_year_to_month'
 *   'INTERVAL DAY(2) TO SECOND(6)'        → 'oracle:interval_day_to_second'
 *   'LONG RAW'                            → 'oracle:long_raw'
 */
export function oracleTypeToNativeKey(dataType: string): string | null {
  if (typeof dataType !== 'string') return null;
  const t = dataType.trim().toLowerCase();
  if (!t) return null;

  // ── Compound temporal types ───────────────────────────────────────
  // Strip optional precision suffix `(N)` first to simplify matching.
  // 'timestamp(6) with time zone' → 'timestamp with time zone'
  const stripped = t.replace(/\(\d+(?:,\s*\d+)?\)/g, '').replace(/\s+/g, ' ').trim();

  if (stripped.startsWith('timestamp')) {
    if (stripped.includes('with local time zone')) return `${ORA}timestamp_with_local_tz`;
    if (stripped.includes('with time zone'))       return `${ORA}timestamp_with_tz`;
    return `${ORA}timestamp`;
  }
  if (stripped.startsWith('interval ')) {
    if (stripped.includes('year') && stripped.includes('to month'))  return `${ORA}interval_year_to_month`;
    if (stripped.includes('day')  && stripped.includes('to second')) return `${ORA}interval_day_to_second`;
    return null; // unrecognized interval flavor
  }

  // ── Direct lookup (post-strip) ────────────────────────────────────
  const direct = KNOWN_BASE_TYPES.get(stripped);
  if (direct) return `${ORA}${direct}`;

  // ── Direct lookup raw (some types include parens but are atomic) ──
  const raw = KNOWN_BASE_TYPES.get(t);
  if (raw) return `${ORA}${raw}`;

  return null;
}

// ────────────────────────────────────────────────────────────────────
// Identifier validation — defensive guard sobre schema/table names
// ────────────────────────────────────────────────────────────────────

/**
 * Oracle identifier rules: 1-128 chars (12.2+; 11g cap era 30). Permitted:
 * letras (case-insensitive, server normaliza a uppercase cuando unquoted),
 * dígitos, `_`, `$`, `#`. First char DEBE ser letra.
 *
 * El owner/table name NO se puede parametrizar en queries DDL/some queries
 * que aceptan literal en clauses, así que validamos strict — cualquier
 * crafted name con `;`, comments, espacios, etc. es rejected. Rules
 * paridad with polling adapter.
 */
export function isValidOracleIdentifier(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 128) return false;
  return /^[A-Za-z][A-Za-z0-9_$#]{0,127}$/.test(name);
}

/**
 * Double-quote escape un identifier (ej. `name` → `"NAME"`). Doblamos
 * `"` literal con `""` doubling — paralelo Mssql `]]` y MySQL `` `` ``.
 *
 * Note: NO normalizamos a uppercase aquí. Oracle convention es store
 * uppercase para unquoted, pero si el caller pasa lowercase y queremos
 * que matchee ALL_TABLES (que stores uppercase), debe upper-case
 * desde el call-site. Esta función solo escapa.
 */
export function doubleQuoteEscape(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

// ────────────────────────────────────────────────────────────────────
// TNS descriptor parsing — re-exported from shared module Fase 26
// ────────────────────────────────────────────────────────────────────
// Pre-Fase 26 estaban implementados aquí inline + duplicados en
// `lib/workers/adapters/database/oracle-adapter.ts`. Refactor extracted
// a `connection-utils.ts` (single source of truth, drift prevention).
// Re-export para back-compat con callers existentes (handshake adapter,
// executor, tester) — same shape, same regex, same returns.

import {
  parseTNSDescriptor,
  tnsToEasyConnect,
  type ParsedTNS,
} from './connection-utils';

export { parseTNSDescriptor, tnsToEasyConnect };
export type { ParsedTNS };

// ────────────────────────────────────────────────────────────────────
// Connection plumbing — buildConfig + executeSchemaQuery
// ────────────────────────────────────────────────────────────────────

/**
 * Build oracledb connection config desde credentials. Resolves connection
 * string en este orden:
 *   1. `creds.connectionString` (puede ser TNS o Easy Connect)
 *   2. host + port + serviceName → Easy Connect `host:port/service`
 *   3. host + port + sid → TNS descriptor con SID
 *   4. host (default 'localhost') + port (default 1521) + 'ORCL' fallback
 *
 * Wallet support para ATP/ADW (mTLS): incluye walletLocation/walletPassword
 * cuando presentes en creds.
 */
export function buildConnectionConfig(
  creds: ServiceCredentials,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    user:     String(creds.user || creds.username || ''),
    password: String(creds.password || ''),
    connectString: buildConnectionString(creds),
  };

  if (creds.walletLocation) {
    config.walletLocation = String(creds.walletLocation);
  }
  if (creds.walletPassword) {
    config.walletPassword = String(creds.walletPassword);
  }

  return config;
}

/**
 * Resolve connection string desde credentials structured fields.
 * Exportado para testing — el driver consume el resultado opaque.
 */
export function buildConnectionString(creds: ServiceCredentials): string {
  if (typeof creds.connectionString === 'string' && creds.connectionString.trim()) {
    return creds.connectionString.trim();
  }
  const host = String(creds.host || 'localhost');
  const port = parseInt(String(creds.port ?? 1521), 10) || 1521;
  if (creds.serviceName) return `${host}:${port}/${String(creds.serviceName)}`;
  if (creds.sid) {
    return `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SID=${String(creds.sid)})))`;
  }
  return `${host}:${port}/ORCL`;
}

/**
 * Race close con 2s timeout. Lección 17.6 M.9 — `connection.close()`
 * puede colgar serverless si la red hace hang. Errores en close se
 * silencian (no son recovery-actionable).
 */
async function closeConnSafely(conn: any, timeoutMs: number = 2000): Promise<void> {
  if (!conn) return;
  try {
    await Promise.race([
      conn.close(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // ignore — close errors are not recoverable
  }
}

/**
 * Internal helper — abre connection, ejecuta query parametrizada,
 * cierra connection. Per-call connection (paridad executor, serverless-
 * friendly).
 *
 * Inputs binding via `:name` named placeholders (oracledb native syntax,
 * paralelo Mssql `@name`). Critical defensa contra SQL injection —
 * values nunca concat al SQL.
 *
 * Auto-fallback NJS-515: si el thin driver rechaza un TNS descriptor,
 * se re-intenta con Easy Connect equivalente (single retry max).
 */
async function executeSchemaQuery<T = Record<string, unknown>>(
  creds:  ServiceCredentials,
  query:  string,
  inputs: Record<string, unknown> = {},
): Promise<T[]> {
  const oracledb: any = await import('oracledb');
  const driver = oracledb.default ?? oracledb;
  const config = buildConnectionConfig(creds);

  let conn: any = null;
  try {
    try {
      conn = await driver.getConnection(config);
    } catch (err: any) {
      // NJS-515: TNS format rejected by thin driver. Auto-convert to
      // Easy Connect Plus and retry once. Other errors propagate.
      if (!err?.message?.includes('NJS-515')) throw err;
      const ec = tnsToEasyConnect(String(config.connectString));
      if (!ec) throw err;
      conn = await driver.getConnection({ ...config, connectString: ec });
    }

    const result = await conn.execute(query, inputs, {
      outFormat: driver.OUT_FORMAT_OBJECT ?? 4002,
      autoCommit: true,
    });
    const rows = (result?.rows ?? []) as T[];
    return Array.isArray(rows) ? rows : [];
  } finally {
    await closeConnSafely(conn);
  }
}

// ────────────────────────────────────────────────────────────────────
// Public — listSchemas (= owners)
// ────────────────────────────────────────────────────────────────────

/**
 * System users incluidos (NEVER user data). Combina: Oracle base, feature
 * subsystems, APEX stack, y prefixes Oracle Cloud (`C##*` common-users
 * en CDB/PDB containers, `ADB*`/`GG*` en ADW/ATP).
 */
const SYSTEM_USERS_EXACT: ReadonlySet<string> = new Set<string>([
  // Base
  'SYS', 'SYSTEM', 'SYSAUX', 'OUTLN', 'DBSNMP', 'AUDSYS',
  'GSMADMIN_INTERNAL', 'GSMUSER', 'GSMCATUSER',
  // Feature subsystems
  'ANONYMOUS', 'APPQOSSYS', 'CTXSYS', 'DBSFWUSER', 'DIP',
  'DVF', 'DVSYS', 'GGSYS', 'LBACSYS', 'MDDATA', 'MDSYS',
  'OJVMSYS', 'ORDDATA', 'ORDPLUGINS', 'ORDSYS',
  'REMOTE_SCHEDULER_AGENT', 'SI_INFORMTN_SCHEMA',
  'SYSBACKUP', 'SYSDG', 'SYSKM', 'SYSRAC',
  'WMSYS', 'XDB', 'XS$NULL', 'OLAPSYS', 'FLOWS_FILES',
  // APEX stack
  'APEX_PUBLIC_USER', 'APEX_REST_PUBLIC_USER',
  'APEX_LISTENER', 'APEX_INSTANCE_ADMIN_USER',
  // Oracle Cloud (ATP/ADW)
  'GGADMIN', 'ADBSNMP', 'ADBADMIN',
  // Spatial
  'SPATIAL_CSW_ADMIN_USR', 'SPATIAL_WFS_ADMIN_USR',
]);

const SYSTEM_USERS_PREFIXES: ReadonlyArray<string> = [
  'APEX_',     // APEX_220100, APEX_230100, etc. — version-specific schemas
  'C##',       // common-users en CDB containers
];

function isSystemUser(name: string): boolean {
  if (SYSTEM_USERS_EXACT.has(name)) return true;
  return SYSTEM_USERS_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * Lista user schemas (= owners). Filtra system users. Sort alphabetic asc.
 *
 * Note: Oracle stores usernames uppercase by default. Para consistency
 * downstream, todas las queries usan UPPER(:owner) cuando comparan, y
 * el caller debe pasar el name uppercase si quiere match exacto.
 */
export async function listSchemas(
  creds: ServiceCredentials,
): Promise<OracleSchemaInfo[]> {
  const rows = await executeSchemaQuery<{
    USERNAME:           string;
    DEFAULT_TABLESPACE?: string;
    CREATED?:           Date | string;
  }>(
    creds,
    `SELECT USERNAME, DEFAULT_TABLESPACE, CREATED
       FROM ALL_USERS
       ORDER BY USERNAME ASC`,
  );

  return rows
    .map((r) => ({
      name:              String(r.USERNAME),
      defaultTablespace: typeof r.DEFAULT_TABLESPACE === 'string' ? r.DEFAULT_TABLESPACE : undefined,
      created:           r.CREATED instanceof Date ? r.CREATED.toISOString()
                        : typeof r.CREATED === 'string' ? r.CREATED : undefined,
    }))
    .filter((s) => !isSystemUser(s.name));
}

// ────────────────────────────────────────────────────────────────────
// Public — listTables
// ────────────────────────────────────────────────────────────────────

/**
 * Tables/views system prefixes. Filtramos para evitar exposing internals
 * a los usuarios (recycle bin BIN$, materialized view logs MLOG$, etc.).
 * Lista canonical heredada del polling adapter.
 */
const SYSTEM_TABLE_PREFIXES: ReadonlyArray<string> = [
  'SYS_', 'MLOG$', 'RUPD$', 'BIN$', 'DBTOOLS$', 'AQ$',
  'LOGMNR', 'ROLLING$', 'SCHEDULER$', 'REDO_',
  'DR$', 'LOGSTDBY$', 'OL$', 'HELP',
];

function isSystemTable(name: string): boolean {
  return SYSTEM_TABLE_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * Lista TABLE + VIEW del owner. Sort alphabetic asc, filtra system
 * prefixes. UNION ALL_TABLES + ALL_VIEWS para resource discovery
 * complete — ALL_TAB_COLUMNS funciona para ambos types.
 */
export async function listTables(
  creds:  ServiceCredentials,
  schema: string,
  opts?:  ListTablesOptions,
): Promise<OracleTableInfo[]> {
  if (!schema) throw new Error('Oracle listTables: schema is required');
  if (!isValidOracleIdentifier(schema)) {
    throw new Error(`Oracle listTables: invalid schema name '${schema}'`);
  }

  const rows = await executeSchemaQuery<{
    TABLE_NAME:      string;
    OWNER:           string;
    TABLE_TYPE:      string;
    ESTIMATED_ROWS?: number;
  }>(
    creds,
    `SELECT t.TABLE_NAME AS TABLE_NAME,
            t.OWNER       AS OWNER,
            'TABLE'       AS TABLE_TYPE,
            NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
       FROM ALL_TABLES t
       WHERE t.OWNER = :owner
     UNION ALL
     SELECT v.VIEW_NAME AS TABLE_NAME,
            v.OWNER     AS OWNER,
            'VIEW'      AS TABLE_TYPE,
            NULL        AS ESTIMATED_ROWS
       FROM ALL_VIEWS v
       WHERE v.OWNER = :owner
       ORDER BY TABLE_NAME ASC`,
    { owner: schema.toUpperCase() },
  );

  const allowedTypes = new Set<string>(opts?.tableTypes ?? ['TABLE', 'VIEW']);

  return rows
    .filter((r) => allowedTypes.has(String(r.TABLE_TYPE).toUpperCase()))
    .filter((r) => !isSystemTable(String(r.TABLE_NAME)))
    .map((r) => ({
      name:      String(r.TABLE_NAME),
      schema:    String(r.OWNER),
      tableType: String(r.TABLE_TYPE).toUpperCase() as 'TABLE' | 'VIEW',
      ...(typeof r.ESTIMATED_ROWS === 'number' && r.ESTIMATED_ROWS > 0
          ? { estimatedRows: r.ESTIMATED_ROWS }
          : {}),
    }));
}

// ────────────────────────────────────────────────────────────────────
// Public — getTableSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Devuelve metadata + columns + identity + PK. 3 round-trips:
 *
 *   1. PREFLIGHT — UNION ALL_TABLES + ALL_VIEWS
 *      Confirma existencia + captura `tableType` real ('TABLE' | 'VIEW').
 *      Sin esto el descriptor downstream hardcodearía 'TABLE' breaking
 *      VIEW gating (lección cross-fase 16.6 M.5 / 17.6 M.4 — preventiva
 *      desde día 1).
 *
 *   2. ALL_TAB_COLUMNS — todo column metadata inline
 *      Incluye DATA_TYPE, DATA_LENGTH, DATA_PRECISION, DATA_SCALE,
 *      NULLABLE, IDENTITY_COLUMN (12c+), DATA_DEFAULT.
 *
 *   3. ALL_CONSTRAINTS ⨝ ALL_CONS_COLUMNS — PK cols ordered
 *      Composite-aware via `ORDER BY POSITION ASC`. NO usamos un
 *      shortcut single-column heuristic — composite PKs se entregan
 *      ordered correctamente para Path A pinning downstream.
 *
 * Identity column: detectado vía `IDENTITY_COLUMN = 'YES'` en
 * ALL_TAB_COLUMNS (Oracle 12c+). En 11g (legacy) este column no existe;
 * el query devuelve null y se ignora — fallback a sequence+trigger
 * pattern queda fuera de scope handshake (governed-only).
 */
export async function getTableSchema(
  creds:  ServiceCredentials,
  schema: string,
  table:  string,
): Promise<OracleTableSchema> {
  if (!schema) throw new Error('Oracle getTableSchema: schema is required');
  if (!table)  throw new Error('Oracle getTableSchema: table is required');
  if (!isValidOracleIdentifier(schema)) {
    throw new Error(`Oracle getTableSchema: invalid schema name '${schema}'`);
  }
  if (!isValidOracleIdentifier(table)) {
    throw new Error(`Oracle getTableSchema: invalid table name '${table}'`);
  }

  const ownerUpper = schema.toUpperCase();
  const tableUpper = table.toUpperCase();

  // 1. Preflight: existence + tableType
  const tableRows = await executeSchemaQuery<{
    TABLE_NAME:      string;
    OWNER:           string;
    TABLE_TYPE:      string;
    ESTIMATED_ROWS?: number;
  }>(
    creds,
    `SELECT t.TABLE_NAME AS TABLE_NAME,
            t.OWNER       AS OWNER,
            'TABLE'       AS TABLE_TYPE,
            NVL(t.NUM_ROWS, 0) AS ESTIMATED_ROWS
       FROM ALL_TABLES t
       WHERE t.OWNER = :owner AND t.TABLE_NAME = :tname
     UNION ALL
     SELECT v.VIEW_NAME AS TABLE_NAME,
            v.OWNER     AS OWNER,
            'VIEW'      AS TABLE_TYPE,
            NULL        AS ESTIMATED_ROWS
       FROM ALL_VIEWS v
       WHERE v.OWNER = :owner AND v.VIEW_NAME = :tname`,
    { owner: ownerUpper, tname: tableUpper },
  );
  if (tableRows.length === 0) {
    throw new Error(`Oracle getTableSchema: table '${schema}.${table}' not found`);
  }
  const tableMeta = tableRows[0]!;
  const tableType = String(tableMeta.TABLE_TYPE).toUpperCase() === 'VIEW' ? 'VIEW' : 'TABLE';

  // 2. Columns
  const columnRows = await executeSchemaQuery<{
    COLUMN_NAME:      string;
    COLUMN_ID:        number;
    DATA_TYPE:        string;
    DATA_LENGTH?:     number;
    DATA_PRECISION?:  number;
    DATA_SCALE?:      number;
    NULLABLE:         string;
    IDENTITY_COLUMN?: string;
    DATA_DEFAULT?:    string;
  }>(
    creds,
    `SELECT COLUMN_NAME, COLUMN_ID, DATA_TYPE,
            DATA_LENGTH, DATA_PRECISION, DATA_SCALE,
            NULLABLE, IDENTITY_COLUMN, DATA_DEFAULT
       FROM ALL_TAB_COLUMNS
       WHERE OWNER = :owner AND TABLE_NAME = :tname
       ORDER BY COLUMN_ID ASC`,
    { owner: ownerUpper, tname: tableUpper },
  );

  // 3. Primary key columns (composite-aware)
  const pkRows = await executeSchemaQuery<{ COLUMN_NAME: string; POSITION: number }>(
    creds,
    `SELECT cc.COLUMN_NAME, cc.POSITION
       FROM ALL_CONSTRAINTS c
       JOIN ALL_CONS_COLUMNS cc
         ON cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
        AND cc.OWNER = c.OWNER
       WHERE c.CONSTRAINT_TYPE = 'P'
         AND c.OWNER = :owner
         AND c.TABLE_NAME = :tname
       ORDER BY cc.POSITION ASC`,
    { owner: ownerUpper, tname: tableUpper },
  );
  const primaryKey = pkRows.map((r) => String(r.COLUMN_NAME));
  const pkSet = new Set(primaryKey);

  let identityColumn: string | undefined;
  const columns: OracleColumnInfo[] = columnRows.map((r) => {
    const rawDataType = String(r.DATA_TYPE);
    const native = oracleTypeToNativeKey(rawDataType);
    const colName = String(r.COLUMN_NAME);
    const isIdentity = String(r.IDENTITY_COLUMN ?? '').toUpperCase() === 'YES';
    if (isIdentity && !identityColumn) identityColumn = colName;

    // Resolve canonical dataType from native key (post-normalization).
    // Fallback preserva raw lowercase when unrecognized.
    const dataType = (native ? native.slice(ORA.length) : rawDataType.toLowerCase()) as OracleNativeType;

    const out: OracleColumnInfo = {
      name:            colName,
      ordinalPosition: Number(r.COLUMN_ID),
      dataType,
      nativeType:      native ?? `${ORA}${rawDataType.toLowerCase()}`,
      rawDataType,
      nullable:        String(r.NULLABLE).toUpperCase() === 'Y',
      isIdentity,
      isPrimaryKey:    pkSet.has(colName),
    };
    if (typeof r.DATA_LENGTH === 'number')    out.characterMaxLength = r.DATA_LENGTH;
    if (typeof r.DATA_PRECISION === 'number') out.numericPrecision   = r.DATA_PRECISION;
    if (typeof r.DATA_SCALE === 'number')     out.numericScale       = r.DATA_SCALE;
    if (typeof r.DATA_DEFAULT === 'string') {
      const trimmedDefault = r.DATA_DEFAULT.trim();
      if (trimmedDefault) out.columnDefault = trimmedDefault;
    }
    return out;
  });

  return {
    schema:  ownerUpper,
    table: {
      name:      tableUpper,
      schema:    ownerUpper,
      tableType,
      ...(typeof tableMeta.ESTIMATED_ROWS === 'number' && tableMeta.ESTIMATED_ROWS > 0
          ? { estimatedRows: tableMeta.ESTIMATED_ROWS }
          : {}),
    },
    columns,
    primaryKey,
    ...(identityColumn ? { identityColumn } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para el adapter Fase 18.2
// ────────────────────────────────────────────────────────────────────

export { closeConnSafely };
