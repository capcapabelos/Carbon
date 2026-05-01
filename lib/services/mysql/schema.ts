// ═══════════════════════════════════════════════════════════════════
// lib/services/mysql/schema.ts — Fase 17.1
//
// Schema introspection for MySQL via `mysql2/promise` driver.
// Three capabilities expuestas:
//
//   · listDatabases(creds)
//       Lista user databases (filtra system: mysql/information_schema/
//       performance_schema/sys). Sort alphabetic asc.
//       Query: `INFORMATION_SCHEMA.SCHEMATA`.
//
//   · listTables(creds, database, opts?)
//       Lista BASE TABLE + VIEW del database. `opts.tableTypes` permite
//       filtrar. Sort alphabetic asc.
//       Query: `INFORMATION_SCHEMA.TABLES` parametrized por `?`.
//
//   · getTableSchema(creds, database, table)
//       Devuelve metadata + columns con tipos + identity (EXTRA=
//       'auto_increment') + primary key + unsigned variants. 2 round-
//       trips:
//         1. INFORMATION_SCHEMA.COLUMNS — todo inline (incluye COLUMN_KEY,
//            EXTRA, COLUMN_TYPE para unsigned detection)
//         2. INFORMATION_SCHEMA.KEY_COLUMN_USAGE ⨝ TABLE_CONSTRAINTS — PK
//            cols ordenados (necesario para composite PK accurate vs
//            COLUMN_KEY='PRI' que solo marca first column)
//
// Schema source: explicit (MySQL es schema-on-write strict)
// ──────────────────────────────────────────────────────────
// MySQL columns tienen tipos enforced por el server. INFORMATION_SCHEMA
// retorna `DATA_TYPE` (lowercase, ej. 'int', 'varchar') + `COLUMN_TYPE`
// (full declaration, ej. 'int unsigned', 'varchar(255)'). Sin inferencia
// tipo Excel/Sheets.
//
// Identity capture (Fase 17.4 Path A baseline)
// ────────────────────────────────────────────
// MySQL no tiene `OUTPUT inserted.<col>` clause como T-SQL. La captura
// de IDENTITY (auto-increment value) viene del driver field
// `result.insertId` post-INSERT — single roundtrip, no multi-statement
// requirement. El schema layer surface `isAutoIncrement` flag por column
// para que el adapter Fase 17.3 sepa qué column omitir del INSERT (y
// post-INSERT lo capture from result).
//
// Auth (paridad executor)
// ───────────────────────
//   · `creds.host`     (default 'localhost')
//   · `creds.port`     (default 3306)
//   · `creds.user`
//   · `creds.password`
//   · `creds.database` (initial DB; override per-call)
//   · `creds.ssl`      (boolean — TLS encryption)
//
// Database scoping
// ────────────────
// Las queries de tables/columns dependen del database activo. Connection
// config override `database` desde el llamado, vs depender de `USE
// `<db>`` que no es parametrizable. Validamos identifier strict
// (isValidMysqlIdentifier) — defense-in-depth contra injection.
//
// `multipleStatements: false`
// ──────────────────────────
// Force baseline en TODOS los pools — security guardrail. Refuerza el
// `;` mid-query reject del injection guard (Fase 17.3). Si un attacker
// logra escapar el regex blocklist con `; DROP TABLE`, el driver
// rechazará la query como syntax error en lugar de ejecutar 2
// statements.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';

const MY = 'mysql:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface MysqlDatabaseInfo {
  /** Database (schema) name. */
  name:               string;
  /** Default character set (ej. 'utf8mb4'). */
  defaultCharset?:    string;
  /** Default collation (ej. 'utf8mb4_unicode_ci'). */
  defaultCollation?:  string;
}

export interface MysqlTableInfo {
  /** Table or view name. */
  name:        string;
  /** Database (schema) containing the table. */
  database:    string;
  /** 'BASE TABLE' | 'VIEW'. */
  tableType:   'BASE TABLE' | 'VIEW';
  /** Engine (ej. 'InnoDB', 'MyISAM'). Undefined para VIEWs. */
  engine?:     string;
  /** Charset/collation override (vs DB default). */
  collation?:  string;
}

export type MysqlNativeType =
  // Integer family
  | 'tinyint' | 'smallint' | 'mediumint' | 'int' | 'bigint'
  // Decimal/numeric
  | 'decimal' | 'numeric'
  // Float
  | 'float' | 'double'
  // String UTF
  | 'char' | 'varchar' | 'tinytext' | 'text' | 'mediumtext' | 'longtext'
  // Binary
  | 'binary' | 'varbinary' | 'tinyblob' | 'blob' | 'mediumblob' | 'longblob'
  // Temporal
  | 'date' | 'time' | 'datetime' | 'timestamp' | 'year'
  // Other
  | 'bit' | 'boolean' | 'enum' | 'set' | 'json'
  // Spatial (umbrella — Fase 18+ refinement per geometry subtype)
  | 'geometry';

export interface MysqlColumnInfo {
  /** Column name. */
  name:                 string;
  /** 1-indexed column position. */
  ordinalPosition:      number;
  /** Lowercase data type (ej. 'int', 'varchar'). */
  dataType:             MysqlNativeType;
  /** Namespaced — ej. 'mysql:varchar'. */
  nativeType:           string;
  /** True si la column acepta NULL. */
  nullable:             boolean;
  /**
   * COLUMN_TYPE full declaration (ej. 'int(11) unsigned', 'varchar(255)',
   * 'decimal(10,2)', 'enum(\'A\',\'B\')', 'set(\'X\',\'Y\')'). Útil para UI
   * type formatting + ENUM/SET allowed values extraction.
   */
  columnType:           string;
  /** True si COLUMN_TYPE contiene `unsigned` flag (integer/decimal/float). */
  unsigned:             boolean;
  /** Length para char/varchar/binary/varbinary. */
  characterMaxLength?:  number;
  /** Precision para decimal/numeric/float/double. */
  numericPrecision?:    number;
  /** Scale para decimal/numeric. */
  numericScale?:        number;
  /** Default value declaration (raw, ej. `0`, `CURRENT_TIMESTAMP`). */
  columnDefault?:       string;
  /** True si es AUTO_INCREMENT (EXTRA contiene 'auto_increment'). */
  isAutoIncrement:      boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:         boolean;
  /** ENUM allowed values cuando dataType='enum'. */
  enumValues?:          string[];
  /** SET allowed values cuando dataType='set'. */
  setValues?:           string[];
}

export interface MysqlTableSchema {
  database:        string;
  table:           MysqlTableInfo;
  columns:         MysqlColumnInfo[];
  /** Primary key column names (ordered, accurate para composite PKs). */
  primaryKey:      string[];
  /** AUTO_INCREMENT column name (max 1 per table). Undefined si no hay. */
  autoIncrementColumn?: string;
}

export interface ListTablesOptions {
  /**
   * Tipos a incluir. Default ['BASE TABLE', 'VIEW']. Pasar
   * ['BASE TABLE'] para excluir vistas.
   */
  tableTypes?: ReadonlyArray<'BASE TABLE' | 'VIEW'>;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — MySQL → namespaced
// ────────────────────────────────────────────────────────────────────

const KNOWN_TYPES: ReadonlySet<string> = new Set<string>([
  'tinyint', 'smallint', 'mediumint', 'int', 'bigint',
  'decimal', 'numeric',
  'float', 'double',
  'char', 'varchar', 'tinytext', 'text', 'mediumtext', 'longtext',
  'binary', 'varbinary', 'tinyblob', 'blob', 'mediumblob', 'longblob',
  'date', 'time', 'datetime', 'timestamp', 'year',
  'bit', 'boolean', 'enum', 'set', 'json',
  'geometry', 'point', 'linestring', 'polygon',
  'multipoint', 'multilinestring', 'multipolygon', 'geometrycollection',
]);

const SPATIAL_UMBRELLA: ReadonlySet<string> = new Set<string>([
  'geometry', 'point', 'linestring', 'polygon',
  'multipoint', 'multilinestring', 'multipolygon', 'geometrycollection',
]);

/**
 * Mapea un MySQL data type a `mysql:<lowercase>`. Spatial types se
 * collapse a `mysql:geometry` umbrella (Fase 17 baseline; subtype
 * refinement → Fase 18+).
 */
export function mysqlTypeToNativeKey(dataType: string): string | null {
  const t = dataType.toLowerCase().trim();
  if (SPATIAL_UMBRELLA.has(t)) return `${MY}geometry`;
  // BOOLEAN is alias for TINYINT(1) in MySQL — INFORMATION_SCHEMA returns
  // 'tinyint' as DATA_TYPE, so we never see 'boolean' here, but keep the
  // mapping for explicit boolean column usage via COLUMN_TYPE='tinyint(1)'.
  if (t === 'boolean' || t === 'bool') return `${MY}boolean`;
  if (KNOWN_TYPES.has(t)) return `${MY}${t}`;
  return null;
}

// ────────────────────────────────────────────────────────────────────
// Identifier validation — defensive guard (DB name, parametrize-immune)
// ────────────────────────────────────────────────────────────────────

/**
 * MySQL identifier rules: 1-64 chars (vs Mssql 128). Permitted chars
 * incluye Unicode + alphanumeric + `_$`. Para safety, restringimos a
 * ASCII strict — el database name NO se puede parametrizar (`USE
 * `?`` no es válido), so este regex es la única defensa.
 */
export function isValidMysqlIdentifier(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 64) return false;
  return /^[a-zA-Z_][a-zA-Z0-9_$]{0,63}$/.test(name);
}

/**
 * Backtick-escape un identifier (ej. `name` → `` `name` ``). Doblamos
 * backticks literal con `` `` `` `` doubling — paralelo Mssql `]]`.
 */
export function backtickEscape(name: string): string {
  return '`' + name.replace(/`/g, '``') + '`';
}

// ────────────────────────────────────────────────────────────────────
// Connection plumbing — buildConfig + executeSchemaQuery
// ────────────────────────────────────────────────────────────────────

/**
 * Build mysql2 connection config desde credentials. `databaseOverride`
 * permite scoping a un DB específico (vs default de creds).
 *
 * `multipleStatements: false` enforced — security baseline. Si un
 * attacker bypassea el injection guard con `;`-separator, el driver
 * rechazará la query como syntax error.
 */
export function buildConnectionConfig(
  creds:            ServiceCredentials,
  databaseOverride: string | undefined,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    host:     String(creds.host || 'localhost'),
    port:     parseInt(String(creds.port ?? 3306), 10) || 3306,
    user:     String(creds.user || creds.username || ''),
    password: String(creds.password || ''),
    // ── Security baselines (Fase 17.6 mini-hardening) ──
    multipleStatements: false,    // B (16.6) — `;` separator bypass defense
    localInfile:        false,    // B.1 (17.6) — explicit; mysql2 default but contractual
    // ── BIGINT precision preservation (Fase 17.6 B.3) ──
    // BIGINT UNSIGNED max = 2^64-1 (~1.8e19) > Number.MAX_SAFE_INTEGER (~9e15).
    // Without these flags, mysql2 returns BIGINT as JS number, losing precision
    // silently for high-volume tables. Strings preserve full precision; downstream
    // (adapter parseInsertResponse) supports string insertId via Path A.
    supportBigNumbers: true,
    bigNumberStrings:  true,
    connectTimeout: parseInt(String(creds.connectTimeout ?? 15000), 10) || 15000,
  };

  const db = databaseOverride ?? (creds.database ? String(creds.database) : '');
  if (db) config.database = db;

  if (creds.ssl) {
    config.ssl = {
      rejectUnauthorized: creds.allowUnauthorizedCerts !== true,
      ...(creds.caCertificate    ? { ca:   String(creds.caCertificate) }    : {}),
      ...(creds.clientPrivateKey ? { key:  String(creds.clientPrivateKey) } : {}),
      ...(creds.clientCertificate ? { cert: String(creds.clientCertificate) } : {}),
    };
  }

  return config;
}

/**
 * Internal helper — abre connection, ejecuta query parametrizada,
 * cierra connection. Per-call connection (paridad executor, serverless-
 * friendly).
 *
 * Inputs binding via `?` positional placeholders (mysql2 native syntax).
 * Critical defensa contra SQL injection — values nunca concat al SQL.
 */
async function executeSchemaQuery<T = Record<string, unknown>>(
  creds:    ServiceCredentials,
  database: string | undefined,
  query:    string,
  inputs:   ReadonlyArray<unknown> = [],
): Promise<T[]> {
  const mysql: any = await import('mysql2/promise');
  const config = buildConnectionConfig(creds, database);

  const conn = await mysql.createConnection(config);
  try {
    const [rows] = await conn.execute(query, inputs);
    return Array.isArray(rows) ? (rows as T[]) : [];
  } finally {
    // Fase 17.6 M.9 — race close with 2s timeout to prevent serverless hang
    try {
      await Promise.race([
        conn.end(),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ]);
    } catch { /* ignore close errors */ }
  }
}

// ────────────────────────────────────────────────────────────────────
// Public — listDatabases
// ────────────────────────────────────────────────────────────────────

const SYSTEM_DATABASES: ReadonlySet<string> = new Set<string>([
  'mysql', 'information_schema', 'performance_schema', 'sys',
]);

/**
 * Lista user databases (schemas). Filtra system DBs. Sort alphabetic
 * asc. No connection scope (las system tables son global).
 */
export async function listDatabases(
  creds: ServiceCredentials,
): Promise<MysqlDatabaseInfo[]> {
  const rows = await executeSchemaQuery<{
    SCHEMA_NAME:                string;
    DEFAULT_CHARACTER_SET_NAME?: string;
    DEFAULT_COLLATION_NAME?:    string;
  }>(
    creds,
    undefined,
    `SELECT SCHEMA_NAME, DEFAULT_CHARACTER_SET_NAME, DEFAULT_COLLATION_NAME
       FROM INFORMATION_SCHEMA.SCHEMATA
      ORDER BY SCHEMA_NAME ASC`,
  );

  return rows
    .map((r) => ({
      name:             String(r.SCHEMA_NAME),
      defaultCharset:   typeof r.DEFAULT_CHARACTER_SET_NAME === 'string' ? r.DEFAULT_CHARACTER_SET_NAME : undefined,
      defaultCollation: typeof r.DEFAULT_COLLATION_NAME === 'string'    ? r.DEFAULT_COLLATION_NAME    : undefined,
    }))
    .filter((d) => !SYSTEM_DATABASES.has(d.name.toLowerCase()));
}

// ────────────────────────────────────────────────────────────────────
// Public — listTables
// ────────────────────────────────────────────────────────────────────

/**
 * Lista BASE TABLE + VIEW del database. Sort alphabetic asc.
 */
export async function listTables(
  creds:    ServiceCredentials,
  database: string,
  opts?:    ListTablesOptions,
): Promise<MysqlTableInfo[]> {
  if (!database) throw new Error('MySQL listTables: database is required');
  if (!isValidMysqlIdentifier(database)) {
    throw new Error(`MySQL listTables: invalid database name '${database}'`);
  }

  const rows = await executeSchemaQuery<{
    TABLE_NAME:       string;
    TABLE_TYPE:       string;
    TABLE_SCHEMA:     string;
    ENGINE?:          string;
    TABLE_COLLATION?: string;
  }>(
    creds,
    database,
    `SELECT TABLE_NAME, TABLE_TYPE, TABLE_SCHEMA, ENGINE, TABLE_COLLATION
       FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ?
      ORDER BY TABLE_NAME ASC`,
    [database],
  );

  const allowedTypes = new Set<string>(opts?.tableTypes ?? ['BASE TABLE', 'VIEW']);

  return rows
    .filter((r) => allowedTypes.has(String(r.TABLE_TYPE).toUpperCase()))
    .map((r) => ({
      name:      String(r.TABLE_NAME),
      database:  String(r.TABLE_SCHEMA),
      tableType: String(r.TABLE_TYPE).toUpperCase() as 'BASE TABLE' | 'VIEW',
      engine:    typeof r.ENGINE === 'string' && r.ENGINE ? r.ENGINE : undefined,
      collation: typeof r.TABLE_COLLATION === 'string' && r.TABLE_COLLATION ? r.TABLE_COLLATION : undefined,
    }));
}

// ────────────────────────────────────────────────────────────────────
// Public — getTableSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Devuelve metadata + columns + identity + PK. 3 round-trips:
 *   1. INFORMATION_SCHEMA.TABLES — table metadata (TABLE_TYPE para
 *      BASE TABLE / VIEW distinction, ENGINE, TABLE_COLLATION). Fase
 *      17.6 M.4 — sin esto el descriptor hardcodeaba 'BASE TABLE',
 *      breaking downstream "is VIEW?" checks (mismo bug que Mssql 16.6
 *      M.5 — fix cross-service replicado).
 *   2. INFORMATION_SCHEMA.COLUMNS — todo column metadata inline
 *      (incluye COLUMN_KEY, EXTRA, COLUMN_TYPE para unsigned + ENUM/SET
 *      values extraction).
 *   3. INFORMATION_SCHEMA.KEY_COLUMN_USAGE ⨝ TABLE_CONSTRAINTS — PK
 *      cols ordered (composite PK accurate; COLUMN_KEY='PRI' solo
 *      marca first column de composite).
 *
 * Identity: detected via `EXTRA = 'auto_increment'` (single column max
 * por tabla en MySQL, igual que Mssql IDENTITY).
 */
export async function getTableSchema(
  creds:    ServiceCredentials,
  database: string,
  table:    string,
): Promise<MysqlTableSchema> {
  if (!database) throw new Error('MySQL getTableSchema: database is required');
  if (!table)    throw new Error('MySQL getTableSchema: table is required');
  if (!isValidMysqlIdentifier(database)) {
    throw new Error(`MySQL getTableSchema: invalid database name '${database}'`);
  }

  // 1. Table metadata (TABLE_TYPE preflight — Fase 17.6 M.4)
  const tableRows = await executeSchemaQuery<{
    TABLE_NAME:       string;
    TABLE_TYPE:       string;
    TABLE_SCHEMA:     string;
    ENGINE?:          string;
    TABLE_COLLATION?: string;
  }>(
    creds,
    database,
    `SELECT TABLE_NAME, TABLE_TYPE, TABLE_SCHEMA, ENGINE, TABLE_COLLATION
       FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      LIMIT 1`,
    [database, table],
  );
  if (tableRows.length === 0) {
    throw new Error(`MySQL getTableSchema: table '${database}.${table}' not found`);
  }
  const tableMeta = tableRows[0]!;
  const tableType = String(tableMeta.TABLE_TYPE).toUpperCase() === 'VIEW' ? 'VIEW' : 'BASE TABLE';

  // 2. Columns
  const columnRows = await executeSchemaQuery<{
    COLUMN_NAME:               string;
    ORDINAL_POSITION:          number;
    IS_NULLABLE:               string;
    DATA_TYPE:                 string;
    COLUMN_TYPE:               string;
    CHARACTER_MAXIMUM_LENGTH?: number;
    NUMERIC_PRECISION?:        number;
    NUMERIC_SCALE?:            number;
    COLUMN_DEFAULT?:           string;
    COLUMN_KEY?:               string;
    EXTRA?:                    string;
  }>(
    creds,
    database,
    `SELECT COLUMN_NAME, ORDINAL_POSITION, IS_NULLABLE, DATA_TYPE,
            COLUMN_TYPE, CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION,
            NUMERIC_SCALE, COLUMN_DEFAULT, COLUMN_KEY, EXTRA
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
      ORDER BY ORDINAL_POSITION ASC`,
    [database, table],
  );

  // 3. Primary key columns (composite-aware)
  const pkRows = await executeSchemaQuery<{ COLUMN_NAME: string; ORDINAL_POSITION: number }>(
    creds,
    database,
    `SELECT kcu.COLUMN_NAME, kcu.ORDINAL_POSITION
       FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
       JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
         ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
        AND tc.TABLE_SCHEMA   = kcu.TABLE_SCHEMA
        AND tc.TABLE_NAME     = kcu.TABLE_NAME
      WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
        AND tc.TABLE_SCHEMA = ?
        AND tc.TABLE_NAME   = ?
      ORDER BY kcu.ORDINAL_POSITION ASC`,
    [database, table],
  );
  const primaryKey = pkRows.map((r) => String(r.COLUMN_NAME));
  const pkSet = new Set(primaryKey);

  let autoIncrementColumn: string | undefined;
  const columns: MysqlColumnInfo[] = columnRows.map((r) => {
    const dataType = String(r.DATA_TYPE).toLowerCase() as MysqlNativeType;
    const native = mysqlTypeToNativeKey(dataType);
    const colName = String(r.COLUMN_NAME);
    const columnType = String(r.COLUMN_TYPE ?? dataType);
    const extra = String(r.EXTRA ?? '').toLowerCase();
    const isAutoIncrement = extra.includes('auto_increment');

    if (isAutoIncrement) autoIncrementColumn = colName;

    const out: MysqlColumnInfo = {
      name:            colName,
      ordinalPosition: Number(r.ORDINAL_POSITION),
      dataType,
      nativeType:      native ?? `${MY}${dataType}`,    // fallback unknown → preserve
      nullable:        String(r.IS_NULLABLE).toUpperCase() === 'YES',
      columnType,
      unsigned:        /\bunsigned\b/i.test(columnType),
      isAutoIncrement,
      isPrimaryKey:    pkSet.has(colName),
    };
    if (typeof r.CHARACTER_MAXIMUM_LENGTH === 'number') out.characterMaxLength = r.CHARACTER_MAXIMUM_LENGTH;
    if (typeof r.NUMERIC_PRECISION === 'number')        out.numericPrecision   = r.NUMERIC_PRECISION;
    if (typeof r.NUMERIC_SCALE === 'number')            out.numericScale       = r.NUMERIC_SCALE;
    if (typeof r.COLUMN_DEFAULT === 'string')           out.columnDefault      = r.COLUMN_DEFAULT;

    // ENUM/SET allowed values extraction from COLUMN_TYPE
    if (dataType === 'enum') {
      out.enumValues = parseEnumOrSetValues(columnType);
    } else if (dataType === 'set') {
      out.setValues = parseEnumOrSetValues(columnType);
    }

    return out;
  });

  return {
    database,
    // Fase 17.6 M.4 — propagate real TABLE_TYPE from preflight (no longer
    // hardcoded 'BASE TABLE'). VIEWs ahora correctly identificadas
    // downstream para gating UI.
    table:   {
      name: table,
      database,
      tableType,
      ...(typeof tableMeta.ENGINE === 'string' && tableMeta.ENGINE ? { engine: tableMeta.ENGINE } : {}),
      ...(typeof tableMeta.TABLE_COLLATION === 'string' && tableMeta.TABLE_COLLATION ? { collation: tableMeta.TABLE_COLLATION } : {}),
    },
    columns,
    primaryKey,
    ...(autoIncrementColumn ? { autoIncrementColumn } : {}),
  };
}

/**
 * Parse ENUM('A','B','C') or SET('X','Y') from COLUMN_TYPE string.
 * Returns the inner values array. Robust against single-quotes inside
 * values (escaped as `''`) — splits on `','` boundary then unescapes.
 */
function parseEnumOrSetValues(columnType: string): string[] {
  const match = columnType.match(/^(?:enum|set)\((.+)\)$/i);
  if (!match) return [];
  const inner = match[1]!;
  // Split values by `,` boundary, but respect escaped quotes inside values
  const values: string[] = [];
  const re = /'((?:[^']|'')*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(inner)) !== null) {
    values.push(m[1]!.replace(/''/g, "'"));
  }
  return values;
}
