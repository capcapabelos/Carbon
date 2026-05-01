// ═══════════════════════════════════════════════════════════════════
// lib/services/supabase/schema.ts — Fase 22.1
//
// Schema introspection para Supabase via PostgREST OpenAPI 2.0 spec.
// Cuatro capabilities expuestas:
//
//   · getOpenAPISpec(creds, schema?)       — internal helper, single
//                                              source de truth para
//                                              tablas + columns + types.
//   · listSchemas(creds, opts?)             — probe schemas accesibles
//                                              vía Accept-Profile header.
//   · listTables(creds, schema)             — extrae tables del paths
//                                              object del OpenAPI doc.
//   · getTableSchema(creds, schema, table)  — devuelve metadata + columns
//                                              + identity column + PK
//                                              parsing de definitions[].
//
// Source-of-truth decision (Fase 22.0)
// ─────────────────────────────────────
// Supabase = PostgREST + PostgreSQL + auth/storage layers. Tres opciones
// de discovery evaluadas:
//   (A) `pg_meta` REST endpoint — interno de Supabase Studio, NO público.
//   (B) PostgREST OpenAPI spec — `GET /rest/v1/` con apikey/Bearer
//       devuelve OpenAPI 2.0 con TODAS las tables + columns + types
//       accesibles al serviceRole. **Esta es la vía limpia (elegida)**.
//   (C) Supabase Management API — `/v1/projects/{ref}/database/tables`
//       requiere PAT + project_ref — out of scope MVP.
//
// Single round-trip por schema vía OpenAPI doc — más eficiente que
// `INFORMATION_SCHEMA` queries del adapter Postgres (3 round-trips):
// PostgREST sirve toda la metadata pre-computed.
//
// Spoof detection (cross-fase 21.1 lección)
// ──────────────────────────────────────────
// El OpenAPI doc incluye `host` (project subdomain) y `info.version` —
// validamos `host` matches `creds.host` parsed hostname. Mismatch
// indica response interceptada o creds apuntando a host distinto del
// que respondió. Throw `SupabaseHostMismatchError`.
//
// Schema discovery via probe (PostgREST limitation)
// ──────────────────────────────────────────────────
// PostgREST expone solo schemas en `db-schemas` config (server-side).
// Default Supabase: `public` + `storage` + `graphql_public`. NO hay
// endpoint para listar schemas — probamos cada candidato vía
// `Accept-Profile: <name>` header. Schemas que respondan 200 OK con
// `swagger: '2.0'` se consideran accesibles. `public` siempre se
// asume disponible (default schema).
//
// PK / Foreign Key marker parsing
// ────────────────────────────────
// PostgREST embebe markers en `description` field de cada column:
//   · `<pk/>` → primary key
//   · `<fk table='users' column='id'/>` → foreign key reference
// Los stripeamos del description user-facing antes de exponerlo.
//
// Identity column detection
// ─────────────────────────
//   1. column_default LIKE 'nextval(%' → SERIAL/BIGSERIAL legacy (PG <10
//      o opt-in en PG 10+) — preferred match.
//   2. format ∈ {integer, bigint} AND isPrimaryKey AND no default →
//      candidato GENERATED AS IDENTITY (PG 10+). PostgREST sometimes
//      omits default for IDENTITY cols.
// El identity column se usa Fase 22.2 para Path A: `Prefer:
// return=representation` parsing del response devuelve la fila completa
// con el id auto-generated, executor extrae `response[0][identityColumn]`.
//
// Auth (paridad executor + tester)
// ────────────────────────────────
//   · `creds.host` (project URL: https://<ref>.supabase.co)
//   · `creds.serviceRole` (service_role JWT — bypasses RLS)
//   · OR `creds.apiKey` / `creds.token` fallback aliases
//
// Multi-statement / injection
// ───────────────────────────
// PostgREST endpoints son atómicos por table-resource, sin SQL textual
// — NO hay risk de multi-statement (vs Postgres adapter Fase 19.5
// requiere injection guard). Identifier validation sigue siendo
// mandatory para path-construction safety.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';

const SB = 'supabase:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface SupabaseSchemaInfo {
  /** Schema name (case-preserved). */
  name: string;
  /** True si el schema fue verified vía probe (vs assumed). */
  probed?: boolean;
}

export interface SupabaseTableInfo {
  /** Table name (case-preserved). */
  name:        string;
  /** Schema (namespace) containing the table. */
  schema:      string;
  /**
   * 'BASE TABLE' | 'VIEW'. PostgREST no distingue de manera fiable en
   * el OpenAPI spec — exposes ambos como paths. Heuristic: si la table
   * tiene PATCH/POST/DELETE methods => BASE TABLE; si solo GET => VIEW.
   */
  tableType:   'BASE TABLE' | 'VIEW';
  /** User-facing description if present in OpenAPI tag. */
  description?: string;
}

/**
 * Supabase native type set — subset de Postgres native types reachable
 * via OpenAPI 2.0 format strings. PostgREST mapea PG types a OpenAPI
 * standard formats + extension formats; reusamos canonical Postgres
 * names con namespace `supabase:` para clean Service-level identity.
 */
export type SupabaseNativeType =
  // Numeric (8)
  | 'smallint' | 'integer' | 'bigint'
  | 'decimal' | 'numeric'
  | 'real' | 'double_precision'
  | 'money'
  // Char/Text (3)
  | 'char' | 'varchar' | 'text'
  // Binary (1)
  | 'bytea'
  // Datetime (6)
  | 'date' | 'time' | 'timetz' | 'timestamp' | 'timestamptz' | 'interval'
  // Boolean (1)
  | 'boolean'
  // Network (3)
  | 'inet' | 'cidr' | 'macaddr'
  // UUID (1)
  | 'uuid'
  // JSON (2)
  | 'json' | 'jsonb'
  // Array umbrella
  | 'array'
  // ENUM
  | 'enum'
  // pgvector extension
  | 'vector'
  // Catch-all unknown / composite
  | 'unknown';

export interface SupabaseColumnInfo {
  /** Column name (case-preserved). */
  name:                 string;
  /** 1-indexed column position (derived from OpenAPI `properties` order). */
  ordinalPosition:      number;
  /** Canonical Supabase data type (lowercase post-normalize). */
  dataType:             SupabaseNativeType;
  /** Namespaced — ej. 'supabase:varchar'. */
  nativeType:           string;
  /**
   * Raw `format` from OpenAPI definition (PG type name, ej. 'integer',
   * 'character varying', 'timestamp with time zone', 'jsonb', 'uuid').
   */
  rawFormat:            string;
  /**
   * Raw `type` from OpenAPI definition ('integer' | 'string' | 'number'
   * | 'boolean' | 'array' | 'object'). Useful for client-side validation.
   */
  rawType:              string;
  /** True si la column acepta NULL (derived from `required` array). */
  nullable:             boolean;
  /** Length para char/varchar (maxLength field in OpenAPI). */
  characterMaxLength?:  number;
  /** Default value declaration raw (ej. 'now()', 'nextval(...)', '0'). */
  columnDefault?:       string;
  /** True si column es identity / serial — target Path A para inserts. */
  isIdentity:           boolean;
  /** True si forma parte del primary key (parsed `<pk/>` marker). */
  isPrimaryKey:         boolean;
  /** True si forma parte de un foreign key (parsed `<fk .../>` marker). */
  isForeignKey:         boolean;
  /** Foreign key reference target cuando isForeignKey. */
  foreignKeyRef?:       { schema?: string; table: string; column: string };
  /** ENUM allowed values cuando dataType='enum'. */
  enumValues?:          string[];
  /** ARRAY element format raw cuando dataType='array'. */
  arrayElementType?:    string;
  /** User-facing description (markers stripped). */
  description?:         string;
}

export interface SupabaseTableSchema {
  schema:          string;
  table:           SupabaseTableInfo;
  columns:         SupabaseColumnInfo[];
  /** Primary key column names (ordered por ordinalPosition). */
  primaryKey:      string[];
  /**
   * Identity column name (max 1 per table en idiomatic schemas). Cuando
   * presente, Fase 22.2 adapter extrae `response[0][<identityColumn>]`
   * post-INSERT con `Prefer: return=representation`.
   */
  identityColumn?: string;
  /** Validated host portion (matches creds.host). */
  host:            string;
  /** PostgreSQL version best-effort from response headers (x-postgres-version). */
  postgresVersion?: string;
}

export interface ListSchemasOptions {
  /**
   * Schemas adicionales a probar (más allá del default 'public'). Useful
   * cuando el user sabe que su instance expone 'storage' / 'graphql_public'
   * / custom schemas. Default candidate set: ['public', 'storage',
   * 'graphql_public']. 'public' SIEMPRE incluido (assumed available).
   */
  candidateSchemas?: ReadonlyArray<string>;
  /** Skip probing — return solo `[{name: 'public', probed: false}]`. */
  skipProbe?: boolean;
}

// ────────────────────────────────────────────────────────────────────
// Errors
// ────────────────────────────────────────────────────────────────────

export class SupabaseHostMismatchError extends Error {
  constructor(public readonly credsHost: string, public readonly specHost: string) {
    super(`Supabase host mismatch: creds=${credsHost} spec=${specHost} (possible spoofed response)`);
    this.name = 'SupabaseHostMismatchError';
  }
}

export class SupabaseOpenAPIError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'SupabaseOpenAPIError';
  }
}

// ────────────────────────────────────────────────────────────────────
// OpenAPI spec — minimal type set we consume (Swagger 2.0 subset)
// ────────────────────────────────────────────────────────────────────

interface OpenAPIProperty {
  type?:        string;
  format?:      string;
  description?: string;
  default?:     unknown;
  enum?:        ReadonlyArray<unknown>;
  maxLength?:   number;
  items?:       OpenAPIProperty;
}

interface OpenAPIDefinition {
  type?:       'object';
  required?:   ReadonlyArray<string>;
  properties?: Record<string, OpenAPIProperty>;
  description?: string;
}

interface OpenAPIPathItem {
  get?:    Record<string, unknown>;
  post?:   Record<string, unknown>;
  patch?:  Record<string, unknown>;
  delete?: Record<string, unknown>;
}

export interface OpenAPISpec {
  swagger?:    '2.0';
  info?:       { title?: string; version?: string; description?: string };
  host?:       string;
  basePath?:   string;
  paths?:      Record<string, OpenAPIPathItem>;
  definitions?: Record<string, OpenAPIDefinition>;
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — PostgreSQL format strings → SupabaseNativeType
// ────────────────────────────────────────────────────────────────────

/**
 * PostgREST OpenAPI emite `format` con el PG native name canonical
 * (`integer`, `bigint`, `character varying`, `timestamp with time zone`,
 * etc.). El `type` field es Swagger 2.0 standard (`integer` | `string`
 * | `number` | `boolean` | `array` | `object`). Resolución prefiere
 * `format` (más específico) y cae a `type` cuando `format` ausente o
 * unknown.
 */
const KNOWN_FORMATS: ReadonlyMap<string, SupabaseNativeType> = new Map([
  // Numeric
  ['smallint',                  'smallint'],
  ['int2',                      'smallint'],
  ['integer',                   'integer'],
  ['int',                       'integer'],
  ['int4',                      'integer'],
  ['bigint',                    'bigint'],
  ['int8',                      'bigint'],
  ['decimal',                   'decimal'],
  ['numeric',                   'numeric'],
  ['real',                      'real'],
  ['float4',                    'real'],
  ['double precision',          'double_precision'],
  ['float8',                    'double_precision'],
  ['money',                     'money'],
  // SERIAL family — PostgREST exposes underlying integer/bigint format
  // pero el column_default `nextval(...)` permite identity detection.
  ['smallserial',               'smallint'],
  ['serial',                    'integer'],
  ['serial4',                   'integer'],
  ['bigserial',                 'bigint'],
  ['serial8',                   'bigint'],

  // Char/Text
  ['char',                      'char'],
  ['bpchar',                    'char'],
  ['character',                 'char'],
  ['varchar',                   'varchar'],
  ['character varying',         'varchar'],
  ['text',                      'text'],

  // Binary
  ['bytea',                     'bytea'],

  // Datetime
  ['date',                      'date'],
  ['time',                      'time'],
  ['time without time zone',    'time'],
  ['timetz',                    'timetz'],
  ['time with time zone',       'timetz'],
  ['timestamp',                 'timestamp'],
  ['timestamp without time zone', 'timestamp'],
  ['timestamptz',               'timestamptz'],
  ['timestamp with time zone',  'timestamptz'],
  ['interval',                  'interval'],

  // Boolean
  ['bool',                      'boolean'],
  ['boolean',                   'boolean'],

  // Network
  ['inet',                      'inet'],
  ['cidr',                      'cidr'],
  ['macaddr',                   'macaddr'],

  // UUID
  ['uuid',                      'uuid'],

  // JSON
  ['json',                      'json'],
  ['jsonb',                     'jsonb'],

  // pgvector extension
  ['vector',                    'vector'],
]);

/**
 * Mapea `format` (preferred) o `type` Swagger fallback a `supabase:<canonical>`.
 *
 * Special cases:
 *   · `array` Swagger type sin items.format → 'supabase:array' umbrella.
 *   · `object` Swagger type → 'supabase:jsonb' (most likely a JSON column).
 *   · Format con prefix `_` (PG array udt_name like `_int4`) → 'supabase:array'.
 *   · Unknown → 'supabase:unknown' (catch-all preservado para troubleshooting).
 */
export function supabaseFormatToNativeKey(
  format: string | undefined,
  type:   string | undefined,
): { native: string; data: SupabaseNativeType } {
  const fmtRaw = typeof format === 'string' ? format.trim().toLowerCase() : '';
  const tRaw   = typeof type   === 'string' ? type.trim().toLowerCase()   : '';

  // Array detection — udt-style `_int4` or Swagger array
  if (fmtRaw && fmtRaw.startsWith('_') && fmtRaw.length > 1) {
    return { native: `${SB}array`, data: 'array' };
  }
  if (tRaw === 'array') {
    return { native: `${SB}array`, data: 'array' };
  }

  // Format direct lookup
  if (fmtRaw) {
    const direct = KNOWN_FORMATS.get(fmtRaw);
    if (direct) return { native: `${SB}${direct}`, data: direct };
  }

  // Fallback to Swagger type
  if (tRaw === 'integer')  return { native: `${SB}integer`, data: 'integer' };
  if (tRaw === 'number')   return { native: `${SB}numeric`, data: 'numeric' };
  if (tRaw === 'boolean')  return { native: `${SB}boolean`, data: 'boolean' };
  if (tRaw === 'string')   return { native: `${SB}text`,    data: 'text' };
  if (tRaw === 'object')   return { native: `${SB}jsonb`,   data: 'jsonb' };

  return { native: `${SB}unknown`, data: 'unknown' };
}

// ────────────────────────────────────────────────────────────────────
// Identifier validation — defensive guard sobre schema/table names
// ────────────────────────────────────────────────────────────────────

/**
 * Postgres identifier rules (NAMEDATALEN = 63). PostgREST acepta los
 * mismos chars como path segments. Schema/table names con caracteres
 * exóticos se rechazan defensivamente — mismo regex que postgres adapter.
 */
export function isValidSupabaseIdentifier(name: string): boolean {
  if (typeof name !== 'string') return false;
  if (name.length < 1 || name.length > 63) return false;
  return /^[a-zA-Z_][a-zA-Z0-9_$]{0,62}$/.test(name);
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — getOpenAPISpec
// ────────────────────────────────────────────────────────────────────

function normalizeHost(creds: ServiceCredentials): string {
  const raw = String(creds.host || creds.url || '').trim();
  if (!raw) throw new Error('Supabase: host credential is required');
  return raw.replace(/\/+$/, '');
}

function getApiKey(creds: ServiceCredentials): string {
  const k = creds.serviceRole || creds.apiKey || creds.token || '';
  return typeof k === 'string' ? k : '';
}

function buildHeaders(
  creds: ServiceCredentials,
  extra?: Record<string, string>,
): Record<string, string> {
  const apiKey = getApiKey(creds);
  return {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/openapi+json, application/json',
    ...extra,
  };
}

function extractHostname(urlOrHost: string): string {
  const trimmed = String(urlOrHost || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    // Not a full URL — assume bare hostname.
    return trimmed.toLowerCase();
  }
}

/**
 * Fetch OpenAPI spec del project. Optional `schema` se envía vía
 * `Accept-Profile` para scope a non-public schema.
 *
 * Throws:
 *   · `SupabaseOpenAPIError` cuando status != 2xx o body no es JSON
 *     parseable como OpenAPI 2.0.
 *   · `SupabaseHostMismatchError` cuando spec.host no matches creds.host.
 *
 * Spoof detection (cross-fase 21.1 Stripe livemode pattern):
 *   PostgREST embeds project subdomain en spec.host (ej. 'abcd.supabase.co').
 *   Validamos contra el hostname extraído de `creds.host` URL. Mismatch
 *   indica response interceptada o redirect cross-tenant — abort.
 */
export async function getOpenAPISpec(
  creds:  ServiceCredentials,
  schema?: string,
): Promise<OpenAPISpec> {
  const hostUrl = normalizeHost(creds);
  const apiKey  = getApiKey(creds);
  if (!apiKey) throw new Error('Supabase: serviceRole credential is required');

  const headers = buildHeaders(creds);
  if (schema && schema !== 'public') {
    if (!isValidSupabaseIdentifier(schema)) {
      throw new Error(`Supabase getOpenAPISpec: invalid schema name '${schema}'`);
    }
    headers['Accept-Profile'] = schema;
  }

  const res = await fetch(`${hostUrl}/rest/v1/`, { method: 'GET', headers });

  if (!res.ok) {
    let bodyHint = '';
    try {
      const txt = await res.text();
      bodyHint = txt ? ` — ${txt.slice(0, 200)}` : '';
    } catch {
      // ignore
    }
    throw new SupabaseOpenAPIError(
      res.status,
      `Supabase OpenAPI ${res.status} ${res.statusText}${bodyHint}`,
    );
  }

  let spec: OpenAPISpec;
  try {
    spec = await res.json() as OpenAPISpec;
  } catch (err) {
    throw new SupabaseOpenAPIError(
      res.status,
      `Supabase OpenAPI: invalid JSON response — ${(err as Error).message}`,
    );
  }

  if (!spec || typeof spec !== 'object' || spec.swagger !== '2.0') {
    throw new SupabaseOpenAPIError(
      res.status,
      'Supabase OpenAPI: response is not a valid OpenAPI 2.0 document',
    );
  }

  // Spoof detection — host validation
  const credsHost = extractHostname(hostUrl);
  const specHost  = String(spec.host || '').trim().toLowerCase();
  if (specHost && credsHost && specHost !== credsHost) {
    throw new SupabaseHostMismatchError(credsHost, specHost);
  }

  return spec;
}

// ────────────────────────────────────────────────────────────────────
// Public — listSchemas (probe-based)
// ────────────────────────────────────────────────────────────────────

const DEFAULT_CANDIDATE_SCHEMAS: ReadonlyArray<string> = [
  'public',
  'storage',
  'graphql_public',
];

/**
 * Lista schemas accesibles vía Accept-Profile probe. PostgREST no expone
 * un endpoint para listar schemas — probamos cada candidato y filtramos
 * los que respondan 200 OK con OpenAPI 2.0 doc.
 *
 * `public` SIEMPRE se devuelve (assumed available — default schema).
 *
 * Cuando `opts.skipProbe` es true → return solo [{name: 'public'}] sin
 * round-trips. Útil cuando el caller knows que el user solo opera en
 * public (caso 99% de Supabase projects).
 */
export async function listSchemas(
  creds: ServiceCredentials,
  opts?: ListSchemasOptions,
): Promise<SupabaseSchemaInfo[]> {
  if (opts?.skipProbe) {
    return [{ name: 'public', probed: false }];
  }

  const candidates = Array.from(new Set([
    'public',
    ...(opts?.candidateSchemas ?? DEFAULT_CANDIDATE_SCHEMAS),
  ])).filter(isValidSupabaseIdentifier);

  const results: SupabaseSchemaInfo[] = [];

  for (const candidate of candidates) {
    if (candidate === 'public') {
      // Always present — verify quickly that the project responds at all.
      try {
        await getOpenAPISpec(creds);
        results.push({ name: 'public', probed: true });
      } catch {
        // Even base call fails — surface 'public' but not probed.
        results.push({ name: 'public', probed: false });
      }
      continue;
    }
    try {
      await getOpenAPISpec(creds, candidate);
      results.push({ name: candidate, probed: true });
    } catch {
      // Schema not exposed via db-schemas — skip silently.
    }
  }

  // Sort alphabetic asc, but keep 'public' first.
  const publicEntry = results.find((r) => r.name === 'public');
  const others = results
    .filter((r) => r.name !== 'public')
    .sort((a, b) => a.name.localeCompare(b.name));

  return publicEntry ? [publicEntry, ...others] : others;
}

// ────────────────────────────────────────────────────────────────────
// Public — listTables
// ────────────────────────────────────────────────────────────────────

/**
 * Lista tables (BASE TABLE + VIEW) del schema. Parses `paths` object
 * del OpenAPI doc — filtra `/rpc/*` (stored procedures) y root path `/`.
 *
 * Heuristic tableType:
 *   · path con POST/PATCH/DELETE methods → 'BASE TABLE' (writable)
 *   · path con solo GET → 'VIEW' (read-only)
 *
 * Sort alphabetic asc.
 */
export async function listTables(
  creds:  ServiceCredentials,
  schema: string,
): Promise<SupabaseTableInfo[]> {
  if (!schema) throw new Error('Supabase listTables: schema is required');
  if (!isValidSupabaseIdentifier(schema)) {
    throw new Error(`Supabase listTables: invalid schema name '${schema}'`);
  }

  const spec = await getOpenAPISpec(creds, schema);
  const paths = spec.paths ?? {};
  const result: SupabaseTableInfo[] = [];

  for (const [pathKey, pathItem] of Object.entries(paths)) {
    if (!pathKey || pathKey === '/') continue;
    if (pathKey.startsWith('/rpc/')) continue;

    // pathKey shape: '/<table>'
    const tableName = pathKey.slice(1);
    if (!tableName || !isValidSupabaseIdentifier(tableName)) continue;

    const item = pathItem as OpenAPIPathItem;
    const isWritable = !!(item.post || item.patch || item.delete);

    const out: SupabaseTableInfo = {
      name:      tableName,
      schema,
      tableType: isWritable ? 'BASE TABLE' : 'VIEW',
    };
    // Best-effort description from definition
    const def = spec.definitions?.[tableName];
    if (def?.description) out.description = def.description;

    result.push(out);
  }

  return result.sort((a, b) => a.name.localeCompare(b.name));
}

// ────────────────────────────────────────────────────────────────────
// Description marker parsing — <pk/>, <fk .../>
// ────────────────────────────────────────────────────────────────────

const PK_MARKER_RE = /<pk\s*\/>/i;
const FK_MARKER_RE = /<fk\s+table=['"]([^'"]+)['"](?:\s+schema=['"]([^'"]+)['"])?\s+column=['"]([^'"]+)['"]\s*\/>/i;
// PostgREST sometimes emits the `schema=` attribute first or not at all.
// Second pattern handles `<fk schema='public' table='...' column='...'/>` ordering.
const FK_MARKER_RE_ALT = /<fk\s+schema=['"]([^'"]+)['"]\s+table=['"]([^'"]+)['"]\s+column=['"]([^'"]+)['"]\s*\/>/i;

interface MarkerParse {
  isPrimaryKey:  boolean;
  isForeignKey:  boolean;
  foreignKeyRef?: { schema?: string; table: string; column: string };
  cleanedDescription?: string;
}

function parseMarkers(desc: string | undefined): MarkerParse {
  if (typeof desc !== 'string' || !desc) {
    return { isPrimaryKey: false, isForeignKey: false };
  }

  const isPrimaryKey = PK_MARKER_RE.test(desc);

  let isForeignKey = false;
  let foreignKeyRef: { schema?: string; table: string; column: string } | undefined;

  const altMatch = FK_MARKER_RE_ALT.exec(desc);
  if (altMatch) {
    isForeignKey = true;
    foreignKeyRef = {
      schema: altMatch[1],
      table:  altMatch[2]!,
      column: altMatch[3]!,
    };
  } else {
    const m = FK_MARKER_RE.exec(desc);
    if (m) {
      isForeignKey = true;
      foreignKeyRef = {
        schema: m[2],
        table:  m[1]!,
        column: m[3]!,
      };
    }
  }

  // Strip markers + leading "Note:" header for clean user-facing description.
  let cleaned = desc
    .replace(PK_MARKER_RE, '')
    .replace(FK_MARKER_RE_ALT, '')
    .replace(FK_MARKER_RE, '')
    .replace(/^\s*Note:\s*/i, '')
    .trim();
  if (!cleaned) cleaned = '';

  const out: MarkerParse = { isPrimaryKey, isForeignKey };
  if (foreignKeyRef) out.foreignKeyRef = foreignKeyRef;
  if (cleaned) out.cleanedDescription = cleaned;
  return out;
}

// ────────────────────────────────────────────────────────────────────
// Public — getTableSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Devuelve metadata + columns + identity + PK del table. Single round-trip
 * vía OpenAPI spec del schema — PostgREST entrega toda la metadata
 * pre-computed en `definitions[<table>]`.
 *
 * Identity column detection (for Path A en Fase 22.2):
 *   · column_default LIKE 'nextval(%' → SERIAL/BIGSERIAL legacy — preferred
 *     (covers GENERATED AS IDENTITY too, since PG promotes a sequence).
 *   · format integer/bigint AND isPrimaryKey AND no default → IDENTITY (10+)
 *     fallback. PostgREST sometimes omits default for IDENTITY cols.
 *
 * Throws:
 *   · Error si table no existe en `definitions`.
 *   · `SupabaseHostMismatchError` cuando spec.host mismatch (delegated to
 *     getOpenAPISpec).
 */
export async function getTableSchema(
  creds:  ServiceCredentials,
  schema: string,
  table:  string,
): Promise<SupabaseTableSchema> {
  if (!schema) throw new Error('Supabase getTableSchema: schema is required');
  if (!table)  throw new Error('Supabase getTableSchema: table is required');
  if (!isValidSupabaseIdentifier(schema)) {
    throw new Error(`Supabase getTableSchema: invalid schema name '${schema}'`);
  }
  if (!isValidSupabaseIdentifier(table)) {
    throw new Error(`Supabase getTableSchema: invalid table name '${table}'`);
  }

  const spec = await getOpenAPISpec(creds, schema);
  const def  = spec.definitions?.[table];
  if (!def || typeof def !== 'object') {
    throw new Error(`Supabase getTableSchema: table '${schema}.${table}' not found`);
  }

  // tableType heuristic via paths
  const pathItem = spec.paths?.[`/${table}`] as OpenAPIPathItem | undefined;
  const isWritable = !!(pathItem?.post || pathItem?.patch || pathItem?.delete);
  const tableType: SupabaseTableInfo['tableType'] = isWritable ? 'BASE TABLE' : 'VIEW';

  const requiredSet = new Set(def.required ?? []);
  const properties = def.properties ?? {};

  const columns: SupabaseColumnInfo[] = [];
  const primaryKey: string[] = [];
  let identityColumn: string | undefined;

  let ord = 0;
  for (const [colName, prop] of Object.entries(properties)) {
    ord += 1;
    if (!prop || typeof prop !== 'object') continue;

    const fmt  = typeof prop.format === 'string' ? prop.format : '';
    const tp   = typeof prop.type   === 'string' ? prop.type   : '';
    const desc = typeof prop.description === 'string' ? prop.description : '';
    const colDefault = prop.default == null ? '' : String(prop.default);

    const { native, data } = supabaseFormatToNativeKey(fmt, tp);

    const markers = parseMarkers(desc);

    // Identity detection
    const isSerialLegacy = /^nextval\(/i.test(colDefault.trim());
    const isIdentityCandidate =
      isSerialLegacy ||
      (markers.isPrimaryKey &&
        (data === 'integer' || data === 'bigint' || data === 'smallint') &&
        !colDefault);
    if (isIdentityCandidate && !identityColumn) {
      identityColumn = colName;
    }

    const enumVals = Array.isArray(prop.enum)
      ? prop.enum.filter((v): v is string => typeof v === 'string')
      : undefined;
    let dataType: SupabaseNativeType = data;
    let nativeType = native;
    if (enumVals && enumVals.length > 0 && (data === 'text' || data === 'unknown')) {
      // Check-constraint enum cuando PostgREST emite `enum: [...]` array
      // sobre column con CHECK constraint. Solo upgrade el flag si era text/unknown.
      dataType   = 'enum';
      nativeType = `${SB}enum`;
    }

    let arrayElementType: string | undefined;
    if (data === 'array' && prop.items) {
      arrayElementType = (prop.items.format || prop.items.type || 'unknown').toLowerCase();
    }

    const out: SupabaseColumnInfo = {
      name:            colName,
      ordinalPosition: ord,
      dataType,
      nativeType,
      rawFormat:       fmt,
      rawType:         tp,
      nullable:        !requiredSet.has(colName),
      isIdentity:      isIdentityCandidate,
      isPrimaryKey:    markers.isPrimaryKey,
      isForeignKey:    markers.isForeignKey,
    };
    if (typeof prop.maxLength === 'number') out.characterMaxLength = prop.maxLength;
    if (colDefault) out.columnDefault = colDefault;
    if (markers.foreignKeyRef) out.foreignKeyRef = markers.foreignKeyRef;
    if (enumVals && enumVals.length > 0) out.enumValues = enumVals;
    if (arrayElementType) out.arrayElementType = arrayElementType;
    if (markers.cleanedDescription) out.description = markers.cleanedDescription;

    columns.push(out);
    if (markers.isPrimaryKey) primaryKey.push(colName);
  }

  const tableInfo: SupabaseTableInfo = {
    name: table,
    schema,
    tableType,
  };
  if (def.description) {
    const cleanedTableDesc = def.description.replace(/^\s*Note:\s*/i, '').trim();
    if (cleanedTableDesc) tableInfo.description = cleanedTableDesc;
  }

  const result: SupabaseTableSchema = {
    schema,
    table:    tableInfo,
    columns,
    primaryKey,
    host:     extractHostname(normalizeHost(creds)),
  };
  if (identityColumn) result.identityColumn = identityColumn;
  if (spec.info?.version) result.postgresVersion = spec.info.version;

  return result;
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para Fase 22.2 adapter + tester
// ────────────────────────────────────────────────────────────────────

export { extractHostname, normalizeHost, buildHeaders };
