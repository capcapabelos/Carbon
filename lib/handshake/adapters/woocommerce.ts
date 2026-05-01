// lib/handshake/adapters/woocommerce.ts
// ═══════════════════════════════════════════════════════════════════
// WooCommerceHandshakeAdapter — Fase 29.2
// ═══════════════════════════════════════════════════════════════════
//
// Decimonoveno servicio del paradigma handshake — primer "E-commerce
// REST" category (paridad QuickBooks accounting Fase 20 + Stripe payment
// Fase 21 entity-catalog static pattern, pero self-hosted per-tenant).
// 13 ops handshake-driven sobre 3 entities + 1 trigger:
//
//   · customer:create/update     — reciprocal, identity Path A vía
//                                  `response.id` (wp_user_id numeric)
//   · customer:get/getAll        — inbound singleton + batch ingestion
//   · product:create/update      — reciprocal, identity vía `response.id`
//                                  (wp_post_id). Categories REL graph-rich.
//   · product:get/getAll         — inbound singleton + batch ingestion
//   · order:create/update        — reciprocal (entidad MÁS ontology-rich
//                                  del e-commerce — line_items REL→Product,
//                                  customer REL, status workflow events)
//   · order:get/getAll           — inbound singleton + batch ingestion
//   · trigger:webhook            — inbound batch con HMAC signature
//                                  verification (12 topic types × 4
//                                  entities × 3 lifecycle actions)
//
// Decisiones críticas Fase 29.0 → 29.2 (heredadas + nuevas)
// ─────────────────────────────────────────────────────────
//   1. Categoría "E-commerce REST" — primer service del paradigm.
//      Self-hosted per-tenant (cada WC install URL única vs SaaS multi-
//      tenant Stripe/QB). URL ES el tenant scope; spoof detection valida
//      `home_url` echo en `getStoreInfo`.
//   2. **Auth dual-mode** — Basic auth (default) o query string fallback
//      cuando `creds.includeCredentialsInQuery=true` (HTTP non-SSL legacy).
//      No OAuth refresh — manual rotation paridad Stripe secret key.
//   3. **Webhook signature CRITICAL** — `X-WC-Webhook-Signature` HMAC-
//      SHA256 base64 (vs Meta hex). Shared module
//      `lib/handshake/shared/hmacSignatureGuard.ts` parametrized
//      (algorithm/encoding/prefix) reusable cross-service. Per-service
//      thin wrapper `verifyWooCommerceSignature` consumed at trigger
//      receiver layer (Fase 29.5 wiring).
//   4. **Identity Path A numeric** — `response.id` integer (wp_post_id
//      underneath) → String externalId (paridad Stripe entity.id pero
//      Number not String — adapter parser cast con String(...)).
//   5. **Cursor service-tag** desde día 1 (lección 15.6 M.4) —
//      `{p: <page>, l: <limit>, s: 'woocommerce'}` JSON-encoded.
//      Pagination native con `?page=N&per_page=K` query params + WC
//      response headers `X-WP-Total` / `X-WP-TotalPages` para meta.total.
//   6. **Page-based pagination** (vs Supabase Range / Stripe cursor /
//      QB STARTPOSITION). Adapter `extractContinuationToken` parses
//      `X-WP-TotalPages` header + current page → next-page cursor o null.
//   7. NO injection guard (REST atomic per-entity, no SQL textual exposure).
//   8. **Adapter-assembled body** pattern (paridad WhatsApp 28.2) — adapter
//      produces `{resource, operation, endpoint, httpMethod, entityId?,
//      body?, queryParams?, useExactFieldNames}`; executor as dumb pass-
//      through (wire Fase 29.4).
//   9. WooCommerce store URL spoof detection (5to spoof guard del paradigm).
//
// Auth (paridad executor + tester)
// ────────────────────────────────
//   · `creds.consumerKey` (`ck_*`) + `creds.consumerSecret` (`cs_*`)
//     pre-generated en WP admin > WooCommerce > Settings > Advanced >
//     REST API.
//   · `creds.url` — store URL (HTTPS recommended).
//   · `creds.includeCredentialsInQuery` — boolean (default false).
//   · `creds.webhookSecret` — opcional para signature verification
//     (consumed at trigger receiver layer Fase 29.5).
//   · `creds.apiVersion` — opcional pinning (default `wc/v3`).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  WooCommerceApiError,
  WooCommerceStoreUrlMismatchError,
  discriminateWebhookTopic,
  getOperationSchema,
  getStoreInfo,
  isValidStoreUrl,
  isValidWooCommerceOperation,
  listNativeTypes,
  parseWebhookTopic,
  type WooCommerceOperationName,
  type WooCommerceOperationSchema,
  type WooCommerceStoreInfo,
} from '@/lib/services/woocommerce/schema';
import {
  verifyHmacSignature,
  type SignatureVerificationResult,
} from '@/lib/handshake/shared/hmacSignatureGuard';
import type {
  CanonicalDataType,
  Identity,
  ServiceSchemaSnapshot,
  WooCommerceFieldDescriptor,
  WooCommerceOperationDescriptor,
  WooCommerceSchemaData,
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

const WC = 'woocommerce:';

// ──────────────────────────────────────────────────────────────────
// WC-specific signature verification (thin wrapper over shared module)
// ──────────────────────────────────────────────────────────────────

/**
 * Verify `X-WC-Webhook-Signature` header against raw webhook body.
 * WC sends HMAC-SHA256 base64 of the body con `webhook.secret` (configurable
 * per-webhook in WC admin OR set via API at registration). NO prefix.
 *
 * Reusable thin wrapper sobre `lib/handshake/shared/hmacSignatureGuard`.
 * Parametrization: `{algorithm: 'sha256', encoding: 'base64'}`.
 *
 * Consumed by trigger receiver layer Fase 29.5 (out of adapter scope —
 * adapter just exports the helper for the receiver to use).
 */
export function verifyWooCommerceSignature(
  rawBody:         Buffer | string,
  signatureHeader: string | undefined | null,
  webhookSecret:   string | undefined | null,
): SignatureVerificationResult {
  return verifyHmacSignature(rawBody, signatureHeader, webhookSecret, {
    algorithm: 'sha256',
    encoding:  'base64',
  });
}

// ──────────────────────────────────────────────────────────────────
// Native type catalog (built from schema layer's listNativeTypes)
// ──────────────────────────────────────────────────────────────────

function buildNativeTypeCatalog(): NativeTypeMapping[] {
  const SYSTEM = new Set(['woocommerce:Method', 'woocommerce:StoreUrl', 'woocommerce:Limit']);
  return listNativeTypes().map((t) => ({
    nativeType:  t.nativeType,
    canonical:   t.canonical as CanonicalDataType,
    writable:    true,
    systemField: SYSTEM.has(t.nativeType),
  }));
}

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = buildNativeTypeCatalog();

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred WC native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${WC}Text`,
  Text:      `${WC}Text`,
  URL:       `${WC}StoreUrl`,
  Long:      `${WC}WCEntityId`,
  Integer:   `${WC}Limit`,
  Boolean:   `${WC}Bool`,
  Object:    `${WC}MetaData`,
  Enum:      `${WC}OrderStatus`,
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (13 ops)
// ──────────────────────────────────────────────────────────────────

const RECIPROCAL_TEMPLATE = {
  contract: 'reciprocal' as const,
  needsIdentity: false, identityKind: 'externalId' as const,
  hasOutbound: true, hasInbound: true, batchInbound: false,
};
const UPDATE_TEMPLATE = {
  contract: 'reciprocal' as const,
  needsIdentity: true, identityKind: 'externalId' as const,
  hasOutbound: true, hasInbound: true, batchInbound: false,
};
const GET_TEMPLATE = {
  contract: 'inbound' as const,
  needsIdentity: true, identityKind: 'externalId' as const,
  hasOutbound: false, hasInbound: true, batchInbound: false,
};
const GET_ALL_TEMPLATE = {
  contract: 'inbound' as const,
  needsIdentity: false, identityKind: 'insertOnly' as const,
  hasOutbound: false, hasInbound: true, batchInbound: true,
};
const TRIGGER_TEMPLATE = {
  contract: 'inbound' as const,
  needsIdentity: false, identityKind: 'insertOnly' as const,
  hasOutbound: false, hasInbound: true, batchInbound: true,
};

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  // Customer
  'customer:create': { resource: 'customer', operation: 'create', ...RECIPROCAL_TEMPLATE },
  'customer:update': { resource: 'customer', operation: 'update', ...UPDATE_TEMPLATE },
  'customer:get':    { resource: 'customer', operation: 'get',    ...GET_TEMPLATE },
  'customer:getAll': { resource: 'customer', operation: 'getAll', ...GET_ALL_TEMPLATE },
  // Product
  'product:create':  { resource: 'product',  operation: 'create', ...RECIPROCAL_TEMPLATE },
  'product:update':  { resource: 'product',  operation: 'update', ...UPDATE_TEMPLATE },
  'product:get':     { resource: 'product',  operation: 'get',    ...GET_TEMPLATE },
  'product:getAll':  { resource: 'product',  operation: 'getAll', ...GET_ALL_TEMPLATE },
  // Order
  'order:create':    { resource: 'order',    operation: 'create', ...RECIPROCAL_TEMPLATE },
  'order:update':    { resource: 'order',    operation: 'update', ...UPDATE_TEMPLATE },
  'order:get':       { resource: 'order',    operation: 'get',    ...GET_TEMPLATE },
  'order:getAll':    { resource: 'order',    operation: 'getAll', ...GET_ALL_TEMPLATE },
  // Trigger
  'trigger:webhook': { resource: 'trigger',  operation: 'webhook', ...TRIGGER_TEMPLATE },
};

// Map resource → endpoint segment (URL path)
const RESOURCE_ENDPOINTS: Readonly<Record<string, string>> = {
  customer: 'customers',
  product:  'products',
  order:    'orders',
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface WooCommerceDiscoveryParams extends AdapterDiscoveryParams {
  resource:  string;
  operation: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${WC}Method`, `${WC}StoreUrl`,
  `${WC}WCEntityId`, `${WC}CustomerId`, `${WC}ProductId`, `${WC}OrderId`,
  `${WC}VariationId`, `${WC}MetaId`,
  `${WC}Price`, `${WC}Currency`, `${WC}Tax`,
  `${WC}Street`, `${WC}City`, `${WC}State`, `${WC}Postcode`, `${WC}Country`,
  `${WC}Email`, `${WC}Phone`, `${WC}Username`,
  `${WC}Sku`, `${WC}Slug`,
  `${WC}CustomerRole`, `${WC}ProductStatus`, `${WC}OrderStatus`,
  `${WC}Text`,
]);

function validateOutboundBindingForWC(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('woocommerce', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // Composite types (Image/Category/Tag/LineItem/Coupon/ShippingLine/FeeLine/MetaData) accept objects
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'woocommerce', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections (schema → handshake types)
// ──────────────────────────────────────────────────────────────────

function fieldToDescriptor(f: WooCommerceOperationSchema['fields'][number]): WooCommerceFieldDescriptor {
  const out: WooCommerceFieldDescriptor = {
    name:       f.name,
    nativeType: `${WC}${f.nativeType}`,
    dataType:   f.nativeType,
    required:   f.required,
  };
  if (f.enumValues && f.enumValues.length > 0) out.enumValues = [...f.enumValues];
  if (typeof f.maxLength === 'number') out.maxLength = f.maxLength;
  if (f.description) out.description = f.description;
  return out;
}

function opSchemaToDescriptor(s: WooCommerceOperationSchema): WooCommerceOperationDescriptor {
  return {
    name:            s.name,
    endpointPath:    s.endpointPath,
    httpMethod:      s.httpMethod,
    resource:        s.resource,
    operation:       s.operation,
    identityCapture: s.identityCapture,
    hasInbound:      s.hasInbound,
    hasOutbound:     s.hasOutbound,
  };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const woocommerceHandshakeAdapter: HandshakeServiceAdapter<WooCommerceSchemaData> = {
  service:     'woocommerce',
  displayName: 'WooCommerce',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<WooCommerceSchemaData>> {
    const p = params as WooCommerceDiscoveryParams;
    if (!p.resource)  throw new SchemaDiscoveryError('woocommerce', 'missing resource');
    if (!p.operation) throw new SchemaDiscoveryError('woocommerce', 'missing operation');

    const opName = `${p.resource}:${p.operation}` as WooCommerceOperationName;
    if (!isValidWooCommerceOperation(opName)) {
      throw new SchemaDiscoveryError(
        'woocommerce',
        `unsupported operation '${opName}'. Handshake-driven: customer/product/order × create|update|get|getAll + trigger:webhook.`,
      );
    }

    const url = String(credentials.url || credentials.siteUrl || '').trim();
    if (!url) {
      throw new SchemaDiscoveryError('woocommerce', 'store URL credential is required');
    }
    if (!isValidStoreUrl(url)) {
      throw new SchemaDiscoveryError(
        'woocommerce',
        `store URL format invalid (expected http(s)://host[:port][/path], got "${url}")`,
      );
    }

    // Preflight: getStoreInfo — validates token + store URL spoof detection.
    let storeInfo: WooCommerceStoreInfo | undefined;
    try {
      storeInfo = await getStoreInfo(credentials);
    } catch (err) {
      if (err instanceof WooCommerceStoreUrlMismatchError ||
          err instanceof WooCommerceApiError ||
          err instanceof Error) {
        throw new SchemaDiscoveryError('woocommerce', err.message, err);
      }
      throw new SchemaDiscoveryError('woocommerce', String(err));
    }

    const opSchema = getOperationSchema(opName);
    const fields   = opSchema.fields.map(fieldToDescriptor);
    const requiredFields = fields.filter((f) => f.required).map((f) => f.name);

    const serviceData: WooCommerceSchemaData = {
      resource:       opSchema.resource,
      operation:      opSchema.operation,
      opDescriptor:   opSchemaToDescriptor(opSchema),
      fields,
      requiredFields,
      storeInfo: storeInfo ? {
        version:     storeInfo.environment.version,
        wp_version:  storeInfo.environment.wp_version,
        home_url:    storeInfo.environment.home_url,
        php_version: storeInfo.environment.php_version,
      } : undefined,
    };

    return {
      service:      'woocommerce',
      version:      'wc-rest-v3',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('woocommerce', resource, operation);
    }
    return { service: 'woocommerce', ...profile };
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
      identity, profile,
    } = input;

    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForWC(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as WooCommerceSchemaData | undefined;
    if (!data) {
      throw new Error('woocommerce assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      // Customer
      case 'customer:create': return assembleCreateOrUpdate('customer', null, resolvedOutbound, data);
      case 'customer:update': return assembleCreateOrUpdate('customer', identity, resolvedOutbound, data);
      case 'customer:get':    return assembleGet('customer', identity);
      case 'customer:getAll': return assembleGetAll('customer', resolvedOutbound, data);
      // Product
      case 'product:create':  return assembleCreateOrUpdate('product', null, resolvedOutbound, data);
      case 'product:update':  return assembleCreateOrUpdate('product', identity, resolvedOutbound, data);
      case 'product:get':     return assembleGet('product', identity);
      case 'product:getAll':  return assembleGetAll('product', resolvedOutbound, data);
      // Order
      case 'order:create':    return assembleCreateOrUpdate('order', null, resolvedOutbound, data);
      case 'order:update':    return assembleCreateOrUpdate('order', identity, resolvedOutbound, data);
      case 'order:get':       return assembleGet('order', identity);
      case 'order:getAll':    return assembleGetAll('order', resolvedOutbound, data);
      // Trigger
      case 'trigger:webhook': return assembleWebhook();
      default:
        throw new UnsupportedOperationError('woocommerce', profile.resource, profile.operation);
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
      case 'customer:create': case 'customer:update':
      case 'product:create':  case 'product:update':
      case 'order:create':    case 'order:update':
        return [parseEntityResponse(inner)];

      case 'customer:get':
      case 'product:get':
      case 'order:get':
        return [parseEntityResponse(inner)];

      case 'customer:getAll':
      case 'product:getAll':
      case 'order:getAll':
        return parseEntityList(inner);

      case 'trigger:webhook':
        return parseWebhookUpdate(inner);

      default:
        return [];
    }
  },

  /**
   * Pagination — extract next-page cursor from WC response headers
   * (X-WP-Total / X-WP-TotalPages). Adapter consumes the meta.headers
   * passed by the executor; if currentPage < totalPages, returns next
   * page cursor JSON-encoded `{p, l, s: 'woocommerce'}`.
   *
   * NOTE: pre-Fase 29.4 executor does NOT yet surface response headers;
   * this method returns null gracefully when meta.headers absent (legacy
   * flow does manual page loop). Fase 29.4 wires header-based cursor.
   */
  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (profile.resource === 'trigger') return null;
    if (!rawResponse || typeof rawResponse !== 'object') return null;
    const env = rawResponse as Record<string, unknown>;
    const meta = (env.meta || {}) as Record<string, unknown>;
    const headers = (meta.headers || {}) as Record<string, unknown>;

    const totalPages = parseInt(String(headers['x-wp-totalpages'] ?? headers['X-WP-TotalPages'] ?? ''), 10);
    const currentPage = typeof meta.page === 'number'
      ? meta.page
      : parseInt(String(meta.page ?? '1'), 10);
    const limit = typeof meta.per_page === 'number'
      ? meta.per_page
      : parseInt(String(meta.per_page ?? '50'), 10);

    if (!Number.isFinite(totalPages) || !Number.isFinite(currentPage)) return null;
    if (currentPage >= totalPages) return null;
    return JSON.stringify({ p: currentPage + 1, l: limit, s: 'woocommerce' });
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'resource', 'operation', 'apiMethod',
  'useExactFieldNames',
  'cursor', 'limit', 'returnAll', 'page', 'per_page',
]);

function partitionBody(
  resolvedOutbound: Record<string, unknown>,
): { body: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) continue;
    body[key] = value;
  }
  return { body };
}

function requireFieldsContext(
  data: WooCommerceSchemaData,
  op:   string,
): { fields: WooCommerceFieldDescriptor[]; fieldNames: Set<string> } {
  if (!data.fields || data.fields.length === 0) {
    throw new Error(
      `woocommerce ${op}: missing fields in serviceSchemaSnapshot — re-discover with resource+operation`,
    );
  }
  return {
    fields:     data.fields,
    fieldNames: new Set(data.fields.map((f) => f.name)),
  };
}

/**
 * Filter resolvedOutbound to schema-known fields (drift safety) + transform
 * WC-specific shapes:
 *   · `categories` array of stringIds → array of {id: number}
 *   · Other arrays + objects pass through (line_items/images/meta_data/etc.)
 */
function buildEntityBody(
  resolvedOutbound: Record<string, unknown>,
  fieldNames: Set<string>,
): Record<string, unknown> {
  const { body } = partitionBody(resolvedOutbound);
  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === 'id') continue;  // identity locator, not body
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    if (key === 'categories' && Array.isArray(value)) {
      validBody[key] = value.map((c) => {
        if (c && typeof c === 'object' && 'id' in c) return c;
        const n = typeof c === 'number' ? c : parseInt(String(c), 10);
        return Number.isFinite(n) ? { id: n } : c;
      });
      continue;
    }
    validBody[key] = value;
  }
  return validBody;
}

function assembleCreateOrUpdate(
  resource:        'customer' | 'product' | 'order',
  identity:        AssembleRequestInput['identity'] | null,
  resolvedOutbound: Record<string, unknown>,
  data:             WooCommerceSchemaData,
): Record<string, unknown> {
  const isUpdate = identity !== null;
  const opLabel = `${resource}:${isUpdate ? 'update' : 'create'}`;
  const { fieldNames } = requireFieldsContext(data, opLabel);
  const endpointSegment = RESOURCE_ENDPOINTS[resource];

  const body = buildEntityBody(resolvedOutbound, fieldNames);

  if (isUpdate) {
    if (identity!.kind !== 'externalId') {
      throw new Error(`woocommerce ${opLabel}: requires externalId identity (got '${identity!.kind}')`);
    }
    const entityId = identity!.value;
    if (entityId === undefined || entityId === null || entityId === '') {
      throw new Error(`woocommerce ${opLabel}: identity.value (entityId) is empty`);
    }
    return {
      resource,
      operation: 'update',
      endpoint: `/${endpointSegment}/${entityId}`,
      httpMethod: 'PUT',
      entityId: String(entityId),
      body,
      useExactFieldNames: true,
    };
  }

  // Create-specific required field checks (paridad executor pre-Fase 29):
  //   customer:create requires email
  //   product:create  requires name
  //   order:create    requires line_items (per Fase 29.1 schema)
  if (resource === 'customer' && !body.email) {
    throw new Error('woocommerce customer:create: email is required');
  }
  if (resource === 'product' && !body.name) {
    throw new Error('woocommerce product:create: name is required');
  }
  if (resource === 'order') {
    const li = body.line_items;
    if (!Array.isArray(li) || li.length === 0) {
      throw new Error('woocommerce order:create: line_items array is required and non-empty');
    }
  }

  return {
    resource,
    operation: 'create',
    endpoint: `/${endpointSegment}`,
    httpMethod: 'POST',
    body,
    useExactFieldNames: true,
  };
}

function assembleGet(
  resource: 'customer' | 'product' | 'order',
  identity: AssembleRequestInput['identity'],
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(`woocommerce ${resource}:get: requires externalId identity (got '${identity.kind}')`);
  }
  const entityId = identity.value;
  if (entityId === undefined || entityId === null || entityId === '') {
    throw new Error(`woocommerce ${resource}:get: identity.value (entityId) is empty`);
  }
  const endpointSegment = RESOURCE_ENDPOINTS[resource];
  return {
    resource,
    operation: 'get',
    endpoint: `/${endpointSegment}/${entityId}`,
    httpMethod: 'GET',
    entityId: String(entityId),
    useExactFieldNames: true,
  };
}

function assembleGetAll(
  resource:        'customer' | 'product' | 'order',
  resolvedOutbound: Record<string, unknown>,
  data:             WooCommerceSchemaData,
): Record<string, unknown> {
  const { fieldNames } = requireFieldsContext(data, `${resource}:getAll`);
  const endpointSegment = RESOURCE_ENDPOINTS[resource];

  // Build queryParams — schema-known fields + cursor pagination
  const queryParams: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) continue;
    if (!fieldNames.has(key)) continue;
    if (value === undefined || value === null || value === '') continue;
    queryParams[key] = value;
  }

  // Cursor parsing (paridad cross-fase pattern Fase 15.6 M.4 service-tag)
  const cursor = parseCursor(resolvedOutbound.cursor);
  if (cursor) {
    if (cursor.s !== 'woocommerce') {
      throw new Error(
        `woocommerce ${resource}:getAll: cursor service-tag mismatch — expected 'woocommerce', got '${cursor.s}'.`,
      );
    }
    if (typeof cursor.p === 'number' && cursor.p >= 1) queryParams.page = cursor.p;
    if (typeof cursor.l === 'number' && cursor.l >= 1) queryParams.per_page = cursor.l;
  } else {
    if (typeof resolvedOutbound.page === 'number' || typeof resolvedOutbound.page === 'string') {
      queryParams.page = resolvedOutbound.page;
    }
    if (typeof resolvedOutbound.per_page === 'number' || typeof resolvedOutbound.per_page === 'string') {
      queryParams.per_page = resolvedOutbound.per_page;
    } else if (typeof resolvedOutbound.limit === 'number' || typeof resolvedOutbound.limit === 'string') {
      queryParams.per_page = resolvedOutbound.limit;
    }
  }

  return {
    resource,
    operation: 'getAll',
    endpoint: `/${endpointSegment}`,
    httpMethod: 'GET',
    queryParams,
    useExactFieldNames: true,
  };
}

function assembleWebhook(): Record<string, unknown> {
  return {
    resource: 'trigger',
    operation: 'webhook',
    useExactFieldNames: true,
  };
}

/**
 * Parse cursor JSON shape `{p, l, s}`. Returns null when cursor absent
 * o malformed.
 */
function parseCursor(raw: unknown): { p?: number; l?: number; s?: string } | null {
  if (!raw) return null;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as any;
    return null;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Parse single-entity response (create/update/get).
 *
 * WC API shape: `{id, ...all_fields}`. Identity Path A captura
 * `response.id` (numeric) → externalId String.
 */
function parseEntityResponse(inner: unknown): ParsedResponseItem {
  if (typeof inner !== 'object' || inner === null) {
    return { fields: {}, identity: null, raw: inner };
  }
  const r = inner as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  // Identity capture from response.id (numeric integer per WC convention)
  const idRaw = r.id;
  if (idRaw !== undefined && idRaw !== null && idRaw !== '') {
    if (typeof idRaw === 'number' || typeof idRaw === 'string') {
      const externalId = String(idRaw);
      fields._externalId = externalId;
      identity = { externalId };
    }
  }

  // Surface flat top-level fields
  for (const [k, v] of Object.entries(r)) {
    fields[k] = v;
  }

  return { fields, identity, raw: inner };
}

/**
 * Parse entity-list response (getAll).
 *
 * WC API shape: array of entity objects. Each item parsed as
 * single-entity response (with identity capture). Pagination metadata
 * lives in response headers (X-WP-Total / X-WP-TotalPages) — not in body
 * — captured by `extractContinuationToken` separately.
 */
function parseEntityList(inner: unknown): ParsedResponseItem[] {
  if (!Array.isArray(inner)) return [];
  return inner.map((item) => parseEntityResponse(item));
}

/**
 * Parse `trigger:webhook` payload.
 *
 * WC sends webhook POST con headers (X-WC-Webhook-Topic discriminates
 * entity+action) + JSON body (the entity object). Each delivery contains
 * ONE event (single entity) — flatten al ParsedResponseItem array of 1.
 *
 * Fields surfaced for inbound bindings:
 *   · topic    — full topic string (e.g. "order.updated")
 *   · entity   — parsed entity ('customer'/'product'/'order'/'coupon')
 *   · action   — parsed action ('created'/'updated'/'deleted')
 *   · id       — entity ID from body
 *   · source   — store URL (X-WC-Webhook-Source header)
 *   · signature — X-WC-Webhook-Signature header (base64 HMAC)
 *   · delivery_id — X-WC-Webhook-Delivery-ID UUID
 *   · raw payload via item.raw
 *
 * Signature verification is OUT OF SCOPE here — adapter parser surfaces
 * the signature field for the trigger receiver layer (Fase 29.5) to
 * verify via `verifyWooCommerceSignature` before dispatching.
 */
export function parseWebhookUpdate(payload: unknown): ParsedResponseItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as Record<string, any>;

  const headers = (p.headers || {}) as Record<string, string>;
  const body = (p.body !== undefined ? p.body : p) as Record<string, unknown>;

  const topicRaw =
    headers['x-wc-webhook-topic'] ||
    headers['X-WC-Webhook-Topic'] ||
    p.topic ||
    p.event ||
    'unknown';

  const topic = discriminateWebhookTopic(topicRaw);
  const parsed = parseWebhookTopic(topicRaw);

  const fields: Record<string, unknown> = {
    topic:  String(topicRaw),
    entity: parsed?.entity ?? '',
    action: parsed?.action ?? '',
  };

  const entityId = body && typeof body === 'object' ? (body as any).id : undefined;
  if (typeof entityId === 'number' || typeof entityId === 'string') {
    fields.id = entityId;
  }

  const source =
    headers['x-wc-webhook-source'] ||
    headers['X-WC-Webhook-Source'];
  if (typeof source === 'string') fields.source = source;

  const sig =
    headers['x-wc-webhook-signature'] ||
    headers['X-WC-Webhook-Signature'];
  if (typeof sig === 'string') fields.signature = sig;

  const deliveryId =
    headers['x-wc-webhook-delivery-id'] ||
    headers['X-WC-Webhook-Delivery-ID'];
  if (typeof deliveryId === 'string') fields.delivery_id = deliveryId;

  // Surface payload top-level fields (entity object) for inbound bindings
  if (body && typeof body === 'object') {
    for (const [k, v] of Object.entries(body)) {
      // Don't overwrite system fields
      if (fields[k] === undefined) fields[k] = v;
    }
  }

  // _topic discriminator for downstream routing
  fields._topic = topic;

  return [{ fields, identity: null, raw: body }];
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function woocommerceIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return woocommerceHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

// Re-exports útiles para Fase 29.3 UI + 29.4 executor + tests
export {
  discriminateWebhookTopic,
  parseWebhookTopic,
};

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(woocommerceHandshakeAdapter);
