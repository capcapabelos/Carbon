// lib/executors/services/agilecrm.executor.ts
// ============================================================================
// AgileCRM Executor — Contacts, Companies, Deals, Tasks
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const agileCrmExecutor: ServiceExecutor = {
  name: 'AgileCRM',

  supportedOperations: [
    'contact:create', 'contact:delete', 'contact:get', 'contact:getAll', 'contact:update',
    'company:create', 'company:delete', 'company:get', 'company:getAll', 'company:update',
    'deal:create', 'deal:delete', 'deal:get', 'deal:getAll', 'deal:update',
    'task:create', 'task:delete', 'task:get', 'task:getAll', 'task:update',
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
    'deal:create':    'reciprocal',
    'deal:update':    'reciprocal',
    'deal:get':       'inbound',
    'deal:getAll':    'inbound',
    'deal:delete':    'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // AgileCRM URL is per-subdomain
    const subdomain = credentials.subdomain || '';
    if (!subdomain) return { success: false, error: 'AgileCRM subdomain is required in credentials' };
    const BASE_URL = `https://${subdomain}.agilecrm.com/dev/api`;

    switch (opKey) {
      // ── CONTACT ──────────────────────────────────────────────
      case 'contact:create':
        return await apiCall('POST', `${BASE_URL}/contacts`, credentials, buildContactBody(parameters));
      case 'contact:delete':
        return await apiCall('DELETE', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials);
      case 'contact:get':
        return await apiCall('GET', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials);
      case 'contact:getAll': {
        const limit = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await apiCall('GET', `${BASE_URL}/contacts?page_size=${limit}`, credentials);
      }
      case 'contact:update':
        return await apiCall('PUT', `${BASE_URL}/contacts/edit-properties`, credentials, {
          id: parameters.resourceId,
          ...cleanAdditional(parameters),
        });

      // ── COMPANY ──────────────────────────────────────────────
      case 'company:create':
        return await apiCall('POST', `${BASE_URL}/contacts`, credentials, {
          type: 'COMPANY',
          properties: buildProperties(parameters),
          ...cleanAdditional(parameters),
        });
      case 'company:delete':
        return await apiCall('DELETE', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials);
      case 'company:get':
        return await apiCall('GET', `${BASE_URL}/contacts/${parameters.resourceId}`, credentials);
      case 'company:getAll': {
        const limit = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await apiCall('GET', `${BASE_URL}/contacts?page_size=${limit}&type=COMPANY`, credentials);
      }
      case 'company:update':
        return await apiCall('PUT', `${BASE_URL}/contacts/edit-properties`, credentials, {
          id: parameters.resourceId,
          ...cleanAdditional(parameters),
        });

      // ── DEAL ─────────────────────────────────────────────────
      case 'deal:create':
        return await apiCall('POST', `${BASE_URL}/opportunity`, credentials, {
          name: parameters.name || 'New Deal',
          expected_value: parameters.expectedValue || 0,
          milestone: parameters.milestone || 'New',
          ...cleanAdditional(parameters),
        });
      case 'deal:delete':
        return await apiCall('DELETE', `${BASE_URL}/opportunity/${parameters.resourceId}`, credentials);
      case 'deal:get':
        return await apiCall('GET', `${BASE_URL}/opportunity/${parameters.resourceId}`, credentials);
      case 'deal:getAll': {
        const limit = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await apiCall('GET', `${BASE_URL}/opportunity?page_size=${limit}`, credentials);
      }
      case 'deal:update':
        return await apiCall('PUT', `${BASE_URL}/opportunity/partial-update`, credentials, {
          id: parameters.resourceId,
          ...cleanAdditional(parameters),
        });

      // ── TASK ─────────────────────────────────────────────────
      case 'task:create':
        return await apiCall('POST', `${BASE_URL}/tasks`, credentials, {
          type: parameters.type || 'CALL',
          subject: parameters.subject || 'New Task',
          due: parameters.due || Math.floor(Date.now() / 1000) + 86400,
          ...cleanAdditional(parameters),
        });
      case 'task:delete':
        return await apiCall('DELETE', `${BASE_URL}/tasks/${parameters.resourceId}`, credentials);
      case 'task:get':
        return await apiCall('GET', `${BASE_URL}/tasks/${parameters.resourceId}`, credentials);
      case 'task:getAll': {
        const limit = parameters.returnAll ? 100 : (parameters.limit || 50);
        return await apiCall('GET', `${BASE_URL}/tasks?page_size=${limit}`, credentials);
      }
      case 'task:update':
        return await apiCall('PUT', `${BASE_URL}/tasks`, credentials, {
          id: parameters.resourceId,
          ...cleanAdditional(parameters),
        });

      default:
        return { success: false, error: `AgileCRM: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const subdomain = credentials.subdomain || '';
    if (!subdomain) return { success: false, error: 'Subdomain is required' };
    try {
      const res = await fetch(`https://${subdomain}.agilecrm.com/dev/api/contacts?page_size=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `AgileCRM API returned ${res.status}` };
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
  // AgileCRM: Basic auth with email:apiKey
  const token = Buffer.from(`${creds.email || ''}:${creds.apiKey || ''}`).toString('base64');
  return {
    'Authorization': `Basic ${token}`,
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };
}

function buildProperties(params: Record<string, any>): any[] {
  const props: any[] = [];
  if (params.name) props.push({ type: 'SYSTEM', name: 'name', value: params.name });
  if (params.email) props.push({ type: 'SYSTEM', name: 'email', subtype: 'work', value: params.email });
  if (params.phone) props.push({ type: 'SYSTEM', name: 'phone', subtype: 'work', value: params.phone });
  return props;
}

function buildContactBody(params: Record<string, any>): any {
  return {
    type: 'PERSON',
    properties: buildProperties(params),
    tags: params.tags ? params.tags.split(',').map((t: string) => t.trim()) : [],
    ...cleanAdditional(params),
  };
}

function cleanAdditional(params: Record<string, any>): Record<string, any> {
  const additional = params.additionalFields || params.updateFields || {};
  return Object.fromEntries(
    Object.entries(additional).filter(([_, v]) => v !== undefined && v !== null && v !== '')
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

    if (res.status === 204 || res.status === 200 && method === 'DELETE') {
      return { success: true, data: { deleted: true } };
    }

    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }

    if (!res.ok) {
      return { success: false, error: `AgileCRM API ${res.status}: ${JSON.stringify(data)}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `AgileCRM request failed: ${error.message}` };
  }
}
