// ═══════════════════════════════════════════════════════════════════
// lib/services/postgres/schema.ts — Fase 19.1
//
// Schema introspection for PostgreSQL via `pg` driver (Client per-call,
// serverless-friendly). Cuatro capabilities expuestas:
//
//   · listDatabases(creds)
//       Lista user databases del server (filtra template0/template1).
//       Sort alphabetic asc.
//       Query: `pg_database`.
//
//   · listSchemas(creds, database)
//       Lista user schemas (default skipea pg_catalog/information_schema/
//       pg_temp_*/pg_toast*). Sort alphabetic asc.
//       Query: `INFORMATION_SCHEMA.SCHEMATA`.
//
//   · listTables(creds, database, schema, opts?)
//       Lista BASE TABLE + VIEW + MATERIALIZED VIEW del schema.
//       `opts.tableTypes` permite filtrar. Sort alphabetic asc.
//       Query: `INFORMATION_SCHEMA.TABLES` + `pg_matviews` UNION
//       parametrized por `$1`/`$2`.
//
//   · getTableSchema(creds, database, schema, table)
//       Devuelve metadata + columns con tipos Postgres nativos resueltos +
//       identity column + primary key. 3 round-trips desde día 1
//       (lección cross-fase 16.6 M.5 / 17.6 M.4 / 18.1):
//         1. PREFLIGHT — INFORMATION_SCHEMA.TABLES + pg_matviews para
//            confirmar existencia + capturar tableType real
//         2. INFORMATION_SCHEMA.COLUMNS — todo column metadata inline
//            (incluye is_identity 10+, identity_generation, column_default)
//         3. INFORMATION_SCHEMA.KEY_COLUMN_USAGE ⨝ TABLE_CONSTRAINTS — PK
//            cols ordered (composite-aware)
//
// Schema = Namespace concept (3-level chain: DB → schema → table)
// ─────────────────────────────────────────────────────────────────
// Postgres tiene "schemas" como namespaces dentro de una database (vs
// Oracle Schema = Owner concept 2-level). Default schema 'public' cuando
// se crea una database sin especificar. Locator chain UI 3-level —
// paridad con Mssql.
//
// Identity capture (Fase 19.4 Path A baseline)
// ────────────────────────────────────────────
// Postgres 10+ soporta `GENERATED [ALWAYS|BY DEFAULT] AS IDENTITY` con
// flag `is_identity = 'YES'` en INFORMATION_SCHEMA.COLUMNS. Legacy
// SERIAL/BIGSERIAL son syntactic sugar sobre sequence + DEFAULT —
// detectados via column_default LIKE 'nextval(%' regex. Path A
// implementation viene Fase 19.2: `INSERT INTO ... RETURNING "<pk>"`
// — cleaner que Oracle's BIND_OUT mode (just clause, no special bind).
//
// Auth (paridad executor + polling adapter)
// ─────────────────────────────────────────
//   · `creds.host` (default 'localhost')
//   · `creds.port` (default 5432)
//   · `creds.database` (initial DB; override per-call)
//   · `creds.user` / `creds.username`
//   · `creds.password`
//   · `creds.ssl` (boolean | 'disable'/'allow'/'require'/'verify-ca'/'verify-full')
//   · `creds.sslcert`, `creds.sslkey`, `creds.sslrootcert` (mTLS paths)
//   · `creds.connectionString` (URI variant: postgresql://user:pass@host/db)
//
// Multi-statement risk
// ────────────────────
// pg driver PERMITE multi-statement por default (`client.query("a; b")`
// runs ambas statements). NO es un problema en schema layer (queries
// hardcodeadas single-statement) PERO es CRITICAL para
// validateExecuteQuery del adapter Fase 19.5 — guard mandatory contra
// mid-query `;` separator.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';

const PG = 'postgres:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface PostgresDatabaseInfo {
  /** Database name. */
  name:        string;
  /** Owner (datdba — usually `postgres`). */
  owner?:      string;
  /** Default encoding (UTF8, LATIN1, etc.). */
  encoding?:   string;
  /** Collation (ej. 'en_US.UTF-8'). */
  collation?:  string;
}

export interface PostgresSchemaInfo {
  /** Schema name (case-preserved). */
  name:    string;
  /** Owner role name. */
  owner?:  string;
}

export interface PostgresTableInfo {
  /** Table or view name (case-preserved). */
  name:        string;
  /** Schema (namespace) containing the table. */
  schema:      string;
  /** Database (catalog) — added for completeness en 3-level chain. */
  database:    string;
  /** 'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW'. */
  tableType:   'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW';
  /** Estimated row count from pg_class.reltuples (statistics-based). */
  estimatedRows?: number;
}

/**
 * Postgres native types canonical set. INFORMATION_SCHEMA.COLUMNS reports
 * data_type as standard SQL names (`integer`, `character varying`, etc.).
 * udt_name provides the underlying Postgres-specific type (`int4`, `varchar`,
 * `_int4` for arrays, etc.) — we use udt_name for catalog mapping cuando
 * data_type es genérico (USER-DEFINED, ARRAY).
 */
export type PostgresNativeType =
  // Numeric (10)
  | 'smallint' | 'integer' | 'bigint'
  | 'decimal' | 'numeric'
  | 'real' | 'double_precision'
  | 'smallserial' | 'serial' | 'bigserial'
  | 'money'
  // Char/Text (3)
  | 'char' | 'varchar' | 'text'
  // Binary (1)
  | 'bytea'
  // Datetime (8)
  | 'date' | 'time' | 'timetz'
  | 'timestamp' | 'timestamptz' | 'interval'
  // Boolean (1)
  | 'boolean'
  // Network (4)
  | 'inet' | 'cidr' | 'macaddr' | 'macaddr8'
  // UUID (1)
  | 'uuid'
  // JSON (2)
  | 'json' | 'jsonb'
  // XML (1)
  | 'xml'
  // Bit (2)
  | 'bit' | 'varbit'
  // Range (umbrella — Fase 20+ refinement por subtype)
  | 'range'
  // Multirange (PG14+)
  | 'multirange'
  // Text search (2)
  | 'tsvector' | 'tsquery'
  // Geometric (umbrella)
  | 'geometric'
  // Array umbrella (`element_type[]`)
  | 'array'
  // ENUM (CREATE TYPE)
  | 'enum'
  // Composite (CREATE TYPE AS)
  | 'composite'
  // Spatial (PostGIS extension — umbrella)
  | 'geometry'
  // Vector (pgvector extension)
  | 'vector';

export interface PostgresColumnInfo {
  /** Column name (case-preserved). */
  name:                 string;
  /** 1-indexed column position. */
  ordinalPosition:      number;
  /** Canonical Postgres data type (lowercase, post-normalize). */
  dataType:             PostgresNativeType;
  /** Namespaced — ej. 'postgres:varchar'. */
  nativeType:           string;
  /**
   * Raw `data_type` from INFORMATION_SCHEMA (standard SQL name, ej.
   * 'character varying', 'integer', 'ARRAY', 'USER-DEFINED').
   */
  rawDataType:          string;
  /**
   * Raw `udt_name` from INFORMATION_SCHEMA (Postgres-specific underlying
   * type, ej. 'varchar', 'int4', '_int4' for int[], 'mood' for ENUM).
   */
  udtName:              string;
  /** True si la column acepta NULL. */
  nullable:             boolean;
  /** Length para char/varchar/bytea (character_maximum_length). */
  characterMaxLength?:  number;
  /** Precision para numeric/decimal (numeric_precision). */
  numericPrecision?:    number;
  /** Scale para numeric/decimal (numeric_scale). */
  numericScale?:        number;
  /** Default value declaration raw (ej. 'now()', 'nextval(...)', '0'). */
  columnDefault?:       string;
  /** True si is_identity = 'YES' (Postgres 10+ GENERATED AS IDENTITY). */
  isIdentity:           boolean;
  /** True si SERIAL/BIGSERIAL (column_default LIKE 'nextval(%') — legacy. */
  isSerial:             boolean;
  /** True si forma parte del primary key. */
  isPrimaryKey:         boolean;
  /**
   * ARRAY element type (udt_name sin prefix `_`) cuando dataType='array'.
   * Ej. para `text[]` udt_name es '_text', element type es 'text'.
   */
  arrayElementType?:    string;
  /** ENUM allowed values cuando dataType='enum'. */
  enumValues?:          string[];
}

export interface PostgresTableSchema {
  database:        string;
  schema:          string;
  table:           PostgresTableInfo;
  columns:         PostgresColumnInfo[];
  /** Primary key column names (ordered, accurate para composite PKs). */
  primaryKey:      string[];
  /**
   * Identity / serial column name (max 1 per table en idiomatic schemas).
   * Cuando presente, es el target preferido para Path A `RETURNING "<col>"`
   * en el adapter Fase 19.2.
   */
  identityColumn?: string;
}

export interface ListTablesOptions {
  /**
   * Tipos a incluir. Default ['BASE TABLE', 'VIEW', 'MATERIALIZED VIEW'].
   * Pasar ['BASE TABLE'] para excluir vistas.
   */
  tableTypes?: ReadonlyArray<'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW'>;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — Postgres → namespaced
// ────────────────────────────────────────────────────────────────────

/**
 * Map de udt_name (or normalized data_type) → canonical PostgresNativeType.
 * Las claves son los tipos low-level que pg reporta vía pg_type.typname /
 * INFORMATION_SCHEMA.udt_name.
 */
const KNOWN_BASE_TYPES: ReadonlyMap<string, PostgresNativeType> = new Map([
  // Numeric
  ['int2', 'smallint'],
  ['smallint', 'smallint'],
  ['int4', 'integer'],
  ['int', 'integer'],
  ['integer', 'integer'],
  ['int8', 'bigint'],
  ['bigint', 'bigint'],
  ['decimal', 'decimal'],
  ['numeric', 'numeric'],
  ['float4', 'real'],
  ['real', 'real'],
  ['float8', 'double_precision'],
  ['double precision', 'double_precision'],
  ['smallserial', 'smallserial'],
  ['serial2', 'smallserial'],
  ['serial', 'serial'],
  ['serial4', 'serial'],
  ['bigserial', 'bigserial'],
  ['serial8', 'bigserial'],
  ['money', 'money'],

  // Char/Text
  ['char', 'char'],
  ['bpchar', 'char'],            // blank-padded char (Postgres internal name)
  ['character', 'char'],
  ['varchar', 'varchar'],
  ['character varying', 'varchar'],
  ['text', 'text'],

  // Binary
  ['bytea', 'bytea'],

  // Datetime
  ['date', 'date'],
  ['time', 'time'],
  ['time without time zone', 'time'],
  ['timetz', 'timetz'],
  ['time with time zone', 'timetz'],
  ['timestamp', 'timestamp'],
  ['timestamp without time zone', 'timestamp'],
  ['timestamptz', 'timestamptz'],
  ['timestamp with time zone', 'timestamptz'],
  ['interval', 'interval'],

  // Boolean
  ['bool', 'boolean'],
  ['boolean', 'boolean'],

  // Network
  ['inet', 'inet'],
  ['cidr', 'cidr'],
  ['macaddr', 'macaddr'],
  ['macaddr8', 'macaddr8'],

  // UUID
  ['uuid', 'uuid'],

  // JSON
  ['json', 'json'],
  ['jsonb', 'jsonb'],

  // XML
  ['xml', 'xml'],

  // Bit
  ['bit', 'bit'],
  ['varbit', 'varbit'],
  ['bit varying', 'varbit'],

  // Text search
  ['tsvector', 'tsvector'],
  ['tsquery', 'tsquery'],

  // Range types (umbrella collapse)
  ['int4range', 'range'],
  ['int8range', 'range'],
  ['numrange', 'range'],
  ['tsrange', 'range'],
  ['tstzrange', 'range'],
  ['daterange', 'range'],

  // Multirange (PG14+)
  ['int4multirange', 'multirange'],
  ['int8multirange', 'multirange'],
  ['nummultirange', 'multirange'],
  ['tsmultirange', 'multirange'],
  ['tstzmultirange', 'multirange'],
  ['datemultirange', 'multirange'],

  // Geometric (umbrella)
  ['point', 'geometric'],
  ['line', 'geometric'],
  ['lseg', 'geometric'],
  ['box', 'geometric'],
  ['path', 'geometric'],
  ['polygon', 'geometric'],
  ['circle', 'geometric'],

  // Spatial (PostGIS extension)
  ['geometry', 'geometry'],
  ['geography', 'geometry'],

  // Vector (pgvector extension)
  ['vector', 'vector'],
]) as ReadonlyMap<string, PostgresNativeType>;

/**
 * Mapea un Postgres udt_name (o data_type fallback) a `postgres:<canonical>`.
 *
 * Casos especiales:
 *   · ARRAY: udt_name viene con prefix `_` (ej. `_int4` para `int[]`).
 *     El caller debe detectar via `data_type === 'ARRAY'` y pasar el
 *     element type stripped, OR llamar con el udt_name raw para mapear
 *     a 'array' umbrella.
 *   · USER-DEFINED: typically ENUM o composite type. Caller resuelve via
 *     pg_type.typtype + pg_enum (Fase 19.2 adapter handles).
 *
 * Examples:
 *   'integer'           → 'postgres:integer'
 *   'int4'              → 'postgres:integer'
 *   'character varying' → 'postgres:varchar'
 *   'bool'              → 'postgres:boolean'
 *   'jsonb'             → 'postgres:jsonb'
 *   'int4range'         → 'postgres:range'
 *   'point'             → 'postgres:geometric'
 *   '_int4'             → 'postgres:array'
 *   'unknown_type'      → null
 */
export function postgresTypeToNativeKey(udtOrDataType: string): string | null {
  if (typeof udtOrDataType !== 'string') return null;
  const t = udtOrDataType.trim().toLowerCase();
  if (!t) return null;

  // Array detection — udt_name has `_` prefix (`_int4`, `_text`, `_uuid`)
  if (t.startsWith('_') && t.length > 1) return `${PG}array`;

  // Direct lookup
  const direct = KNOWN_BASE_TYPES.get(t);
  if (direct) return `${PG}${direct}`;

  return null;
}

// ────────────────────────────────────────────────────────────────────
// Identifier validation — defensive guard sobre database/schema/table names
// ────────────────────────────────────────────────────────────────────

/**
 * Postgres identifier rules: 1-63 chars (NAMEDATALEN - 1 = 63). Permitted:
 * letters (case-preserved when quoted, lowercased when unquoted), digits,
 * `_`, `$`. First char DEBE ser letra o `_`.
 *
 * El name NO se puede parametrizar en queries (`SET search_path TO $1`
 * literal funciona pero `CREATE TABLE $1` NO), así que validamos strict —
 * cualquier crafted name con `;`, comments, espacios, etc. es rejected.
 */
export function isValidPostgresIdentifier(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 63) return false;
  return /^[a-zA-Z_][a-zA-Z0-9_$]{0,62}$/.test(name);
}

/**
 * Double-quote escape un identifier (ej. `name` → `"name"`). Doblamos
 * `"` literal con `""` doubling — paralelo Oracle.
 *
 * Note: Postgres preserves case for quoted identifiers (vs Oracle's
 * uppercase normalization). Caller debe pasar el name con su case
 * desired — no re-uppercase here.
 */
export function doubleQuoteEscape(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

// ────────────────────────────────────────────────────────────────────
// Connection plumbing — buildConfig + executeSchemaQuery
// ────────────────────────────────────────────────────────────────────

/**
 * Build pg.Client config desde credentials. `databaseOverride` permite
 * scoping a un DB específico (vs default de creds).
 *
 * SSL modes (paridad pg native):
 *   · `disable` / false / undefined → no SSL
 *   · `allow` / `require` / true → SSL with rejectUnauthorized=true
 *   · `verify-ca` / `verify-full` → SSL strict mode (rejectUnauthorized=true,
 *     plus sslcert/sslkey/sslrootcert paths cuando provided)
 *
 * Si `creds.connectionString` está set (URI variant
 * `postgresql://user:pass@host:5432/db`), se prefiere — los structured
 * fields se ignoran (excepto SSL config que sigue applying).
 */
export function buildConnectionConfig(
  creds:            ServiceCredentials,
  databaseOverride: string | undefined,
): Record<string, unknown> {
  // URI variant takes precedence
  if (typeof creds.connectionString === 'string' && creds.connectionString.trim()) {
    const config: Record<string, unknown> = {
      connectionString: creds.connectionString.trim(),
    };
    const ssl = buildSslConfig(creds);
    if (ssl !== undefined) config.ssl = ssl;
    return config;
  }

  const config: Record<string, unknown> = {
    host:             String(creds.host || 'localhost'),
    port:             parseInt(String(creds.port ?? 5432), 10) || 5432,
    user:             String(creds.user || creds.username || ''),
    password:         String(creds.password || ''),
    connectionTimeoutMillis: parseInt(String(creds.connectTimeout ?? 15000), 10) || 15000,
  };

  const db = databaseOverride ?? (creds.database ? String(creds.database) : '');
  if (db) config.database = db;

  const ssl = buildSslConfig(creds);
  if (ssl !== undefined) config.ssl = ssl;

  return config;
}

/**
 * Resolve SSL config from creds. Supports boolean + 5 string modes (paridad
 * pg native). Returns undefined when SSL disabled — pg interprets undefined
 * as no-SSL (vs explicit false que en algunas versions fuerza no-SSL incluso
 * si server lo acepta).
 */
function buildSslConfig(creds: ServiceCredentials): unknown {
  const ssl = creds.ssl;

  // Boolean true / 'allow' / 'require' / true — basic SSL
  if (ssl === true || ssl === 'allow' || ssl === 'require') {
    return buildSslWithCerts(creds, true);
  }

  // 'verify-ca' / 'verify-full' — strict SSL, requires CA cert
  if (ssl === 'verify-ca' || ssl === 'verify-full') {
    return buildSslWithCerts(creds, true);
  }

  // false / 'disable' / undefined → no SSL
  return undefined;
}

function buildSslWithCerts(
  creds:              ServiceCredentials,
  rejectUnauthorized: boolean,
): Record<string, unknown> {
  const config: Record<string, unknown> = {
    rejectUnauthorized: creds.allowUnauthorizedCerts !== true && rejectUnauthorized,
  };
  if (creds.sslcert)     config.cert = String(creds.sslcert);
  if (creds.sslkey)      config.key  = String(creds.sslkey);
  if (creds.sslrootcert) config.ca   = String(creds.sslrootcert);
  return config;
}

/**
 * Race close con 2s timeout. Lección 17.6 M.9 — `client.end()` puede
 * colgar serverless si la red hace hang. Errores en close se silencian
 * (no son recovery-actionable).
 */
async function closeConnSafely(client: any, timeoutMs: number = 2000): Promise<void> {
  if (!client) return;
  try {
    await Promise.race([
      client.end(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // ignore — close errors are not recoverable
  }
}

/**
 * Internal helper — abre client, ejecuta query parametrizada, cierra
 * client. Per-call connection (paridad executor, serverless-friendly).
 *
 * Inputs binding via `$N` numbered placeholders (pg native syntax,
 * único de Postgres vs Mssql `@p0` / MySQL `?` / Oracle `:p0`). Critical
 * defensa contra SQL injection — values nunca concat al SQL.
 */
async function executeSchemaQuery<T = Record<string, unknown>>(
  creds:    ServiceCredentials,
  database: string | undefined,
  query:    string,
  values:   ReadonlyArray<unknown> = [],
): Promise<T[]> {
  const pg: any = await import('pg');
  const driver = pg.default ?? pg;
  const config = buildConnectionConfig(creds, database);

  const client = new driver.Client(config);
  await client.connect();
  try {
    const result = await client.query(query, [...values]);
    return Array.isArray(result?.rows) ? (result.rows as T[]) : [];
  } finally {
    await closeConnSafely(client);
  }
}

// ────────────────────────────────────────────────────────────────────
// Public — listDatabases
// ────────────────────────────────────────────────────────────────────

/**
 * System databases que NUNCA contienen user data. `template0` es read-only
 * baseline; `template1` es el modelo para nuevos DBs. `postgres` es el
 * default DB pero a menudo SE USA — no se filtra by default.
 */
const SYSTEM_DATABASES: ReadonlySet<string> = new Set<string>([
  'template0', 'template1',
]);

/**
 * Lista user databases del server. Filtra system DBs (template0/template1).
 * Sort alphabetic asc.
 *
 * Connection scope: scope a `postgres` por convention si creds no especifica.
 * `pg_database` es global en el cluster.
 */
export async function listDatabases(
  creds: ServiceCredentials,
): Promise<PostgresDatabaseInfo[]> {
  const rows = await executeSchemaQuery<{
    datname:  string;
    rolname?: string | null;
    encoding?: string | null;
    collate?: string | null;
  }>(
    creds,
    creds.database ? String(creds.database) : 'postgres',
    `SELECT d.datname,
            r.rolname,
            pg_catalog.pg_encoding_to_char(d.encoding) AS encoding,
            d.datcollate AS collate
       FROM pg_catalog.pg_database d
  LEFT JOIN pg_catalog.pg_roles r ON r.oid = d.datdba
      WHERE d.datistemplate = false
      ORDER BY d.datname ASC`,
  );

  return rows
    .map((r) => ({
      name:      String(r.datname),
      owner:     typeof r.rolname  === 'string' ? r.rolname  : undefined,
      encoding:  typeof r.encoding === 'string' ? r.encoding : undefined,
      collation: typeof r.collate  === 'string' ? r.collate  : undefined,
    }))
    .filter((d) => !SYSTEM_DATABASES.has(d.name.toLowerCase()));
}

// ────────────────────────────────────────────────────────────────────
// Public — listSchemas
// ────────────────────────────────────────────────────────────────────

const SYSTEM_SCHEMA_PREFIXES: ReadonlyArray<string> = [
  'pg_',                  // pg_catalog, pg_temp_*, pg_toast*, pg_toast_temp_*
];

const SYSTEM_SCHEMA_EXACT: ReadonlySet<string> = new Set<string>([
  'information_schema',
]);

function isSystemSchema(name: string): boolean {
  if (SYSTEM_SCHEMA_EXACT.has(name)) return true;
  return SYSTEM_SCHEMA_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * Lista schemas (namespaces) de una database. Default filtra system
 * schemas (pg_catalog, information_schema, pg_temp_*, pg_toast*).
 * Sort alphabetic asc.
 *
 * Note: 'public' schema es el default y SIEMPRE incluido cuando existe.
 */
export async function listSchemas(
  creds:    ServiceCredentials,
  database: string,
): Promise<PostgresSchemaInfo[]> {
  if (!database) throw new Error('Postgres listSchemas: database is required');
  if (!isValidPostgresIdentifier(database)) {
    throw new Error(`Postgres listSchemas: invalid database name '${database}'`);
  }

  const rows = await executeSchemaQuery<{
    schema_name:  string;
    schema_owner: string;
  }>(
    creds,
    database,
    `SELECT schema_name, schema_owner
       FROM information_schema.schemata
       ORDER BY schema_name ASC`,
  );

  return rows
    .map((r) => ({
      name:  String(r.schema_name),
      owner: typeof r.schema_owner === 'string' ? r.schema_owner : undefined,
    }))
    .filter((s) => !isSystemSchema(s.name));
}

// ────────────────────────────────────────────────────────────────────
// Public — listTables
// ────────────────────────────────────────────────────────────────────

/**
 * Lista BASE TABLE + VIEW + MATERIALIZED VIEW del schema. Sort alphabetic
 * asc. UNION para incluir matviews (que NO aparecen en INFORMATION_SCHEMA.
 * TABLES — pg quirk).
 */
export async function listTables(
  creds:    ServiceCredentials,
  database: string,
  schema:   string,
  opts?:    ListTablesOptions,
): Promise<PostgresTableInfo[]> {
  if (!database) throw new Error('Postgres listTables: database is required');
  if (!schema)   throw new Error('Postgres listTables: schema is required');
  if (!isValidPostgresIdentifier(database)) {
    throw new Error(`Postgres listTables: invalid database name '${database}'`);
  }
  if (!isValidPostgresIdentifier(schema)) {
    throw new Error(`Postgres listTables: invalid schema name '${schema}'`);
  }

  const rows = await executeSchemaQuery<{
    table_name:    string;
    table_schema:  string;
    table_catalog: string;
    table_type:    string;
    estimated_rows?: number | string | null;
  }>(
    creds,
    database,
    `SELECT t.table_name,
            t.table_schema,
            t.table_catalog,
            t.table_type,
            COALESCE(c.reltuples::bigint, 0) AS estimated_rows
       FROM information_schema.tables t
  LEFT JOIN pg_catalog.pg_class c
         ON c.relname = t.table_name
        AND c.relnamespace = (
              SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = t.table_schema
            )
      WHERE t.table_schema = $1
   UNION ALL
     SELECT mv.matviewname    AS table_name,
            mv.schemaname      AS table_schema,
            $2                 AS table_catalog,
            'MATERIALIZED VIEW' AS table_type,
            COALESCE(c.reltuples::bigint, 0) AS estimated_rows
       FROM pg_catalog.pg_matviews mv
  LEFT JOIN pg_catalog.pg_class c
         ON c.relname = mv.matviewname
        AND c.relnamespace = (
              SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = mv.schemaname
            )
      WHERE mv.schemaname = $1
      ORDER BY table_name ASC`,
    [schema, database],
  );

  const allowedTypes = new Set<string>(opts?.tableTypes ?? ['BASE TABLE', 'VIEW', 'MATERIALIZED VIEW']);

  return rows
    .filter((r) => allowedTypes.has(String(r.table_type).toUpperCase()))
    .map((r) => {
      const out: PostgresTableInfo = {
        name:      String(r.table_name),
        schema:    String(r.table_schema),
        database:  String(r.table_catalog),
        tableType: String(r.table_type).toUpperCase() as 'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW',
      };
      const est = r.estimated_rows;
      const estNum = typeof est === 'number' ? est : typeof est === 'string' ? Number(est) : 0;
      if (Number.isFinite(estNum) && estNum > 0) out.estimatedRows = estNum;
      return out;
    });
}

// ────────────────────────────────────────────────────────────────────
// Public — getTableSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Devuelve metadata + columns + identity + PK. 3 round-trips:
 *
 *   1. PREFLIGHT — INFORMATION_SCHEMA.TABLES + pg_matviews UNION
 *      Confirma existencia + captura `tableType` real ('BASE TABLE' |
 *      'VIEW' | 'MATERIALIZED VIEW'). Sin esto el descriptor downstream
 *      hardcodearía 'BASE TABLE' breaking VIEW/MATVIEW gating (lección
 *      cross-fase 16.6 M.5 / 17.6 M.4 — preventiva desde día 1).
 *
 *   2. INFORMATION_SCHEMA.COLUMNS + pg_type ENUM extraction
 *      Incluye data_type, udt_name, is_nullable, character_maximum_length,
 *      numeric_precision, numeric_scale, column_default, is_identity (PG
 *      10+). LEFT JOIN pg_type/pg_enum para ENUM allowed values inline.
 *
 *   3. INFORMATION_SCHEMA.KEY_COLUMN_USAGE ⨝ TABLE_CONSTRAINTS — PK cols
 *      ordered (composite-aware via ordinal_position).
 *
 * Identity column detection (10+ vs legacy SERIAL):
 *   · is_identity = 'YES' → IDENTITY (10+) — preferred
 *   · column_default LIKE 'nextval(%' → SERIAL/BIGSERIAL legacy fallback
 */
export async function getTableSchema(
  creds:    ServiceCredentials,
  database: string,
  schema:   string,
  table:    string,
): Promise<PostgresTableSchema> {
  if (!database) throw new Error('Postgres getTableSchema: database is required');
  if (!schema)   throw new Error('Postgres getTableSchema: schema is required');
  if (!table)    throw new Error('Postgres getTableSchema: table is required');
  if (!isValidPostgresIdentifier(database)) {
    throw new Error(`Postgres getTableSchema: invalid database name '${database}'`);
  }
  if (!isValidPostgresIdentifier(schema)) {
    throw new Error(`Postgres getTableSchema: invalid schema name '${schema}'`);
  }
  if (!isValidPostgresIdentifier(table)) {
    throw new Error(`Postgres getTableSchema: invalid table name '${table}'`);
  }

  // 1. Preflight: existence + tableType (UNION TABLES + matviews)
  const tableRows = await executeSchemaQuery<{
    table_name:      string;
    table_schema:    string;
    table_catalog:   string;
    table_type:      string;
    estimated_rows?: number | string | null;
  }>(
    creds,
    database,
    `SELECT t.table_name,
            t.table_schema,
            t.table_catalog,
            t.table_type,
            COALESCE(c.reltuples::bigint, 0) AS estimated_rows
       FROM information_schema.tables t
  LEFT JOIN pg_catalog.pg_class c
         ON c.relname = t.table_name
        AND c.relnamespace = (
              SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = t.table_schema
            )
      WHERE t.table_schema = $1 AND t.table_name = $2
   UNION ALL
     SELECT mv.matviewname     AS table_name,
            mv.schemaname       AS table_schema,
            $3                  AS table_catalog,
            'MATERIALIZED VIEW' AS table_type,
            COALESCE(c.reltuples::bigint, 0) AS estimated_rows
       FROM pg_catalog.pg_matviews mv
  LEFT JOIN pg_catalog.pg_class c
         ON c.relname = mv.matviewname
        AND c.relnamespace = (
              SELECT oid FROM pg_catalog.pg_namespace WHERE nspname = mv.schemaname
            )
      WHERE mv.schemaname = $1 AND mv.matviewname = $2
      LIMIT 1`,
    [schema, table, database],
  );
  if (tableRows.length === 0) {
    throw new Error(`Postgres getTableSchema: table '${database}.${schema}.${table}' not found`);
  }
  const tableMeta = tableRows[0]!;
  const tableTypeUpper = String(tableMeta.table_type).toUpperCase();
  const tableType: PostgresTableInfo['tableType'] =
    tableTypeUpper === 'VIEW' ? 'VIEW'
    : tableTypeUpper === 'MATERIALIZED VIEW' ? 'MATERIALIZED VIEW'
    : 'BASE TABLE';

  // 2. Columns with ENUM extraction inline
  const columnRows = await executeSchemaQuery<{
    column_name:               string;
    ordinal_position:          number;
    is_nullable:               string;
    data_type:                 string;
    udt_name:                  string;
    character_maximum_length?: number | null;
    numeric_precision?:        number | null;
    numeric_scale?:            number | null;
    column_default?:           string | null;
    is_identity?:              string | null;
    enum_values?:              string[] | null;
  }>(
    creds,
    database,
    `SELECT c.column_name,
            c.ordinal_position,
            c.is_nullable,
            c.data_type,
            c.udt_name,
            c.character_maximum_length,
            c.numeric_precision,
            c.numeric_scale,
            c.column_default,
            c.is_identity,
            (
              SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
                FROM pg_catalog.pg_type t
                JOIN pg_catalog.pg_enum e ON e.enumtypid = t.oid
               WHERE t.typname = c.udt_name
            ) AS enum_values
       FROM information_schema.columns c
      WHERE c.table_schema = $1 AND c.table_name = $2
      ORDER BY c.ordinal_position ASC`,
    [schema, table],
  );

  // 3. Primary key columns (composite-aware)
  const pkRows = await executeSchemaQuery<{ column_name: string; ordinal_position: number }>(
    creds,
    database,
    `SELECT kcu.column_name, kcu.ordinal_position
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON tc.constraint_name  = kcu.constraint_name
        AND tc.table_schema     = kcu.table_schema
        AND tc.table_name       = kcu.table_name
      WHERE tc.constraint_type = 'PRIMARY KEY'
        AND tc.table_schema = $1
        AND tc.table_name   = $2
      ORDER BY kcu.ordinal_position ASC`,
    [schema, table],
  );
  const primaryKey = pkRows.map((r) => String(r.column_name));
  const pkSet = new Set(primaryKey);

  let identityColumn: string | undefined;
  const columns: PostgresColumnInfo[] = columnRows.map((r) => {
    const rawDataType = String(r.data_type);
    const udtName     = String(r.udt_name);
    const colName     = String(r.column_name);

    // Identity detection: prefer is_identity (10+), fallback a SERIAL nextval
    const isIdentity10  = String(r.is_identity ?? '').toUpperCase() === 'YES';
    const colDefault    = typeof r.column_default === 'string' ? r.column_default : '';
    const isSerialLegacy = /^nextval\(/i.test(colDefault.trim());
    const isIdentity     = isIdentity10 || isSerialLegacy;
    if (isIdentity && !identityColumn) identityColumn = colName;

    // Resolve nativeType:
    //   · ARRAY (data_type='ARRAY' OR udt_name starts '_') → 'array' umbrella
    //   · USER-DEFINED with enum_values → 'enum'
    //   · USER-DEFINED without enum_values → 'composite'
    //   · Otherwise: udt_name lookup → fallback to data_type lookup
    let nativeType: string;
    let dataType: PostgresNativeType;
    let arrayElementType: string | undefined;
    let enumValues: string[] | undefined;

    if (rawDataType === 'ARRAY' || udtName.startsWith('_')) {
      nativeType = `${PG}array`;
      dataType   = 'array';
      // Strip leading `_` to get element udt_name
      arrayElementType = udtName.startsWith('_') ? udtName.slice(1) : undefined;
    } else if (rawDataType === 'USER-DEFINED' && Array.isArray(r.enum_values) && r.enum_values.length > 0) {
      nativeType = `${PG}enum`;
      dataType   = 'enum';
      enumValues = [...r.enum_values];
    } else if (rawDataType === 'USER-DEFINED') {
      nativeType = `${PG}composite`;
      dataType   = 'composite';
    } else {
      const udtKey = postgresTypeToNativeKey(udtName);
      const dtKey  = postgresTypeToNativeKey(rawDataType);
      const resolved = udtKey ?? dtKey;
      if (resolved) {
        nativeType = resolved;
        dataType   = resolved.slice(PG.length) as PostgresNativeType;
      } else {
        // Unknown type — preserve as `postgres:<udtname>` lowercase
        nativeType = `${PG}${udtName.toLowerCase()}`;
        dataType   = udtName.toLowerCase() as PostgresNativeType;
      }
    }

    const out: PostgresColumnInfo = {
      name:            colName,
      ordinalPosition: Number(r.ordinal_position),
      dataType,
      nativeType,
      rawDataType,
      udtName,
      nullable:        String(r.is_nullable).toUpperCase() === 'YES',
      isIdentity,
      isSerial:        isSerialLegacy,
      isPrimaryKey:    pkSet.has(colName),
    };
    if (typeof r.character_maximum_length === 'number') out.characterMaxLength = r.character_maximum_length;
    if (typeof r.numeric_precision === 'number')        out.numericPrecision   = r.numeric_precision;
    if (typeof r.numeric_scale === 'number')            out.numericScale       = r.numeric_scale;
    if (colDefault) out.columnDefault = colDefault;
    if (arrayElementType) out.arrayElementType = arrayElementType;
    if (enumValues) out.enumValues = enumValues;

    return out;
  });

  const tableInfo: PostgresTableInfo = {
    name:      table,
    schema,
    database,
    tableType,
  };
  const est = tableMeta.estimated_rows;
  const estNum = typeof est === 'number' ? est : typeof est === 'string' ? Number(est) : 0;
  if (Number.isFinite(estNum) && estNum > 0) tableInfo.estimatedRows = estNum;

  return {
    database,
    schema,
    table:   tableInfo,
    columns,
    primaryKey,
    ...(identityColumn ? { identityColumn } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para el adapter Fase 19.2
// ────────────────────────────────────────────────────────────────────

export { closeConnSafely };
