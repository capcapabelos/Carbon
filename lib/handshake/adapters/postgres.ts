// lib/handshake/adapters/postgres.ts
// ═══════════════════════════════════════════════════════════════════
// PostgresHandshakeAdapter — Fase 19.2
// ═══════════════════════════════════════════════════════════════════
//
// Décimo tercer servicio del paradigma handshake — cuarto SQL
// connection-based (después de Mssql Fase 16, MySQL Fase 17, Oracle
// Fase 18). 4 ops handshake-driven sobre 2 resources (table × 3 +
// query × 1):
//
//   · table:insert  — reciprocal, identity Path A via `RETURNING "<pk>"`
//                     clause (cleaner que Oracle's BIND_OUT — postgres
//                     devuelve fila completa, just read first row).
//   · table:update  — outbound, externalId locates row via primary key
//   · table:select  — inbound batch insertOnly, schema-driven SELECT *
//                     con LIMIT/OFFSET pagination
//   · query:execute — inbound batch insertOnly, parametrized raw SQL con
//                     `$N` numbered placeholders + outbound bindings
//
// `:delete`, `:upsert` quedan governed (out of scope handshake — paridad
// con Mssql/MySQL/Oracle).
//
// Decisiones críticas Fase 19.0
// ──────────────────────────────
//   1. Connection-based driver (`pg.Client`). Tests mockean `pg`
//      module-level. Schema layer Fase 19.1 ya provee plumbing
//      (executeSchemaQuery + buildConnectionConfig + closeConnSafely).
//   2. Parametrized queries OBLIGATORIAS — `$N` numbered placeholders
//      con array de values (vs Mssql `@p0` named, MySQL `?` positional,
//      Oracle `:p0` named). TODOS los user values van por driver
//      `client.query(sql, [values])`. Identifiers via double-quote-escape
//      `"name"` con `""` doubling, **case-preserved** (vs Oracle uppercase).
//   3. Cursor `{k: 'offset', v: number, s: 'postgres'}` JSON-encoded —
//      service discriminator desde día 1 (lección 15.6 M.4).
//   4. Identity Path A via `RETURNING "<pk>"` clause — más simple que
//      Oracle's BIND_OUT mode (just clause, no special bind output type).
//      Postgres devuelve fila completa con RETURNING; executor extracts
//      `result.rows[0]['<pk>']`. Funciona con IDENTITY (10+) y SERIAL
//      legacy uniformly.
//   5. SQL injection guard en `query:execute` via shared module
//      `lib/handshake/shared/postgresInjectionGuard.ts` — single source
//      of truth backend ↔ UI (lección 16.6 M.1 incorporada desde día 1).
//      **CRITICAL**: pg driver allows multi-statement by default — guard
//      is the primary defense.
//   6. `useExactFieldNames: true` en TODOS los 4 assemblers desde día 1
//      (lección 15.6 B.1).
//   7. 3-level chain (database → schema → table) — paridad Mssql,
//      diferenciador vs Oracle 2-level. Default schema 'public'.
//
// Pagination cursor
// ──────────────────
// Composite `{k, v, s: 'postgres'}` JSON-encoded. Sólo aplica a
// `table:select` para Fase 19.
//
// Identity capture (table:insert)
// ──────────────────────────────
//   · Path A primary: `RETURNING "<col>"` clause. Adapter assemble
//     adjunta cuando `identityColumn` (10+ IDENTITY o SERIAL legacy)
//     existe O single-PK fallback. Executor reads
//     `result.rows[0][returningCol]` post-INSERT.
//   · Composite PK: defer Fase 20+ (paridad Mssql/MySQL/Oracle —
//     single-PK only).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  doubleQuoteEscape,
  getTableSchema,
  isValidPostgresIdentifier,
  type PostgresColumnInfo,
  type PostgresTableInfo,
} from '@/lib/services/postgres/schema';
import type {
  CanonicalDataType,
  Identity,
  PostgresColumnDescriptor,
  PostgresSchemaData,
  PostgresTableDescriptor,
  ServiceSchemaSnapshot,
} from '../types';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AdapterDiscoveryParams,
  type AssembleRequestInput,
  type HandshakeServiceAdapter,
  type NativeTypeMapping,
  type ParsedResponseItem,
} from './types';
import { validateExecuteQuery } from '@/lib/handshake/shared/postgresInjectionGuard';

// Re-export para tests + backward compat
export { validateExecuteQuery };

const PG = 'postgres:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog (46 entries: 6 system + 40 data)
// ──────────────────────────────────────────────────────────────────

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (6 system) ────────────────────────────────
  { nativeType: `${PG}database`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${PG}schema`,   canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${PG}table`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${PG}query`,    canonical: 'Text',    writable: true, systemField: true },
  { nativeType: `${PG}cursor`,   canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${PG}limit`,    canonical: 'Integer', writable: true, systemField: true },

  // ── Numeric (11) ────────────────────────────────────────────
  { nativeType: `${PG}smallint`,         canonical: 'Short',   writable: true, systemField: false },
  { nativeType: `${PG}integer`,          canonical: 'Integer', writable: true, systemField: false },
  { nativeType: `${PG}bigint`,           canonical: 'Long',    writable: true, systemField: false },
  { nativeType: `${PG}decimal`,          canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${PG}numeric`,          canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${PG}real`,             canonical: 'Float',   writable: true, systemField: false },
  { nativeType: `${PG}double_precision`, canonical: 'Double',  writable: true, systemField: false },
  { nativeType: `${PG}smallserial`,      canonical: 'Short',   writable: true, systemField: false },
  { nativeType: `${PG}serial`,           canonical: 'Integer', writable: true, systemField: false },
  { nativeType: `${PG}bigserial`,        canonical: 'Long',    writable: true, systemField: false },
  { nativeType: `${PG}money`,            canonical: 'Decimal', writable: true, systemField: false },

  // ── Char/Text (3) ───────────────────────────────────────────
  { nativeType: `${PG}char`,    canonical: 'String', writable: true, systemField: false },
  { nativeType: `${PG}varchar`, canonical: 'String', writable: true, systemField: false },
  { nativeType: `${PG}text`,    canonical: 'Text',   writable: true, systemField: false },

  // ── Binary (1) ──────────────────────────────────────────────
  { nativeType: `${PG}bytea`, canonical: 'Binary', writable: true, systemField: false },

  // ── Datetime (6) ────────────────────────────────────────────
  { nativeType: `${PG}date`,        canonical: 'Date',      writable: true, systemField: false },
  { nativeType: `${PG}time`,        canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${PG}timetz`,      canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${PG}timestamp`,   canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${PG}timestamptz`, canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${PG}interval`,    canonical: 'String',    writable: true, systemField: false },

  // ── Boolean (1) ─────────────────────────────────────────────
  { nativeType: `${PG}boolean`, canonical: 'Boolean', writable: true, systemField: false },

  // ── Network (4) ─────────────────────────────────────────────
  { nativeType: `${PG}inet`,     canonical: 'String', writable: true, systemField: false },
  { nativeType: `${PG}cidr`,     canonical: 'String', writable: true, systemField: false },
  { nativeType: `${PG}macaddr`,  canonical: 'String', writable: true, systemField: false },
  { nativeType: `${PG}macaddr8`, canonical: 'String', writable: true, systemField: false },

  // ── UUID (1) ────────────────────────────────────────────────
  { nativeType: `${PG}uuid`, canonical: 'UUID', writable: true, systemField: false },

  // ── JSON (2) ────────────────────────────────────────────────
  { nativeType: `${PG}json`,  canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${PG}jsonb`, canonical: 'Object', writable: true, systemField: false },

  // ── XML (1) ─────────────────────────────────────────────────
  { nativeType: `${PG}xml`, canonical: 'Text', writable: true, systemField: false },

  // ── Bit (2) ─────────────────────────────────────────────────
  { nativeType: `${PG}bit`,    canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${PG}varbit`, canonical: 'Binary', writable: true, systemField: false },

  // ── Range / Multirange (2) ──────────────────────────────────
  { nativeType: `${PG}range`,      canonical: 'String', writable: true, systemField: false },
  { nativeType: `${PG}multirange`, canonical: 'String', writable: true, systemField: false },

  // ── Text search (2) ─────────────────────────────────────────
  { nativeType: `${PG}tsvector`, canonical: 'Text', writable: true, systemField: false },
  { nativeType: `${PG}tsquery`,  canonical: 'Text', writable: true, systemField: false },

  // ── Geometric umbrella (1) ──────────────────────────────────
  { nativeType: `${PG}geometric`, canonical: 'Geometry', writable: true, systemField: false },

  // ── Array umbrella (1) ──────────────────────────────────────
  { nativeType: `${PG}array`, canonical: 'Array', writable: true, systemField: false },

  // ── ENUM (1) ────────────────────────────────────────────────
  { nativeType: `${PG}enum`, canonical: 'Enum', writable: true, systemField: false },

  // ── Composite (1) ───────────────────────────────────────────
  { nativeType: `${PG}composite`, canonical: 'Object', writable: true, systemField: false },

  // ── Spatial PostGIS extension (1) ───────────────────────────
  { nativeType: `${PG}geometry`, canonical: 'Geometry', writable: true, systemField: false },

  // ── Vector pgvector extension (1) ───────────────────────────
  { nativeType: `${PG}vector`, canonical: 'Vector', writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Postgres native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${PG}varchar`,
  Text:      `${PG}text`,
  Email:     `${PG}varchar`,
  URL:       `${PG}text`,
  Phone:     `${PG}varchar`,
  UUID:      `${PG}uuid`,           // Native UUID type! (vs Oracle/MySQL varchar fallback)
  Boolean:   `${PG}boolean`,
  Short:     `${PG}smallint`,
  Integer:   `${PG}integer`,
  Long:      `${PG}bigint`,
  Float:     `${PG}real`,
  Double:    `${PG}double_precision`,
  Decimal:   `${PG}numeric`,
  Date:      `${PG}date`,
  Time:      `${PG}time`,
  Timestamp: `${PG}timestamptz`,    // Prefer TZ-aware
  Binary:    `${PG}bytea`,
  Object:    `${PG}jsonb`,          // Prefer JSONB over JSON (binary, indexable)
  Array:     `${PG}array`,
  Enum:      `${PG}enum`,
  Vector:    `${PG}vector`,         // pgvector extension
  Geometry:  `${PG}geometry`,       // PostGIS extension
  // Sin equivalente nativo: GeoPoint, Geohash, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (4 ops × 2 resources)
// ──────────────────────────────────────────────────────────────────

function makeTableProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'table:insert': {
      resource: 'table', operation: 'insert', contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    'table:update': {
      resource: 'table', operation: 'update', contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    },
    'table:select': {
      resource: 'table', operation: 'select', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    },
  };
}

function makeQueryProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'query:execute': {
      resource: 'query', operation: 'execute', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    },
  };
}

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  ...makeTableProfiles(),
  ...makeQueryProfiles(),
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape (3-level chain)
// ──────────────────────────────────────────────────────────────────

interface PostgresDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — 'table' o 'query'. */
  resource: string;
  /** Database (catalog) name — validated Postgres identifier. */
  database: string;
  /** Schema (namespace) — required cuando resource='table'. */
  schema?:  string;
  /** Table name — required cuando resource='table'. */
  table?:   string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${PG}char`,    `${PG}varchar`,  `${PG}text`,
  `${PG}xml`,     `${PG}tsvector`, `${PG}tsquery`,
  `${PG}database`, `${PG}schema`,  `${PG}table`,    `${PG}query`,
]);

function validateOutboundBindingForPostgres(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('postgres', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // ARRAY native expects arrays — let pg driver handle serialization.
  // JSONB/JSON expect objects/arrays — also pg-native.
  // Composite types are pg-native objects too.
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'postgres', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {k, v, s} for OFFSET pagination
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  k: 'offset';
  v: number;
  s: 'postgres';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'postgres' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'postgres') return null;
    if (parsed.k !== 'offset') return null;
    if (typeof parsed.v !== 'number' || !Number.isFinite(parsed.v) || parsed.v < 0) return null;
    return { k: 'offset', v: parsed.v, s: 'postgres' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections
// ──────────────────────────────────────────────────────────────────

function columnInfoToDescriptor(c: PostgresColumnInfo): PostgresColumnDescriptor {
  const out: PostgresColumnDescriptor = {
    name:            c.name,
    ordinalPosition: c.ordinalPosition,
    dataType:        c.dataType,
    nativeType:      c.nativeType,
    rawDataType:     c.rawDataType,
    udtName:         c.udtName,
    nullable:        c.nullable,
    isIdentity:      c.isIdentity,
    isSerial:        c.isSerial,
    isPrimaryKey:    c.isPrimaryKey,
  };
  if (typeof c.characterMaxLength === 'number') out.characterMaxLength = c.characterMaxLength;
  if (typeof c.numericPrecision === 'number')   out.numericPrecision   = c.numericPrecision;
  if (typeof c.numericScale === 'number')       out.numericScale       = c.numericScale;
  if (c.arrayElementType) out.arrayElementType = c.arrayElementType;
  if (c.enumValues && c.enumValues.length > 0) out.enumValues = [...c.enumValues];
  return out;
}

function tableInfoToDescriptor(t: PostgresTableInfo): PostgresTableDescriptor {
  const out: PostgresTableDescriptor = {
    name:      t.name,
    schema:    t.schema,
    database:  t.database,
    tableType: t.tableType,
  };
  if (typeof t.estimatedRows === 'number') out.estimatedRows = t.estimatedRows;
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const postgresHandshakeAdapter: HandshakeServiceAdapter<PostgresSchemaData> = {
  service:     'postgres',
  displayName: 'PostgreSQL',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<PostgresSchemaData>> {
    const p = params as PostgresDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('postgres', 'missing resource');
    }
    if (!p.database) {
      throw new SchemaDiscoveryError('postgres', 'missing database');
    }
    if (!isValidPostgresIdentifier(p.database)) {
      throw new SchemaDiscoveryError('postgres', `invalid database name '${p.database}'`);
    }

    let serviceData: PostgresSchemaData;

    if (p.resource === 'table') {
      if (!p.schema) {
        throw new SchemaDiscoveryError('postgres', 'missing schema for resource=table');
      }
      if (!p.table) {
        throw new SchemaDiscoveryError('postgres', 'missing table for resource=table');
      }
      if (!isValidPostgresIdentifier(p.schema)) {
        throw new SchemaDiscoveryError('postgres', `invalid schema name '${p.schema}'`);
      }

      let schema;
      try {
        schema = await getTableSchema(credentials, p.database, p.schema, p.table);
      } catch (err) {
        throw new SchemaDiscoveryError('postgres', (err as Error).message, err);
      }

      serviceData = {
        resource:   p.resource,
        database:   schema.database,
        schema:     schema.schema,
        table:      tableInfoToDescriptor(schema.table),
        columns:    schema.columns.map(columnInfoToDescriptor),
        primaryKey: [...schema.primaryKey],
        ...(schema.identityColumn ? { identityColumn: schema.identityColumn } : {}),
      };
    } else if (p.resource === 'query') {
      // resource=query: no table pivot. Columns are dynamic per-query.
      serviceData = {
        resource: p.resource,
        database: p.database,
        ...(p.schema ? { schema: p.schema } : {}),
      };
    } else {
      throw new SchemaDiscoveryError('postgres', `unsupported resource '${p.resource}'`);
    }

    return {
      service:      'postgres',
      version:      'postgres15+',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('postgres', resource, operation);
    }
    return { service: 'postgres', ...profile };
  },

  nativeTypeToCanonical(nativeType: string): CanonicalDataType | null {
    return NATIVE_BY_KEY.get(nativeType)?.canonical ?? null;
  },

  canonicalToNativeType(canonical: CanonicalDataType): string | null {
    return CANONICAL_TO_NATIVE[canonical] ?? null;
  },

  isWritable(nativeType: string): boolean {
    return NATIVE_BY_KEY.get(nativeType)?.writable ?? false;
  },

  nativeTypes(): NativeTypeMapping[] {
    return NATIVE_TYPE_CATALOG.map((m) => ({ ...m }));
  },

  // ── Execution-time ─────────────────────────────────────────────

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile, continuationToken,
    } = input;

    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForPostgres(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as PostgresSchemaData | undefined;
    if (!data) {
      throw new Error('postgres assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'table:insert':  return assembleInsert(resolvedOutbound, data);
      case 'table:update':  return assembleUpdate(identity, resolvedOutbound, data);
      case 'table:select':  return assembleSelect(resolvedOutbound, data, continuationToken);
      case 'query:execute': return assembleExecuteQuery(resolvedOutbound, outboundBindings, data);
      default:
        throw new UnsupportedOperationError('postgres', profile.resource, profile.operation);
    }
  },

  // ── parseResponse ──────────────────────────────────────────────

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    const isEnvelope =
      typeof rawResponse === 'object' && rawResponse !== null
      && 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    if (inner == null) return [];

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'table:insert':
        return [parseInsertResponse(inner)];

      case 'table:update':
        return [{ fields: extractRowsAffected(inner), identity: null, raw: inner }];

      case 'table:select':
      case 'query:execute': {
        const items = Array.isArray(inner)
          ? inner
          : Array.isArray((inner as { rows?: unknown[] })?.rows)
            ? (inner as { rows: unknown[] }).rows
            : Array.isArray((inner as { recordset?: unknown[] })?.recordset)
              ? (inner as { recordset: unknown[] }).recordset
              : [];
        return items.map(parseQueryRow);
      }

      default:
        return [];
    }
  },

  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    const isEnvelope = 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    const meta = (rawResponse as { meta?: any }).meta;
    const nextOffset = meta?.nextOffset;
    if (typeof nextOffset === 'number' && nextOffset >= 0) {
      return encodeCursor({ k: 'offset', v: nextOffset });
    }
    const innerNextOffset = inner?.nextOffset;
    if (typeof innerNextOffset === 'number' && innerNextOffset >= 0) {
      return encodeCursor({ k: 'offset', v: innerNextOffset });
    }
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'database', 'schema', 'table', 'query', 'cursor', 'limit', 'offset', 'returnAll',
]);

function partitionBody(
  resolvedOutbound: Record<string, unknown>,
): { body: Record<string, unknown>; system: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  const system: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) {
      system[key] = value;
    } else {
      body[key] = value;
    }
  }
  return { body, system };
}

function requireTableContext(
  data: PostgresSchemaData,
  op:   string,
): {
  table: string;
  schema: string;
  columnSet: Set<string>;
  columnsByName: Map<string, PostgresColumnDescriptor>;
} {
  if (!data.table?.name) {
    throw new Error(
      `postgres ${op}: missing table in serviceSchemaSnapshot — re-discover with resource='table'`,
    );
  }
  if (!data.schema) {
    throw new Error(
      `postgres ${op}: missing schema in serviceSchemaSnapshot — re-discover with resource='table'`,
    );
  }
  const columns = data.columns ?? [];
  const columnsByName = new Map(columns.map((c) => [c.name, c]));
  const columnSet = new Set(columns.map((c) => c.name));
  return { table: data.table.name, schema: data.schema, columnSet, columnsByName };
}

/**
 * `table:insert` — INSERT INTO "schema"."table" ("col0", "col1") VALUES ($1, $2)
 *                  RETURNING "pk".
 *
 * Identity Path A: IDENTITY/SERIAL column excluded from INSERT (driver
 * populates via RETURNING). Executor Fase 19.4 reads `result.rows[0]
 * [returningCol]` post-INSERT — más simple que Oracle's outBinds capture.
 *
 * RETURNING target resolution:
 *   1. `identityColumn` from snapshot (IDENTITY 10+ o SERIAL legacy)
 *   2. Single-column PK fallback (when no IDENTITY but PK exists)
 *   3. Omit RETURNING (no IDENTITY, no PK or composite PK)
 */
function assembleInsert(
  resolvedOutbound: Record<string, unknown>,
  data:             PostgresSchemaData,
): Record<string, unknown> {
  const { table, schema, columnSet, columnsByName } = requireTableContext(data, 'table:insert');
  const { body } = partitionBody(resolvedOutbound);

  // Filter body: skip IDENTITY/SERIAL column, skip unknown.
  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    const col = columnsByName.get(colName)!;
    if (col.isIdentity || col.isSerial) continue;  // exclude — captured via RETURNING
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `postgres table:insert: no valid column bindings (out of [${[...columnSet].slice(0, 5).join(', ')}` +
      `${columnSet.size > 5 ? ', …' : ''}])`,
    );
  }

  const colList = validColumns.map((c) => doubleQuoteEscape(c.name)).join(', ');
  const placeholders = validColumns.map((_, i) => `$${i + 1}`).join(', ');

  // Resolve RETURNING target: identityColumn primary, single-PK fallback.
  const returningCol = data.identityColumn
    ?? (data.primaryKey && data.primaryKey.length === 1 ? data.primaryKey[0]! : undefined);

  let sql =
    `INSERT INTO ${doubleQuoteEscape(schema)}.${doubleQuoteEscape(table)} ` +
    `(${colList}) VALUES (${placeholders})`;

  if (returningCol) {
    sql += ` RETURNING ${doubleQuoteEscape(returningCol)}`;
  }

  const parameters = validColumns.map((c) => c.value);

  return {
    resource: 'table',
    database: data.database,
    schema,
    table,
    sql,
    parameters,
    ...(returningCol ? { returningColumn: returningCol } : {}),
    ...(data.identityColumn ? { identityColumn: data.identityColumn } : {}),
    ...(data.primaryKey && data.primaryKey.length === 1 ? { primaryKey: data.primaryKey[0] } : {}),
    useExactFieldNames: true,
  };
}

/**
 * `table:update` — UPDATE "schema"."table" SET "col0" = $1, "col1" = $2
 *                  WHERE "pk" = $N.
 *
 * Single-column PK only en Fase 19 (paridad Mssql/MySQL/Oracle).
 * Composite PK → throw (Fase 20+ extension).
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             PostgresSchemaData,
): Record<string, unknown> {
  const { table, schema, columnSet } = requireTableContext(data, 'table:update');
  const { body } = partitionBody(resolvedOutbound);

  if (identity.kind !== 'externalId') {
    throw new Error(`postgres table:update: requires externalId identity (got '${identity.kind}')`);
  }
  const pkValue = identity.value;
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    throw new Error(`postgres table:update: identity.value is empty`);
  }

  const pkCols = data.primaryKey ?? [];
  if (pkCols.length === 0) {
    throw new Error(
      `postgres table:update: snapshot has no primary key for table '${data.database}.${schema}.${table}'. ` +
      `Tables without PK can't be safely updated row-by-row in handshake.`,
    );
  }
  if (pkCols.length > 1) {
    throw new Error(
      `postgres table:update: composite primary key (${pkCols.join(', ')}) not supported in Fase 19. ` +
      `Use raw query:execute or wait for Fase 20+ extension.`,
    );
  }
  const pkCol = pkCols[0]!;

  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (colName === pkCol) continue;
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `postgres table:update: no valid SET column bindings — bind at least one non-PK column`,
    );
  }

  const setClause = validColumns.map((c, i) => `${doubleQuoteEscape(c.name)} = $${i + 1}`).join(', ');
  const pkPlaceholder = `$${validColumns.length + 1}`;
  const sql =
    `UPDATE ${doubleQuoteEscape(schema)}.${doubleQuoteEscape(table)} ` +
    `SET ${setClause} ` +
    `WHERE ${doubleQuoteEscape(pkCol)} = ${pkPlaceholder}`;

  const parameters = [...validColumns.map((c) => c.value), pkValue];

  return {
    resource: 'table',
    database: data.database,
    schema,
    table,
    sql,
    parameters,
    primaryKey: pkCol,
    useExactFieldNames: true,
  };
}

/**
 * `table:select` — SELECT * FROM "schema"."table" LIMIT $1 OFFSET $2.
 *
 * Schema-driven simple SELECT con cursor pagination (LIMIT/OFFSET — paridad
 * MySQL, simpler que Oracle's OFFSET..FETCH FIRST). WHERE clause feature
 * deferred a Fase 20+ extension.
 */
function assembleSelect(
  resolvedOutbound:  Record<string, unknown>,
  data:              PostgresSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { table, schema } = requireTableContext(data, 'table:select');
  const { system } = partitionBody(resolvedOutbound);

  let offset = 0;
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.k === 'offset') {
      offset = cursor.v;
    }
  }
  const limit = typeof system.limit === 'number' && system.limit > 0 ? system.limit : 100;

  const sql =
    `SELECT * FROM ${doubleQuoteEscape(schema)}.${doubleQuoteEscape(table)} ` +
    `LIMIT $1 OFFSET $2`;

  return {
    resource: 'table',
    database: data.database,
    schema,
    table,
    sql,
    parameters: [limit, offset],
    limit,
    offset,
    singlePage: true,
    useExactFieldNames: true,
  };
}

/**
 * `query:execute` — raw parametrized SQL with `$N` numbered placeholders.
 * Outbound bindings (non-system) provide values in declaration order.
 *
 * SQL injection guard runs before assemblage returns. **CRITICAL** —
 * Postgres driver allows multi-statement by default, so guard's `;`
 * mid-query rejection is the primary defense.
 */
function assembleExecuteQuery(
  resolvedOutbound: Record<string, unknown>,
  outboundBindings: AssembleRequestInput['outboundBindings'],
  data:             PostgresSchemaData,
): Record<string, unknown> {
  const { system } = partitionBody(resolvedOutbound);

  const queryRaw = system.query;
  if (typeof queryRaw !== 'string' || queryRaw.trim().length === 0) {
    throw new Error(
      `postgres query:execute: 'query' system field is required (bind via static value)`,
    );
  }
  validateExecuteQuery(queryRaw);

  // Collect parameters from outbound bindings (excluding system fields),
  // preserving order from outboundBindings array (sortOrder-driven).
  // Fallback: insertion order of resolvedOutbound when bindings omitted.
  const parameters: unknown[] = [];
  if (outboundBindings) {
    for (const b of outboundBindings) {
      if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(b.serviceField)) continue;
      const value = resolvedOutbound[b.serviceField];
      if (value !== undefined) parameters.push(value);
    }
  } else {
    for (const [k, v] of Object.entries(resolvedOutbound)) {
      if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(k)) continue;
      if (v !== undefined) parameters.push(v);
    }
  }

  return {
    resource: 'query',
    database: data.database,
    ...(data.schema ? { schema: data.schema } : {}),
    sql: queryRaw,
    parameters,
    singlePage: true,
    useExactFieldNames: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * `table:insert` response from pg driver (post-RETURNING):
 *   `{rows: [{<pk>: <value>, ...other RETURNING cols}], rowCount: 1, ...}`
 *
 * Captures externalId Path A from `rows[0][<returningCol>]`. Postgres
 * returns full row with RETURNING — más simple que Oracle's outBinds
 * array unwrap. Si no hay rows (no IDENTITY/PK or no RETURNING), no
 * identity capture (insertOnly fallback).
 *
 * Number precision: Postgres returns BIGINT as string by default in pg
 * driver (pgTypes config); adapter accepts both number + string.
 */
function parseInsertResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { rows?: unknown; rowCount?: unknown; returningColumn?: unknown };

  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  // Extract identity from rows[0] using the returning column name.
  // The executor surfaces `returningColumn` in the response when RETURNING
  // was used; if absent, try common patterns ('id', first key).
  if (Array.isArray(r.rows) && r.rows.length > 0) {
    const firstRow = r.rows[0] as Record<string, unknown>;
    if (firstRow && typeof firstRow === 'object') {
      const colName = typeof r.returningColumn === 'string' ? r.returningColumn : undefined;
      const raw = colName !== undefined ? firstRow[colName] : firstRow.id ?? Object.values(firstRow)[0];

      if (raw !== null && raw !== undefined && raw !== '') {
        const externalId = typeof raw === 'string' || typeof raw === 'number'
          ? String(raw)
          : null;
        if (externalId !== null) {
          fields._externalId = externalId;
          identity = { externalId };
        }
      }

      // Surface ALL RETURNING columns as fields (for downstream consumers)
      for (const [k, v] of Object.entries(firstRow)) {
        fields[k] = v;
      }
    }
  }

  if (typeof r.rowCount === 'number') {
    fields._rowsAffected = r.rowCount;
  }

  return { fields, identity, raw: rec };
}

/**
 * `table:update` response: `{rowCount: N, ...}`. Surface rowCount como
 * single-field record.
 */
function extractRowsAffected(rec: unknown): Record<string, unknown> {
  if (typeof rec !== 'object' || rec === null) return {};
  const r = rec as { rowCount?: unknown };
  const fields: Record<string, unknown> = {};
  if (typeof r.rowCount === 'number') fields._rowsAffected = r.rowCount;
  return fields;
}

/**
 * Parser para una row del recordset (table:select / query:execute batch).
 *
 * pg driver returns rows as `{col1: v1, col2: v2}` objects. Aplanamos
 * directly como fields. No identity capture (insertOnly batch).
 */
function parseQueryRow(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    fields[k] = v;
  }
  return { fields, identity: null, raw: rec };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function postgresIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return postgresHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(postgresHandshakeAdapter);
