// lib/handshake/adapters/oracle.ts
// ═══════════════════════════════════════════════════════════════════
// OracleHandshakeAdapter — Fase 18.2
// ═══════════════════════════════════════════════════════════════════
//
// Décimo segundo servicio del paradigma handshake — tercer SQL
// connection-based (después de Mssql Fase 16 y MySQL Fase 17). 4 ops
// handshake-driven sobre 2 resources (`table` × 3 + `query` × 1):
//
//   · table:insert  — reciprocal, identity Path A via `RETURNING <pk>
//                     INTO :__externalId__` clause + bind output mode
//                     (driver fetches IDENTITY/sequence value en single
//                     roundtrip — Oracle 12c+ GENERATED AS IDENTITY).
//   · table:update  — outbound, externalId locates row via primary key
//   · table:select  — inbound batch insertOnly, schema-driven SELECT *
//                     con OFFSET..FETCH FIRST pagination (12c+)
//   · query:execute — inbound batch insertOnly, parametrized raw SQL con
//                     `:p0`/`:p1` named placeholders + outbound bindings
//
// `:delete`, `:upsert`, `:callProcedure` quedan governed (out of scope
// handshake — paridad con Mssql/MySQL).
//
// Decisiones críticas Fase 18.0
// ──────────────────────────────
//   1. Connection-based driver (`oracledb` thin mode). Tests mockean
//      `oracledb` module-level vs `globalThis.fetch`. Schema layer
//      Fase 18.1 ya provee el plumbing (executeSchemaQuery wrapper +
//      buildConnectionConfig + closeConnSafely + TNS auto-parse).
//   2. Parametrized queries OBLIGATORIAS — `:p0`/`:p1` named placeholders
//      vs Mssql `@p0` y MySQL `?` positional. TODOS los user values van
//      por driver `connection.execute(sql, {p0: v, p1: v})`. Identifiers
//      via double-quote-escape `"NAME"` con `""` doubling.
//   3. Cursor `{k: 'offset', v: number, s: 'oracle'}` JSON-encoded —
//      service discriminator desde día 1 (lección 15.6 M.4).
//   4. Identity Path A via `RETURNING "<pk>" INTO :__externalId__`
//      clause + executor bind output mode `BIND_OUT`. Adapter advertises
//      `identityColumn` — el executor Fase 18.4 capture `outBinds.
//      __externalId__` post-INSERT. PK fallback cuando no hay IDENTITY.
//   5. SQL injection guard en `query:execute` via shared module
//      `lib/handshake/shared/oracleInjectionGuard.ts` — single source of
//      truth backend ↔ UI (lección 16.6 M.1 incorporada desde día 1).
//   6. `useExactFieldNames: true` en TODOS los 4 assemblers desde día 1
//      (lección 15.6 B.1).
//   7. Schema = Owner concept materialized — locator chain UI 2-level
//      (schema → table) vs 3-level Mssql/MySQL (database → schema →
//      table). `OracleSchemaData` carga `schema: string` (= owner
//      uppercase), no `database`.
//
// Pagination cursor
// ──────────────────
// Composite `{k, v, s: 'oracle'}` JSON-encoded. Sólo aplica a
// `table:select` para Fase 18 (raw `query:execute` no auto-injecta
// OFFSET..FETCH FIRST — power-user feature).
//
// Identity capture (table:insert)
// ──────────────────────────────
//   · Path A primary: RETURNING clause + bind output. Adapter assemble
//     adjunta `RETURNING "<col>" INTO :__externalId__` cuando
//     `identityColumn` existe. Executor Fase 18.4 setea
//     `oracledb.BIND_OUT` para `:__externalId__` y captura `result.
//     outBinds.__externalId__` post-INSERT.
//   · PK fallback: cuando no hay IDENTITY column (legacy 11g sequence-
//     fed o tablas sin auto-increment), the user-supplied PK value es
//     el externalId (echoed back from request).
//   · Composite PK: defer Fase 19+ (paridad Mssql/MySQL — single-PK only).
//
// Identifier upper-casing
// ────────────────────────
// Oracle stores unquoted identifiers UPPERCASE. Snapshot trae names ya
// uppercase from schema layer. Assemblers apply `doubleQuoteEscape` con
// el case as-stored (uppercase) — preserve identifier case fidelity.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  doubleQuoteEscape,
  getTableSchema,
  isValidOracleIdentifier,
  type OracleColumnInfo,
  type OracleTableInfo,
} from '@/lib/services/oracle/schema';
import type {
  CanonicalDataType,
  Identity,
  OracleColumnDescriptor,
  OracleSchemaData,
  OracleTableDescriptor,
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
import { validateExecuteQuery } from '@/lib/handshake/shared/oracleInjectionGuard';

// Re-export para tests + backward compat
export { validateExecuteQuery };

const ORA = 'oracle:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog (35 entries: 6 system + 29 data)
// ──────────────────────────────────────────────────────────────────

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (6 system) ────────────────────────────────
  { nativeType: `${ORA}schema`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${ORA}table`,  canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${ORA}query`,  canonical: 'Text',    writable: true, systemField: true },
  { nativeType: `${ORA}cursor`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${ORA}limit`,  canonical: 'Integer', writable: true, systemField: true },
  { nativeType: `${ORA}offset`, canonical: 'Integer', writable: true, systemField: true },

  // ── Numeric (5) ─────────────────────────────────────────────
  { nativeType: `${ORA}number`,        canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${ORA}integer`,       canonical: 'Long',    writable: true, systemField: false },
  { nativeType: `${ORA}float`,         canonical: 'Float',   writable: true, systemField: false },
  { nativeType: `${ORA}binary_float`,  canonical: 'Float',   writable: true, systemField: false },
  { nativeType: `${ORA}binary_double`, canonical: 'Double',  writable: true, systemField: false },

  // ── String single-byte (3) ──────────────────────────────────
  { nativeType: `${ORA}char`,     canonical: 'String', writable: true, systemField: false },
  { nativeType: `${ORA}varchar2`, canonical: 'String', writable: true, systemField: false },
  { nativeType: `${ORA}long`,     canonical: 'Text',   writable: true, systemField: false },

  // ── String UTF-16 (2) ───────────────────────────────────────
  { nativeType: `${ORA}nchar`,     canonical: 'String', writable: true, systemField: false },
  { nativeType: `${ORA}nvarchar2`, canonical: 'String', writable: true, systemField: false },

  // ── LOB (4) ─────────────────────────────────────────────────
  { nativeType: `${ORA}clob`,  canonical: 'Text',   writable: true, systemField: false },
  { nativeType: `${ORA}nclob`, canonical: 'Text',   writable: true, systemField: false },
  { nativeType: `${ORA}blob`,  canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${ORA}bfile`, canonical: 'Binary', writable: false, systemField: false },

  // ── Binary (2) ──────────────────────────────────────────────
  { nativeType: `${ORA}raw`,      canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${ORA}long_raw`, canonical: 'Binary', writable: true, systemField: false },

  // ── Temporal (6) ────────────────────────────────────────────
  { nativeType: `${ORA}date`,                    canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${ORA}timestamp`,               canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${ORA}timestamp_with_tz`,       canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${ORA}timestamp_with_local_tz`, canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${ORA}interval_year_to_month`,  canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${ORA}interval_day_to_second`,  canonical: 'String',    writable: true, systemField: false },

  // ── Identifiers (2) ─────────────────────────────────────────
  { nativeType: `${ORA}rowid`,  canonical: 'String', writable: false, systemField: false },
  { nativeType: `${ORA}urowid`, canonical: 'String', writable: false, systemField: false },

  // ── Other (4) ───────────────────────────────────────────────
  { nativeType: `${ORA}xmltype`, canonical: 'Text',    writable: true, systemField: false },
  { nativeType: `${ORA}json`,    canonical: 'Object',  writable: true, systemField: false },
  { nativeType: `${ORA}boolean`, canonical: 'Boolean', writable: true, systemField: false },
  { nativeType: `${ORA}vector`,  canonical: 'Vector',  writable: true, systemField: false },

  // ── Spatial umbrella (1) ───────────────────────────────────
  { nativeType: `${ORA}sdo_geometry`, canonical: 'Geometry', writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Oracle native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${ORA}varchar2`,
  Text:      `${ORA}clob`,         // CLOB modern preferred over LONG (deprecated)
  Email:     `${ORA}varchar2`,
  URL:       `${ORA}varchar2`,
  Phone:     `${ORA}varchar2`,
  UUID:      `${ORA}varchar2`,     // Oracle no UUID native; varchar2(36)
  Boolean:   `${ORA}boolean`,      // Oracle 23c+; for 19c- use NUMBER(1) governed
  Short:     `${ORA}number`,
  Integer:   `${ORA}integer`,
  Long:      `${ORA}integer`,
  Float:     `${ORA}binary_float`,
  Double:    `${ORA}binary_double`,
  Decimal:   `${ORA}number`,
  Date:      `${ORA}date`,
  Time:      `${ORA}timestamp`,    // Oracle no TIME-only — usar TIMESTAMP
  Timestamp: `${ORA}timestamp`,
  Binary:    `${ORA}raw`,
  Object:    `${ORA}json`,         // Oracle 21c+ JSON native
  Array:     `${ORA}json`,
  Enum:      `${ORA}varchar2`,     // Oracle no ENUM native
  Vector:    `${ORA}vector`,       // Oracle 23c+
  Geometry:  `${ORA}sdo_geometry`,
  // Sin equivalente: GeoPoint, Geohash, Attachment, Media, TimeSeries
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
      // Outbound = positional `:p0`/`:p1` placeholder values (not column writes).
      hasOutbound: true, hasInbound: true, batchInbound: true,
    },
  };
}

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  ...makeTableProfiles(),
  ...makeQueryProfiles(),
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface OracleDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — 'table' o 'query'. */
  resource: string;
  /** Schema (= owner) name — validated Oracle identifier. */
  schema:   string;
  /** Table name — required cuando resource='table'. */
  table?:   string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${ORA}char`,     `${ORA}varchar2`,
  `${ORA}nchar`,    `${ORA}nvarchar2`,
  `${ORA}clob`,     `${ORA}nclob`,    `${ORA}long`,
  `${ORA}xmltype`,
  `${ORA}schema`,   `${ORA}table`,    `${ORA}query`,
]);

function validateOutboundBindingForOracle(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('oracle', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'oracle', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {k, v, s} for OFFSET pagination
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** Pagination kind. 'offset' for stateless OFFSET; future 'keyset'. */
  k: 'offset';
  /** OFFSET row count. */
  v: number;
  /** Service discriminator — defense-in-depth contra cross-service replay. */
  s: 'oracle';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'oracle' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'oracle') return null;     // service discriminator
    if (parsed.k !== 'offset') return null;
    if (typeof parsed.v !== 'number' || !Number.isFinite(parsed.v) || parsed.v < 0) return null;
    return { k: 'offset', v: parsed.v, s: 'oracle' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections
// ──────────────────────────────────────────────────────────────────

function columnInfoToDescriptor(c: OracleColumnInfo): OracleColumnDescriptor {
  const out: OracleColumnDescriptor = {
    name:            c.name,
    ordinalPosition: c.ordinalPosition,
    dataType:        c.dataType,
    nativeType:      c.nativeType,
    rawDataType:     c.rawDataType,
    nullable:        c.nullable,
    isIdentity:      c.isIdentity,
    isPrimaryKey:    c.isPrimaryKey,
  };
  if (typeof c.characterMaxLength === 'number') out.characterMaxLength = c.characterMaxLength;
  if (typeof c.numericPrecision === 'number')   out.numericPrecision   = c.numericPrecision;
  if (typeof c.numericScale === 'number')       out.numericScale       = c.numericScale;
  return out;
}

function tableInfoToDescriptor(t: OracleTableInfo): OracleTableDescriptor {
  const out: OracleTableDescriptor = {
    name:      t.name,
    schema:    t.schema,
    tableType: t.tableType,
  };
  if (typeof t.estimatedRows === 'number') out.estimatedRows = t.estimatedRows;
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const oracleHandshakeAdapter: HandshakeServiceAdapter<OracleSchemaData> = {
  service:     'oracle',
  displayName: 'Oracle',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<OracleSchemaData>> {
    const p = params as OracleDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('oracle', 'missing resource');
    }
    if (!p.schema) {
      throw new SchemaDiscoveryError('oracle', 'missing schema');
    }
    if (!isValidOracleIdentifier(p.schema)) {
      throw new SchemaDiscoveryError('oracle', `invalid schema name '${p.schema}'`);
    }

    let serviceData: OracleSchemaData;

    if (p.resource === 'table') {
      if (!p.table) {
        throw new SchemaDiscoveryError('oracle', 'missing table for resource=table');
      }
      let schema;
      try {
        schema = await getTableSchema(credentials, p.schema, p.table);
      } catch (err) {
        throw new SchemaDiscoveryError('oracle', (err as Error).message, err);
      }

      serviceData = {
        resource:   p.resource,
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
        schema:   p.schema.toUpperCase(),
      };
    } else {
      throw new SchemaDiscoveryError('oracle', `unsupported resource '${p.resource}'`);
    }

    return {
      service:      'oracle',
      version:      'oracle19c+',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('oracle', resource, operation);
    }
    return { service: 'oracle', ...profile };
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
        validateOutboundBindingForOracle(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as OracleSchemaData | undefined;
    if (!data) {
      throw new Error('oracle assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'table:insert':  return assembleInsert(resolvedOutbound, data);
      case 'table:update':  return assembleUpdate(identity, resolvedOutbound, data);
      case 'table:select':  return assembleSelect(resolvedOutbound, data, continuationToken);
      case 'query:execute': return assembleExecuteQuery(resolvedOutbound, outboundBindings, data);
      default:
        throw new UnsupportedOperationError('oracle', profile.resource, profile.operation);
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

    // table:select ONLY surfaces nextOffset (query:execute no auto-cursor).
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
  'schema', 'table', 'query', 'cursor', 'limit', 'offset', 'returnAll',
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
  data: OracleSchemaData,
  op:   string,
): { table: string; columnSet: Set<string>; columnsByName: Map<string, OracleColumnDescriptor> } {
  if (!data.table?.name) {
    throw new Error(
      `oracle ${op}: missing table in serviceSchemaSnapshot — re-discover with resource='table'`,
    );
  }
  const columns = data.columns ?? [];
  const columnsByName = new Map(columns.map((c) => [c.name, c]));
  const columnSet = new Set(columns.map((c) => c.name));
  return { table: data.table.name, columnSet, columnsByName };
}

/**
 * `table:insert` — INSERT INTO "SCHEMA"."TABLE" ("COL0", "COL1") VALUES (:p0, :p1)
 *                  RETURNING "PK" INTO :__externalId__.
 *
 * Identity Path A: GENERATED AS IDENTITY column excluded from INSERT
 * (Oracle rejects writes when always-mode; even by-default, driver fills
 * via RETURNING). Executor Fase 18.4 setea `oracledb.BIND_OUT` para
 * `:__externalId__` y captures `result.outBinds.__externalId__`
 * post-INSERT. Snapshot surfaces `identityColumn` para que el executor
 * sepa qué nombrar en la response surface.
 *
 * Cuando NO hay identityColumn pero SÍ primaryKey single-column, RETURNING
 * apunta al PK — útil para legacy 11g sequence-fed PKs donde el cliente
 * ya supplied el value pero queremos echo-back as identity.
 */
function assembleInsert(
  resolvedOutbound: Record<string, unknown>,
  data:             OracleSchemaData,
): Record<string, unknown> {
  const { table, columnSet, columnsByName } = requireTableContext(data, 'table:insert');
  const { body } = partitionBody(resolvedOutbound);

  // Filter body: skip IDENTITY column (driver populates via RETURNING);
  // skip unknown columns (drift safety).
  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    const col = columnsByName.get(colName)!;
    if (col.isIdentity) continue;  // exclude — captured via RETURNING
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `oracle table:insert: no valid column bindings (out of [${[...columnSet].slice(0, 5).join(', ')}` +
      `${columnSet.size > 5 ? ', …' : ''}])`,
    );
  }

  const colList = validColumns.map((c) => doubleQuoteEscape(c.name)).join(', ');
  const placeholders = validColumns.map((_, i) => `:p${i}`).join(', ');

  // Resolve RETURNING target: identityColumn primary, single-PK fallback.
  const returningCol = data.identityColumn
    ?? (data.primaryKey && data.primaryKey.length === 1 ? data.primaryKey[0]! : undefined);

  let sql =
    `INSERT INTO ${doubleQuoteEscape(data.schema)}.${doubleQuoteEscape(table)} ` +
    `(${colList}) VALUES (${placeholders})`;

  if (returningCol) {
    sql += ` RETURNING ${doubleQuoteEscape(returningCol)} INTO :__externalId__`;
  }

  // Named bind object — Oracle driver consumes `{p0: v, p1: v, ...}`
  const parameters: Record<string, unknown> = {};
  validColumns.forEach((c, i) => { parameters[`p${i}`] = c.value; });

  return {
    resource: 'table',
    schema:   data.schema,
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
 * `table:update` — UPDATE "SCHEMA"."TABLE" SET "COL0" = :s0, "COL1" = :s1
 *                  WHERE "PK" = :pk.
 *
 * Single-column PK only en Fase 18 (paridad Mssql/MySQL). Composite PK
 * → throw — Fase 19+ extension.
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             OracleSchemaData,
): Record<string, unknown> {
  const { table, columnSet } = requireTableContext(data, 'table:update');
  const { body } = partitionBody(resolvedOutbound);

  if (identity.kind !== 'externalId') {
    throw new Error(`oracle table:update: requires externalId identity (got '${identity.kind}')`);
  }
  const pkValue = identity.value;
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    throw new Error(`oracle table:update: identity.value is empty`);
  }

  const pkCols = data.primaryKey ?? [];
  if (pkCols.length === 0) {
    throw new Error(
      `oracle table:update: snapshot has no primary key for table '${data.schema}.${table}'. ` +
      `Tables without PK can't be safely updated row-by-row in handshake.`,
    );
  }
  if (pkCols.length > 1) {
    throw new Error(
      `oracle table:update: composite primary key (${pkCols.join(', ')}) not supported in Fase 18. ` +
      `Use raw query:execute or wait for Fase 19+ extension.`,
    );
  }
  const pkCol = pkCols[0]!;

  // Filter body: exclude PK column, exclude unknown.
  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (colName === pkCol) continue;
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `oracle table:update: no valid SET column bindings — bind at least one non-PK column`,
    );
  }

  const setClause = validColumns.map((c, i) => `${doubleQuoteEscape(c.name)} = :s${i}`).join(', ');
  const sql =
    `UPDATE ${doubleQuoteEscape(data.schema)}.${doubleQuoteEscape(table)} ` +
    `SET ${setClause} ` +
    `WHERE ${doubleQuoteEscape(pkCol)} = :pk`;

  // Named bind object: s0..sN for SET values, pk for WHERE.
  const parameters: Record<string, unknown> = { pk: pkValue };
  validColumns.forEach((c, i) => { parameters[`s${i}`] = c.value; });

  return {
    resource: 'table',
    schema:   data.schema,
    table,
    sql,
    parameters,
    primaryKey: pkCol,
    useExactFieldNames: true,
  };
}

/**
 * `table:select` — SELECT * FROM "SCHEMA"."TABLE"
 *                  OFFSET :off ROWS FETCH FIRST :lim ROWS ONLY.
 *
 * Schema-driven simple SELECT con cursor pagination. WHERE clause feature
 * deferred a Fase 19+ extension. Oracle 12c+ syntax — paridad Mssql.
 */
function assembleSelect(
  resolvedOutbound:  Record<string, unknown>,
  data:              OracleSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { table } = requireTableContext(data, 'table:select');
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
    `SELECT * FROM ${doubleQuoteEscape(data.schema)}.${doubleQuoteEscape(table)} ` +
    `OFFSET :off ROWS FETCH FIRST :lim ROWS ONLY`;

  return {
    resource: 'table',
    schema:   data.schema,
    table,
    sql,
    parameters: { off: offset, lim: limit },
    limit,
    offset,
    singlePage: true,    // pipeline-driven loop; no auto-paginate in executor
    useExactFieldNames: true,
  };
}

/**
 * `query:execute` — raw parametrized SQL with `:p0`/`:p1` named placeholders.
 * Outbound bindings (non-system) provide values in declaration order
 * mapped to `p0`, `p1`, ... bind keys.
 *
 * SQL injection guard runs before assemblage returns. No auto-cursor in
 * Fase 18 (raw query owners are responsible for their own pagination).
 *
 * Note: caller que ya escribió `:foo` placeholders en el query NO se
 * convertirá — los outbound bindings van mapeados a `p0..pN` keys que el
 * caller debe usar en el query (or use auto-numbered `p0..pN`).
 */
function assembleExecuteQuery(
  resolvedOutbound: Record<string, unknown>,
  outboundBindings: AssembleRequestInput['outboundBindings'],
  data:             OracleSchemaData,
): Record<string, unknown> {
  const { system } = partitionBody(resolvedOutbound);

  const queryRaw = system.query;
  if (typeof queryRaw !== 'string' || queryRaw.trim().length === 0) {
    throw new Error(
      `oracle query:execute: 'query' system field is required (bind via static value)`,
    );
  }
  validateExecuteQuery(queryRaw);

  // Collect parameters from outbound bindings (excluding system fields),
  // preserving order from outboundBindings array (sortOrder-driven).
  // Map a `p0..pN` named binds (driver oracledb syntax).
  // Fallback: insertion order of resolvedOutbound when bindings omitted.
  const parameters: Record<string, unknown> = {};
  let bindIdx = 0;

  if (outboundBindings) {
    for (const b of outboundBindings) {
      if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(b.serviceField)) continue;
      const value = resolvedOutbound[b.serviceField];
      if (value !== undefined) {
        parameters[`p${bindIdx}`] = value;
        bindIdx++;
      }
    }
  } else {
    for (const [k, v] of Object.entries(resolvedOutbound)) {
      if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(k)) continue;
      if (v !== undefined) {
        parameters[`p${bindIdx}`] = v;
        bindIdx++;
      }
    }
  }

  return {
    resource: 'query',
    schema:   data.schema,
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
 * `table:insert` response from oracledb driver (post-RETURNING):
 *   `{rowsAffected: 1, outBinds: {__externalId__: [<value>]}, ...}`
 *
 * Captures externalId Path A from `outBinds.__externalId__[0]` field.
 * Driver wraps single-row RETURNING values in array (length 1). Si no
 * hay outBinds (table without identity/PK), no identity capture
 * (insertOnly fallback).
 *
 * Number precision: Oracle NUMBER columns vienen as JS number when fit
 * in Number.MAX_SAFE_INTEGER, string cuando exceeden (driver promotes
 * via fetchAsString or large-precision detection — Fase 18.4 setea
 * appropriate flags).
 */
function parseInsertResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { rowsAffected?: unknown; outBinds?: unknown };

  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  // Extract __externalId__ from outBinds (RETURNING ... INTO).
  if (typeof r.outBinds === 'object' && r.outBinds !== null) {
    const ob = r.outBinds as Record<string, unknown>;
    const raw = ob['__externalId__'];
    // Oracle driver wraps RETURNING values in array (length 1 for single row).
    let extracted: unknown = raw;
    if (Array.isArray(raw) && raw.length > 0) {
      extracted = raw[0];
    }
    if (extracted !== null && extracted !== undefined && extracted !== '') {
      const externalId = typeof extracted === 'string' || typeof extracted === 'number'
        ? String(extracted)
        : null;
      if (externalId !== null && externalId !== '0') {
        fields._externalId = externalId;
        identity = { externalId };
      } else if (externalId === '0') {
        // Preserve `0` as legitimate identity (some legacy tables start at 0).
        fields._externalId = '0';
        identity = { externalId: '0' };
      }
    }
  }

  if (typeof r.rowsAffected === 'number') {
    fields._rowsAffected = r.rowsAffected;
  }

  return { fields, identity, raw: rec };
}

/**
 * `table:update` response: `{rowsAffected: N, ...}`.
 * Surface rowsAffected como single-field record.
 */
function extractRowsAffected(rec: unknown): Record<string, unknown> {
  if (typeof rec !== 'object' || rec === null) return {};
  const r = rec as { rowsAffected?: unknown };
  const fields: Record<string, unknown> = {};
  if (typeof r.rowsAffected === 'number') fields._rowsAffected = r.rowsAffected;
  return fields;
}

/**
 * Parser para una row del recordset (table:select / query:execute batch).
 *
 * oracledb driver con `outFormat: OUT_FORMAT_OBJECT` returns rows as
 * `{COL_NAME: value}` objects. Aplanamos directly como fields. No
 * identity capture (insertOnly batch).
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
export function oracleIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return oracleHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(oracleHandshakeAdapter);
