// lib/executors/services/stripe.executor.ts
// ============================================================================
// Stripe Executor — balance, charges, coupons, customers, cards, sources,
// tokens, meter events
//
// Fase 21.4 — Hardened para handshake paradigm. Dual dispatch:
//
//   Handshake-driven (Fase 21.2 adapter, schema-aware):
//     · <Entity>:create → POST /v1/<plural>          (reciprocal, Path A capture)
//     · <Entity>:update → POST /v1/<plural>/{id}     (sparse merge nativo)
//     · <Entity>:list   → GET  /v1/<plural>?limit&starting_after (cursor batch)
//
//   Legacy n8n-shape (preserved, governed-only post-21.0 reclassification):
//     · :create / :update / :get / :getAll / :delete
//     · :add / :remove (customerCard verbs)
//
// Detection: el adapter Fase 21.2 dispatchea con resource = TitleCase entity
// name (Customer, Charge, ...) y operation ∈ {create, update, list}. Legacy
// callers usan resource = lowercase (customer, charge, ...) y nombres
// históricos.
//
// Idempotency-Key UUID v4 (POST/PUT)
// ──────────────────────────────────
// Stripe nativa Idempotency-Key header — auto-generamos UUID v4 fresco
// per call para POST (handshake create + update). Stripe deduplicates por
// header dentro de 24h window — safe retry semantics.
//
// Identity capture (entity:create)
// ──────────────────────────────
// Stripe retorna el entity completo en el response body con `id` directo
// (vs QB nested response.<Entity>.Id). Adapter parseEntityMutationResponse
// extrae `id` post-create con spoof detection (idPrefix mismatch).
//
// Sparse update nativo (entity:update)
// ──────────────────────────────
// Stripe POST `/v1/customers/{id}` con body parcial es sparse merge nativo
// (vs QB requires SyncToken). Caller envía sólo campos a modificar — sin
// pre-fetch obligatorio (vs QB executor Fase 20.4).
//
// Stripe-Version pinning + Stripe-Account (Connect)
// ─────────────────────────────────────────────────
// Headers `Stripe-Version` (default 2024-04-10) + opt `Stripe-Account`
// (Connect platform mode) propagados desde credentials via stripeAuthHeaders
// del schema layer (Fase 21.1). Reuse DRY.
//
// Legacy contract gating (lección 17.6 B.2)
// ─────────────────────────────────────────
// Las 24 ops legacy (incluyendo los 3 get singletons + balance:get
// reclasificados a governed en Fase 21.0) requieren contract='governed'
// explícito. assertLegacyGovernedOrThrow lo verifica antes de dispatch.
//
// Form-urlencoded body
// ────────────────────
// Stripe API expects `application/x-www-form-urlencoded` con bracket
// dot-notation (`metadata[order_id]=abc`). Reusamos `encodeFormBody`
// del adapter Fase 21.2 (DRY) en lugar de mantener helper local.
// ============================================================================

import { randomUUID } from 'crypto';
import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';
import {
  STRIPE_API_BASE,
  getSecretKey,
  getStripeAccount,
  isValidSecretKey,
  isValidStripeAccount,
  stripeAuthHeaders,
} from '@/lib/services/stripe/schema';
import { encodeFormBody } from '@/lib/handshake/adapters/stripe';

// ============================================================================
// CATALOG — supportedOperations + defaultContractPerOperation
// ============================================================================

const HANDSHAKE_ENTITIES: ReadonlySet<string> = new Set([
  'Customer', 'Charge', 'Coupon', 'MeterEvent', 'Token',
]);
const HANDSHAKE_OPS: ReadonlySet<string> = new Set(['create', 'update', 'list']);

function isHandshakeOp(resource: string, operation: string): boolean {
  return HANDSHAKE_ENTITIES.has(resource) && HANDSHAKE_OPS.has(operation);
}

const HANDSHAKE_KEYS: ReadonlyArray<string> = (() => {
  const keys: string[] = [];
  for (const e of HANDSHAKE_ENTITIES) {
    // Customer/Charge/Coupon support all 3 ops; MeterEvent + Token only :create
    keys.push(`${e}:create`);
    if (e !== 'MeterEvent' && e !== 'Token') {
      keys.push(`${e}:update`, `${e}:list`);
    }
  }
  return keys;
})();

type ContractTone = 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';

const HANDSHAKE_DEFAULTS: Record<string, ContractTone> = (() => {
  const out: Record<string, ContractTone> = {};
  for (const key of HANDSHAKE_KEYS) {
    const [entity, op] = key.split(':') as [string, string];
    if (op === 'create') {
      // MeterEvent stream → outbound, otros → reciprocal
      out[key] = entity === 'MeterEvent' ? 'outbound' : 'reciprocal';
    } else if (op === 'update') {
      out[key] = 'outbound';
    } else {
      out[key] = 'inbound';
    }
  }
  return out;
})();

const LEGACY_OPS: ReadonlyArray<string> = [
  'balance:get',
  'charge:create', 'charge:get', 'charge:getAll', 'charge:update',
  'coupon:create', 'coupon:getAll',
  'customer:create', 'customer:delete', 'customer:get', 'customer:getAll', 'customer:update',
  'customerCard:add', 'customerCard:get', 'customerCard:remove',
  'meterEvent:create',
  'source:create', 'source:delete', 'source:get',
  'token:create',
];

const LEGACY_DEFAULTS: Record<string, ContractTone> = {
  // Balance — cash position snapshot (no params, governed)
  'balance:get': 'governed',

  // Charge — payment events
  'charge:create': 'reciprocal',
  'charge:update': 'reciprocal',
  'charge:get':    'governed',
  'charge:getAll': 'inbound',

  // Coupon
  'coupon:create': 'reciprocal',
  'coupon:getAll': 'inbound',

  // Customer
  'customer:create': 'reciprocal',
  'customer:update': 'reciprocal',
  'customer:get':    'governed',
  'customer:getAll': 'inbound',
  'customer:delete': 'governed',

  // CustomerCard — id-only ops
  'customerCard:add':    'governed',
  'customerCard:get':    'governed',
  'customerCard:remove': 'governed',

  // MeterEvent — usage event
  'meterEvent:create': 'outbound',

  // Source — legacy payment method
  'source:create': 'governed',
  'source:delete': 'governed',
  'source:get':    'governed',

  // Token — card tokenization
  'token:create': 'outbound',
};

// ============================================================================
// LEGACY CONTRACT GATING (lección 17.6 B.2)
// ============================================================================

const LEGACY_OPS_GOVERNED_ONLY: ReadonlySet<string> = new Set(LEGACY_OPS);

function assertLegacyGovernedOrThrow(
  opKey:    string,
  contract: string | undefined,
): void {
  if (!LEGACY_OPS_GOVERNED_ONLY.has(opKey)) return;
  if (contract === 'governed') return;
  throw new Error(
    `Stripe: legacy operation "${opKey}" requires contract='governed' ` +
    `(got '${contract ?? 'undefined'}'). Legacy paths bypass schema-aware ` +
    `assembly + Idempotency-Key generation + Stripe-Version pinning. Use ` +
    `handshake-driven equivalent (<Entity>:create/update/list with TitleCase ` +
    `resource) for non-governed contracts, or escalate the action type to ` +
    `'governed' explicitly.`,
  );
}

// ============================================================================
// EXECUTOR
// ============================================================================

export const stripeExecutor: ServiceExecutor = {
  name: 'Stripe',

  supportedOperations: [...LEGACY_OPS, ...HANDSHAKE_KEYS],
  supportedContracts:  ['governed', 'reciprocal', 'inbound', 'outbound'],
  defaultContractPerOperation: { ...LEGACY_DEFAULTS, ...HANDSHAKE_DEFAULTS },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials, idempotencyKey } = request;
    const opKey = `${resource}:${operation}`;

    // ── Handshake-driven path (TitleCase entity + create|update|list) ──
    if (isHandshakeOp(resource, operation)) {
      switch (operation) {
        case 'create': return await handleHandshakeCreate(parameters, credentials, idempotencyKey);
        case 'update': return await handleHandshakeUpdate(parameters, credentials, idempotencyKey);
        case 'list':   return await handleHandshakeList(parameters, credentials);
      }
    }

    // ── Legacy path — governance-gated ────────────────────────────────
    try {
      assertLegacyGovernedOrThrow(opKey, (request as any).contract);
    } catch (e: any) {
      return { success: false, error: e?.message ?? 'Unknown error' };
    }

    switch (opKey) {
      // Balance
      case 'balance:get': return await stripeFetchLegacy('GET', '/balance', credentials);

      // Charges
      case 'charge:create':  return await createChargeLegacy(parameters, credentials);
      case 'charge:get':     return await stripeFetchLegacy('GET', `/charges/${parameters.chargeId}`, credentials);
      case 'charge:getAll':  return await listResourceLegacy('/charges', parameters, credentials);
      case 'charge:update':  return await stripePostLegacy(`/charges/${parameters.chargeId}`, parameters.updateFields || {}, credentials);

      // Coupons
      case 'coupon:create':  return await stripePostLegacy('/coupons', parameters, credentials);
      case 'coupon:getAll':  return await listResourceLegacy('/coupons', parameters, credentials);

      // Customers
      case 'customer:create': return await stripePostLegacy('/customers', parameters, credentials);
      case 'customer:delete': return await stripeFetchLegacy('DELETE', `/customers/${parameters.customerId}`, credentials);
      case 'customer:get':    return await stripeFetchLegacy('GET', `/customers/${parameters.customerId}`, credentials);
      case 'customer:getAll': return await listResourceLegacy('/customers', parameters, credentials);
      case 'customer:update': return await stripePostLegacy(`/customers/${parameters.customerId}`, parameters.updateFields || {}, credentials);

      // Customer Cards
      case 'customerCard:add':    return await addCardLegacy(parameters, credentials);
      case 'customerCard:get':    return await stripeFetchLegacy('GET', `/customers/${parameters.customerId}/sources/${parameters.cardId}`, credentials);
      case 'customerCard:remove': return await stripeFetchLegacy('DELETE', `/customers/${parameters.customerId}/sources/${parameters.cardId}`, credentials);

      // Meter Events
      case 'meterEvent:create': return await stripePostLegacy('/billing/meter_events', parameters, credentials);

      // Sources
      case 'source:create': return await stripePostLegacy('/sources', parameters, credentials);
      case 'source:delete': return await stripeFetchLegacy('DELETE', `/customers/${parameters.customerId}/sources/${parameters.sourceId}`, credentials);
      case 'source:get':    return await stripeFetchLegacy('GET', `/sources/${parameters.sourceId}`, credentials);

      // Tokens
      case 'token:create': return await createTokenLegacy(parameters, credentials);

      default:
        return { success: false, error: `Stripe: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const key = getSecretKey(credentials);
      if (!isValidSecretKey(key)) {
        return { success: false, error: 'Stripe: missing or invalid secret key (expected sk_live_* or sk_test_*)' };
      }
      const account = getStripeAccount(credentials);
      if (account && !isValidStripeAccount(account)) {
        return { success: false, error: `Stripe: invalid Stripe-Account '${account}' (expected acct_*)` };
      }
      const res = await stripeFetchHandshake('GET', '/v1/balance', undefined, credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error?.message ?? 'unknown' };
    }
  },
};

// ============================================================================
// HTTP PLUMBING — handshake path (uses schema layer auth helpers)
// ============================================================================

interface HandshakeFetchOptions {
  /** UUID v4 for POST/PUT idempotency. Auto-generated en handshake handlers. */
  idempotencyKey?: string;
  /** Form-urlencoded body string (from encodeFormBody) — POST/PUT only. */
  body?: string;
}

/**
 * Stripe REST request wrapper for handshake handlers. Uses
 * `stripeAuthHeaders` from schema layer (Bearer + Stripe-Version + opt
 * Stripe-Account + opt Idempotency-Key). DRY — defense-in-depth via
 * pre-checks: realmId-equivalent (account format) + secret key format.
 */
async function stripeFetchHandshake(
  method:  string,
  path:    string,
  qs:      string | undefined,
  creds:   ResolvedCredentials,
  options: HandshakeFetchOptions = {},
): Promise<ExecuteResponse> {
  const key = getSecretKey(creds);
  if (!isValidSecretKey(key)) {
    return { success: false, error: 'Stripe: missing or invalid secret key' };
  }
  const account = getStripeAccount(creds);
  if (account && !isValidStripeAccount(account)) {
    return { success: false, error: `Stripe: invalid Stripe-Account '${account}'` };
  }

  try {
    const url = `${STRIPE_API_BASE}${path.replace(/^\/v1/, '')}${qs ? '?' + qs : ''}`;
    const headers = stripeAuthHeaders(creds, options.idempotencyKey);
    if (method === 'POST' || method === 'PUT') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      init.body = options.body;
    }

    const res = await retryFetch(url, init);
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const err = (data as any)?.error;
      const msg = err?.message || err?.code || `HTTP ${res.status}`;
      return { success: false, error: `Stripe API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Stripe request failed: ${error?.message ?? 'unknown'}` };
  }
}

// ============================================================================
// HANDSHAKE OPERATIONS — schema-aware, Idempotency-Key, Path A
// ============================================================================

/**
 * `<Entity>:create` — POST /v1/<plural> form-urlencoded con Idempotency-Key
 * UUID v4. Surface `meta.externalId = response.id` Path A capture.
 *
 * Adapter envía: { resource, operation, apiVersion, method='POST', path,
 * body, encoding='form', requiresIdempotency=true, useExactFieldNames }.
 */
async function handleHandshakeCreate(
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
  envelopeKey?: string | null,
): Promise<ExecuteResponse> {
  if (typeof params.path !== 'string' || !params.path) {
    return { success: false, error: 'Stripe create: path is required' };
  }
  if (!params.body || typeof params.body !== 'object') {
    return { success: false, error: 'Stripe create: body is required' };
  }

  const formBody = encodeFormBody(params.body as Record<string, unknown>);
  // EX.4 — prefer the wrapper's envelope key over a fresh UUID. Same
  // logical execution → same Stripe Idempotency-Key across any retry
  // from delegate.ts withRetry. Falls back to randomUUID for direct
  // callers that bypass the wrapper (legacy paths, internal tests).
  const result = await stripeFetchHandshake('POST', params.path, undefined, creds, {
    idempotencyKey: envelopeKey ?? randomUUID(),
    body: formBody,
  });

  if (!result.success) return result;

  const idRaw = (result.data as any)?.id;
  const externalId = typeof idRaw === 'string' && idRaw.length > 0 ? idRaw : undefined;

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      ...(externalId ? { externalId } : {}),
      entity: params.resource,
    },
  };
}

/**
 * `<Entity>:update` — POST /v1/<plural>/{id} form-urlencoded sparse body
 * con Idempotency-Key UUID v4. Stripe sparse merge nativo (vs QB SyncToken).
 *
 * Adapter envía: { resource, operation, apiVersion, method='POST', path,
 * body, encoding='form', requiresIdempotency=true }.
 */
async function handleHandshakeUpdate(
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
  envelopeKey?: string | null,
): Promise<ExecuteResponse> {
  if (typeof params.path !== 'string' || !params.path) {
    return { success: false, error: 'Stripe update: path is required' };
  }
  if (!params.body || typeof params.body !== 'object') {
    return { success: false, error: 'Stripe update: body is required' };
  }

  const formBody = encodeFormBody(params.body as Record<string, unknown>);
  // EX.4 — see handleHandshakeCreate; same propagation logic.
  const result = await stripeFetchHandshake('POST', params.path, undefined, creds, {
    idempotencyKey: envelopeKey ?? randomUUID(),
    body: formBody,
  });

  if (!result.success) return result;

  const idRaw = (result.data as any)?.id;
  const externalId = typeof idRaw === 'string' && idRaw.length > 0 ? idRaw : undefined;

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      ...(externalId ? { externalId } : {}),
      entity: params.resource,
    },
  };
}

/**
 * `<Entity>:list` — GET /v1/<plural>?limit&starting_after.
 *
 * Adapter envía: { resource, operation, apiVersion, method='GET', path,
 * qs, limit, startingAfter?, useExactFieldNames }. Surface
 * `meta.limit` y `meta.startingAfter` para extractContinuationToken.
 *
 * No Idempotency-Key (read-only GET).
 */
async function handleHandshakeList(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.path !== 'string' || !params.path) {
    return { success: false, error: 'Stripe list: path is required' };
  }
  if (typeof params.qs !== 'string' || !params.qs) {
    return { success: false, error: 'Stripe list: qs (query string) is required' };
  }

  const result = await stripeFetchHandshake('GET', params.path, params.qs, creds);

  if (!result.success) return result;

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      entity:        params.resource,
      limit:         typeof params.limit === 'number' ? params.limit : undefined,
      startingAfter: typeof params.startingAfter === 'string' ? params.startingAfter : undefined,
    },
  };
}

// ============================================================================
// LEGACY OPERATIONS — preserved (governed-only post-21.4)
// ============================================================================

function authHeadersLegacy(creds: ResolvedCredentials): Record<string, string> {
  return {
    Authorization:  `Bearer ${getSecretKey(creds)}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
}

/**
 * Legacy form encoder — preserved for non-handshake ops. Note: filtra
 * undefined/null/empty (vs `encodeFormBody` shared en handshake path
 * que preserva null como empty value). Diferencia mantenida por
 * backwards-compat con n8n shape.
 */
function encodeFormLegacy(obj: Record<string, any>, prefix = ''): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null || value === '') continue;
    const fullKey = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === 'object' && !Array.isArray(value)) {
      parts.push(encodeFormLegacy(value, fullKey));
    } else {
      parts.push(`${encodeURIComponent(fullKey)}=${encodeURIComponent(String(value))}`);
    }
  }
  return parts.filter(Boolean).join('&');
}

async function stripeFetchLegacy(
  method: string,
  path: string,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${STRIPE_API_BASE}${path}`, {
      method,
      headers: authHeadersLegacy(creds),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = (data as any).error?.message || JSON.stringify(data);
      return { success: false, error: `Stripe API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Stripe request failed: ${error.message}` };
  }
}

async function stripePostLegacy(
  path: string,
  body: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${STRIPE_API_BASE}${path}`, {
      method: 'POST',
      headers: authHeadersLegacy(creds),
      body: encodeFormLegacy(body),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = (data as any).error?.message || JSON.stringify(data);
      return { success: false, error: `Stripe API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Stripe request failed: ${error.message}` };
  }
}

async function listResourceLegacy(
  path:   string,
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 100 : (params.limit || 10);
  const qs = `?limit=${limit}`;
  return stripeFetchLegacy('GET', `${path}${qs}`, creds);
}

async function createChargeLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body: Record<string, any> = {
    amount: params.amount,
    currency: params.currency || 'usd',
  };
  if (params.source)       body.source = params.source;
  if (params.customer)     body.customer = params.customer;
  if (params.description)  body.description = params.description;
  if (params.metadata)     body.metadata = params.metadata;
  if (params.receiptEmail) body.receipt_email = params.receiptEmail;

  return stripePostLegacy('/charges', body, creds);
}

async function addCardLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.customerId) return { success: false, error: 'customerId is required' };
  const body: Record<string, any> = { source: params.token || params.source };
  return stripePostLegacy(`/customers/${params.customerId}/sources`, body, creds);
}

async function createTokenLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body: Record<string, any> = {
    card: {
      number:    params.number,
      exp_month: params.expMonth,
      exp_year:  params.expYear,
      cvc:       params.cvc,
    },
  };
  return stripePostLegacy('/tokens', body, creds);
}

// Re-export for tests
export { encodeFormLegacy };
