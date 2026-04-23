// lib/executors/services/shopify.executor.ts
// ============================================================================
// Shopify Executor — orders, products, customers, inventory + webhook trigger
// Uses Shopify Admin REST API (2024-01)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const API_VERSION = '2024-01';

export const shopifyExecutor: ServiceExecutor = {
  name: 'Shopify',

  supportedOperations: [
    'order:create', 'order:get', 'order:getAll', 'order:update', 'order:cancel', 'order:close',
    'product:create', 'product:get', 'product:getAll', 'product:update', 'product:delete',
    'customer:get', 'customer:getAll', 'customer:search',
    'inventory:getLevel', 'inventory:adjust', 'inventory:set',
    'trigger:webhook',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'order:create':  return await createOrder(parameters, credentials);
      case 'order:get':     return await shopFetch('GET', `/orders/${parameters.orderId}.json`, credentials);
      case 'order:getAll':  return await getOrders(parameters, credentials);
      case 'order:update':  return await shopFetch('PUT', `/orders/${parameters.orderId}.json`, credentials, { order: parameters.updateFields || {} });
      case 'order:cancel':  return await shopFetch('POST', `/orders/${parameters.orderId}/cancel.json`, credentials);
      case 'order:close':   return await shopFetch('POST', `/orders/${parameters.orderId}/close.json`, credentials);

      case 'product:create': return await createProduct(parameters, credentials);
      case 'product:get':    return await shopFetch('GET', `/products/${parameters.productId}.json`, credentials);
      case 'product:getAll': return await getProducts(parameters, credentials);
      case 'product:update': return await updateProduct(parameters, credentials);
      case 'product:delete': return await shopFetch('DELETE', `/products/${parameters.productId}.json`, credentials);

      case 'customer:get':    return await shopFetch('GET', `/customers/${parameters.customerId}.json`, credentials);
      case 'customer:getAll': return await getCustomers(parameters, credentials);
      case 'customer:search': return await searchCustomers(parameters, credentials);

      case 'inventory:getLevel': return await getInventoryLevel(parameters, credentials);
      case 'inventory:adjust':   return await adjustInventory(parameters, credentials);
      case 'inventory:set':      return await setInventory(parameters, credentials);

      case 'trigger:webhook': return await handleWebhook(parameters);

      default:
        return { success: false, error: `Shopify: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await shopFetch('GET', '/shop.json', credentials);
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
  const shop = creds.shopSubdomain || creds.shop || '';
  const domain = shop.includes('.') ? shop : `${shop}.myshopify.com`;
  return `https://${domain}/admin/api/${API_VERSION}`;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const token = creds.accessToken || creds.token || '';
  return {
    'X-Shopify-Access-Token': token,
    'Content-Type': 'application/json',
  };
}

async function shopFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const res = await fetch(`${getBaseUrl(creds)}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.errors ? JSON.stringify(data.errors) : JSON.stringify(data);
      return { success: false, error: `Shopify ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Shopify request failed: ${error.message}` };
  }
}

// ============================================================================
// ORDER OPERATIONS
// ============================================================================

async function createOrder(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body: any = { line_items: params.line_items || [] };
  if (params.customer) body.customer = params.customer;
  if (params.email) body.email = params.email;
  return shopFetch('POST', '/orders.json', creds, { order: body });
}

async function getOrders(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [`limit=${params.limit || 50}`];
  if (filters.status && filters.status !== 'any') parts.push(`status=${filters.status}`);
  if (filters.financial_status && filters.financial_status !== 'any') parts.push(`financial_status=${filters.financial_status}`);
  if (filters.created_at_min) parts.push(`created_at_min=${filters.created_at_min}`);
  if (filters.created_at_max) parts.push(`created_at_max=${filters.created_at_max}`);

  return shopFetch('GET', `/orders.json?${parts.join('&')}`, creds);
}

// ============================================================================
// PRODUCT OPERATIONS
// ============================================================================

async function createProduct(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };

  const product: any = { title: params.title };
  const additional = params.additionalFields || {};
  if (additional.body_html) product.body_html = additional.body_html;
  if (additional.vendor) product.vendor = additional.vendor;
  if (additional.product_type) product.product_type = additional.product_type;
  if (additional.tags) product.tags = additional.tags;
  if (additional.status) product.status = additional.status;

  return shopFetch('POST', '/products.json', creds, { product });
}

async function getProducts(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return shopFetch('GET', `/products.json?limit=${params.limit || 50}`, creds);
}

async function updateProduct(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.productId) return { success: false, error: 'productId is required' };
  const additional = params.additionalFields || {};
  return shopFetch('PUT', `/products/${params.productId}.json`, creds, { product: { id: params.productId, ...additional } });
}

// ============================================================================
// CUSTOMER OPERATIONS
// ============================================================================

async function getCustomers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  return shopFetch('GET', `/customers.json?limit=${params.limit || 50}`, creds);
}

async function searchCustomers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };
  return shopFetch('GET', `/customers/search.json?query=${encodeURIComponent(params.query)}`, creds);
}

// ============================================================================
// INVENTORY OPERATIONS
// ============================================================================

async function getInventoryLevel(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.inventoryItemId) return { success: false, error: 'inventoryItemId is required' };
  return shopFetch('GET', `/inventory_levels.json?inventory_item_ids=${params.inventoryItemId}`, creds);
}

async function adjustInventory(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.inventoryItemId || !params.locationId) return { success: false, error: 'inventoryItemId and locationId are required' };
  return shopFetch('POST', '/inventory_levels/adjust.json', creds, {
    inventory_item_id: parseInt(params.inventoryItemId),
    location_id: parseInt(params.locationId),
    available_adjustment: params.adjustment || 0,
  });
}

async function setInventory(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.inventoryItemId || !params.locationId) return { success: false, error: 'inventoryItemId and locationId are required' };
  return shopFetch('POST', '/inventory_levels/set.json', creds, {
    inventory_item_id: parseInt(params.inventoryItemId),
    location_id: parseInt(params.locationId),
    available: params.available || 0,
  });
}

// ============================================================================
// TRIGGER: WEBHOOK
// ============================================================================

async function handleWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  return {
    success: true,
    data: params.body || params,
    meta: {
      type: 'trigger',
      event: params.event || params.topic || 'unknown',
      shopDomain: params.headers?.['x-shopify-shop-domain'],
    },
  };
}
