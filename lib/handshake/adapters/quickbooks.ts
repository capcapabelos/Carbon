// lib/handshake/adapters/quickbooks.ts
// ═══════════════════════════════════════════════════════════════════
// QuickBooksHandshakeAdapter — Fase 20.2
// ═══════════════════════════════════════════════════════════════════
//
// Décimo cuarto servicio del paradigma handshake — primer SaaS REST API
// post-SQL elevation block (Mssql 16, MySQL 17, Oracle 18, Postgres 19).
// 3 ops handshake-driven sobre un resource = entity pattern (9 entities
// × 3 ops máximo, restringido por supports{Create,Update,Delete} flags
// del catálogo schema layer):
//
//   · entity:create — reciprocal, identity Path A via response.<Entity>.Id
//                     directo del POST body (no RETURNING clause; QBO
//                     responde con la entity completa). Idempotency-Key
//                     UUID v4 header en todos los POST/PUT.
//   · entity:update — outbound, sparse merge: requiere SyncToken via
//                     identity.value (caller pre-fetcha) + sparse=true
//                     flag en body. Single-PK identity siempre 'Id'.
//   · entity:list   — inbound batch insertOnly, QBQL `SELECT * FROM Entity
//                     STARTPOSITION n MAXRESULTS m`. Cursor composite
//                     {p, l, s: 'qbo'} para startPosition/limit.
//
// `:delete`, `:get` (singleton), `:send`, `:void`, `:getReport` quedan
// governed (out of scope handshake — paridad reclasificación Fase 20.0).
//
// Decisiones críticas Fase 20.0
// ──────────────────────────────
//   1. REST API (no driver) — `retryFetch` usado vía `quickbooksFetch`
//      del schema layer. Tests mockean `globalThis.fetch`.
//   2. Catálogo estático (no INFORMATION_SCHEMA) — entity schemas son
//      fijos por API version, mantenidos en lib/services/quickbooks/
//      schema.ts. discoverSchema proyecta el catálogo a snapshot.
//   3. QBQL string-based (NO parametrized binding nativo) — el adapter
//      construye queries deterministic con WHERE clauses controladas;
//      raw user QBQL queda fuera de scope Fase 20.2.
//   4. Cursor `{p: number, l: number, s: 'qbo'}` JSON-encoded —
//      service discriminator desde día 1 (lección 15.6 M.4).
//   5. Identity Path A: response.<Entity>.Id (single roundtrip POST).
//      Single PK siempre 'Id' en QBO (composite no aplica).
//   6. SQL injection guard via shared module
//      `lib/handshake/shared/qbqlInjectionGuard.ts` — single source
//      backend↔UI (lección 16.6 M.1 desde día 1).
//   7. `useExactFieldNames: true` en TODOS los assemblers desde día 1
//      (lección 15.6 B.1) — evita normalización accidental case.
//   8. Idempotency-Key header UUID v4 en POST/PUT — único entre
//      production services hasta hoy. QBO native support.
//
// 2-level locator chain (vs SQL 3-level db→schema→table)
// ──────────────────────────────────────────────────────
// QBO scoping: realmId (en credentials) → entity (en discovery params).
// El UI adapter expone solo entity selector — realm es implicit por
// OAuth grant.
//
// Sparse update semantics
// ──────────────────────
// QBO update PATCH-like vía `?sparse=true` query param + Id + SyncToken
// en body. El executor pre-fetcha SyncToken antes de POST (Fase 20.4)
// porque el stale token rejecta al server (HTTP 400).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getEntitySchema,
  isValidQuickBooksEntity,
  isValidQuickBooksField,
  isValidRealmId,
  type QuickBooksEntityName,
  type QuickBooksFieldInfo,
} from '@/lib/services/quickbooks/schema';
import type {
  CanonicalDataType,
  Identity,
  QuickBooksEntityDescriptor,
  QuickBooksFieldDescriptor,
  QuickBooksSchemaData,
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
import {
  escapeQbqlString,
  validateQbqlSelectShape,
} from '@/lib/handshake/shared/qbqlInjectionGuard';

// Re-export para tests + UI parity
export { validateQbqlSelectShape, escapeQbqlString };

const QB = 'quickbooks:';
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE     = 1000;  // QBO MAXRESULTS limit

// ──────────────────────────────────────────────────────────────────
// Native type catalog (25 entries: 5 system + 20 data)
// ──────────────────────────────────────────────────────────────────

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── System (5) — server-managed, read-only outbound ──────────
  { nativeType: `${QB}IDType`,      canonical: 'String', writable: false, systemField: true  },
  { nativeType: `${QB}SyncToken`,   canonical: 'String', writable: false, systemField: true  },
  { nativeType: `${QB}MetaData`,    canonical: 'Object', writable: false, systemField: true  },
  { nativeType: `${QB}CustomField`, canonical: 'Array',  writable: true,  systemField: false },
  { nativeType: `${QB}Domain`,      canonical: 'String', writable: false, systemField: true  },

  // ── Primitive (8) ────────────────────────────────────────────
  { nativeType: `${QB}String`,          canonical: 'String',  writable: true, systemField: false },
  { nativeType: `${QB}MaxLengthString`, canonical: 'String',  writable: true, systemField: false },
  { nativeType: `${QB}Numeric`,         canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${QB}PositiveNumeric`, canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${QB}Boolean`,         canonical: 'Boolean', writable: true, systemField: false },
  { nativeType: `${QB}Date`,            canonical: 'Date',      writable: true, systemField: false },
  { nativeType: `${QB}DateTime`,        canonical: 'Timestamp', writable: true, systemField: false },
  { nativeType: `${QB}URI`,             canonical: 'URL',     writable: true, systemField: false },

  // ── Reference / lookup (1) ──────────────────────────────────
  { nativeType: `${QB}ReferenceType`, canonical: 'String', writable: true, systemField: false },

  // ── Composite contact (3) — JSON sub-objects ────────────────
  { nativeType: `${QB}EmailAddress`,    canonical: 'Email',  writable: true, systemField: false },
  { nativeType: `${QB}PhoneNumber`,     canonical: 'Phone',  writable: true, systemField: false },
  { nativeType: `${QB}PhysicalAddress`, canonical: 'Object', writable: true, systemField: false },

  // ── Memo wrapper (1) ────────────────────────────────────────
  { nativeType: `${QB}MemoRef`, canonical: 'String', writable: true, systemField: false },

  // ── Line detail (5) — array shapes ──────────────────────────
  { nativeType: `${QB}Line`,                          canonical: 'Array', writable: true, systemField: false },
  { nativeType: `${QB}AccountBasedExpenseLineDetail`, canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${QB}ItemBasedExpenseLineDetail`,    canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${QB}SalesItemLineDetail`,           canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${QB}LinkedTxn`,                     canonical: 'Array', writable: true, systemField: false },

  // ── Tax (1) ─────────────────────────────────────────────────
  { nativeType: `${QB}TxnTaxDetail`, canonical: 'Object', writable: true, systemField: false },

  // ── Enum (1) ────────────────────────────────────────────────
  { nativeType: `${QB}Enum`, canonical: 'Enum', writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred QuickBooks native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${QB}String`,
  Text:      `${QB}MaxLengthString`,
  Email:     `${QB}EmailAddress`,
  URL:       `${QB}URI`,
  Phone:     `${QB}PhoneNumber`,
  UUID:      `${QB}String`,           // QBO no tiene UUID native — String fallback
  Boolean:   `${QB}Boolean`,
  Short:     `${QB}Numeric`,
  Integer:   `${QB}Numeric`,
  Long:      `${QB}Numeric`,
  Float:     `${QB}Numeric`,
  Double:    `${QB}Numeric`,
  Decimal:   `${QB}Numeric`,
  Date:      `${QB}Date`,
  Timestamp: `${QB}DateTime`,
  Object:    `${QB}PhysicalAddress`,  // closest object shape — caller usually picks specific
  Array:     `${QB}Line`,
  Enum:      `${QB}Enum`,
  // Sin equivalente nativo: Time, Geometry, GeoPoint, Geohash, Binary,
  // Attachment, Media, Vector, TimeSeries.
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (3 ops × 9 entities, gated por supports* flags)
// ──────────────────────────────────────────────────────────────────

function makeProfileFor(entity: string, op: 'create' | 'update' | 'list'): Omit<ActionProfile, 'service'> {
  if (op === 'create') {
    return {
      resource: entity, operation: 'create', contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    };
  }
  if (op === 'update') {
    return {
      resource: entity, operation: 'update', contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    };
  }
  // list
  return {
    resource: entity, operation: 'list', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Discovery params shape (2-level: realmId via creds, entity via params)
// ──────────────────────────────────────────────────────────────────

interface QuickBooksDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — entity name (Bill, Customer, etc.). */
  resource: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${QB}String`, `${QB}MaxLengthString`, `${QB}MemoRef`, `${QB}URI`,
  `${QB}Date`, `${QB}DateTime`, `${QB}IDType`, `${QB}SyncToken`, `${QB}Domain`,
]);

function validateOutboundBindingForQuickBooks(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('quickbooks', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // Object/Array shapes are expected for composite QBO types
  // (PhysicalAddress, Line, EmailAddress, PhoneNumber, etc.) — los
  // text-class nativeTypes son los que requieren primitive scalar.
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'quickbooks', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {p, l, s} for STARTPOSITION pagination
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** Next startPosition (1-indexed in QBO). */
  p: number;
  /** Page limit (preserved across calls for consistency). */
  l: number;
  /** Service discriminator. */
  s: 'qbo';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'qbo' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'qbo') return null;
    if (typeof parsed.p !== 'number' || !Number.isFinite(parsed.p) || parsed.p < 1) return null;
    if (typeof parsed.l !== 'number' || !Number.isFinite(parsed.l) || parsed.l < 1 || parsed.l > MAX_PAGE_SIZE) return null;
    return { p: parsed.p, l: parsed.l, s: 'qbo' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections (catalog → snapshot)
// ──────────────────────────────────────────────────────────────────

function fieldInfoToDescriptor(f: QuickBooksFieldInfo): QuickBooksFieldDescriptor {
  const out: QuickBooksFieldDescriptor = {
    name:       f.name,
    label:      f.label,
    nativeType: f.nativeType,
    type:       f.type,
  };
  if (f.required)        out.required        = true;
  if (f.systemManaged)   out.systemManaged   = true;
  if (f.computed)        out.computed        = true;
  if (typeof f.maxLength === 'number') out.maxLength = f.maxLength;
  if (f.enumValues && f.enumValues.length > 0) out.enumValues = [...f.enumValues];
  if (f.referenceTarget) {
    out.referenceTarget = Array.isArray(f.referenceTarget)
      ? [...f.referenceTarget]
      : f.referenceTarget;
  }
  if (f.array)           out.array           = true;
  if (f.description)     out.description     = f.description;
  return out;
}

function entityInfoToDescriptor(name: QuickBooksEntityName): QuickBooksEntityDescriptor {
  const s = getEntitySchema(name);
  return { ...s.entity };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const quickbooksHandshakeAdapter: HandshakeServiceAdapter<QuickBooksSchemaData> = {
  service:     'quickbooks',
  displayName: 'QuickBooks Online',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<QuickBooksSchemaData>> {
    const p = params as QuickBooksDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('quickbooks', 'missing resource (entity name)');
    }
    if (!isValidQuickBooksEntity(p.resource)) {
      throw new SchemaDiscoveryError(
        'quickbooks',
        `unknown entity '${p.resource}'. Supported: Bill, Customer, Employee, ` +
        `Estimate, Invoice, Item, Payment, Purchase, Vendor.`,
      );
    }

    const realmId = String(credentials.realmId || credentials.companyId || '');
    if (!isValidRealmId(realmId)) {
      throw new SchemaDiscoveryError(
        'quickbooks',
        `invalid or missing realmId '${realmId}' — credentials must include a numeric realmId`,
      );
    }
    const environment: 'production' | 'sandbox' =
      credentials.environment === 'sandbox' ? 'sandbox' : 'production';

    let entitySchema;
    try {
      entitySchema = getEntitySchema(p.resource);
    } catch (err) {
      throw new SchemaDiscoveryError('quickbooks', (err as Error).message, err);
    }

    const serviceData: QuickBooksSchemaData = {
      resource:       p.resource,
      realmId,
      environment,
      entity:         entityInfoToDescriptor(p.resource as QuickBooksEntityName),
      fields:         entitySchema.fields.map(fieldInfoToDescriptor),
      identityField:  entitySchema.identityField,
      syncTokenField: entitySchema.syncTokenField,
      requiredFields: [...entitySchema.requiredFields],
    };

    return {
      service:      'quickbooks',
      version:      'qbo-accounting-v3',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    if (!isValidQuickBooksEntity(resource)) {
      throw new UnsupportedOperationError('quickbooks', resource, operation);
    }
    const entity = getEntitySchema(resource).entity;

    if (operation === 'create') {
      if (!entity.supportsCreate) {
        throw new UnsupportedOperationError('quickbooks', resource, operation);
      }
      return { service: 'quickbooks', ...makeProfileFor(resource, 'create') };
    }
    if (operation === 'update') {
      if (!entity.supportsUpdate) {
        throw new UnsupportedOperationError('quickbooks', resource, operation);
      }
      return { service: 'quickbooks', ...makeProfileFor(resource, 'update') };
    }
    if (operation === 'list') {
      // All entities support list (read).
      return { service: 'quickbooks', ...makeProfileFor(resource, 'list') };
    }
    throw new UnsupportedOperationError('quickbooks', resource, operation);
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
        validateOutboundBindingForQuickBooks(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as QuickBooksSchemaData | undefined;
    if (!data) {
      throw new Error('quickbooks assembleRequest: missing serviceSchemaSnapshot');
    }

    switch (profile.operation) {
      case 'create': return assembleCreate(resolvedOutbound, data);
      case 'update': return assembleUpdate(identity, resolvedOutbound, data);
      case 'list':   return assembleList(resolvedOutbound, data, continuationToken);
      default:
        throw new UnsupportedOperationError('quickbooks', profile.resource, profile.operation);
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

    switch (profile.operation) {
      case 'create':
      case 'update':
        return [parseEntityMutationResponse(inner, profile.resource)];
      case 'list':
        return parseListResponse(inner, profile.resource);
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
    if (!inner || typeof inner !== 'object') return null;

    // QueryResponse contains startPosition + maxResults. If maxResults
    // < requested limit OR results count < maxResults, no more pages.
    const qr = inner.QueryResponse;
    if (!qr || typeof qr !== 'object') return null;

    const startPosition = typeof qr.startPosition === 'number' ? qr.startPosition : 1;
    const maxResults    = typeof qr.maxResults === 'number'    ? qr.maxResults    : 0;
    if (maxResults < 1) return null;

    // Find the entity array by name (Customer, Invoice, etc.) under QueryResponse.
    const entityArray = qr[profile.resource];
    if (!Array.isArray(entityArray)) return null;
    if (entityArray.length < maxResults) return null;  // partial last page → no more

    return encodeCursor({ p: startPosition + entityArray.length, l: maxResults });
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'cursor', 'limit', 'startPosition', 'maxResults', 'returnAll',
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

function requireEntityContext(
  data: QuickBooksSchemaData,
  op:   string,
): {
  entity: QuickBooksEntityDescriptor;
  fieldsByName: Map<string, QuickBooksFieldDescriptor>;
  fieldSet: Set<string>;
  required: ReadonlyArray<string>;
} {
  if (!data.entity?.name) {
    throw new Error(
      `quickbooks ${op}: missing entity in serviceSchemaSnapshot — re-discover with resource=<EntityName>`,
    );
  }
  const fields = data.fields ?? [];
  const fieldsByName = new Map(fields.map((f) => [f.name, f]));
  const fieldSet = new Set(fields.map((f) => f.name));
  return {
    entity:       data.entity,
    fieldsByName,
    fieldSet,
    required:     data.requiredFields ?? [],
  };
}

/**
 * `entity:create` — POST /v3/company/{realmId}/<entity>?include=allowduplicatedocnum
 *                   body: { ...userFields }  (server assigns Id + SyncToken)
 *
 * Strips system-managed fields (Id, SyncToken, MetaData, Domain, sparse,
 * computed Totals/Balance/Level/etc.) from outbound — server-controlled.
 *
 * Identity Path A: response.<Entity>.Id — captured en parseResponse.
 * Idempotency-Key UUID v4 added at executor layer (Fase 20.4).
 */
function assembleCreate(
  resolvedOutbound: Record<string, unknown>,
  data:             QuickBooksSchemaData,
): Record<string, unknown> {
  const { entity, fieldsByName, fieldSet, required } = requireEntityContext(data, 'entity:create');
  if (!entity.supportsCreate) {
    throw new UnsupportedOperationError('quickbooks', entity.name, 'create');
  }
  const { body } = partitionBody(resolvedOutbound);

  const requestBody: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(body)) {
    if (!fieldSet.has(name)) continue;
    if (value === undefined) continue;
    const f = fieldsByName.get(name)!;
    if (f.systemManaged || f.computed) continue;
    requestBody[name] = value;
  }

  // Required fields check — fail-loud antes de roundtrip
  const missing: string[] = [];
  for (const r of required) {
    if (requestBody[r] === undefined || requestBody[r] === null) {
      missing.push(r);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `quickbooks ${entity.name}:create: missing required fields [${missing.join(', ')}]`,
    );
  }

  if (Object.keys(requestBody).length === 0) {
    throw new Error(
      `quickbooks ${entity.name}:create: no valid field bindings — ` +
      `bind at least one writable field`,
    );
  }

  return {
    resource: entity.name,
    operation: 'create',
    realmId:   data.realmId,
    method:    'POST',
    path:      `/${entity.pathSegment}`,
    body:      requestBody,
    useExactFieldNames: true,
  };
}

/**
 * `entity:update` — POST /v3/company/{realmId}/<entity>?sparse=true
 *                   body: { Id, SyncToken, ...userFields }
 *
 * Sparse merge semantics: QBO merges body fields onto existing entity
 * (vs full replacement). Caller MUST provide SyncToken via identity —
 * stale tokens cause HTTP 400 (executor pre-fetches en Fase 20.4).
 *
 * Single-PK identity: 'Id' siempre. Composite no aplica a QBO.
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             QuickBooksSchemaData,
): Record<string, unknown> {
  const { entity, fieldsByName, fieldSet } = requireEntityContext(data, 'entity:update');
  if (!entity.supportsUpdate) {
    throw new UnsupportedOperationError('quickbooks', entity.name, 'update');
  }
  if (identity.kind !== 'externalId') {
    throw new Error(
      `quickbooks ${entity.name}:update: requires externalId identity (got '${identity.kind}')`,
    );
  }
  const idValue = identity.value;
  if (idValue === undefined || idValue === null || idValue === '') {
    throw new Error(`quickbooks ${entity.name}:update: identity.value (Id) is empty`);
  }

  const { body } = partitionBody(resolvedOutbound);

  // Extract SyncToken from body (caller binds via static value or pre-fetch)
  const syncToken = body.SyncToken;
  if (syncToken === undefined || syncToken === null || syncToken === '') {
    throw new Error(
      `quickbooks ${entity.name}:update: SyncToken is required in outbound body — ` +
      `pre-fetch entity (executor handles in Fase 20.4)`,
    );
  }

  const requestBody: Record<string, unknown> = {
    Id:        String(idValue),
    SyncToken: String(syncToken),
    sparse:    true,
  };

  for (const [name, value] of Object.entries(body)) {
    if (name === 'Id' || name === 'SyncToken' || name === 'sparse') continue;
    if (!fieldSet.has(name)) continue;
    if (value === undefined) continue;
    const f = fieldsByName.get(name)!;
    if (f.systemManaged || f.computed) continue;
    requestBody[name] = value;
  }

  const userFieldCount = Object.keys(requestBody).length - 3;  // minus Id, SyncToken, sparse
  if (userFieldCount === 0) {
    throw new Error(
      `quickbooks ${entity.name}:update: no valid field bindings — ` +
      `bind at least one writable field beyond Id/SyncToken`,
    );
  }

  return {
    resource:  entity.name,
    operation: 'update',
    realmId:   data.realmId,
    method:    'POST',
    path:      `/${entity.pathSegment}`,
    qs:        'operation=update',  // QBO update marker
    body:      requestBody,
    sparse:    true,
    useExactFieldNames: true,
  };
}

/**
 * `entity:list` — GET /v3/company/{realmId}/query?query=SELECT * FROM Entity
 *                  STARTPOSITION p MAXRESULTS l
 *
 * Schema-driven simple list con cursor pagination (STARTPOSITION/MAXRESULTS
 * — paridad LIMIT/OFFSET concepto). WHERE clause feature deferred a Fase
 * 20+ extension. QBQL guard validates the assembled query (defense-in-depth).
 */
function assembleList(
  resolvedOutbound:  Record<string, unknown>,
  data:              QuickBooksSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { entity } = requireEntityContext(data, 'entity:list');
  const { system } = partitionBody(resolvedOutbound);

  // Defensive entity name validation — should be in catalog (else
  // discoverSchema would have thrown earlier, but check anyway).
  if (!isValidQuickBooksField(entity.name)) {
    throw new Error(`quickbooks entity:list: invalid entity name '${entity.name}'`);
  }

  let startPosition = 1;
  let limit = DEFAULT_PAGE_SIZE;
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor) {
      startPosition = cursor.p;
      limit = cursor.l;
    }
  }
  const userLimit = system.limit;
  if (typeof userLimit === 'number' && userLimit > 0 && userLimit <= MAX_PAGE_SIZE) {
    limit = userLimit;
  }

  const qbql =
    `SELECT * FROM ${entity.name} STARTPOSITION ${startPosition} MAXRESULTS ${limit}`;

  // Guard validates assembled QBQL — defense-in-depth en caso schema
  // drift (entity name corrupto en snapshot).
  validateQbqlSelectShape(qbql);

  return {
    resource:  entity.name,
    operation: 'list',
    realmId:   data.realmId,
    method:    'GET',
    path:      '/query',
    qs:        `query=${encodeURIComponent(qbql)}`,
    qbql,
    startPosition,
    maxResults: limit,
    useExactFieldNames: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Mutation response shape (QBO):
 *   { <Entity>: { Id, SyncToken, MetaData: {...}, ...fields }, time: '...' }
 *
 * Captures externalId Path A from `<Entity>.Id`. Surfaces all entity
 * fields (incl. SyncToken for downstream chained updates).
 */
function parseEntityMutationResponse(
  rec:    unknown,
  entity: string,
): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;
  const entityObj = r[entity];

  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  if (entityObj && typeof entityObj === 'object') {
    const eo = entityObj as Record<string, unknown>;
    const idRaw = eo.Id;
    if (typeof idRaw === 'string' || typeof idRaw === 'number') {
      const externalId = String(idRaw);
      fields._externalId = externalId;
      identity = { externalId };
    }
    for (const [k, v] of Object.entries(eo)) {
      fields[k] = v;
    }
  }

  if (typeof r.time === 'string') {
    fields._serverTime = r.time;
  }

  return { fields, identity, raw: rec };
}

/**
 * List response shape (QBO):
 *   { QueryResponse: { <Entity>: [{...}, {...}],
 *                       startPosition, maxResults, totalCount? },
 *     time: '...' }
 *
 * Returns N items. No identity capture (insertOnly batch). All fields
 * surfaced — inbound bindings pick by name.
 */
function parseListResponse(
  rec:    unknown,
  entity: string,
): ParsedResponseItem[] {
  if (typeof rec !== 'object' || rec === null) return [];
  const r = rec as Record<string, unknown>;
  const qr = r.QueryResponse as Record<string, unknown> | undefined;
  if (!qr || typeof qr !== 'object') return [];

  const arr = qr[entity];
  if (!Array.isArray(arr)) return [];

  return arr.map((item) => {
    if (typeof item !== 'object' || item === null) {
      return { fields: {}, identity: null, raw: item };
    }
    const fields: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
      fields[k] = v;
    }
    return { fields, identity: null, raw: item };
  });
}

/** Helper de identityKind explícito (paralelo a otros adapters). */
export function quickbooksIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return quickbooksHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(quickbooksHandshakeAdapter);
