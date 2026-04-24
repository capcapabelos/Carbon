// lib/executors/services/woocommerce.executor.ts
// ============================================================================
// WooCommerce Executor — customers, products, orders + webhook trigger
// Uses WooCommerce REST API v3
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const woocommerceExecutor: ServiceExecutor = {
  name: 'WooCommerce',

  supportedOperations: [
    'customer:create', 'customer:delete', 'customer:get', 'customer:getAll', 'customer:update',
    'product:create', 'product:delete', 'product:get', 'product:getAll', 'product:update',
    'order:create', 'order:delete', 'order:get', 'order:getAll', 'order:update',
    'trigger:webhook',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Customer — ecommerce customer canónico
    'customer:create': 'reciprocal',
    'customer:update': 'reciprocal',
    'customer:get':    'inbound',
    'customer:getAll': 'inbound',
    'customer:delete': 'outbound',

    // Product — catalog canónico
    'product:create': 'reciprocal',
    'product:update': 'reciprocal',
    'product:get':    'inbound',
    'product:getAll': 'inbound',
    'product:delete': 'outbound',

    // Order — transaction pilar
    'order:create': 'reciprocal',
    'order:update': 'reciprocal',
    'order:get':    'inbound',
    'order:getAll': 'inbound',
    'order:delete': 'outbound',

    // Trigger
    'trigger:webhook': 'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const entityMap: Record<string, string> = {
      customer: 'customers', product: 'products', order: 'orders',
    };
    const endpoint = entityMap[resource];

    if (opKey === 'trigger:webhook') return handleWebhook(parameters);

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
// HELPERS
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  const url = (creds.url || creds.siteUrl || '').replace(/\/+$/, '');
  return `${url}/wp-json/wc/v3`;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const key = creds.consumerKey || '';
  const secret = creds.consumerSecret || '';
  const encoded = Buffer.from(`${key}:${secret}`).toString('base64');
  return {
    'Authorization': `Basic ${encoded}`,
    'Content-Type': 'application/json',
  };
}

async function wcFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${getBaseUrl(creds)}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.code || JSON.stringify(data);
      return { success: false, error: `WC API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `WC request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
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
