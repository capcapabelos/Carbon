// lib/handshake/adapters/mysql.ts
// ═══════════════════════════════════════════════════════════════════
// MysqlHandshakeAdapter — Fase 17.3
// ═══════════════════════════════════════════════════════════════════
//
// Décimo primer servicio del paradigma handshake — segundo SQL
// connection-based (después de Mssql Fase 16). 4 ops handshake-driven
// sobre 2 resources (`table` × 3 + `query` × 1):
//
//   · table:insert  — reciprocal, identity Path A from `result.insertId`
//                     driver field (NO multi-statement, NO OUTPUT clause
//                     como T-SQL — MySQL es simpler).
//   · table:update  — outbound, externalId locates row via primary key
//   · table:select  — inbound batch insertOnly, schema-driven SELECT *
//                     con LIMIT/OFFSET pagination
//   · query:execute — inbound batch insertOnly, parametrized raw SQL con
//                     `?` positional placeholders + outbound bindings
//
// `:delete` queda governed (out of scope handshake, paridad Mssql).
//
// Decisiones críticas Fase 17.0
// ──────────────────────────────
//   1. Connection-based driver (`mysql2/promise`). Tests mockean `mysql2`
//      module-level vs `globalThis.fetch`. Schema layer Fase 17.1 ya
//      provee el plumbing (executeSchemaQuery wrapper).
//   2. Parametrized queries OBLIGATORIAS — `?` positional placeholders
//      con array de values (vs Mssql named `@p0`). TODOS los user values
//      van por driver `conn.execute(sql, [values])`. Identifiers via
//      backtick-escape `` `name` `` con `` `` `` `` doubling.
//   3. Cursor `{k: 'offset', v: number, s: 'mysql'}` JSON-encoded —
//      service discriminator desde día 1 (lección 15.6 M.4).
//   4. Identity Path A via `result.insertId` driver field (single
//      roundtrip, no multi-statement requirement). Adapter advertises
//      `autoIncrementColumn` — el executor Fase 17.4 captura `insertId`
//      del driver post-INSERT. PK fallback cuando no hay AUTO_INCREMENT.
//   5. SQL injection guard en `query:execute` via shared module
//      `lib/handshake/shared/mysqlInjectionGuard.ts` — single source of
//      truth backend ↔ UI (lección 16.6 M.1 incorporada desde día 1).
//   6. `useExactFieldNames: true` en TODOS los 4 assemblers desde día 1
//      (lección 15.6 B.1).
//   7. `multipleStatements: false` enforced a nivel connection (Fase
//      17.1) — refuerzo del guard `;` mid-query reject.
//
// Pagination cursor
// ──────────────────
// Composite `{k, v, s: 'mysql'}` JSON-encoded. Sólo aplica a
// `table:select` para Fase 17 (raw `query:execute` no auto-injecta
// LIMIT/OFFSET — power-user feature, defer Fase 18+).
//
// Identity capture (table:insert)
// ──────────────────────────────
//   · Path A primary: `result.insertId` from mysql2 driver (always
//     populated post-INSERT cuando hay AUTO_INCREMENT column).
//   · Adapter snapshot stores `autoIncrementColumn` para que el
//     executor sepa qué campo nombrar en la response surface.
//   · PK fallback: cuando no hay AUTO_INCREMENT, the user-supplied PK
//     value es el externalId (echoed back from request).
//
// `useExactFieldNames` flag
// ──────────────────────────
// Señaliza al executor Fase 17.4 que rutee al handshake path. TODOS los
// 4 assemblers lo setean — lección 15.6 B.1.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  backtickEscape,
  getTableSchema,
  isValidMysqlIdentifier,
  type MysqlColumnInfo,
  type MysqlTableInfo,
} from '@/lib/services/mysql/schema';
import type {
  CanonicalDataType,
  Identity,
  MysqlColumnDescriptor,
  MysqlSchemaData,
  MysqlTableDescriptor,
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
import { validateExecuteQuery } from '@/lib/handshake/shared/mysqlInjectionGuard';

// Re-export para tests + backward compat
export { validateExecuteQuery };

const MY = 'mysql:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog (38 entries: 6 system + 32 data)
// ──────────────────────────────────────────────────────────────────

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (6 system) ────────────────────────────────
  { nativeType: `${MY}database`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${MY}table`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${MY}query`,    canonical: 'Text',    writable: true, systemField: true },
  { nativeType: `${MY}cursor`,   canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${MY}limit`,    canonical: 'Integer', writable: true, systemField: true },
  { nativeType: `${MY}offset`,   canonical: 'Integer', writable: true, systemField: true },

  // ── Integer family (5) ──────────────────────────────────────
  { nativeType: `${MY}tinyint`,   canonical: 'Short',   writable: true, systemField: false },
  { nativeType: `${MY}smallint`,  canonical: 'Short',   writable: true, systemField: false },
  { nativeType: `${MY}mediumint`, canonical: 'Integer', writable: true, systemField: false },
  { nativeType: `${MY}int`,       canonical: 'Integer', writable: true, systemField: false },
  { nativeType: `${MY}bigint`,    canonical: 'Long',    writable: true, systemField: false },

  // ── Decimal/numeric (2) ─────────────────────────────────────
  { nativeType: `${MY}decimal`,   canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${MY}numeric`,   canonical: 'Decimal', writable: true, systemField: false },

  // ── Float (2) ───────────────────────────────────────────────
  { nativeType: `${MY}float`,     canonical: 'Float',   writable: true, systemField: false },
  { nativeType: `${MY}double`,    canonical: 'Double',  writable: true, systemField: false },

  // ── String UTF (6) ──────────────────────────────────────────
  { nativeType: `${MY}char`,       canonical: 'String', writable: true, systemField: false },
  { nativeType: `${MY}varchar`,    canonical: 'String', writable: true, systemField: false },
  { nativeType: `${MY}tinytext`,   canonical: 'Text',   writable: true, systemField: false },
  { nativeType: `${MY}text`,       canonical: 'Text',   writable: true, systemField: false },
  { nativeType: `${MY}mediumtext`, canonical: 'Text',   writable: true, systemField: false },
  { nativeType: `${MY}longtext`,   canonical: 'Text',   writable: true, systemField: false },

  // ── Binary (6) ──────────────────────────────────────────────
  { nativeType: `${MY}binary`,     canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${MY}varbinary`,  canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${MY}tinyblob`,   canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${MY}blob`,       canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${MY}mediumblob`, canonical: 'Binary', writable: true, systemField: false },
  { nativeType: `${MY}longblob`,   canonical: 'Binary', writable: true, systemField: false },

  // ── Temporal (5) ────────────────────────────────────────────
  { nativeType: `${MY}date`,      canonical: 'Date',      writable: true, systemField: false },
  { nativeType: `${MY}time`,      canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${MY}datetime`,  canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${MY}timestamp`, canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${MY}year`,      canonical: 'Short',     writable: true, systemField: false },

  // ── Other (5) ───────────────────────────────────────────────
  { nativeType: `${MY}bit`,     canonical: 'Boolean', writable: true, systemField: false },
  { nativeType: `${MY}boolean`, canonical: 'Boolean', writable: true, systemField: false },
  { nativeType: `${MY}enum`,    canonical: 'String',  writable: true, systemField: false },
  { nativeType: `${MY}set`,     canonical: 'String',  writable: true, systemField: false },
  { nativeType: `${MY}json`,    canonical: 'Text',    writable: true, systemField: false },

  // ── Spatial umbrella (1, Fase 18+ refinement) ───────────────
  { nativeType: `${MY}geometry`, canonical: 'String', writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred MySQL native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${MY}varchar`,
  Text:      `${MY}text`,
  Email:     `${MY}varchar`,
  URL:       `${MY}varchar`,
  Phone:     `${MY}varchar`,
  UUID:      `${MY}varchar`,    // MySQL no tiene UUID native — usar varchar(36)
  Boolean:   `${MY}boolean`,    // alias TINYINT(1)
  Short:     `${MY}smallint`,
  Integer:   `${MY}int`,
  Long:      `${MY}bigint`,
  Float:     `${MY}float`,
  Double:    `${MY}double`,
  Decimal:   `${MY}decimal`,
  Date:      `${MY}date`,
  Time:      `${MY}time`,
  Timestamp: `${MY}datetime`,
  Binary:    `${MY}varbinary`,
  Object:    `${MY}json`,       // MySQL JSON native (5.7+)
  Array:     `${MY}json`,
  Enum:      `${MY}enum`,
  // Sin equivalente: GeoPoint, Geohash, Vector, Attachment, Media, TimeSeries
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
      // Outbound = positional `?` placeholder values (not column writes).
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

interface MysqlDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — 'table' o 'query'. */
  resource: string;
  /** Database (schema) name — validated MySQL identifier. */
  database: string;
  /** Table name — required cuando resource='table'. */
  table?:   string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${MY}char`,     `${MY}varchar`,
  `${MY}tinytext`, `${MY}text`, `${MY}mediumtext`, `${MY}longtext`,
  `${MY}enum`,     `${MY}set`,
  `${MY}query`,    `${MY}database`, `${MY}table`,
]);

function validateOutboundBindingForMysql(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('mysql', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'mysql', serviceField, serviceNativeType,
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
  s: 'mysql';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'mysql' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'mysql') return null;     // service discriminator
    if (parsed.k !== 'offset') return null;
    if (typeof parsed.v !== 'number' || !Number.isFinite(parsed.v) || parsed.v < 0) return null;
    return { k: 'offset', v: parsed.v, s: 'mysql' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections
// ──────────────────────────────────────────────────────────────────

function columnInfoToDescriptor(c: MysqlColumnInfo): MysqlColumnDescriptor {
  const out: MysqlColumnDescriptor = {
    name:            c.name,
    ordinalPosition: c.ordinalPosition,
    dataType:        c.dataType,
    nativeType:      c.nativeType,
    nullable:        c.nullable,
    columnType:      c.columnType,
    unsigned:        c.unsigned,
    isAutoIncrement: c.isAutoIncrement,
    isPrimaryKey:    c.isPrimaryKey,
  };
  if (typeof c.characterMaxLength === 'number') out.characterMaxLength = c.characterMaxLength;
  if (typeof c.numericPrecision === 'number')   out.numericPrecision   = c.numericPrecision;
  if (typeof c.numericScale === 'number')       out.numericScale       = c.numericScale;
  if (c.enumValues && c.enumValues.length > 0)  out.enumValues         = [...c.enumValues];
  if (c.setValues && c.setValues.length > 0)    out.setValues          = [...c.setValues];
  return out;
}

function tableInfoToDescriptor(t: MysqlTableInfo): MysqlTableDescriptor {
  return {
    name:      t.name,
    database:  t.database,
    tableType: t.tableType,
  };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const mysqlHandshakeAdapter: HandshakeServiceAdapter<MysqlSchemaData> = {
  service:     'mysql',
  displayName: 'MySQL',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<MysqlSchemaData>> {
    const p = params as MysqlDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('mysql', 'missing resource');
    }
    if (!p.database) {
      throw new SchemaDiscoveryError('mysql', 'missing database');
    }
    if (!isValidMysqlIdentifier(p.database)) {
      throw new SchemaDiscoveryError('mysql', `invalid database name '${p.database}'`);
    }

    let serviceData: MysqlSchemaData;

    if (p.resource === 'table') {
      if (!p.table) {
        throw new SchemaDiscoveryError('mysql', 'missing table for resource=table');
      }
      let schema;
      try {
        schema = await getTableSchema(credentials, p.database, p.table);
      } catch (err) {
        throw new SchemaDiscoveryError('mysql', (err as Error).message, err);
      }

      serviceData = {
        resource:   p.resource,
        database:   p.database,
        table:      tableInfoToDescriptor(schema.table),
        columns:    schema.columns.map(columnInfoToDescriptor),
        primaryKey: [...schema.primaryKey],
        ...(schema.autoIncrementColumn ? { autoIncrementColumn: schema.autoIncrementColumn } : {}),
      };
    } else if (p.resource === 'query') {
      // resource=query: no table pivot. Columns are dynamic per-query.
      serviceData = {
        resource: p.resource,
        database: p.database,
      };
    } else {
      throw new SchemaDiscoveryError('mysql', `unsupported resource '${p.resource}'`);
    }

    return {
      service:      'mysql',
      version:      'mysql8',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('mysql', resource, operation);
    }
    return { service: 'mysql', ...profile };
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
        validateOutboundBindingForMysql(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as MysqlSchemaData | undefined;
    if (!data) {
      throw new Error('mysql assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'table:insert':  return assembleInsert(resolvedOutbound, data);
      case 'table:update':  return assembleUpdate(identity, resolvedOutbound, data);
      case 'table:select':  return assembleSelect(resolvedOutbound, data, continuationToken);
      case 'query:execute': return assembleExecuteQuery(resolvedOutbound, outboundBindings, data);
      default:
        throw new UnsupportedOperationError('mysql', profile.resource, profile.operation);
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
    // Adapter is profile-agnostic at this point — the executor decides
    // whether to emit nextOffset based on profile, so we just relay.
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
  'database', 'table', 'query', 'cursor', 'limit', 'offset', 'returnAll',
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
  data: MysqlSchemaData,
  op:   string,
): { table: string; columnSet: Set<string>; columnsByName: Map<string, MysqlColumnDescriptor> } {
  if (!data.table?.name) {
    throw new Error(
      `mysql ${op}: missing table in serviceSchemaSnapshot — re-discover with resource='table'`,
    );
  }
  const columns = data.columns ?? [];
  const columnsByName = new Map(columns.map((c) => [c.name, c]));
  const columnSet = new Set(columns.map((c) => c.name));
  return { table: data.table.name, columnSet, columnsByName };
}

/**
 * `table:insert` — INSERT INTO `db`.`table` (`col0`, `col1`) VALUES (?, ?).
 *
 * Identity Path A: AUTO_INCREMENT column excluded from INSERT (MySQL
 * rejects writes by default). Executor Fase 17.4 captures
 * `result.insertId` post-INSERT. Snapshot surfaces `autoIncrementColumn`
 * para que el executor sepa qué nombrar en la response surface.
 */
function assembleInsert(
  resolvedOutbound: Record<string, unknown>,
  data:             MysqlSchemaData,
): Record<string, unknown> {
  const { table, columnSet, columnsByName } = requireTableContext(data, 'table:insert');
  const { body } = partitionBody(resolvedOutbound);

  // Filter body: skip AUTO_INCREMENT column (driver populates via insertId);
  // skip unknown columns (drift safety).
  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    const col = columnsByName.get(colName)!;
    if (col.isAutoIncrement) continue;  // exclude — captured via insertId
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `mysql table:insert: no valid column bindings (out of [${[...columnSet].slice(0, 5).join(', ')}` +
      `${columnSet.size > 5 ? ', …' : ''}])`,
    );
  }

  const colList = validColumns.map((c) => backtickEscape(c.name)).join(', ');
  const placeholders = validColumns.map(() => '?').join(', ');
  const sql =
    `INSERT INTO ${backtickEscape(data.database)}.${backtickEscape(table)} ` +
    `(${colList}) VALUES (${placeholders})`;

  const parameters = validColumns.map((c) => c.value);

  return {
    resource: 'table',
    database: data.database,
    table,
    sql,
    parameters,
    ...(data.autoIncrementColumn ? { autoIncrementColumn: data.autoIncrementColumn } : {}),
    ...(data.primaryKey && data.primaryKey.length === 1 ? { primaryKey: data.primaryKey[0] } : {}),
    useExactFieldNames: true,
  };
}

/**
 * `table:update` — UPDATE `db`.`table` SET `col0` = ?, `col1` = ?
 * WHERE `pk` = ?.
 *
 * Single-column PK only en Fase 17. Composite PK → throw (paridad Mssql,
 * Fase 18+ extension).
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             MysqlSchemaData,
): Record<string, unknown> {
  const { table, columnSet } = requireTableContext(data, 'table:update');
  const { body } = partitionBody(resolvedOutbound);

  if (identity.kind !== 'externalId') {
    throw new Error(`mysql table:update: requires externalId identity (got '${identity.kind}')`);
  }
  const pkValue = identity.value;
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    throw new Error(`mysql table:update: identity.value is empty`);
  }

  const pkCols = data.primaryKey ?? [];
  if (pkCols.length === 0) {
    throw new Error(
      `mysql table:update: snapshot has no primary key for table '${data.database}.${table}'. ` +
      `Tables without PK can't be safely updated row-by-row in handshake.`,
    );
  }
  if (pkCols.length > 1) {
    throw new Error(
      `mysql table:update: composite primary key (${pkCols.join(', ')}) not supported in Fase 17. ` +
      `Use raw query:execute or wait for Fase 18+ extension.`,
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
      `mysql table:update: no valid SET column bindings — bind at least one non-PK column`,
    );
  }

  const setClause = validColumns.map((c) => `${backtickEscape(c.name)} = ?`).join(', ');
  const sql =
    `UPDATE ${backtickEscape(data.database)}.${backtickEscape(table)} ` +
    `SET ${setClause} ` +
    `WHERE ${backtickEscape(pkCol)} = ?`;

  const parameters = [...validColumns.map((c) => c.value), pkValue];

  return {
    resource: 'table',
    database: data.database,
    table,
    sql,
    parameters,
    primaryKey: pkCol,
    useExactFieldNames: true,
  };
}

/**
 * `table:select` — SELECT * FROM `db`.`table` LIMIT ? OFFSET ?.
 *
 * Schema-driven simple SELECT con cursor pagination. WHERE clause feature
 * deferred a Fase 18+ extension.
 */
function assembleSelect(
  resolvedOutbound:  Record<string, unknown>,
  data:              MysqlSchemaData,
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
    `SELECT * FROM ${backtickEscape(data.database)}.${backtickEscape(table)} ` +
    `LIMIT ? OFFSET ?`;

  return {
    resource: 'table',
    database: data.database,
    table,
    sql,
    parameters: [limit, offset],
    limit,
    offset,
    singlePage: true,    // pipeline-driven loop; no auto-paginate in executor
    useExactFieldNames: true,
  };
}

/**
 * `query:execute` — raw parametrized SQL with `?` positional placeholders.
 * Outbound bindings (non-system) provide values in declaration order.
 *
 * SQL injection guard runs before assemblage returns. No auto-cursor in
 * Fase 17 (raw query owners are responsible for their own pagination).
 */
function assembleExecuteQuery(
  resolvedOutbound: Record<string, unknown>,
  outboundBindings: AssembleRequestInput['outboundBindings'],
  data:             MysqlSchemaData,
): Record<string, unknown> {
  const { system } = partitionBody(resolvedOutbound);

  const queryRaw = system.query;
  if (typeof queryRaw !== 'string' || queryRaw.trim().length === 0) {
    throw new Error(
      `mysql query:execute: 'query' system field is required (bind via static value)`,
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
 * `table:insert` response from mysql2 driver:
 *   `{insertId: <newId>, affectedRows: 1, ...}`
 *
 * Captures externalId Path A from `insertId` field. If no insertId
 * (table without AUTO_INCREMENT), no identity capture (insertOnly
 * fallback — user-supplied PK value se preserva via outbound binding).
 */
function parseInsertResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { insertId?: unknown; affectedRows?: unknown };

  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  if (typeof r.insertId === 'number' && r.insertId > 0) {
    fields._insertId = r.insertId;
    identity = { externalId: String(r.insertId) };
  } else if (typeof r.insertId === 'string' && r.insertId !== '0' && r.insertId !== '') {
    // mysql2 may return BigInt as string for very large insertIds
    fields._insertId = r.insertId;
    identity = { externalId: r.insertId };
  }

  if (typeof r.affectedRows === 'number') {
    fields._rowsAffected = r.affectedRows;
  }

  return { fields, identity, raw: rec };
}

/**
 * `table:update` response: `{affectedRows: N, changedRows: N, ...}`.
 * Surface affectedRows como single-field record.
 */
function extractRowsAffected(rec: unknown): Record<string, unknown> {
  if (typeof rec !== 'object' || rec === null) return {};
  const r = rec as { affectedRows?: unknown; changedRows?: unknown };
  const fields: Record<string, unknown> = {};
  if (typeof r.affectedRows === 'number') fields._rowsAffected = r.affectedRows;
  if (typeof r.changedRows === 'number')  fields._changedRows  = r.changedRows;
  return fields;
}

/**
 * Parser para una row del recordset (table:select / query:execute batch).
 *
 * mysql2 driver returns rows as `{col1: v1, col2: v2}` objects. Aplanamos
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
export function mysqlIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return mysqlHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(mysqlHandshakeAdapter);
