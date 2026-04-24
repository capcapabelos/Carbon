// lib/executors/services/stripe.executor.ts
// ============================================================================
// Stripe Executor — balance, charges, coupons, customers, cards, sources, tokens, meter events
// Uses Stripe REST API v1
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const BASE_URL = 'https://api.stripe.com/v1';

export const stripeExecutor: ServiceExecutor = {
  name: 'Stripe',

  supportedOperations: [
    'balance:get',
    'charge:create', 'charge:get', 'charge:getAll', 'charge:update',
    'coupon:create', 'coupon:getAll',
    'customer:create', 'customer:delete', 'customer:get', 'customer:getAll', 'customer:update',
    'customerCard:add', 'customerCard:get', 'customerCard:remove',
    'meterEvent:create',
    'source:create', 'source:delete', 'source:get',
    'token:create',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Balance — cash position
    'balance:get': 'inbound',

    // Charge — payment events (factual money movement)
    'charge:create': 'reciprocal',
    'charge:update': 'reciprocal',
    'charge:get':    'inbound',
    'charge:getAll': 'inbound',

    // Coupon — promotional tracking
    'coupon:create': 'reciprocal',
    'coupon:getAll': 'inbound',

    // Customer — canonical billing entity
    'customer:create': 'reciprocal',
    'customer:update': 'reciprocal',
    'customer:get':    'inbound',
    'customer:getAll': 'inbound',
    'customer:delete': 'outbound',

    // CustomerCard — payment method ops (security-sensitive)
    'customerCard:add':    'outbound',
    'customerCard:get':    'governed',
    'customerCard:remove': 'outbound',

    // MeterEvent — usage-based billing event
    'meterEvent:create': 'outbound',

    // Source — legacy payment method
    'source:create': 'outbound',
    'source:delete': 'outbound',
    'source:get':    'governed',

    // Token — card tokenization (security-sensitive)
    'token:create': 'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Balance
      case 'balance:get': return await stripeFetch('GET', '/balance', credentials);

      // Charges
      case 'charge:create':  return await createCharge(parameters, credentials);
      case 'charge:get':     return await stripeFetch('GET', `/charges/${parameters.chargeId}`, credentials);
      case 'charge:getAll':  return await listResource('/charges', parameters, credentials);
      case 'charge:update':  return await stripePost(`/charges/${parameters.chargeId}`, parameters.updateFields || {}, credentials);

      // Coupons
      case 'coupon:create':  return await stripePost('/coupons', parameters, credentials);
      case 'coupon:getAll':  return await listResource('/coupons', parameters, credentials);

      // Customers
      case 'customer:create': return await stripePost('/customers', parameters, credentials);
      case 'customer:delete': return await stripeFetch('DELETE', `/customers/${parameters.customerId}`, credentials);
      case 'customer:get':    return await stripeFetch('GET', `/customers/${parameters.customerId}`, credentials);
      case 'customer:getAll': return await listResource('/customers', parameters, credentials);
      case 'customer:update': return await stripePost(`/customers/${parameters.customerId}`, parameters.updateFields || {}, credentials);

      // Customer Cards
      case 'customerCard:add':    return await addCard(parameters, credentials);
      case 'customerCard:get':    return await stripeFetch('GET', `/customers/${parameters.customerId}/sources/${parameters.cardId}`, credentials);
      case 'customerCard:remove': return await stripeFetch('DELETE', `/customers/${parameters.customerId}/sources/${parameters.cardId}`, credentials);

      // Meter Events
      case 'meterEvent:create': return await stripePost('/billing/meter_events', parameters, credentials);

      // Sources
      case 'source:create': return await stripePost('/sources', parameters, credentials);
      case 'source:delete': return await stripeFetch('DELETE', `/customers/${parameters.customerId}/sources/${parameters.sourceId}`, credentials);
      case 'source:get':    return await stripeFetch('GET', `/sources/${parameters.sourceId}`, credentials);

      // Tokens
      case 'token:create': return await createToken(parameters, credentials);

      default:
        return { success: false, error: `Stripe: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await stripeFetch('GET', '/charges?limit=1', credentials);
      return res.success ? { success: true } : { success: false, error: res.error };
    } catch (error: any) {
      return { success: false, error: `Stripe connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.secretKey || creds.apiKey || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    Authorization: `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/x-www-form-urlencoded',
  };
}

/**
 * Encode an object as x-www-form-urlencoded (Stripe format).
 * Supports nested objects: { card: { number: '...' } } → card[number]=...
 */
function encodeForm(obj: Record<string, any>, prefix = ''): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null || value === '') continue;
    const fullKey = prefix ? `${prefix}[${key}]` : key;
    if (typeof value === 'object' && !Array.isArray(value)) {
      parts.push(encodeForm(value, fullKey));
    } else {
      parts.push(`${encodeURIComponent(fullKey)}=${encodeURIComponent(String(value))}`);
    }
  }
  return parts.filter(Boolean).join('&');
}

async function stripeFetch(
  method: string,
  path: string,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${BASE_URL}${path}`, {
      method,
      headers: authHeaders(creds),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data.error?.message || JSON.stringify(data);
      return { success: false, error: `Stripe API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Stripe request failed: ${error.message}` };
  }
}

async function stripePost(
  path: string,
  body: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers: authHeaders(creds),
      body: encodeForm(body),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data.error?.message || JSON.stringify(data);
      return { success: false, error: `Stripe API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Stripe request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function listResource(
  path: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 100 : (params.limit || 10);
  const qs = `?limit=${limit}`;
  return stripeFetch('GET', `${path}${qs}`, creds);
}

async function createCharge(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body: Record<string, any> = {
    amount: params.amount,
    currency: params.currency || 'usd',
  };
  if (params.source) body.source = params.source;
  if (params.customer) body.customer = params.customer;
  if (params.description) body.description = params.description;
  if (params.metadata) body.metadata = params.metadata;
  if (params.receiptEmail) body.receipt_email = params.receiptEmail;

  return stripePost('/charges', body, creds);
}

async function addCard(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.customerId) return { success: false, error: 'customerId is required' };
  const body: Record<string, any> = { source: params.token || params.source };
  return stripePost(`/customers/${params.customerId}/sources`, body, creds);
}

async function createToken(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body: Record<string, any> = {
    card: {
      number: params.number,
      exp_month: params.expMonth,
      exp_year: params.expYear,
      cvc: params.cvc,
    },
  };
  return stripePost('/tokens', body, creds);
}
