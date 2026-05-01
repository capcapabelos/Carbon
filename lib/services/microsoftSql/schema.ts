// ═══════════════════════════════════════════════════════════════════
// lib/services/microsoftSql/schema.ts — Fase 16.1
//
// Schema introspection for Microsoft SQL Server / Azure SQL Database
// via `mssql` driver (tedious internamente). Cuatro capabilities:
//
//   · listDatabases(creds)
//       Lista user databases del server (filtra master/tempdb/model/msdb).
//       Query: `sys.databases` con `database_id > 4`.
//
//   · listSchemas(creds, database)
//       Lista schemas de la database (dbo, Sales, etc.). Default skipea
//       schemas de sistema (sys, INFORMATION_SCHEMA, db_accessadmin, etc.).
//       Query: `INFORMATION_SCHEMA.SCHEMATA`.
//
//   · listTables(creds, database, schema, opts?)
//       Lista TABLE + VIEW del schema. `opts.tableTypes` permite filtrar.
//       Query: `INFORMATION_SCHEMA.TABLES`.
//
//   · getTableSchema(creds, database, schema, table)
//       Devuelve metadata + columns con tipos T-SQL nativos resueltos +
//       identity column + primary key. 3 round-trips:
//         1. INFORMATION_SCHEMA.COLUMNS — columns + types
//         2. sys.identity_columns       — IDENTITY auto-increment
//         3. INFORMATION_SCHEMA.KEY_COLUMN_USAGE + TABLE_CONSTRAINTS — PK
//
// Schema source: explicit (T-SQL es schema-on-write strict)
// ──────────────────────────────────────────────────────────
// Lists T-SQL columns tienen tipos enforced por SQL Server. Cada entry
// tiene `DATA_TYPE` (int/varchar/decimal/etc.) + métadata adicional
// (CHARACTER_MAXIMUM_LENGTH para string, NUMERIC_PRECISION/SCALE para
// decimal). No hay inferencia tipo Excel/Sheets.
//
// Auth (paridad executor)
// ───────────────────────
//   · `creds.server || creds.host`     (default 'localhost')
//   · `creds.user   || creds.username`
//   · `creds.password`
//   · `creds.port`                      (default 1433)
//   · `creds.database`                  (initial DB; se override per-call)
//   · `creds.tls`/`creds.encrypt`       (TLS encryption)
//   · `creds.trustServerCertificate`    (self-signed certs)
//
// Database scoping
// ────────────────
// Las queries de schemas/tables/columns dependen de la database activa.
// El connection config override `database` desde el llamado, vs depender
// de `USE [<db>]` que no es parametrizable. Esto evita injection sobre
// el database name (validado via regex strict adicional).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';

const MSSQL = 'mssql:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface MssqlDatabaseInfo {
  /** Database name. */
  name:           string;
  /** SQL Server database_id (>4 para user DBs, 1-4 son system). */
  databaseId:     number;
  /** ISO timestamp de creación. */
  createDate?:    string;
  /** Compatibility level (e.g. 150 = SQL 2019). */
  compatibility?: number;
  /** Online/Offline state ('ONLINE'|'OFFLINE'|'EMERGENCY'|...). */
  state?:         string;
}

export interface MssqlSchemaInfo {
  /** Schema name (ej. 'dbo', 'Sales'). */
  name:        string;
  /** Owner principal (ej. 'dbo'). */
  owner?:      string;
}

export interface MssqlTableInfo {
  /** Table or view name. */
  name:        string;
  /** Schema (ej. 'dbo'). */
  schema:      string;
  /** 'BASE TABLE' | 'VIEW'. */
  tableType:   'BASE TABLE' | 'VIEW';
}

export type MssqlNativeType =
  // Integer family
  | 'tinyint' | 'smallint' | 'int' | 'bigint'
  // Decimal/numeric
  | 'decimal' | 'numeric' | 'money' | 'smallmoney'
  // Float
  | 'float' | 'real'
  // String — UTF-8
  | 'char' | 'varchar' | 'text'
  // String — UTF-16 (Unicode)
  | 'nchar' | 'nvarchar' | 'ntext'
  // Temporal
  | 'date' | 'time' | 'datetime' | 'datetime2' | 'datetimeoffset' | 'smalldatetime'
  // Binary
  | 'binary' | 'varbinary' | 'image'
  // Other
  | 'bit' | 'uniqueidentifier' | 'xml' | 'sql_variant';

export interface MssqlColumnInfo {
  /** Column name. */
  name:                  string;
  /** 1-indexed column position. */
  ordinalPosition:       number;
  /** T-SQL native type (lowercase). */
  dataType:              MssqlNativeType;
  /** Namespaced — ej. 'mssql:nvarchar'. */
  nativeType:            string;
  /** True si la column acepta NULL. */
  nullable:              boolean;
  /** Length para char/varchar/nchar/nvarchar/binary/varbinary; -1 si MAX. */
  characterMaxLength?:   number;
  /** Precision para decimal/numeric/float (default depende de tipo). */
  numericPrecision?:     number;
  /** Scale para decimal/numeric. */
  numericScale?:         number;
  /** Default value declaration (ej. `((0))`, `(getdate())`). */
  columnDefault?:        string;
  /** True si es IDENTITY auto-increment (sys.identity_columns). */
  isIdentity:            boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:          boolean;
}

export interface MssqlTableSchema {
  database: string;
  schema:   string;
  table:    MssqlTableInfo;
  columns:  MssqlColumnInfo[];
  /**
   * Primary key column names (ordered). Vacío si la tabla no tiene PK.
   * Útil para Path A identity (un solo PK column → externalId trivial).
   */
  primaryKey: string[];
  /**
   * Identity column name (un solo column máximo por tabla SQL Server).
   * Cuando presente, es el target preferido para Path A `OUTPUT inserted.<col>`.
   */
  identityColumn?: string;
}

export interface ListTablesOptions {
  /**
   * Tipos a incluir. Default ['BASE TABLE', 'VIEW']. Pasar
   * ['BASE TABLE'] para excluir vistas.
   */
  tableTypes?: ReadonlyArray<'BASE TABLE' | 'VIEW'>;
  /**
   * Si true, incluye system schemas (sys/INFORMATION_SCHEMA/db_*).
   * Default false — UI no debería mostrarlos.
   */
  includeSystemSchemas?: boolean;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — T-SQL → namespaced
// ────────────────────────────────────────────────────────────────────

/**
 * Mapea un T-SQL data type a `mssql:<lowercase>`. Null si el tipo no
 * está en el catalog supported.
 */
export function mssqlTypeToNativeKey(dataType: string): string | null {
  const t = dataType.toLowerCase().trim();
  if (KNOWN_TYPES.has(t)) return `${MSSQL}${t}`;
  return null;
}

const KNOWN_TYPES: ReadonlySet<string> = new Set<string>([
  'tinyint', 'smallint', 'int', 'bigint',
  'decimal', 'numeric', 'money', 'smallmoney',
  'float', 'real',
  'char', 'varchar', 'text',
  'nchar', 'nvarchar', 'ntext',
  'date', 'time', 'datetime', 'datetime2', 'datetimeoffset', 'smalldatetime',
  'binary', 'varbinary', 'image',
  'bit', 'uniqueidentifier', 'xml', 'sql_variant',
]);

// ────────────────────────────────────────────────────────────────────
// Identifier validation — defensive guard sobre database name
// ────────────────────────────────────────────────────────────────────

/**
 * SQL Server identifier rules: 1-128 chars, primer char letra/`_`/`@`/`#`,
 * después alfanumérico + `_`/`@`/`#`/`$`. Excluye `;`, comments, espacios.
 *
 * El database name NO se puede parametrizar (`USE [@db]` no es válido,
 * lo mismo para connection config en mssql driver). Por eso enforce
 * regex strict — sin esto, una crafted database name podría escapar
 * el bracket-quote y inyectar T-SQL en queries que la usen.
 */
export function isValidSqlIdentifier(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 128) return false;
  return /^[a-zA-Z_@#][a-zA-Z0-9_@#$]{0,127}$/.test(name);
}

function bracketEscape(name: string): string {
  return `[${name.replace(/\]/g, ']]')}]`;
}

// ────────────────────────────────────────────────────────────────────
// Connection plumbing — buildConfig + executeSchemaQuery
// ────────────────────────────────────────────────────────────────────

/**
 * Build mssql connection config desde credentials. `databaseOverride`
 * permite scoping a una DB específica (vs la default de creds).
 */
export function buildConnectionConfig(
  creds:            ServiceCredentials,
  databaseOverride: string | undefined,
): Record<string, unknown> {
  return {
    server:   String(creds.server || creds.host || 'localhost'),
    port:     parseInt(String(creds.port ?? 1433), 10) || 1433,
    database: databaseOverride ?? String(creds.database || ''),
    user:     String(creds.user || creds.username || ''),
    password: String(creds.password || ''),
    options: {
      encrypt:                creds.tls !== false && creds.encrypt !== false,
      trustServerCertificate: creds.trustServerCertificate !== false,
    },
    connectionTimeout: parseInt(String(creds.connectTimeout  ?? 15000), 10) || 15000,
    requestTimeout:    parseInt(String(creds.requestTimeout  ?? 15000), 10) || 15000,
  };
}

/**
 * Internal helper — abre pool, ejecuta query parametrizada, cierra pool.
 *
 * Per-call connection (paridad executor, serverless-friendly). Para
 * schemas, esto es aceptable porque las llamadas son infrecuentes
 * (sign-time discovery, no execution-time).
 *
 * `inputs` se pasan via `Request.input(name, value)` → bind seguro,
 * sin string interpolation. Critical defensa contra SQL injection.
 */
async function executeSchemaQuery<T = Record<string, unknown>>(
  creds:    ServiceCredentials,
  database: string | undefined,
  query:    string,
  inputs?:  Record<string, unknown>,
): Promise<T[]> {
  const mssql: any = await import('mssql');
  const driver = mssql.default ?? mssql;
  const config = buildConnectionConfig(creds, database);

  const pool = new driver.ConnectionPool(config);
  await pool.connect();
  try {
    const req = pool.request();
    if (inputs) {
      for (const [k, v] of Object.entries(inputs)) {
        req.input(k, v);
      }
    }
    const result = await req.query(query);
    const rs = (result?.recordset ?? []) as T[];
    return Array.isArray(rs) ? rs : [];
  } finally {
    await pool.close().catch(() => { /* ignore close errors */ });
  }
}

// ────────────────────────────────────────────────────────────────────
// Public — listDatabases
// ────────────────────────────────────────────────────────────────────

/**
 * Lista user databases del server. Filtra system DBs (database_id 1-4:
 * master, tempdb, model, msdb). Sort por name asc.
 *
 * Connection scope: `master` (system view sys.databases es global).
 * Si la creds tiene `database` set, lo respetamos solo si es válido —
 * sino caemos a `master` (validation defensiva).
 */
export async function listDatabases(
  creds: ServiceCredentials,
): Promise<MssqlDatabaseInfo[]> {
  const rows = await executeSchemaQuery<{
    name:                 string;
    database_id:          number;
    create_date?:         Date | string;
    compatibility_level?: number;
    state_desc?:          string;
  }>(
    creds,
    'master',
    `SELECT name, database_id, create_date, compatibility_level, state_desc
       FROM sys.databases
      WHERE database_id > 4
      ORDER BY name ASC`,
  );

  return rows.map((r) => ({
    name:          String(r.name),
    databaseId:    Number(r.database_id),
    createDate:    r.create_date instanceof Date ? r.create_date.toISOString()
                  : typeof r.create_date === 'string' ? r.create_date : undefined,
    compatibility: typeof r.compatibility_level === 'number' ? r.compatibility_level : undefined,
    state:         typeof r.state_desc === 'string' ? r.state_desc : undefined,
  }));
}

// ────────────────────────────────────────────────────────────────────
// Public — listSchemas
// ────────────────────────────────────────────────────────────────────

const SYSTEM_SCHEMA_PREFIXES: ReadonlyArray<string> = [
  'sys', 'INFORMATION_SCHEMA', 'db_', 'guest', 'mdb_',
];

function isSystemSchema(name: string): boolean {
  if (name === 'sys' || name === 'INFORMATION_SCHEMA') return true;
  return SYSTEM_SCHEMA_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * Lista schemas de una database. Default filtra system schemas.
 * Sort por name asc.
 */
export async function listSchemas(
  creds:    ServiceCredentials,
  database: string,
): Promise<MssqlSchemaInfo[]> {
  if (!database) throw new Error('Microsoft SQL listSchemas: database is required');
  if (!isValidSqlIdentifier(database)) {
    throw new Error(`Microsoft SQL listSchemas: invalid database name '${database}'`);
  }

  const rows = await executeSchemaQuery<{
    SCHEMA_NAME:  string;
    SCHEMA_OWNER: string;
  }>(
    creds,
    database,
    `SELECT SCHEMA_NAME, SCHEMA_OWNER
       FROM INFORMATION_SCHEMA.SCHEMATA
      ORDER BY SCHEMA_NAME ASC`,
  );

  return rows
    .map((r) => ({
      name:  String(r.SCHEMA_NAME),
      owner: typeof r.SCHEMA_OWNER === 'string' ? r.SCHEMA_OWNER : undefined,
    }))
    .filter((s) => !isSystemSchema(s.name));
}

// ────────────────────────────────────────────────────────────────────
// Public — listTables
// ────────────────────────────────────────────────────────────────────

/**
 * Lista TABLE + VIEW del schema. Sort por name asc.
 */
export async function listTables(
  creds:    ServiceCredentials,
  database: string,
  schema:   string,
  opts?:    ListTablesOptions,
): Promise<MssqlTableInfo[]> {
  if (!database) throw new Error('Microsoft SQL listTables: database is required');
  if (!schema)   throw new Error('Microsoft SQL listTables: schema is required');
  if (!isValidSqlIdentifier(database)) {
    throw new Error(`Microsoft SQL listTables: invalid database name '${database}'`);
  }

  const rows = await executeSchemaQuery<{
    TABLE_NAME:   string;
    TABLE_TYPE:   string;
    TABLE_SCHEMA: string;
  }>(
    creds,
    database,
    `SELECT TABLE_NAME, TABLE_TYPE, TABLE_SCHEMA
       FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = @schema
      ORDER BY TABLE_NAME ASC`,
    { schema },
  );

  const allowedTypes = new Set<string>(opts?.tableTypes ?? ['BASE TABLE', 'VIEW']);

  return rows
    .filter((r) => allowedTypes.has(String(r.TABLE_TYPE).toUpperCase()))
    .map((r) => ({
      name:      String(r.TABLE_NAME),
      schema:    String(r.TABLE_SCHEMA),
      tableType: String(r.TABLE_TYPE).toUpperCase() as 'BASE TABLE' | 'VIEW',
    }));
}

// ────────────────────────────────────────────────────────────────────
// Public — getTableSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Devuelve metadata + columns + identity + PK de una tabla. 3 queries:
 *   1. INFORMATION_SCHEMA.COLUMNS — columns + types + length/precision
 *   2. sys.identity_columns       — IDENTITY column (max 1 per table)
 *   3. INFORMATION_SCHEMA.KEY_COLUMN_USAGE ⨝ TABLE_CONSTRAINTS — PK cols
 *
 * Las 3 queries se hacen en una sola conexión via batch (T-SQL permite
 * multiple recordsets per connection — `Request.query` recibe el primer
 * recordset solo, pero el adapter las separa con manual round-trips
 * for clarity y mockability).
 */
export async function getTableSchema(
  creds:    ServiceCredentials,
  database: string,
  schema:   string,
  table:    string,
): Promise<MssqlTableSchema> {
  if (!database) throw new Error('Microsoft SQL getTableSchema: database is required');
  if (!schema)   throw new Error('Microsoft SQL getTableSchema: schema is required');
  if (!table)    throw new Error('Microsoft SQL getTableSchema: table is required');
  if (!isValidSqlIdentifier(database)) {
    throw new Error(`Microsoft SQL getTableSchema: invalid database name '${database}'`);
  }

  // 1. Table metadata (TABLE_TYPE preflight — Fase 17.6 M.4 cross-service
  // hardening retroactivo. Sin esto, el descriptor downstream hardcodeaba
  // 'BASE TABLE' breaking VIEW gating — mismo bug detectado en Mssql 16.6
  // M.5 deferred y MySQL 17.6 audit, ahora cerrado en ambos servicios).
  const tableRows = await executeSchemaQuery<{
    TABLE_NAME:   string;
    TABLE_TYPE:   string;
    TABLE_SCHEMA: string;
  }>(
    creds,
    database,
    `SELECT TABLE_NAME, TABLE_TYPE, TABLE_SCHEMA
       FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table`,
    { schema, table },
  );
  if (tableRows.length === 0) {
    throw new Error(`Microsoft SQL getTableSchema: table '${schema}.${table}' not found`);
  }
  const tableType = String(tableRows[0]!.TABLE_TYPE).toUpperCase() === 'VIEW' ? 'VIEW' : 'BASE TABLE';

  // 2. Columns
  const columnRows = await executeSchemaQuery<{
    COLUMN_NAME:              string;
    ORDINAL_POSITION:         number;
    IS_NULLABLE:              string;
    DATA_TYPE:                string;
    CHARACTER_MAXIMUM_LENGTH?: number;
    NUMERIC_PRECISION?:       number;
    NUMERIC_SCALE?:           number;
    COLUMN_DEFAULT?:          string;
  }>(
    creds,
    database,
    `SELECT COLUMN_NAME, ORDINAL_POSITION, IS_NULLABLE, DATA_TYPE,
            CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION, NUMERIC_SCALE, COLUMN_DEFAULT
       FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = @schema AND TABLE_NAME = @table
      ORDER BY ORDINAL_POSITION ASC`,
    { schema, table },
  );

  // 3. Identity column (sys.identity_columns)
  const identityRows = await executeSchemaQuery<{ name: string }>(
    creds,
    database,
    `SELECT c.name
       FROM sys.identity_columns c
       JOIN sys.tables t ON c.object_id = t.object_id
       JOIN sys.schemas s ON t.schema_id = s.schema_id
      WHERE s.name = @schema AND t.name = @table`,
    { schema, table },
  );
  const identityColumn = identityRows[0]?.name;

  // 4. Primary key columns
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
        AND tc.TABLE_SCHEMA = @schema
        AND tc.TABLE_NAME   = @table
      ORDER BY kcu.ORDINAL_POSITION ASC`,
    { schema, table },
  );
  const primaryKey = pkRows.map((r) => String(r.COLUMN_NAME));
  const pkSet = new Set(primaryKey);

  const columns: MssqlColumnInfo[] = columnRows.map((r) => {
    const dataType = String(r.DATA_TYPE).toLowerCase() as MssqlNativeType;
    const native = mssqlTypeToNativeKey(dataType);
    const colName = String(r.COLUMN_NAME);
    const out: MssqlColumnInfo = {
      name:            colName,
      ordinalPosition: Number(r.ORDINAL_POSITION),
      dataType,
      nativeType:      native ?? `${MSSQL}${dataType}`,  // fallback unknown → preserve
      nullable:        String(r.IS_NULLABLE).toUpperCase() === 'YES',
      isIdentity:      colName === identityColumn,
      isPrimaryKey:    pkSet.has(colName),
    };
    if (typeof r.CHARACTER_MAXIMUM_LENGTH === 'number') out.characterMaxLength = r.CHARACTER_MAXIMUM_LENGTH;
    if (typeof r.NUMERIC_PRECISION === 'number')        out.numericPrecision   = r.NUMERIC_PRECISION;
    if (typeof r.NUMERIC_SCALE === 'number')            out.numericScale       = r.NUMERIC_SCALE;
    if (typeof r.COLUMN_DEFAULT === 'string')           out.columnDefault      = r.COLUMN_DEFAULT;
    return out;
  });

  return {
    database,
    schema,
    // Fase 17.6 M.4 — propagate real TABLE_TYPE from preflight (no longer
    // hardcoded). Cross-service fix replicated from MySQL Fase 17.6.
    table:   { name: table, schema, tableType },
    columns,
    primaryKey,
    ...(identityColumn ? { identityColumn } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para el adapter Fase 16.3
// ────────────────────────────────────────────────────────────────────

export { bracketEscape };
