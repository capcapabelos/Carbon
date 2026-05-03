// lib/executors/services/woocommerce.executor.ts
// ═══════════════════════════════════════════════════════════════════
// WooCommerce Executor — Fase 29.4 (Executor wiring)
// WooCommerce REST API v3 (https://woocommerce.github.io/woocommerce-rest-api-docs)
//
// Reclassification Fase 29.0
// ──────────────────────────
// 13 handshake-driven ops (12 CRUD + 1 trigger:webhook) + 3 governed
// deletes — paridad QB Fase 20 + Stripe Fase 21 entity-catalog static.
//
// Handshake wiring (Fase 29.4)
// ────────────────────────────
// El executor acepta payloads tanto del legacy node descriptor como del
// handshake adapter (Fase 29.2). Detection vía `params.useExactFieldNames`:
//
//   · `useExactFieldNames === true` (handshake mode):
//     - `params.endpoint`    — `/customers`, `/customers/{id}`, etc.
//                              (resolved by adapter Fase 29.2 with entityId)
//     - `params.httpMethod`  — POST/GET/PUT
//     - `params.body`        — JSON body (POST/PUT only)
//     - `params.queryParams` — `{per_page, page, search, etc}` (GET only)
//     - El executor URL-routes + fetches sin re-build (paridad WhatsApp
//       28.4 metaBody pattern, WC variant URL-aware)
//     - **Cursor via response headers** — captures X-WP-Total +
//       X-WP-TotalPages para que adapter `extractContinuationToken`
//       pueda emit next-page cursor
//
//   · default (legacy n8n shape):
//     - body fields camelCase (customerId/productId/orderId for identity,
//       additionalFields nested, line_items array)
//     - executor builds entity-specific body inline (paridad pre-Fase 29
//       behavior — preserved sin breaking change)
//     - Manual page loop (returnAll true) — pre-existing behavior
//
// Identity capture
// ────────────────
// Cloud API native shape: `response.id` numeric integer (wp_post_id).
// Adapter parser cast `String(id)` → externalId. NO envelope hints
// necesarios (paridad Telegram + WhatsApp).
//
// Cursor pagination
// ─────────────────
// Pre-Fase 29.4 manual page loop con hardcoded per_page=100 (legacy).
// Fase 29.4: handshake-mode surfaces response headers en `meta.headers`
// y `meta.page` / `meta.per_page` para que adapter
// `extractContinuationToken` parse `X-WP-Total` / `X-WP-TotalPages`
// y emit next-page cursor JSON-encoded `{p, l, s: 'woocommerce'}`.
// Legacy returnAll loop preservado para back-compat.
//
// META_KEYS (cross-fase pattern, Fase 22.4 + 28.4)
// ────────────────────────────────────────────────
// Set compartido cross-handler para handshake mode — strip de adapter-
// output keys que NUNCA pertenecen al request shape.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

/**
 * Meta keys NUNCA pertenecen al body/URL/query — strip cross-handler para
 * handshake mode. Includes adapter-output envelope keys (resource/operation/
 * endpoint/httpMethod/body/queryParams/entityId) + handshake flag.
 */
const META_KEYS: ReadonlySet<string> = new Set([
  'resource', 'operation',
  'useExactFieldNames',
  'endpoint', 'httpMethod', 'entityId',
  'body', 'queryParams',
]);

function isHandshakeMode(params: Record<string, any>): boolean {
  return params.useExactFieldNames === true;
}

export const woocommerceExecutor: ServiceExecutor = {
  name: 'WooCommerce',

  supportedOperations: [
    // ── 12 handshake CRUD ops (3 entities × 4 ops cada una) ──
    'customer:create', 'customer:get', 'customer:getAll', 'customer:update',
    'product:create',  'product:get',  'product:getAll',  'product:update',
    'order:create',    'order:get',    'order:getAll',    'order:update',
    // ── 1 handshake trigger ──
    'trigger:webhook',
    // ── 3 governed deletes ──
    'customer:delete', 'product:delete', 'order:delete',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    'customer:create': 'reciprocal',
    'customer:update': 'reciprocal',
    'customer:get':    'inbound',
    'customer:getAll': 'inbound',
    'customer:delete': 'governed',
    'product:create':  'reciprocal',
    'product:update':  'reciprocal',
    'product:get':     'inbound',
    'product:getAll':  'inbound',
    'product:delete':  'governed',
    'order:create':    'reciprocal',
    'order:update':    'reciprocal',
    'order:get':       'inbound',
    'order:getAll':    'inbound',
    'order:delete':    'governed',
    'trigger:webhook': 'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    if (opKey === 'trigger:webhook') return handleWebhook(parameters);

    // Handshake mode dispatcher — adapter-assembled envelope drives URL routing
    if (isHandshakeMode(parameters)) {
      if (resource === 'customer' || resource === 'product' || resource === 'order') {
        if (operation === 'create' || operation === 'update' || operation === 'get' || operation === 'getAll') {
          return handshakeFetch(parameters, credentials);
        }
      }
      // delete is governed only — fall through to legacy below
    }

    // Legacy n8n shape dispatcher
    const entityMap: Record<string, string> = {
      customer: 'customers', product: 'products', order: 'orders',
    };
    const endpoint = entityMap[resource];
    if (!endpoint) return { success: false, error: `WooCommerce: unsupported resource "${resource}"` };

    const idParam = resource === 'customer' ? parameters.customerId
      : resource === 'product' ? parameters.productId
      : parameters.orderId;

    switch (operation) {
      case 'create':  return await createEntity(endpoint, parameters, credentials);
      case 'get':     return await wcFetch('GET', `/${endpoint}/${idParam}`, credentials);
      case 'getAll':  return await getAllEntities(endpoint, parameters, credentials);
      case 'update':  return await updateEntity(endpoint, idParam, parameters, credentials);
      case 'delete':  return await wcFetch('DELETE', `/${endpoint}/${idParam}?force=true`, credentials);
      default:
        return { success: false, error: `WooCommerce: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await wcFetch('GET', '/system_status', credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS — auth + transport
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  const url = (creds.url || creds.siteUrl || '').replace(/\/+$/, '');
  return `${url}/wp-json/wc/v3`;
}

function authHeaders(creds: ResolvedCredentials, includeContentType = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeContentType) headers['Content-Type'] = 'application/json';
  if (!creds.includeCredentialsInQuery) {
    const key = creds.consumerKey || '';
    const secret = creds.consumerSecret || '';
    const encoded = Buffer.from(`${key}:${secret}`).toString('base64');
    headers.Authorization = `Basic ${encoded}`;
  }
  return headers;
}

function appendQueryAuth(creds: ResolvedCredentials, urlWithQs: string): string {
  if (!creds.includeCredentialsInQuery) return urlWithQs;
  const sep = urlWithQs.includes('?') ? '&' : '?';
  const key    = encodeURIComponent(String(creds.consumerKey || ''));
  const secret = encodeURIComponent(String(creds.consumerSecret || ''));
  return `${urlWithQs}${sep}consumer_key=${key}&consumer_secret=${secret}`;
}

function buildQueryString(params: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.join('&');
}

/**
 * Captures relevant X-WP-* response headers para cursor pagination.
 * Adapter `extractContinuationToken` consumes these to emit next-page cursor.
 */
function extractWpHeaders(res: Response): Record<string, string> {
  const out: Record<string, string> = {};
  const total = res.headers.get('x-wp-total') ?? res.headers.get('X-WP-Total');
  const totalPages = res.headers.get('x-wp-totalpages') ?? res.headers.get('X-WP-TotalPages');
  if (total !== null && total !== '') out['x-wp-total'] = total;
  if (totalPages !== null && totalPages !== '') out['x-wp-totalpages'] = totalPages;
  return out;
}

async function wcFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const url = appendQueryAuth(creds, `${getBaseUrl(creds)}${path}`);
    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data as any)?.message || (data as any)?.code || JSON.stringify(data);
      return { success: false, error: `WC API ${res.status}: ${msg}` };
    }
    const wpHeaders = extractWpHeaders(res);
    const meta = Object.keys(wpHeaders).length > 0 ? { headers: wpHeaders } : undefined;
    return meta ? { success: true, data, meta } : { success: true, data };
  } catch (error: any) {
    return { success: false, error: `WC request failed: ${error.message}` };
  }
}

// ============================================================================
// HANDSHAKE MODE — adapter-assembled envelope dispatcher
// ============================================================================

/**
 * Single handshake-mode handler covering all 12 CRUD ops.
 *
 * Adapter (Fase 29.2) produces `{endpoint, httpMethod, body?, queryParams?,
 * entityId?, useExactFieldNames}`. Executor routes the URL + fetches with
 * the assembled body or queryParams. NO re-build — adapter is single
 * source of truth for body/URL shape.
 *
 * Surfaces X-WP-Total / X-WP-TotalPages response headers + page +
 * per_page in `meta` for adapter cursor extraction Fase 29.2:
 * `extractContinuationToken`.
 */
async function handshakeFetch(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const endpoint = params.endpoint;
  const httpMethod = params.httpMethod;

  if (!endpoint || typeof endpoint !== 'string') {
    return { success: false, error: 'WooCommerce (handshake): endpoint is required' };
  }
  if (!httpMethod || typeof httpMethod !== 'string') {
    return { success: false, error: 'WooCommerce (handshake): httpMethod is required' };
  }

  let path = endpoint;
  let bodyToSend: unknown = undefined;
  let pageEcho: number | undefined;
  let perPageEcho: number | undefined;

  if (httpMethod === 'GET') {
    const queryParams = (params.queryParams || {}) as Record<string, unknown>;
    const qs = buildQueryString(queryParams);
    if (qs) path = `${path}?${qs}`;
    if (typeof queryParams.page === 'number' || (typeof queryParams.page === 'string' && queryParams.page !== '')) {
      pageEcho = Number(queryParams.page) || 1;
    } else {
      pageEcho = 1;
    }
    if (typeof queryParams.per_page === 'number' || (typeof queryParams.per_page === 'string' && queryParams.per_page !== '')) {
      perPageEcho = Number(queryParams.per_page) || 50;
    }
  } else if (httpMethod === 'POST' || httpMethod === 'PUT' || httpMethod === 'PATCH') {
    if (params.body && typeof params.body === 'object') {
      bodyToSend = params.body;
    } else {
      return {
        success: false,
        error: `WooCommerce (handshake) ${httpMethod}: body (assembled JSON envelope) is required`,
      };
    }
  }

  const result = await wcFetch(httpMethod.toUpperCase(), path, creds, bodyToSend);

  // Echo page + per_page into meta for adapter cursor
  if (httpMethod === 'GET' && result.success) {
    const existingMeta = (result.meta || {}) as Record<string, unknown>;
    const meta: Record<string, unknown> = { ...existingMeta };
    if (pageEcho !== undefined) meta.page = pageEcho;
    if (perPageEcho !== undefined) meta.per_page = perPageEcho;
    return { ...result, meta };
  }

  return result;
}

// ============================================================================
// LEGACY OPERATIONS (preserve pre-Fase 29 behavior)
// ============================================================================

async function createEntity(endpoint: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body: Record<string, any> = {};

  if (endpoint === 'customers') {
    if (!params.email) return { success: false, error: 'email is required' };
    body.email = params.email;
    Object.assign(body, params.additionalFields || {});
  } else if (endpoint === 'products') {
    if (!params.name) return { success: false, error: 'name is required' };
    body.name = params.name;
    const additional = params.additionalFields || {};
    Object.assign(body, additional);
    if (additional.categories && Array.isArray(additional.categories)) {
      body.categories = additional.categories.map((id: string) => ({ id: parseInt(id) }));
    }
  } else if (endpoint === 'orders') {
    Object.assign(body, params.additionalFields || {});
    if (params.line_items) body.line_items = params.line_items;
  }

  return wcFetch('POST', `/${endpoint}`, creds, body);
}

async function updateEntity(endpoint: string, id: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!id) return { success: false, error: 'ID is required for update' };
  const body = params.updateFields || params.additionalFields || {};
  return wcFetch('PUT', `/${endpoint}/${id}`, creds, body);
}

async function getAllEntities(endpoint: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 100 : (params.limit || 50);
  const filters = params.filters || params.options || {};
  const parts: string[] = [`per_page=${limit}`];

  for (const [k, v] of Object.entries(filters)) {
    if (v !== '' && v !== undefined && v !== 'any') parts.push(`${k}=${encodeURIComponent(String(v))}`);
  }

  const qs = parts.join('&');

  if (params.returnAll) {
    const allItems: any[] = [];
    let page = 1;

    while (true) {
      const result = await wcFetch('GET', `/${endpoint}?${qs}&page=${page}`, creds);
      if (!result.success) return result;
      const items = Array.isArray(result.data) ? result.data : [];
      allItems.push(...items);
      if (items.length < 100) break;
      page++;
    }

    return { success: true, data: allItems, meta: { total: allItems.length } };
  }

  return wcFetch('GET', `/${endpoint}?${qs}`, creds);
}

// ============================================================================
// TRIGGER: WEBHOOK
// ============================================================================
//
// Fase 29.5+ wires HMAC-SHA256 signature verification at trigger receiver
// layer (out of executor scope) consuming `verifyWooCommerceSignature`
// thin wrapper sobre shared `hmacSignatureGuard` Fase 29.2.

function handleWebhook(params: Record<string, any>): ExecuteResponse {
  return {
    success: true,
    data: params.body || params,
    meta: {
      type: 'trigger',
      event: params.headers?.['x-wc-webhook-topic'] || params.event || 'unknown',
      source: params.headers?.['x-wc-webhook-source'],
    },
  };
}

// ============================================================================
// Re-exports — útiles para tests + cross-fase auditoría
// ============================================================================

export { META_KEYS, isHandshakeMode };
