// lib/handshake/adapters/microsoftSql.ts
// ═══════════════════════════════════════════════════════════════════
// MssqlHandshakeAdapter — Fase 16.3
// ═══════════════════════════════════════════════════════════════════
//
// Décimo servicio del paradigma handshake — primer SQL connection-based
// (vs HTTP REST de los 9 anteriores). 3 ops handshake-driven sobre 2
// resources (`table` × 2 + `query` × 1):
//
//   · table:insert  — reciprocal, identity Path A from OUTPUT inserted.<col>
//   · table:update  — outbound, externalId locates row via primary key
//   · query:execute — inbound batch, parametrized SELECT with @-placeholder
//                     binds desde OT properties
//
// File ops, raw DELETE, MERGE, DDL → governed (no scope handshake).
//
// Decisiones críticas Fase 16.0
// ──────────────────────────────
//   1. Connection-based driver (mssql v12.2). Tests mockean `mssql`
//      module-level vs `globalThis.fetch`. Schema layer Fase 16.1 ya
//      provee el plumbing (executeSchemaQuery wrapper).
//   2. Parametrized queries OBLIGATORIAS — SQL injection es highest
//      risk de los 10 servicios. TODOS los values van por
//      `Request.input(@name, value)`. Identifiers (table/column names)
//      vienen del snapshot whitelist'd + bracket-escape `[name]` con
//      `]]` doubling.
//   3. Cursor `{k: 'offset', v: number, s: 'mssql'}` JSON-encoded —
//      service discriminator `s` desde día 1 (lección 15.6 M.4),
//      stateless OFFSET pagination.
//   4. Identity Path A via `OUTPUT inserted.<col>` clause — single
//      roundtrip capture. Fallback Path B via `SCOPE_IDENTITY()` si
//      OUTPUT falla (raro). PK fallback si no hay IDENTITY column.
//   5. SQL injection guard en `executeQuery`: blocklist DDL keywords
//      (DROP/TRUNCATE/CREATE/ALTER/EXEC/MERGE/GRANT/REVOKE/BACKUP/
//      RESTORE/DBCC) + reject `;` mid-statement + comments `--` `/*`.
//   6. `useExactFieldNames: true` en TODOS los assemblers desde día 1
//      (lección 15.6 B.1 — no faltar en read-side).
//
// Pagination cursor
// ──────────────────
// Composite `{k: 'offset', v: number, s: 'mssql'}` JSON-encoded.
//   · `k` = pagination kind ('offset' por ahora; future 'keyset' para
//     cursor-stable pagination).
//   · `v` = OFFSET row count.
//   · `s` = service discriminator — defense-in-depth contra cursor
//     replay cross-service (Excel↔SharePoint↔Mssql comparten Graph
//     cursor shape `{n, v: 'graph'}`, este es independent).
//
// Identity capture (table:insert)
// ──────────────────────────────
//   · Path A primary: `OUTPUT inserted.<identityColumn>` clause —
//     Snapshot stores `identityColumn` from sys.identity_columns.
//   · Path A fallback: `OUTPUT inserted.<primaryKey[0]>` cuando no hay
//     IDENTITY (PK natural).
//   · Path B (no implementado en Fase 16): `;SELECT SCOPE_IDENTITY()`
//     post-statement si OUTPUT clause unsupported (legacy SQL Server
//     2005 sin OUTPUT en INSERT — improbable en producción 2025).
//
// `useExactFieldNames` flag
// ──────────────────────────
// Señaliza al executor Fase 16.4 que rutee al handshake path (vs
// legacy n8n shape). Lección 15.6 B.1: TODOS los assemblers (3) lo
// setean — sin esto, read-side ops cae al legacy path que ignora
// cursor/parametrization.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  bracketEscape,
  getTableSchema,
  isValidSqlIdentifier,
  type MssqlColumnInfo,
  type MssqlTableInfo,
} from '@/lib/services/microsoftSql/schema';
import type {
  CanonicalDataType,
  Identity,
  MssqlColumnDescriptor,
  MssqlNativeTypeDescriptor,
  MssqlSchemaData,
  MssqlTableDescriptor,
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
import { validateExecuteQuery } from '@/lib/handshake/shared/mssqlInjectionGuard';

// Re-export para tests + backward compat con consumers existentes
export { validateExecuteQuery };

const SQ = 'mssql:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//   · Data-cell (systemField=false) — los 29 T-SQL types observables
//     en columns.

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (request params) ─────────────────────────
  { nativeType: `${SQ}database`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SQ}schema`,   canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SQ}table`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SQ}query`,    canonical: 'Text',    writable: true, systemField: true },
  { nativeType: `${SQ}cursor`,   canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SQ}limit`,    canonical: 'Integer', writable: true, systemField: true },

  // ── Integer family ──────────────────────────────────────────
  { nativeType: `${SQ}tinyint`,        canonical: 'Short',     writable: true, systemField: false },
  { nativeType: `${SQ}smallint`,       canonical: 'Short',     writable: true, systemField: false },
  { nativeType: `${SQ}int`,            canonical: 'Integer',   writable: true, systemField: false },
  { nativeType: `${SQ}bigint`,         canonical: 'Long',      writable: true, systemField: false },

  // ── Decimal/numeric ─────────────────────────────────────────
  { nativeType: `${SQ}decimal`,        canonical: 'Decimal',   writable: true, systemField: false },
  { nativeType: `${SQ}numeric`,        canonical: 'Decimal',   writable: true, systemField: false },
  { nativeType: `${SQ}money`,          canonical: 'Decimal',   writable: true, systemField: false },
  { nativeType: `${SQ}smallmoney`,     canonical: 'Decimal',   writable: true, systemField: false },

  // ── Float ───────────────────────────────────────────────────
  { nativeType: `${SQ}float`,          canonical: 'Double',    writable: true, systemField: false },
  { nativeType: `${SQ}real`,           canonical: 'Float',     writable: true, systemField: false },

  // ── String UTF-8 ────────────────────────────────────────────
  { nativeType: `${SQ}char`,           canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${SQ}varchar`,        canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${SQ}text`,           canonical: 'Text',      writable: true, systemField: false },

  // ── String UTF-16 (Unicode) ─────────────────────────────────
  { nativeType: `${SQ}nchar`,          canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${SQ}nvarchar`,       canonical: 'String',    writable: true, systemField: false },
  { nativeType: `${SQ}ntext`,          canonical: 'Text',      writable: true, systemField: false },

  // ── Temporal ────────────────────────────────────────────────
  { nativeType: `${SQ}date`,           canonical: 'Date',      writable: true, systemField: false },
  { nativeType: `${SQ}time`,           canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${SQ}datetime`,       canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${SQ}datetime2`,      canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${SQ}datetimeoffset`, canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${SQ}smalldatetime`,  canonical: 'Timestamp', writable: true, systemField: false },

  // ── Binary ──────────────────────────────────────────────────
  { nativeType: `${SQ}binary`,         canonical: 'Binary',    writable: true, systemField: false },
  { nativeType: `${SQ}varbinary`,      canonical: 'Binary',    writable: true, systemField: false },
  { nativeType: `${SQ}image`,          canonical: 'Binary',    writable: true, systemField: false },

  // ── Other ───────────────────────────────────────────────────
  { nativeType: `${SQ}bit`,              canonical: 'Boolean', writable: true, systemField: false },
  { nativeType: `${SQ}uniqueidentifier`, canonical: 'UUID',    writable: true, systemField: false },
  { nativeType: `${SQ}xml`,              canonical: 'Text',    writable: true, systemField: false },
  { nativeType: `${SQ}sql_variant`,      canonical: 'String',  writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred T-SQL native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${SQ}nvarchar`,
  Text:      `${SQ}nvarchar`,
  Email:     `${SQ}nvarchar`,
  URL:       `${SQ}nvarchar`,
  Phone:     `${SQ}nvarchar`,
  UUID:      `${SQ}uniqueidentifier`,
  Boolean:   `${SQ}bit`,
  Short:     `${SQ}smallint`,
  Integer:   `${SQ}int`,
  Long:      `${SQ}bigint`,
  Float:     `${SQ}real`,
  Double:    `${SQ}float`,
  Decimal:   `${SQ}decimal`,
  Date:      `${SQ}date`,
  Time:      `${SQ}time`,
  Timestamp: `${SQ}datetime2`,
  Binary:    `${SQ}varbinary`,
  Object:    `${SQ}nvarchar`,    // JSON.stringify upstream
  Array:     `${SQ}nvarchar`,    // CSV-style upstream
  // Sin equivalente: GeoPoint, Geohash, Geometry, Vector, Enum,
  //                  Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (3 ops × 2 resources)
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
  };
}

function makeQueryProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'query:execute': {
      resource: 'query', operation: 'execute', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      // Outbound = parametrized @-placeholder values (not column writes).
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

interface MssqlDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — 'table' o 'query'. */
  resource: string;
  /** Database name (validated SQL identifier). */
  database: string;
  /** Schema name — required cuando resource='table'. */
  schema?:  string;
  /** Table name — required cuando resource='table'. */
  table?:   string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${SQ}char`,     `${SQ}varchar`,  `${SQ}text`,
  `${SQ}nchar`,    `${SQ}nvarchar`, `${SQ}ntext`,
  `${SQ}xml`,      `${SQ}sql_variant`,
  `${SQ}query`,    `${SQ}database`, `${SQ}schema`,    `${SQ}table`,
]);

function validateOutboundBindingForMssql(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('mssql', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'mssql', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// SQL injection guard — moved a `lib/handshake/shared/mssqlInjectionGuard.ts`
// (Fase 16.6 M.1 fix: single source of truth backend ↔ UI)
//
// `validateExecuteQuery` re-exported arriba para backward compat.
// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {k, v, s} for OFFSET pagination
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** Pagination kind. 'offset' for stateless OFFSET/FETCH; future 'keyset' para keyset. */
  k: 'offset';
  /** OFFSET row count. */
  v: number;
  /** Service discriminator — defense-in-depth contra cursor cross-service replay (lección 15.6 M.4). */
  s: 'mssql';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'mssql' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'mssql') return null;     // service discriminator
    if (parsed.k !== 'offset') return null;
    if (typeof parsed.v !== 'number' || !Number.isFinite(parsed.v) || parsed.v < 0) return null;
    return { k: 'offset', v: parsed.v, s: 'mssql' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections
// ──────────────────────────────────────────────────────────────────

function columnInfoToDescriptor(c: MssqlColumnInfo): MssqlColumnDescriptor {
  const out: MssqlColumnDescriptor = {
    name:            c.name,
    ordinalPosition: c.ordinalPosition,
    dataType:        c.dataType as MssqlNativeTypeDescriptor,
    nativeType:      c.nativeType,
    nullable:        c.nullable,
    isIdentity:      c.isIdentity,
    isPrimaryKey:    c.isPrimaryKey,
  };
  if (typeof c.characterMaxLength === 'number') out.characterMaxLength = c.characterMaxLength;
  if (typeof c.numericPrecision === 'number')   out.numericPrecision   = c.numericPrecision;
  if (typeof c.numericScale === 'number')       out.numericScale       = c.numericScale;
  return out;
}

function tableInfoToDescriptor(t: MssqlTableInfo): MssqlTableDescriptor {
  return {
    name:      t.name,
    schema:    t.schema,
    tableType: t.tableType,
  };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const mssqlHandshakeAdapter: HandshakeServiceAdapter<MssqlSchemaData> = {
  service:     'mssql',
  displayName: 'Microsoft SQL Server',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<MssqlSchemaData>> {
    const p = params as MssqlDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('mssql', 'missing resource');
    }
    if (!p.database) {
      throw new SchemaDiscoveryError('mssql', 'missing database');
    }
    if (!isValidSqlIdentifier(p.database)) {
      throw new SchemaDiscoveryError('mssql', `invalid database name '${p.database}'`);
    }

    let serviceData: MssqlSchemaData;

    if (p.resource === 'table') {
      if (!p.schema) {
        throw new SchemaDiscoveryError('mssql', 'missing schema for resource=table');
      }
      if (!p.table) {
        throw new SchemaDiscoveryError('mssql', 'missing table for resource=table');
      }
      let schema;
      try {
        schema = await getTableSchema(credentials, p.database, p.schema, p.table);
      } catch (err) {
        throw new SchemaDiscoveryError('mssql', (err as Error).message, err);
      }

      serviceData = {
        resource:   p.resource,
        database:   p.database,
        schema:     p.schema,
        table:      tableInfoToDescriptor(schema.table),
        columns:    schema.columns.map(columnInfoToDescriptor),
        primaryKey: [...schema.primaryKey],
        ...(schema.identityColumn ? { identityColumn: schema.identityColumn } : {}),
      };
    } else if (p.resource === 'query') {
      // resource=query: no table pivot. The "schema" is the connection
      // scope (database). Columns are dynamic per-query and resolved
      // execution-time from `result.recordset` shape.
      serviceData = {
        resource: p.resource,
        database: p.database,
      };
    } else {
      throw new SchemaDiscoveryError('mssql', `unsupported resource '${p.resource}'`);
    }

    return {
      service:      'mssql',
      version:      'tsql',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('mssql', resource, operation);
    }
    return { service: 'mssql', ...profile };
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
        validateOutboundBindingForMssql(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as MssqlSchemaData | undefined;
    if (!data) {
      throw new Error('mssql assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'table:insert':  return assembleInsert(resolvedOutbound, data);
      case 'table:update':  return assembleUpdate(identity, resolvedOutbound, data);
      case 'query:execute': return assembleExecuteQuery(resolvedOutbound, data, continuationToken);
      default:
        throw new UnsupportedOperationError('mssql', profile.resource, profile.operation);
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
        // Path A: OUTPUT inserted.<col> returns array with single row.
        return [parseInsertResponse(inner)];

      case 'table:update':
        // No inbound bindings — but executor returns {rowsAffected}.
        // Surface as single empty fields for batch counting.
        return [{ fields: extractRowsAffected(inner), identity: null, raw: inner }];

      case 'query:execute': {
        // recordset is the array of rows from SELECT.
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

    // Executor surfaces meta.nextOffset when the page hit limit (OFFSET
    // continuation). Wrap with cursor envelope.
    const meta = (rawResponse as { meta?: any }).meta;
    const nextOffset = meta?.nextOffset;
    if (typeof nextOffset === 'number' && nextOffset >= 0) {
      return encodeCursor({ k: 'offset', v: nextOffset });
    }
    // Backward-compat: also check inner for direct exposure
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
  'database', 'schema', 'table', 'query', 'cursor', 'limit',
  'returnAll',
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
  data: MssqlSchemaData,
  op:   string,
): { schema: string; table: string; columnSet: Set<string> } {
  if (!data.schema) {
    throw new Error(
      `mssql ${op}: missing schema in serviceSchemaSnapshot — re-discover with resource='table'`,
    );
  }
  if (!data.table?.name) {
    throw new Error(
      `mssql ${op}: missing table in serviceSchemaSnapshot — re-discover with resource='table'`,
    );
  }
  const columnSet = new Set((data.columns ?? []).map((c) => c.name));
  return { schema: data.schema, table: data.table.name, columnSet };
}

/**
 * `table:insert` — INSERT INTO [db].[schema].[table] (cols) OUTPUT
 * inserted.<identityCol> VALUES (@p0, @p1, ...).
 *
 * Identity Path A: prefiere `identityColumn` (auto-increment), fallback
 * a primary key cuando no hay IDENTITY. Si tampoco hay PK, no captura
 * (insertOnly fallback).
 */
function assembleInsert(
  resolvedOutbound: Record<string, unknown>,
  data:             MssqlSchemaData,
): Record<string, unknown> {
  const { schema, table, columnSet } = requireTableContext(data, 'table:insert');
  const { body } = partitionBody(resolvedOutbound);

  // Filter body to columns that exist in snapshot — schema drift safety.
  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `mssql table:insert: no valid column bindings (out of [${[...columnSet].slice(0, 5).join(', ')}` +
      `${columnSet.size > 5 ? ', …' : ''}])`,
    );
  }

  // OUTPUT clause — Path A identity capture.
  const captureCol = data.identityColumn
                  ?? (data.primaryKey && data.primaryKey.length === 1 ? data.primaryKey[0] : undefined);

  // Build parametrized SQL — values via @p0/@p1/... Identifiers via bracket-escape.
  const colList = validColumns.map((c) => bracketEscape(c.name)).join(', ');
  const placeholders = validColumns.map((_, i) => `@p${i}`).join(', ');
  const outputClause = captureCol ? ` OUTPUT inserted.${bracketEscape(captureCol)}` : '';
  const sql =
    `INSERT INTO ${bracketEscape(schema)}.${bracketEscape(table)} ` +
    `(${colList})${outputClause} VALUES (${placeholders})`;

  const parameters: Record<string, unknown> = {};
  validColumns.forEach((c, i) => { parameters[`p${i}`] = c.value; });

  return {
    resource: 'table',
    database: data.database,
    schema,
    table,
    sql,
    parameters,
    ...(captureCol ? { identityColumn: captureCol } : {}),
    useExactFieldNames: true,
  };
}

/**
 * `table:update` — UPDATE [schema].[table] SET col0=@p0, col1=@p1, ...
 * WHERE [pk] = @pkValue.
 *
 * Identity (externalId): el value es el PK row ID. Snapshot debe tener
 * `primaryKey` con exactamente 1 column (composite PK requiere update
 * extension Fase 17+). Si no hay PK, throw.
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             MssqlSchemaData,
): Record<string, unknown> {
  const { schema, table, columnSet } = requireTableContext(data, 'table:update');
  const { body } = partitionBody(resolvedOutbound);

  if (identity.kind !== 'externalId') {
    throw new Error(`mssql table:update: requires externalId identity (got '${identity.kind}')`);
  }
  const pkValue = identity.value;
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    throw new Error(`mssql table:update: identity.value is empty`);
  }

  // PK column resolution — single PK column required for Fase 16
  const pkCols = data.primaryKey ?? [];
  if (pkCols.length === 0) {
    throw new Error(
      `mssql table:update: snapshot has no primary key for table '${schema}.${table}'. ` +
      `Tables without PK can't be safely updated row-by-row in handshake.`,
    );
  }
  if (pkCols.length > 1) {
    throw new Error(
      `mssql table:update: composite primary key (${pkCols.join(', ')}) not supported in Fase 16. ` +
      `Use raw query:execute or wait for Fase 17+ extension.`,
    );
  }
  const pkCol = pkCols[0]!;

  // Filter body — exclude PK column (don't UPDATE the key itself), exclude unknown.
  const validColumns: Array<{ name: string; value: unknown }> = [];
  for (const [colName, value] of Object.entries(body)) {
    if (colName === pkCol) continue;          // PK is the WHERE locator, not SET target
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    validColumns.push({ name: colName, value });
  }

  if (validColumns.length === 0) {
    throw new Error(
      `mssql table:update: no valid SET column bindings — bind at least one non-PK column`,
    );
  }

  const setClause = validColumns
    .map((c, i) => `${bracketEscape(c.name)} = @p${i}`)
    .join(', ');
  const sql =
    `UPDATE ${bracketEscape(schema)}.${bracketEscape(table)} ` +
    `SET ${setClause} ` +
    `WHERE ${bracketEscape(pkCol)} = @pkValue`;

  const parameters: Record<string, unknown> = { pkValue };
  validColumns.forEach((c, i) => { parameters[`p${i}`] = c.value; });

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
 * `query:execute` — raw parametrized SELECT/DML with @-placeholder
 * binds. Outbound bindings define the @param values from OT properties.
 *
 * SQL injection guard runs before assembleRequest returns. Identifiers
 * inside the user-supplied SQL are NOT escaped (the user owns the SQL
 * structure) — defense via blocklist + parametrized inputs only.
 *
 * OFFSET pagination: cursor `{k: 'offset', v: N, s: 'mssql'}` is injected
 * as the @__offset param. The user's SQL must include
 * `OFFSET @__offset ROWS FETCH NEXT @__limit ROWS ONLY` (or analogous)
 * for cursor to take effect.
 */
function assembleExecuteQuery(
  resolvedOutbound:  Record<string, unknown>,
  data:              MssqlSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { body, system } = partitionBody(resolvedOutbound);

  const queryRaw = system.query;
  if (typeof queryRaw !== 'string' || queryRaw.trim().length === 0) {
    throw new Error(
      `mssql query:execute: 'query' system field is required (bind via static value)`,
    );
  }
  validateExecuteQuery(queryRaw);

  // Parameters: outbound bindings (the @-placeholder values) +
  // pagination params (__offset, __limit when applicable).
  const parameters: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    parameters[k] = v;
  }

  let offset = 0;
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.k === 'offset') {
      offset = cursor.v;
    }
  }
  const limit = typeof system.limit === 'number' && system.limit > 0 ? system.limit : 100;

  parameters.__offset = offset;
  parameters.__limit = limit;

  return {
    resource: 'query',
    database: data.database,
    sql: queryRaw,
    parameters,
    limit,
    offset,
    singlePage: true,   // pipeline-driven loop; no auto-paginate in executor
    useExactFieldNames: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * `table:insert` response from OUTPUT clause:
 *   `{recordset: [{<identityCol>: <newId>}], rowsAffected: [1]}`
 *
 * Captures externalId Path A from the first recordset row's first
 * value. If no recordset (no OUTPUT clause), insertOnly fallback.
 */
function parseInsertResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { recordset?: unknown; rowsAffected?: unknown };

  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  // OUTPUT clause result
  const recordset = Array.isArray(r.recordset) ? r.recordset : [];
  const firstRow = recordset[0];
  if (firstRow && typeof firstRow === 'object') {
    const rowObj = firstRow as Record<string, unknown>;
    // Surface all OUTPUT columns as fields (typically 1: the identity col)
    for (const [k, v] of Object.entries(rowObj)) {
      fields[k] = v;
    }
    // Capture first column value as externalId (Path A)
    const firstKey = Object.keys(rowObj)[0];
    if (firstKey !== undefined && rowObj[firstKey] !== undefined && rowObj[firstKey] !== null) {
      identity = { externalId: String(rowObj[firstKey]) };
    }
  }

  // Surface rowsAffected
  if (Array.isArray(r.rowsAffected) && typeof r.rowsAffected[0] === 'number') {
    fields._rowsAffected = r.rowsAffected[0];
  }

  return { fields, identity, raw: rec };
}

/**
 * `table:update` response: `{recordset: [], rowsAffected: [N]}`.
 * Surface rowsAffected as a single-field record for audit.
 */
function extractRowsAffected(rec: unknown): Record<string, unknown> {
  if (typeof rec !== 'object' || rec === null) return {};
  const r = rec as { rowsAffected?: unknown };
  const fields: Record<string, unknown> = {};
  if (Array.isArray(r.rowsAffected) && typeof r.rowsAffected[0] === 'number') {
    fields._rowsAffected = r.rowsAffected[0];
  }
  return fields;
}

/**
 * Parser para una row del recordset (query:execute batch).
 *
 * mssql driver returns rows as `{col1: v1, col2: v2}` objects. Aplanamos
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
export function mssqlIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return mssqlHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(mssqlHandshakeAdapter);
