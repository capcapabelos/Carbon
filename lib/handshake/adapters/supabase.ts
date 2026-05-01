// lib/handshake/adapters/supabase.ts
// ═══════════════════════════════════════════════════════════════════
// SupabaseHandshakeAdapter — Fase 22.2
// ═══════════════════════════════════════════════════════════════════
//
// Décimo sexto servicio del paradigma handshake — primero PostgREST/REST
// con backing PostgreSQL (vs los 4 SQL connection-based: Mssql/MySQL/
// Oracle/Postgres). 5 ops handshake-driven sobre 1 resource (row × 5):
//
//   · row:create  — reciprocal, identity Path A vía `Prefer:
//                   return=representation` parsing del response array.
//   · row:update  — outbound, externalId locates row vía PK filter
//                   (`?<pk>=eq.<value>`) en query string.
//   · row:upsert  — outbound, `Prefer: resolution=merge-duplicates` +
//                   `on_conflict=<col>` opcional (paridad orquestador).
//   · row:get     — inbound single, externalId locates vía PK filter +
//                   `&limit=1`. Fields dinámicos del schema enriquecen OT.
//   · row:getAll  — inbound batch, `Range: offset-(offset+limit-1)` header
//                   pagination via cursor. `Prefer: count=exact` para
//                   total via Content-Range header.
//
// `:delete` queda governed (paridad con executor Fase 22.0 — DELETE WHERE
// solo predicate, no data bridge bidireccional).
//
// Decisiones críticas Fase 22.0
// ──────────────────────────────
//   1. HTTP REST transport (vs `pg` driver). Schema layer Fase 22.1 ya
//      provee `getOpenAPISpec`/`listTables`/`getTableSchema` vía OpenAPI 2.0
//      single round-trip — NO 3 round-trips de INFORMATION_SCHEMA queries.
//   2. PostgREST DSL filters: `?col=eq.value&col2=neq.x` con value
//      encodeURIComponent. Helper `encodePostgrestFilter` shared backend
//      adapter ↔ executor (DRY pattern). NO multi-statement risk
//      (atomic per-table endpoints), NO injection guard module necesario
//      vs Postgres adapter Fase 19.5.
//   3. Cursor `{k: 'offset', v: number, s: 'supabase'}` JSON-encoded —
//      service discriminator desde día 1 (lección 15.6 M.4). Único de
//      Supabase: usa HTTP `Range` header (not LIMIT/OFFSET SQL clauses).
//   4. Identity Path A vía `Prefer: return=representation` — POST/PATCH
//      devuelven array de full rows. Adapter parser extrae `response[0]
//      [<identityColumn>]` post-write. Más simple que Postgres `RETURNING`
//      clause (no SQL synthesis, just header negotiation).
//   5. Spoof detection (lección 21.1 livemode pattern) — schema layer
//      ya valida `spec.host === creds.host`. Adapter delega + valida
//      host coherence post-discovery.
//   6. `useExactFieldNames: true` en TODOS los assemblers desde día 1
//      (lección 15.6 B.1).
//   7. 2-level chain (schema → table) — vs Postgres 3-level (DB→schema→
//      table). El project URL ya define la database; default schema 'public'.
//   8. Sparse merge nativo (sin SyncToken pre-fetch — vs QB Fase 20.4).
//      PostgREST update sin condition de versioning, ETag soportado
//      pero opt-in.
//
// Pagination cursor
// ──────────────────
// Composite `{k, v, s: 'supabase'}` JSON-encoded. Sólo aplica a
// `row:getAll` para Fase 22. Translates to `Range: <offset>-<offset+limit-1>`
// header at executor time.
//
// Identity capture (row:create)
// ──────────────────────────────
//   · Path A primary: `Prefer: return=representation` header. POST devuelve
//     array de 1 con full row including auto-generated id. Adapter parser
//     reads `response[0][<identityColumn>]`.
//   · Composite PK: defer Fase 23+ (paridad Postgres — single-PK only en MVP).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  isValidSupabaseIdentifier,
  type SupabaseColumnInfo,
  type SupabaseTableInfo,
} from '@/lib/services/supabase/schema';
import type {
  CanonicalDataType,
  Identity,
  ServiceSchemaSnapshot,
  SupabaseColumnDescriptor,
  SupabaseSchemaData,
  SupabaseTableDescriptor,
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

const SB = 'supabase:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog (32 entries: 6 system + 26 data)
// ──────────────────────────────────────────────────────────────────

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (6 system) ────────────────────────────────
  { nativeType: `${SB}schema`,     canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SB}table`,      canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SB}cursor`,     canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SB}limit`,      canonical: 'Integer', writable: true, systemField: true },
  { nativeType: `${SB}onConflict`, canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SB}filter`,     canonical: 'String',  writable: true, systemField: true },

  // ── Numeric (8) ────────────────────────────────────────────
  { nativeType: `${SB}smallint`,         canonical: 'Short',   writable: true, systemField: false },
  { nativeType: `${SB}integer`,          canonical: 'Integer', writable: true, systemField: false },
  { nativeType: `${SB}bigint`,           canonical: 'Long',    writable: true, systemField: false },
  { nativeType: `${SB}decimal`,          canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${SB}numeric`,          canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${SB}real`,             canonical: 'Float',   writable: true, systemField: false },
  { nativeType: `${SB}double_precision`, canonical: 'Double',  writable: true, systemField: false },
  { nativeType: `${SB}money`,            canonical: 'Decimal', writable: true, systemField: false },

  // ── Char/Text (3) ───────────────────────────────────────────
  { nativeType: `${SB}char`,    canonical: 'String', writable: true, systemField: false },
  { nativeType: `${SB}varchar`, canonical: 'String', writable: true, systemField: false },
  { nativeType: `${SB}text`,    canonical: 'Text',   writable: true, systemField: false },

  // ── Binary (1) ──────────────────────────────────────────────
  { nativeType: `${SB}bytea`, canonical: 'Binary', writable: true, systemField: false },

  // ── Datetime (6) ────────────────────────────────────────────
  { nativeType: `${SB}date`,        canonical: 'Date',      writable: true, systemField: false },
  { nativeType: `${SB}time`,        canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${SB}timetz`,      canonical: 'Time',      writable: true, systemField: false },
  { nativeType: `${SB}timestamp`,   canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${SB}timestamptz`, canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${SB}interval`,    canonical: 'String',    writable: true, systemField: false },

  // ── Boolean (1) ─────────────────────────────────────────────
  { nativeType: `${SB}boolean`, canonical: 'Boolean', writable: true, systemField: false },

  // ── Network (3) ─────────────────────────────────────────────
  { nativeType: `${SB}inet`,    canonical: 'String', writable: true, systemField: false },
  { nativeType: `${SB}cidr`,    canonical: 'String', writable: true, systemField: false },
  { nativeType: `${SB}macaddr`, canonical: 'String', writable: true, systemField: false },

  // ── UUID (1) ────────────────────────────────────────────────
  { nativeType: `${SB}uuid`, canonical: 'UUID', writable: true, systemField: false },

  // ── JSON (2) ────────────────────────────────────────────────
  { nativeType: `${SB}json`,  canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${SB}jsonb`, canonical: 'Object', writable: true, systemField: false },

  // ── Array umbrella (1) ──────────────────────────────────────
  { nativeType: `${SB}array`, canonical: 'Array', writable: true, systemField: false },

  // ── ENUM (1) ────────────────────────────────────────────────
  { nativeType: `${SB}enum`, canonical: 'Enum', writable: true, systemField: false },

  // ── Vector pgvector extension (1) ───────────────────────────
  { nativeType: `${SB}vector`, canonical: 'Vector', writable: true, systemField: false },

  // ── Catch-all (1) ───────────────────────────────────────────
  { nativeType: `${SB}unknown`, canonical: null, writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Supabase native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${SB}varchar`,
  Text:      `${SB}text`,
  Email:     `${SB}varchar`,
  URL:       `${SB}text`,
  Phone:     `${SB}varchar`,
  UUID:      `${SB}uuid`,
  Boolean:   `${SB}boolean`,
  Short:     `${SB}smallint`,
  Integer:   `${SB}integer`,
  Long:      `${SB}bigint`,
  Float:     `${SB}real`,
  Double:    `${SB}double_precision`,
  Decimal:   `${SB}numeric`,
  Date:      `${SB}date`,
  Time:      `${SB}time`,
  Timestamp: `${SB}timestamptz`,
  Binary:    `${SB}bytea`,
  Object:    `${SB}jsonb`,
  Array:     `${SB}array`,
  Enum:      `${SB}enum`,
  Vector:    `${SB}vector`,
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (5 ops × 1 resource: row)
// ──────────────────────────────────────────────────────────────────

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  'row:create': {
    resource: 'row', operation: 'create', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'row:update': {
    resource: 'row', operation: 'update', contract: 'outbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: true, hasInbound: false, batchInbound: false,
  },
  'row:upsert': {
    resource: 'row', operation: 'upsert', contract: 'outbound',
    needsIdentity: false, identityKind: 'fieldMatch',
    hasOutbound: true, hasInbound: false, batchInbound: false,
  },
  'row:get': {
    resource: 'row', operation: 'get', contract: 'inbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: false, hasInbound: true, batchInbound: false,
  },
  'row:getAll': {
    resource: 'row', operation: 'getAll', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
  },
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape (2-level chain: schema → table)
// ──────────────────────────────────────────────────────────────────

interface SupabaseDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — siempre 'row' en Fase 22. */
  resource: string;
  /** Schema (namespace) — required. Default 'public'. */
  schema?:  string;
  /** Table name — required. */
  table:    string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${SB}char`,    `${SB}varchar`,  `${SB}text`,
  `${SB}schema`,  `${SB}table`,    `${SB}cursor`,
  `${SB}onConflict`, `${SB}filter`,
]);

function validateOutboundBindingForSupabase(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('supabase', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // ARRAY native expects arrays — PostgREST serializes to PG array literal.
  // JSONB/JSON expect objects/arrays — PostgREST handles natively.
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'supabase', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// PostgREST filter encoding — shared with executor (DRY)
// ──────────────────────────────────────────────────────────────────

/**
 * Encode (column, value) tuple as `<col>=eq.<encoded value>` para
 * PostgREST DSL. Comma-aware para `in.(a,b,c)` lists. NO inyecta SQL
 * porque PostgREST parses DSL, no SQL textual.
 *
 * `encodeURIComponent` se aplica al value para escape `&`, `=`, `,`,
 * espacios, etc. Identifier (col name) se valida via
 * `isValidSupabaseIdentifier` antes de invocar.
 */
export function encodePostgrestFilter(
  col:      string,
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in',
  value:    unknown,
): string {
  if (!isValidSupabaseIdentifier(col)) {
    throw new Error(`supabase encodePostgrestFilter: invalid column name '${col}'`);
  }
  const valueStr = value == null ? '' : String(value);
  return `${col}=${operator}.${encodeURIComponent(valueStr)}`;
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {k, v, s} for OFFSET pagination
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  k: 'offset';
  v: number;
  s: 'supabase';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'supabase' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'supabase') return null;
    if (parsed.k !== 'offset') return null;
    if (typeof parsed.v !== 'number' || !Number.isFinite(parsed.v) || parsed.v < 0) return null;
    return { k: 'offset', v: parsed.v, s: 'supabase' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections
// ──────────────────────────────────────────────────────────────────

function columnInfoToDescriptor(c: SupabaseColumnInfo): SupabaseColumnDescriptor {
  const out: SupabaseColumnDescriptor = {
    name:            c.name,
    ordinalPosition: c.ordinalPosition,
    dataType:        c.dataType,
    nativeType:      c.nativeType,
    rawFormat:       c.rawFormat,
    rawType:         c.rawType,
    nullable:        c.nullable,
    isIdentity:      c.isIdentity,
    isPrimaryKey:    c.isPrimaryKey,
    isForeignKey:    c.isForeignKey,
  };
  if (typeof c.characterMaxLength === 'number') out.characterMaxLength = c.characterMaxLength;
  if (c.foreignKeyRef) out.foreignKeyRef = { ...c.foreignKeyRef };
  if (c.enumValues && c.enumValues.length > 0) out.enumValues = [...c.enumValues];
  if (c.arrayElementType) out.arrayElementType = c.arrayElementType;
  return out;
}

function tableInfoToDescriptor(t: SupabaseTableInfo): SupabaseTableDescriptor {
  const out: SupabaseTableDescriptor = {
    name:      t.name,
    schema:    t.schema,
    tableType: t.tableType,
  };
  if (t.description) out.description = t.description;
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const supabaseHandshakeAdapter: HandshakeServiceAdapter<SupabaseSchemaData> = {
  service:     'supabase',
  displayName: 'Supabase',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<SupabaseSchemaData>> {
    const p = params as SupabaseDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('supabase', 'missing resource');
    }
    if (p.resource !== 'row') {
      throw new SchemaDiscoveryError('supabase', `unsupported resource '${p.resource}'`);
    }
    if (!p.table) {
      throw new SchemaDiscoveryError('supabase', 'missing table');
    }
    const schemaName = (p.schema && p.schema.trim()) || 'public';
    if (!isValidSupabaseIdentifier(schemaName)) {
      throw new SchemaDiscoveryError('supabase', `invalid schema name '${schemaName}'`);
    }
    if (!isValidSupabaseIdentifier(p.table)) {
      throw new SchemaDiscoveryError('supabase', `invalid table name '${p.table}'`);
    }

    let schema;
    try {
      schema = await getTableSchema(credentials, schemaName, p.table);
    } catch (err) {
      throw new SchemaDiscoveryError('supabase', (err as Error).message, err);
    }

    const serviceData: SupabaseSchemaData = {
      resource:   p.resource,
      schema:     schema.schema,
      table:      tableInfoToDescriptor(schema.table),
      columns:    schema.columns.map(columnInfoToDescriptor),
      primaryKey: [...schema.primaryKey],
    };
    if (schema.identityColumn) serviceData.identityColumn = schema.identityColumn;
    if (schema.host)            serviceData.host           = schema.host;
    if (schema.postgresVersion) serviceData.postgresVersion = schema.postgresVersion;

    return {
      service:      'supabase',
      version:      schema.postgresVersion ?? 'postgrest12+',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('supabase', resource, operation);
    }
    return { service: 'supabase', ...profile };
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
        validateOutboundBindingForSupabase(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as SupabaseSchemaData | undefined;
    if (!data) {
      throw new Error('supabase assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'row:create': return assembleCreate(resolvedOutbound, data);
      case 'row:update': return assembleUpdate(identity, resolvedOutbound, data);
      case 'row:upsert': return assembleUpsert(resolvedOutbound, data);
      case 'row:get':    return assembleGet(identity, data);
      case 'row:getAll': return assembleGetAll(resolvedOutbound, data, continuationToken);
      default:
        throw new UnsupportedOperationError('supabase', profile.resource, profile.operation);
    }
  },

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
      case 'row:create':
        return [parseCreateResponse(inner, rawResponse)];

      case 'row:update':
      case 'row:upsert':
        return [{ fields: extractRowFields(inner), identity: null, raw: inner }];

      case 'row:get': {
        // executor returns either a single object or null
        if (inner === null || inner === undefined) return [];
        return [parseRowItem(inner)];
      }

      case 'row:getAll': {
        const items = Array.isArray(inner) ? inner : [];
        return items.map(parseRowItem);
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

    // Executor surfaces nextOffset on meta when more rows remain
    const meta = (rawResponse as { meta?: any }).meta;
    const nextOffset = meta?.nextOffset;
    if (typeof nextOffset === 'number' && nextOffset >= 0) {
      return encodeCursor({ k: 'offset', v: nextOffset });
    }
    // Fallback: count returned rows + previous offset
    if (Array.isArray(inner) && typeof meta?.offset === 'number' && meta.offset >= 0) {
      const total = typeof meta.total === 'number' ? meta.total : null;
      const next = meta.offset + inner.length;
      if (inner.length > 0 && (total === null || next < total)) {
        return encodeCursor({ k: 'offset', v: next });
      }
    }
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'schema', 'table', 'cursor', 'limit', 'offset', 'returnAll',
  'onConflict', 'on_conflict', 'filter', 'filterString', 'filters',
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
  data: SupabaseSchemaData,
  op:   string,
): {
  table: string;
  schema: string;
  columnSet: Set<string>;
  columnsByName: Map<string, SupabaseColumnDescriptor>;
} {
  if (!data.table?.name) {
    throw new Error(
      `supabase ${op}: missing table in serviceSchemaSnapshot — re-discover with resource='row'`,
    );
  }
  if (!data.schema) {
    throw new Error(
      `supabase ${op}: missing schema in serviceSchemaSnapshot — re-discover with resource='row'`,
    );
  }
  const columns = data.columns ?? [];
  const columnsByName = new Map(columns.map((c) => [c.name, c]));
  const columnSet = new Set(columns.map((c) => c.name));
  return { table: data.table.name, schema: data.schema, columnSet, columnsByName };
}

/**
 * `row:create` — POST /rest/v1/<table> + Prefer: return=representation.
 *
 * Identity Path A: identity column excluded from body (PostgREST/PG
 * handles auto-generation). Adapter parser reads `response[0]
 * [<identityColumn>]` post-write.
 */
function assembleCreate(
  resolvedOutbound: Record<string, unknown>,
  data:             SupabaseSchemaData,
): Record<string, unknown> {
  const { table, schema, columnSet, columnsByName } = requireTableContext(data, 'row:create');
  const { body } = partitionBody(resolvedOutbound);

  const validData: Record<string, unknown> = {};
  for (const [colName, value] of Object.entries(body)) {
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    const col = columnsByName.get(colName)!;
    if (col.isIdentity) continue;  // exclude — captured via Prefer: return=representation
    validData[colName] = value;
  }

  if (Object.keys(validData).length === 0) {
    throw new Error(
      `supabase row:create: no valid column bindings (out of [${[...columnSet].slice(0, 5).join(', ')}` +
      `${columnSet.size > 5 ? ', …' : ''}])`,
    );
  }

  const identityColumn = data.identityColumn;
  const primaryKeySingle =
    data.primaryKey && data.primaryKey.length === 1 ? data.primaryKey[0]! : undefined;

  return {
    resource: 'row',
    operation: 'create',
    schema,
    tableId: table,
    table,
    useCustomSchema: schema !== 'public',
    dataToSend: 'autoMapInputData',
    ...validData,
    ...(identityColumn ? { identityColumn } : {}),
    ...(primaryKeySingle ? { primaryKey: primaryKeySingle } : {}),
    useExactFieldNames: true,
  };
}

/**
 * `row:update` — PATCH /rest/v1/<table>?<pk>=eq.<id>.
 *
 * Single-column PK only en Fase 22 (paridad Postgres Fase 19).
 * Composite PK → throw (Fase 23+ extension).
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             SupabaseSchemaData,
): Record<string, unknown> {
  const { table, schema, columnSet } = requireTableContext(data, 'row:update');
  const { body } = partitionBody(resolvedOutbound);

  if (identity.kind !== 'externalId') {
    throw new Error(`supabase row:update: requires externalId identity (got '${identity.kind}')`);
  }
  const pkValue = identity.value;
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    throw new Error(`supabase row:update: identity.value is empty`);
  }

  const pkCols = data.primaryKey ?? [];
  if (pkCols.length === 0) {
    throw new Error(
      `supabase row:update: snapshot has no primary key for '${schema}.${table}'. ` +
      `Tables without PK can't be safely updated row-by-row in handshake.`,
    );
  }
  if (pkCols.length > 1) {
    throw new Error(
      `supabase row:update: composite primary key (${pkCols.join(', ')}) not supported in Fase 22. ` +
      `Single-PK only en MVP.`,
    );
  }
  const pkCol = pkCols[0]!;

  const validData: Record<string, unknown> = {};
  for (const [colName, value] of Object.entries(body)) {
    if (colName === pkCol) continue;
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    validData[colName] = value;
  }

  if (Object.keys(validData).length === 0) {
    throw new Error(
      `supabase row:update: no valid SET column bindings — bind at least one non-PK column`,
    );
  }

  // Encoded for executor: filterString shape (executor parses ?<col>=eq.<val>)
  const filterString = encodePostgrestFilter(pkCol, 'eq', pkValue);

  return {
    resource: 'row',
    operation: 'update',
    schema,
    tableId: table,
    table,
    useCustomSchema: schema !== 'public',
    dataToSend: 'autoMapInputData',
    filterType: 'string',
    filterString,
    ...validData,
    primaryKey: pkCol,
    useExactFieldNames: true,
  };
}

/**
 * `row:upsert` — POST /rest/v1/<table> + Prefer: resolution=merge-duplicates,
 *                with optional ?on_conflict=<col>.
 *
 * `on_conflict` defaults to single-PK column when present and not overridden
 * via system field. Identity is NOT required (fieldMatch kind — entire row
 * acts as match key when on_conflict omitted).
 */
function assembleUpsert(
  resolvedOutbound: Record<string, unknown>,
  data:             SupabaseSchemaData,
): Record<string, unknown> {
  const { table, schema, columnSet } = requireTableContext(data, 'row:upsert');
  const { body, system } = partitionBody(resolvedOutbound);

  const validData: Record<string, unknown> = {};
  for (const [colName, value] of Object.entries(body)) {
    if (!columnSet.has(colName)) continue;
    if (value === undefined) continue;
    validData[colName] = value;
  }

  if (Object.keys(validData).length === 0) {
    throw new Error(
      `supabase row:upsert: no valid column bindings (out of [${[...columnSet].slice(0, 5).join(', ')}` +
      `${columnSet.size > 5 ? ', …' : ''}])`,
    );
  }

  // Resolve on_conflict: explicit system field > single-PK fallback
  let onConflict: string | undefined;
  const sysConflict = (system.onConflict ?? system.on_conflict) as unknown;
  if (typeof sysConflict === 'string' && sysConflict.trim()) {
    const trimmed = sysConflict.trim();
    // Accept comma-separated list of identifiers
    const parts = trimmed.split(',').map((p) => p.trim()).filter(Boolean);
    for (const p of parts) {
      if (!isValidSupabaseIdentifier(p)) {
        throw new Error(`supabase row:upsert: invalid on_conflict identifier '${p}'`);
      }
    }
    onConflict = parts.join(',');
  } else if (data.primaryKey && data.primaryKey.length === 1) {
    onConflict = data.primaryKey[0];
  }

  return {
    resource: 'row',
    operation: 'upsert',
    schema,
    tableId: table,
    table,
    useCustomSchema: schema !== 'public',
    dataToSend: 'autoMapInputData',
    ...validData,
    ...(onConflict ? { onConflict } : {}),
    useExactFieldNames: true,
  };
}

/**
 * `row:get` — GET /rest/v1/<table>?<pk>=eq.<id>&limit=1.
 *
 * Single-row inbound. Identity required as externalId. Single-PK only.
 */
function assembleGet(
  identity: AssembleRequestInput['identity'],
  data:     SupabaseSchemaData,
): Record<string, unknown> {
  const { table, schema } = requireTableContext(data, 'row:get');

  if (identity.kind !== 'externalId') {
    throw new Error(`supabase row:get: requires externalId identity (got '${identity.kind}')`);
  }
  const pkValue = identity.value;
  if (pkValue === undefined || pkValue === null || pkValue === '') {
    throw new Error(`supabase row:get: identity.value is empty`);
  }

  const pkCols = data.primaryKey ?? [];
  if (pkCols.length === 0) {
    throw new Error(
      `supabase row:get: snapshot has no primary key for '${schema}.${table}'.`,
    );
  }
  if (pkCols.length > 1) {
    throw new Error(
      `supabase row:get: composite primary key (${pkCols.join(', ')}) not supported in Fase 22.`,
    );
  }
  const pkCol = pkCols[0]!;
  const filterString = encodePostgrestFilter(pkCol, 'eq', pkValue);

  return {
    resource: 'row',
    operation: 'get',
    schema,
    tableId: table,
    table,
    useCustomSchema: schema !== 'public',
    filterType: 'string',
    filterString,
    primaryKey: pkCol,
    useExactFieldNames: true,
  };
}

/**
 * `row:getAll` — GET /rest/v1/<table>?select=*[&filter] + Range header.
 *
 * Schema-driven projection (`select=*`) con cursor pagination via Range
 * header (executor materializa: `Range: <offset>-<offset+limit-1>`).
 * `Prefer: count=exact` para total via Content-Range header.
 */
function assembleGetAll(
  resolvedOutbound:  Record<string, unknown>,
  data:              SupabaseSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { table, schema } = requireTableContext(data, 'row:getAll');
  const { system } = partitionBody(resolvedOutbound);

  let offset = 0;
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.k === 'offset') {
      offset = cursor.v;
    }
  }
  const limit = typeof system.limit === 'number' && system.limit > 0 ? system.limit : 100;

  const out: Record<string, unknown> = {
    resource: 'row',
    operation: 'getAll',
    schema,
    tableId: table,
    table,
    useCustomSchema: schema !== 'public',
    limit,
    offset,
    useExactFieldNames: true,
  };

  // Optional pre-built filterString passthrough (system field)
  if (typeof system.filterString === 'string' && system.filterString) {
    out.filterType = 'string';
    out.filterString = system.filterString;
  }

  return out;
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * `row:create` response from PostgREST (post-Prefer: return=representation):
 *   `[{<id>: <value>, <col1>: ..., ...}]`
 *
 * Captures externalId Path A from `response[0][<identityColumn>]`. The
 * executor surfaces `identityColumn` and `primaryKey` on the envelope
 * to inform parser without re-reading the snapshot.
 *
 * Si no hay rows (table sin identity), no identity capture (insertOnly
 * fallback). Single-PK fallback acepted cuando no identity but PK exists.
 */
function parseCreateResponse(inner: unknown, envelope: unknown): ParsedResponseItem {
  // PostgREST returns either the single object (ExecuteResponse data unwrap)
  // OR an array of 1 — handle both shapes.
  const row = Array.isArray(inner) ? inner[0] : inner;
  if (typeof row !== 'object' || row === null) {
    return { fields: {}, identity: null, raw: inner };
  }

  const r = row as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  // Resolve identity column hint from envelope (executor surfaces it)
  let idCol: string | undefined;
  if (typeof envelope === 'object' && envelope !== null) {
    const env = envelope as Record<string, unknown>;
    if (typeof env.identityColumn === 'string') idCol = env.identityColumn;
    else if (typeof env.primaryKey === 'string') idCol = env.primaryKey;
  }
  // Fallback: try common 'id' column
  if (!idCol && 'id' in r) idCol = 'id';

  if (idCol) {
    const raw = r[idCol];
    if (raw !== null && raw !== undefined && raw !== '') {
      const externalId = typeof raw === 'string' || typeof raw === 'number'
        ? String(raw)
        : null;
      if (externalId !== null) {
        fields._externalId = externalId;
        identity = { externalId };
      }
    }
  }

  for (const [k, v] of Object.entries(r)) {
    fields[k] = v;
  }

  return { fields, identity, raw: row };
}

/**
 * `row:update`/`row:upsert` response: PostgREST devuelve el array de filas
 * actualizadas con Prefer: return=representation. Aplanamos la primera
 * (o vacío). No identity capture (outbound).
 */
function extractRowFields(inner: unknown): Record<string, unknown> {
  const row = Array.isArray(inner) ? inner[0] : inner;
  if (typeof row !== 'object' || row === null) return {};
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    fields[k] = v;
  }
  return fields;
}

/**
 * Parser para una row del response (row:get / row:getAll batch).
 *
 * PostgREST devuelve rows como objetos planos. Aplanamos como fields. No
 * identity capture (insertOnly batch / inbound single).
 */
function parseRowItem(rec: unknown): ParsedResponseItem {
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
export function supabaseIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return supabaseHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(supabaseHandshakeAdapter);
