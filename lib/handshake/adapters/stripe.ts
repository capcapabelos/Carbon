// lib/handshake/adapters/stripe.ts
// ═══════════════════════════════════════════════════════════════════
// StripeHandshakeAdapter — Fase 21.2
// ═══════════════════════════════════════════════════════════════════
//
// Decimoquinto servicio del paradigma handshake — segundo SaaS REST API
// post-SQL elevation block (después de QuickBooks Fase 20). 3 ops
// handshake-driven sobre un resource = entity pattern (5 entities ×
// up to 3 ops, restringido por supports{Create,Update,List} flags
// del catálogo schema layer Fase 21.1):
//
//   · entity:create — reciprocal, identity Path A via response.id
//                     directo (Stripe returns full entity body con id
//                     post-create — más simple que QB nested response
//                     `<Entity>.Id`). Idempotency-Key UUID v4 header en
//                     todos los POST.
//   · entity:update — outbound, sparse merge nativo (Stripe siempre
//                     sparse — no SyncToken obligatorio vs QB). Single-PK
//                     identity siempre 'id'.
//   · entity:list   — inbound batch insertOnly, GET `/v1/<plural>?limit=N
//                     &starting_after=<cursor>`. Cursor composite
//                     {c, l, s: 'stripe'} (cursor = ID string para
//                     starting_after, l = limit). Stripe pagination es
//                     CURSOR-BASED (vs QB STARTPOSITION offset, SQL
//                     LIMIT/OFFSET).
//
// `:delete` (Customer, Coupon) queda governed (out of scope handshake —
// id-only, no data bridge). MeterEvent y Token son write-only stream:
// MeterEvent:create → outbound (no identity capture, fire-and-forget
// usage event); Token:create → reciprocal (Path A capture del `tok_*`).
//
// Decisiones críticas Fase 21.0
// ──────────────────────────────
//   1. REST API raw (NO Stripe SDK) — `retryFetch` reused. Tests mockean
//      `globalThis.fetch`. Decisión: paridad con resto de services
//      (QB, HubSpot) + tests más simples + bundle más liviano. SDK
//      available para futuro uso opcional.
//   2. Catálogo estático (no INFORMATION_SCHEMA) — entity schemas son
//      fijos por API version (default `2024-04-10`), mantenidos en
//      lib/services/stripe/schema.ts. discoverSchema proyecta el
//      catálogo a snapshot.
//   3. Form-urlencoded body con dot-notation brackets (vs JSON):
//        `metadata[order_id]=abc&address[line1]=123`
//      Helper `encodeFormBody` recurse nested objects + arrays. Único
//      service en hacerlo (vs QB JSON, SQL parametrized).
//   4. Cursor `{c: string, l: number, s: 'stripe'}` JSON-encoded —
//      service discriminator desde día 1 (lección 15.6 M.4). `c` es
//      el ID del último item de la página previa (Stripe
//      `starting_after` semantics). `l` es el limit constante page-size.
//   5. Identity Path A: `response.id` directo. Stripe returns flat
//      object con `id` field — más simple que QB nested. Token:create
//      capturado igual (`tok_*` ID).
//   6. Idempotency-Key UUID v4 SOLO en POST (create + update).
//      `entity:list` GET no lleva Idempotency-Key (read-only).
//   7. `useExactFieldNames: true` en TODOS los assemblers desde día 1
//      (lección 15.6 B.1).
//   8. NO injection guard equivalente — Stripe sin query language.
//
// 1-level locator chain (vs QB 2-level realm+entity, SQL 3-level)
// ───────────────────────────────────────────────────────────────
// Stripe scoping: secretKey infiere environment + account → entity
// (en discovery params). NO realm picker en UI (vs QB realmId). Connect
// Stripe-Account es opt-in via creds.stripeAccountId, no obligatorio.
//
// Sparse update semantics (vs QB SyncToken)
// ──────────────────────────────────────────
// Stripe POST `/v1/customers/{id}` con campos parciales hace sparse
// merge sin necesitar SyncToken (no optimistic concurrency control).
// Caller no necesita pre-fetch — adapter sólo envía los campos a
// modificar.
//
// Spoof detection en Path A
// ──────────────────────────
// parseEntityMutationResponse valida que `id` retornado matchea el
// `idPrefix` esperado de la entity (e.g. Customer→`cus_`). Defense-
// in-depth contra spoofed responses + crafted fixtures.
// ═══════════════════════════════════════════════════════════════════

import { randomUUID } from 'crypto';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getEntitySchema,
  inferEnvironmentFromKey,
  isValidSecretKey,
  isValidStripeAccount,
  isValidStripeEntity,
  isValidStripeField,
  type StripeEntityName,
  type StripeFieldInfo,
} from '@/lib/services/stripe/schema';
import type {
  CanonicalDataType,
  Identity,
  StripeEntityDescriptor,
  StripeFieldDescriptor,
  StripeSchemaData,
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

const SR = 'stripe:';
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE     = 100;  // Stripe limit cap

// ──────────────────────────────────────────────────────────────────
// Native type catalog (25 entries: 4 system + 21 user-facing)
// ──────────────────────────────────────────────────────────────────

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── System (4) — server-managed, read-only outbound ──────────
  { nativeType: `${SR}ID`,       canonical: 'String',    writable: false, systemField: true },
  { nativeType: `${SR}Object`,   canonical: 'String',    writable: false, systemField: true },
  { nativeType: `${SR}Created`,  canonical: 'Timestamp', writable: false, systemField: true },
  { nativeType: `${SR}Livemode`, canonical: 'Boolean',   writable: false, systemField: true },

  // ── Primitive (8) ────────────────────────────────────────────
  { nativeType: `${SR}String`,          canonical: 'String',  writable: true, systemField: false },
  { nativeType: `${SR}MaxLengthString`, canonical: 'String',  writable: true, systemField: false },
  { nativeType: `${SR}Numeric`,         canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${SR}PositiveNumeric`, canonical: 'Decimal', writable: true, systemField: false },
  { nativeType: `${SR}Boolean`,         canonical: 'Boolean', writable: true, systemField: false },
  { nativeType: `${SR}Email`,           canonical: 'Email',   writable: true, systemField: false },
  { nativeType: `${SR}URL`,             canonical: 'URL',     writable: true, systemField: false },
  { nativeType: `${SR}Enum`,            canonical: 'Enum',    writable: true, systemField: false },

  // ── Money (1) — composito {amount: cents, currency} ─────────
  { nativeType: `${SR}Money`, canonical: 'Decimal', writable: true, systemField: false },

  // ── Time (1) ────────────────────────────────────────────────
  { nativeType: `${SR}Timestamp`, canonical: 'Timestamp', writable: true, systemField: false },

  // ── Reference (1) ──────────────────────────────────────────
  { nativeType: `${SR}StripeIdRef`, canonical: 'String', writable: true, systemField: false },

  // ── Composite (4) — JSON sub-objects con dot-notation ──────
  { nativeType: `${SR}Address`,         canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${SR}BillingDetails`,  canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${SR}ShippingDetails`, canonical: 'Object', writable: true, systemField: false },
  { nativeType: `${SR}MetadataDict`,    canonical: 'Object', writable: true, systemField: false },

  // ── Array (2) ──────────────────────────────────────────────
  { nativeType: `${SR}StringList`, canonical: 'Array', writable: true, systemField: false },
  { nativeType: `${SR}IDList`,     canonical: 'Array', writable: true, systemField: false },

  // ── Special (3) ────────────────────────────────────────────
  { nativeType: `${SR}Source`,         canonical: 'String', writable: true, systemField: false },
  { nativeType: `${SR}PaymentMethod`,  canonical: 'String', writable: true, systemField: false },
  { nativeType: `${SR}CouponDuration`, canonical: 'Enum',   writable: true, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Stripe native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${SR}String`,
  Text:      `${SR}MaxLengthString`,
  Email:     `${SR}Email`,
  URL:       `${SR}URL`,
  Phone:     `${SR}MaxLengthString`,  // Stripe no tiene Phone type — String fallback
  UUID:      `${SR}String`,
  Boolean:   `${SR}Boolean`,
  Short:     `${SR}Numeric`,
  Integer:   `${SR}Numeric`,
  Long:      `${SR}Numeric`,
  Float:     `${SR}Numeric`,
  Double:    `${SR}Numeric`,
  Decimal:   `${SR}Money`,             // canonical Decimal → Money (Stripe core type)
  Date:      `${SR}Timestamp`,
  Timestamp: `${SR}Timestamp`,
  Object:    `${SR}MetadataDict`,
  Array:     `${SR}StringList`,
  Enum:      `${SR}Enum`,
  // Sin equivalente: Time, Geometry, GeoPoint, Geohash, Vector, Binary,
  // Attachment, Media, TimeSeries.
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (3 ops × 5 entities, gated por supports* flags)
// ──────────────────────────────────────────────────────────────────

function makeProfileFor(
  entity: string,
  op:     'create' | 'update' | 'list',
): Omit<ActionProfile, 'service'> {
  if (op === 'create') {
    // MeterEvent es write-only stream — no identity capture (fire-and-forget)
    if (entity === 'MeterEvent') {
      return {
        resource: entity, operation: 'create', contract: 'outbound',
        needsIdentity: false, identityKind: 'none',
        hasOutbound: true, hasInbound: false, batchInbound: false,
      };
    }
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
// Discovery params shape (1-level: secretKey via creds, entity via params)
// ──────────────────────────────────────────────────────────────────

interface StripeDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — entity name TitleCase. */
  resource: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${SR}String`, `${SR}MaxLengthString`, `${SR}Email`, `${SR}URL`,
  `${SR}ID`, `${SR}StripeIdRef`, `${SR}Source`, `${SR}PaymentMethod`,
  `${SR}Object`,
]);

function validateOutboundBindingForStripe(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('stripe', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // Composite types (Address, MetadataDict, BillingDetails, etc.) and
  // Money/StringList expect objects — these are valid. text-class types
  // require primitive scalar.
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'stripe', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {c, l, s} for starting_after pagination
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** ID of last item from prior page (Stripe `starting_after` semantics). */
  c: string;
  /** Page limit (preserved across calls for consistency). */
  l: number;
  /** Service discriminator. */
  s: 'stripe';
}

function encodeCursor(c: Omit<CursorShape, 's'>): string {
  return JSON.stringify({ ...c, s: 'stripe' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.s !== 'stripe') return null;
    if (typeof parsed.c !== 'string' || !parsed.c) return null;
    if (typeof parsed.l !== 'number' || !Number.isFinite(parsed.l)
        || parsed.l < 1 || parsed.l > MAX_PAGE_SIZE) return null;
    return { c: parsed.c, l: parsed.l, s: 'stripe' };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Form encoding — Stripe API expects `application/x-www-form-urlencoded`
// con dot-notation brackets para nested fields:
//   { metadata: { order_id: 'abc' } }  →  'metadata[order_id]=abc'
//   { address: { line1: '123' } }      →  'address[line1]=123'
//   { items: [{ name: 'X' }] }         →  'items[0][name]=X'
//   { tags: ['a', 'b'] }               →  'tags[0]=a&tags[1]=b'
// ──────────────────────────────────────────────────────────────────

/**
 * Recursively encode an object/array into Stripe's bracket notation
 * form-urlencoded format. Skips undefined values, encodes null as
 * empty string. Booleans serialize a 'true'/'false'.
 */
export function encodeFormBody(
  body:   Record<string, unknown>,
  prefix: string = '',
): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined) continue;
    const fullKey = prefix ? `${prefix}[${key}]` : key;
    if (value === null) {
      parts.push(`${encodeURIComponent(fullKey)}=`);
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => {
        const arrKey = `${fullKey}[${i}]`;
        if (typeof item === 'object' && item !== null) {
          parts.push(encodeFormBody(item as Record<string, unknown>, arrKey));
        } else {
          parts.push(`${encodeURIComponent(arrKey)}=${encodeURIComponent(String(item))}`);
        }
      });
    } else if (typeof value === 'object') {
      parts.push(encodeFormBody(value as Record<string, unknown>, fullKey));
    } else {
      parts.push(`${encodeURIComponent(fullKey)}=${encodeURIComponent(String(value))}`);
    }
  }
  return parts.filter(Boolean).join('&');
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections (catalog → snapshot)
// ──────────────────────────────────────────────────────────────────

function fieldInfoToDescriptor(f: StripeFieldInfo): StripeFieldDescriptor {
  const out: StripeFieldDescriptor = {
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

function entityInfoToDescriptor(name: StripeEntityName): StripeEntityDescriptor {
  const s = getEntitySchema(name);
  return { ...s.entity };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const stripeHandshakeAdapter: HandshakeServiceAdapter<StripeSchemaData> = {
  service:     'stripe',
  displayName: 'Stripe',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<StripeSchemaData>> {
    const p = params as StripeDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('stripe', 'missing resource (entity name)');
    }
    if (!isValidStripeEntity(p.resource)) {
      throw new SchemaDiscoveryError(
        'stripe',
        `unknown entity '${p.resource}'. Supported: Customer, Charge, Coupon, ` +
        `MeterEvent, Token.`,
      );
    }

    const secretKey = String(credentials.secretKey || credentials.apiKey || credentials.token || '');
    if (!isValidSecretKey(secretKey)) {
      throw new SchemaDiscoveryError(
        'stripe',
        'invalid or missing secret key (expected sk_live_* or sk_test_*)',
      );
    }
    const account = String(credentials.stripeAccountId || credentials.accountId || '');
    if (account && !isValidStripeAccount(account)) {
      throw new SchemaDiscoveryError(
        'stripe',
        `invalid Stripe-Account header value '${account}' (expected acct_*)`,
      );
    }
    const environment: 'live' | 'test' =
      inferEnvironmentFromKey(secretKey) ?? 'live';
    const apiVersion = String(credentials.apiVersion || credentials.stripeVersion || '2024-04-10');

    let entitySchema;
    try {
      entitySchema = getEntitySchema(p.resource);
    } catch (err) {
      throw new SchemaDiscoveryError('stripe', (err as Error).message, err);
    }

    const serviceData: StripeSchemaData = {
      resource:       p.resource,
      environment,
      apiVersion,
      entity:         entityInfoToDescriptor(p.resource as StripeEntityName),
      fields:         entitySchema.fields.map(fieldInfoToDescriptor),
      identityField:  entitySchema.identityField,
      requiredFields: [...entitySchema.requiredFields],
    };
    if (account) serviceData.stripeAccountId = account;

    return {
      service:      'stripe',
      version:      `stripe-${apiVersion}`,
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    if (!isValidStripeEntity(resource)) {
      throw new UnsupportedOperationError('stripe', resource, operation);
    }
    const entity = getEntitySchema(resource).entity;

    if (operation === 'create') {
      if (!entity.supportsCreate) {
        throw new UnsupportedOperationError('stripe', resource, operation);
      }
      return { service: 'stripe', ...makeProfileFor(resource, 'create') };
    }
    if (operation === 'update') {
      if (!entity.supportsUpdate) {
        throw new UnsupportedOperationError('stripe', resource, operation);
      }
      return { service: 'stripe', ...makeProfileFor(resource, 'update') };
    }
    if (operation === 'list') {
      if (!entity.supportsList) {
        throw new UnsupportedOperationError('stripe', resource, operation);
      }
      return { service: 'stripe', ...makeProfileFor(resource, 'list') };
    }
    throw new UnsupportedOperationError('stripe', resource, operation);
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
        validateOutboundBindingForStripe(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as StripeSchemaData | undefined;
    if (!data) {
      throw new Error('stripe assembleRequest: missing serviceSchemaSnapshot');
    }

    switch (profile.operation) {
      case 'create': return assembleCreate(resolvedOutbound, data);
      case 'update': return assembleUpdate(identity, resolvedOutbound, data);
      case 'list':   return assembleList(resolvedOutbound, data, continuationToken);
      default:
        throw new UnsupportedOperationError('stripe', profile.resource, profile.operation);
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
        return parseListResponse(inner);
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

    // Stripe list response shape:
    //   { object: 'list', data: [...], has_more: boolean, url: '...' }
    if (inner.has_more !== true) return null;
    const items = Array.isArray(inner.data) ? inner.data : [];
    if (items.length === 0) return null;
    const lastItem = items[items.length - 1] as { id?: unknown } | null;
    const lastId = lastItem && typeof lastItem === 'object' && typeof lastItem.id === 'string'
      ? lastItem.id
      : null;
    if (!lastId) return null;

    // Limit recovered from meta if present, else default.
    const meta = (rawResponse as { meta?: { limit?: unknown } }).meta;
    const metaLimit = meta && typeof meta.limit === 'number' && meta.limit >= 1 && meta.limit <= MAX_PAGE_SIZE
      ? meta.limit
      : DEFAULT_PAGE_SIZE;

    return encodeCursor({ c: lastId, l: metaLimit });
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'cursor', 'limit', 'starting_after', 'ending_before', 'returnAll',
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
  data: StripeSchemaData,
  op:   string,
): {
  entity: StripeEntityDescriptor;
  fieldsByName: Map<string, StripeFieldDescriptor>;
  fieldSet: Set<string>;
  required: ReadonlyArray<string>;
} {
  if (!data.entity?.name) {
    throw new Error(
      `stripe ${op}: missing entity in serviceSchemaSnapshot — re-discover with resource=<EntityName>`,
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
 * `entity:create` — POST /v1/<plural> form-urlencoded body.
 *
 * Strips system-managed fields (id, object, created, livemode) +
 * computed fields (paid, refunded, balance_transaction, etc.) — Stripe
 * ignores these silently; we strip pre-emptively for clean UX.
 *
 * Identity Path A: response.id directo (vs QB nested
 * response.<Entity>.Id). Idempotency-Key UUID v4 generated by executor
 * (Fase 21.4) — adapter passes through `idempotencyKey` flag.
 */
function assembleCreate(
  resolvedOutbound: Record<string, unknown>,
  data:             StripeSchemaData,
): Record<string, unknown> {
  const { entity, fieldsByName, fieldSet, required } = requireEntityContext(data, 'entity:create');
  if (!entity.supportsCreate) {
    throw new UnsupportedOperationError('stripe', entity.name, 'create');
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
      `stripe ${entity.name}:create: missing required fields [${missing.join(', ')}]`,
    );
  }

  if (Object.keys(requestBody).length === 0) {
    throw new Error(
      `stripe ${entity.name}:create: no valid field bindings — ` +
      `bind at least one writable field`,
    );
  }

  return {
    resource:           entity.name,
    operation:          'create',
    apiVersion:         data.apiVersion,
    method:             'POST',
    path:               `/v1/${entity.pathSegment}`,
    body:               requestBody,
    encoding:           'form',
    requiresIdempotency: true,
    useExactFieldNames: true,
  };
}

/**
 * `entity:update` — POST /v1/<plural>/{id} form-urlencoded sparse body.
 *
 * Sparse merge nativo: Stripe POSTs sin SyncToken (vs QB requires it).
 * Caller envía sólo los campos a modificar; Stripe merge automático.
 *
 * Single-PK identity: 'id' siempre. Composite no aplica a Stripe.
 */
function assembleUpdate(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             StripeSchemaData,
): Record<string, unknown> {
  const { entity, fieldsByName, fieldSet } = requireEntityContext(data, 'entity:update');
  if (!entity.supportsUpdate) {
    throw new UnsupportedOperationError('stripe', entity.name, 'update');
  }
  if (identity.kind !== 'externalId') {
    throw new Error(
      `stripe ${entity.name}:update: requires externalId identity (got '${identity.kind}')`,
    );
  }
  const idValue = identity.value;
  if (idValue === undefined || idValue === null || idValue === '') {
    throw new Error(`stripe ${entity.name}:update: identity.value (id) is empty`);
  }

  const { body } = partitionBody(resolvedOutbound);

  const requestBody: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(body)) {
    if (name === 'id') continue;  // never update the ID itself
    if (!fieldSet.has(name)) continue;
    if (value === undefined) continue;
    const f = fieldsByName.get(name)!;
    if (f.systemManaged || f.computed) continue;
    requestBody[name] = value;
  }

  if (Object.keys(requestBody).length === 0) {
    throw new Error(
      `stripe ${entity.name}:update: no valid field bindings — ` +
      `bind at least one writable field beyond id`,
    );
  }

  return {
    resource:           entity.name,
    operation:          'update',
    apiVersion:         data.apiVersion,
    method:             'POST',
    path:               `/v1/${entity.pathSegment}/${encodeURIComponent(String(idValue))}`,
    body:               requestBody,
    encoding:           'form',
    requiresIdempotency: true,
    useExactFieldNames: true,
  };
}

/**
 * `entity:list` — GET /v1/<plural>?limit=N&starting_after=cursor.
 *
 * Schema-driven simple list con cursor pagination cursor-based (vs QB
 * STARTPOSITION offset, SQL LIMIT/OFFSET). WHERE clause / filter feature
 * deferred a Fase 21+ extension. Stripe `starting_after=ID` semantics —
 * cursor es el ID del último item de la página previa.
 */
function assembleList(
  resolvedOutbound:  Record<string, unknown>,
  data:              StripeSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { entity } = requireEntityContext(data, 'entity:list');
  if (!entity.supportsList) {
    throw new UnsupportedOperationError('stripe', entity.name, 'list');
  }
  const { system } = partitionBody(resolvedOutbound);

  // Defensive entity name validation
  if (!isValidStripeField(entity.pathSegment)) {
    throw new Error(`stripe entity:list: invalid pathSegment '${entity.pathSegment}'`);
  }

  let startingAfter: string | undefined;
  let limit = DEFAULT_PAGE_SIZE;
  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor) {
      startingAfter = cursor.c;
      limit = cursor.l;
    }
  }
  const userLimit = system.limit;
  if (typeof userLimit === 'number' && userLimit > 0 && userLimit <= MAX_PAGE_SIZE) {
    limit = userLimit;
  }

  const qsParts: string[] = [`limit=${limit}`];
  if (startingAfter) {
    qsParts.push(`starting_after=${encodeURIComponent(startingAfter)}`);
  }

  return {
    resource:           entity.name,
    operation:          'list',
    apiVersion:         data.apiVersion,
    method:             'GET',
    path:               `/v1/${entity.pathSegment}`,
    qs:                 qsParts.join('&'),
    limit,
    ...(startingAfter ? { startingAfter } : {}),
    useExactFieldNames: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Mutation response shape (Stripe):
 *   { id: 'cus_xyz', object: 'customer', livemode, created, ...fields }
 *
 * Captures externalId Path A from `id` directo. Validates id matches
 * entity idPrefix as defense-in-depth (spoof detection).
 */
function parseEntityMutationResponse(
  rec:    unknown,
  entity: string,
): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;

  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  const idRaw = r.id;
  if (typeof idRaw === 'string' && idRaw.length > 0) {
    // Defense-in-depth: validate id prefix matches entity
    let idPrefix = '';
    try {
      idPrefix = getEntitySchema(entity).entity.idPrefix;
    } catch {
      // Unknown entity — skip prefix validation
    }
    if (idPrefix && !idRaw.startsWith(idPrefix)) {
      // Possible spoofed response — fail-loud is too aggressive en parser,
      // surface en fields but no capture identity.
      fields._idPrefixMismatch = true;
    } else {
      fields._externalId = idRaw;
      identity = { externalId: idRaw };
    }
  }

  for (const [k, v] of Object.entries(r)) {
    fields[k] = v;
  }

  return { fields, identity, raw: rec };
}

/**
 * List response shape (Stripe):
 *   { object: 'list', data: [...], has_more: boolean, url: '...' }
 *
 * Returns N items. No identity capture (insertOnly batch). All fields
 * surfaced — inbound bindings pick by name.
 */
function parseListResponse(rec: unknown): ParsedResponseItem[] {
  if (typeof rec !== 'object' || rec === null) return [];
  const r = rec as Record<string, unknown>;
  const arr = r.data;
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
export function stripeIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return stripeHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

/** Auto-generate UUID v4 for Idempotency-Key (consumed by executor). */
export function generateIdempotencyKey(): string {
  return randomUUID();
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(stripeHandshakeAdapter);
