// lib/executors/services/zendesk.executor.ts
// ============================================================================
// Zendesk Executor — Tickets, Users, Organizations
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const zendeskExecutor: ServiceExecutor = {
  name: 'Zendesk',

  supportedOperations: [
    // Ticket
    'ticket:create', 'ticket:delete', 'ticket:get', 'ticket:getAll', 'ticket:update',
    // User
    'user:create', 'user:delete', 'user:get', 'user:getAll', 'user:search', 'user:update',
    // Organization
    'organization:create', 'organization:delete', 'organization:get', 'organization:getAll', 'organization:update',
    // Trigger
    'trigger:webhook',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'ticket:create':       'reciprocal',
    'ticket:update':       'reciprocal',
    'ticket:get':          'inbound',
    'ticket:getAll':       'inbound',
    'ticket:delete':       'governed',
    'user:create':         'reciprocal',
    'user:update':         'reciprocal',
    'user:get':            'inbound',
    'user:getAll':         'inbound',
    'user:search':         'inbound',
    'user:delete':         'governed',
    'organization:create': 'reciprocal',
    'organization:update': 'reciprocal',
    'organization:get':    'inbound',
    'organization:getAll': 'inbound',
    'organization:delete': 'governed',
    'trigger:webhook':     'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Zendesk URL is per-subdomain
    const subdomain = credentials.subdomain || '';
    if (!subdomain) return { success: false, error: 'Zendesk subdomain is required in credentials' };
    const BASE_URL = `https://${subdomain}.zendesk.com/api/v2`;

    switch (opKey) {
      // ── TICKET ───────────────────────────────────────────────
      case 'ticket:create':
        return await apiCall('POST', `${BASE_URL}/tickets.json`, credentials, {
          ticket: {
            subject:     parameters.subject     || 'New Ticket',
            comment:     { body: parameters.description || '' },
            priority:    parameters.priority    || 'normal',
            status:      parameters.status      || 'new',
            type:        parameters.type        || 'question',
            ...cleanAdditional(parameters),
          },
        });
      case 'ticket:delete':
        return await apiCall('DELETE', `${BASE_URL}/tickets/${parameters.resourceId}.json`, credentials);
      case 'ticket:get':
        return await apiCall('GET', `${BASE_URL}/tickets/${parameters.resourceId}.json`, credentials);
      case 'ticket:getAll': {
        const perPage = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await getAllPages(`${BASE_URL}/tickets.json?per_page=${perPage}`, 'tickets', parameters.returnAll, credentials);
      }
      case 'ticket:update':
        return await apiCall('PUT', `${BASE_URL}/tickets/${parameters.resourceId}.json`, credentials, {
          ticket: cleanAdditional(parameters),
        });

      // ── USER ─────────────────────────────────────────────────
      case 'user:create':
        return await apiCall('POST', `${BASE_URL}/users.json`, credentials, {
          user: {
            name:  parameters.name  || 'New User',
            email: parameters.email || undefined,
            role:  parameters.role  || 'end-user',
            ...cleanAdditional(parameters),
          },
        });
      case 'user:delete':
        return await apiCall('DELETE', `${BASE_URL}/users/${parameters.resourceId}.json`, credentials);
      case 'user:get':
        return await apiCall('GET', `${BASE_URL}/users/${parameters.resourceId}.json`, credentials);
      case 'user:getAll': {
        const perPage = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await getAllPages(`${BASE_URL}/users.json?per_page=${perPage}`, 'users', parameters.returnAll, credentials);
      }
      case 'user:search': {
        const query = encodeURIComponent(parameters.searchTerm || '');
        return await apiCall('GET', `${BASE_URL}/users/search.json?query=${query}`, credentials);
      }
      case 'user:update':
        return await apiCall('PUT', `${BASE_URL}/users/${parameters.resourceId}.json`, credentials, {
          user: cleanAdditional(parameters),
        });

      // ── ORGANIZATION ─────────────────────────────────────────
      case 'organization:create':
        return await apiCall('POST', `${BASE_URL}/organizations.json`, credentials, {
          organization: {
            name: parameters.name || 'New Organization',
            ...cleanAdditional(parameters),
          },
        });
      case 'organization:delete':
        return await apiCall('DELETE', `${BASE_URL}/organizations/${parameters.resourceId}.json`, credentials);
      case 'organization:get':
        return await apiCall('GET', `${BASE_URL}/organizations/${parameters.resourceId}.json`, credentials);
      case 'organization:getAll': {
        const perPage = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await getAllPages(`${BASE_URL}/organizations.json?per_page=${perPage}`, 'organizations', parameters.returnAll, credentials);
      }
      case 'organization:update':
        return await apiCall('PUT', `${BASE_URL}/organizations/${parameters.resourceId}.json`, credentials, {
          organization: cleanAdditional(parameters),
        });

      // ── TRIGGER ──────────────────────────────────────────────
      case 'trigger:webhook':
        return { success: true, data: parameters, meta: { type: 'trigger' } };

      default:
        return { success: false, error: `Zendesk: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const subdomain = credentials.subdomain || '';
    if (!subdomain) return { success: false, error: 'Subdomain is required' };
    try {
      const res = await fetch(`https://${subdomain}.zendesk.com/api/v2/users/me.json`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Zendesk API returned ${res.status}` };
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
  // Zendesk supports both API token (email/token:apiToken) and OAuth2
  if (creds.accessToken) {
    return {
      'Authorization': `Bearer ${creds.accessToken}`,
      'Content-Type':  'application/json',
    };
  }
  // API Token auth: email/token:apiKey
  const token = Buffer.from(`${creds.email || ''}/token:${creds.apiKey || ''}`).toString('base64');
  return {
    'Authorization': `Basic ${token}`,
    'Content-Type':  'application/json',
  };
}

function cleanAdditional(params: Record<string, any>): Record<string, any> {
  const additional = params.additionalFields || params.updateFields || {};
  const skip = new Set(['resourceId', 'returnAll', 'limit', 'searchTerm', 'additionalFields', 'updateFields']);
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
      const msg = data?.description || data?.error || JSON.stringify(data);
      return { success: false, error: `Zendesk API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Zendesk request failed: ${error.message}` };
  }
}

async function getAllPages(
  initialUrl: string,
  dataKey: string,
  returnAll: boolean,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!returnAll) {
    return apiCall('GET', initialUrl, creds);
  }

  const allItems: any[] = [];
  let nextUrl: string | null = initialUrl;
  let pages = 0;

  while (nextUrl && pages < 100) {
    const res = await apiCall('GET', nextUrl, creds);
    if (!res.success) return res;

    const items = res.data?.[dataKey] || [];
    allItems.push(...items);
    nextUrl = res.data?.next_page || null;
    pages++;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}
