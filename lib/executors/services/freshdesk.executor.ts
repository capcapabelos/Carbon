// lib/executors/services/freshdesk.executor.ts
// ============================================================================
// Freshdesk Executor — Contacts, Companies (Accounts), Tickets
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const freshdeskExecutor: ServiceExecutor = {
  name: 'Freshdesk',

  supportedOperations: [
    // Contact
    'contact:create', 'contact:delete', 'contact:get', 'contact:getAll', 'contact:update',
    // Company (Account)
    'company:create', 'company:delete', 'company:get', 'company:getAll', 'company:update',
    // Ticket
    'ticket:create', 'ticket:delete', 'ticket:get', 'ticket:getAll', 'ticket:update',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'contact:create': 'reciprocal',
    'contact:update': 'reciprocal',
    'contact:get':    'inbound',
    'contact:getAll': 'inbound',
    'contact:delete': 'governed',
    'company:create': 'reciprocal',
    'company:update': 'reciprocal',
    'company:get':    'inbound',
    'company:getAll': 'inbound',
    'company:delete': 'governed',
    'ticket:create':  'reciprocal',
    'ticket:update':  'reciprocal',
    'ticket:get':     'inbound',
    'ticket:getAll':  'inbound',
    'ticket:delete':  'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Freshdesk URL is per-domain
    const domain = credentials.domain || '';
    if (!domain) return { success: false, error: 'Freshdesk domain is required in credentials' };
    const BASE_URL = `https://${domain}.freshdesk.com/api/v2`;

    switch (opKey) {
      // ── CONTACT ──────────────────────────────────────────────
      case 'contact:create':
        return await apiCall('POST', `${BASE_URL}/contacts`, credentials, {
          name:  parameters.name  || 'Unknown',
          email: parameters.email || undefined,
          phone: parameters.phone || undefined,
          ...cleanAdditional(parameters),
        });
      case 'contact:delete':
        return await apiCall('DELETE', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials);
      case 'contact:get':
        return await apiCall('GET', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials);
      case 'contact:getAll': {
        const page = parameters.page || 1;
        const perPage = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await getAllContacts(`${BASE_URL}/contacts`, page, perPage, parameters.returnAll, credentials);
      }
      case 'contact:update':
        return await apiCall('PUT', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      // ── COMPANY ──────────────────────────────────────────────
      case 'company:create':
        return await apiCall('POST', `${BASE_URL}/companies`, credentials, {
          name: parameters.name || 'Unknown Company',
          ...cleanAdditional(parameters),
        });
      case 'company:delete':
        return await apiCall('DELETE', `${BASE_URL}/companies/${parameters.resourceId}`, credentials);
      case 'company:get':
        return await apiCall('GET', `${BASE_URL}/companies/${parameters.resourceId}`, credentials);
      case 'company:getAll': {
        const page = parameters.page || 1;
        return await apiCall('GET', `${BASE_URL}/companies?page=${page}&per_page=${parameters.limit || 50}`, credentials);
      }
      case 'company:update':
        return await apiCall('PUT', `${BASE_URL}/companies/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      // ── TICKET ───────────────────────────────────────────────
      case 'ticket:create':
        return await apiCall('POST', `${BASE_URL}/tickets`, credentials, {
          subject:     parameters.subject     || 'New Ticket',
          description: parameters.description || '',
          email:       parameters.email       || undefined,
          priority:    parameters.priority    || 1,
          status:      parameters.status      || 2,
          ...cleanAdditional(parameters),
        });
      case 'ticket:delete':
        return await apiCall('DELETE', `${BASE_URL}/tickets/${parameters.resourceId}`, credentials);
      case 'ticket:get':
        return await apiCall('GET', `${BASE_URL}/tickets/${parameters.resourceId}`, credentials);
      case 'ticket:getAll': {
        const page = parameters.page || 1;
        const perPage = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await getAllTickets(`${BASE_URL}/tickets`, page, perPage, parameters.returnAll, credentials);
      }
      case 'ticket:update':
        return await apiCall('PUT', `${BASE_URL}/tickets/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      default:
        return { success: false, error: `Freshdesk: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const domain = credentials.domain || '';
    if (!domain) return { success: false, error: 'Domain is required' };
    try {
      const res = await fetch(`https://${domain}.freshdesk.com/api/v2/agents/me`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Freshdesk API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  // Freshdesk: Basic auth with apiKey:X
  const token = Buffer.from(`${creds.apiKey || ''}:X`).toString('base64');
  return {
    'Authorization': `Basic ${token}`,
    'Content-Type':  'application/json',
  };
}

function cleanAdditional(params: Record<string, any>): Record<string, any> {
  const additional = params.additionalFields || params.updateFields || {};
  const skip = new Set(['resourceId', 'returnAll', 'limit', 'page', 'additionalFields', 'updateFields']);
  return Object.fromEntries(
    Object.entries(additional).filter(([k, v]) =>
      !skip.has(k) && v !== undefined && v !== null && v !== ''
    )
  );
}

async function apiCall(
  method: string,
  url: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.description || data?.message || JSON.stringify(data);
      return { success: false, error: `Freshdesk API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Freshdesk request failed: ${error.message}` };
  }
}

async function getAllContacts(
  baseUrl: string,
  startPage: number,
  perPage: number,
  returnAll: boolean,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!returnAll) {
    return apiCall('GET', `${baseUrl}?page=${startPage}&per_page=${perPage}`, creds);
  }

  const allItems: any[] = [];
  let page = 1;
  while (page < 100) {
    const res = await apiCall('GET', `${baseUrl}?page=${page}&per_page=100`, creds);
    if (!res.success) return res;
    const items = Array.isArray(res.data) ? res.data : [];
    allItems.push(...items);
    if (items.length < 100) break;
    page++;
  }
  return { success: true, data: allItems, meta: { total: allItems.length } };
}

async function getAllTickets(
  baseUrl: string,
  startPage: number,
  perPage: number,
  returnAll: boolean,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!returnAll) {
    return apiCall('GET', `${baseUrl}?page=${startPage}&per_page=${perPage}`, creds);
  }

  const allItems: any[] = [];
  let page = 1;
  while (page < 100) {
    const res = await apiCall('GET', `${baseUrl}?page=${page}&per_page=100`, creds);
    if (!res.success) return res;
    const items = Array.isArray(res.data) ? res.data : [];
    allItems.push(...items);
    if (items.length < 100) break;
    page++;
  }
  return { success: true, data: allItems, meta: { total: allItems.length } };
}
