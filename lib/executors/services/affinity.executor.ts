// lib/executors/services/affinity.executor.ts
// ============================================================================
// Affinity Executor — Persons, Organizations, Opportunities, Lists
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const BASE_URL = 'https://api.affinity.co';

export const affinityExecutor: ServiceExecutor = {
  name: 'Affinity',

  supportedOperations: [
    'person:create', 'person:delete', 'person:get', 'person:getAll', 'person:update',
    'organization:create', 'organization:delete', 'organization:get', 'organization:getAll', 'organization:update',
    'opportunity:create', 'opportunity:delete', 'opportunity:get', 'opportunity:getAll', 'opportunity:update',
    'list:create', 'list:delete', 'list:get', 'list:getAll', 'list:update',
    'listEntry:create', 'listEntry:delete', 'listEntry:get', 'listEntry:getAll',
    'note:create', 'note:delete', 'note:get', 'note:getAll', 'note:update',
    'trigger:webhook',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'person:create':        'reciprocal',
    'person:update':        'reciprocal',
    'person:get':           'inbound',
    'person:getAll':        'inbound',
    'person:delete':        'governed',
    'organization:create':  'reciprocal',
    'organization:update':  'reciprocal',
    'organization:get':     'inbound',
    'organization:getAll':  'inbound',
    'organization:delete':  'governed',
    'opportunity:create':   'reciprocal',
    'opportunity:update':   'reciprocal',
    'opportunity:get':      'inbound',
    'opportunity:getAll':   'inbound',
    'opportunity:delete':   'governed',
    'trigger:webhook':      'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── PERSON ───────────────────────────────────────────────
      case 'person:create':
        return await apiCall('POST', '/api/v2/persons', credentials, {
          first_name: parameters.firstName || '',
          last_name: parameters.lastName || '',
          emails: parameters.emails ? [parameters.emails] : [],
          ...cleanAdditional(parameters),
        });
      case 'person:delete':
        return await apiCall('DELETE', `/api/v2/persons/${parameters.resourceId}`, credentials);
      case 'person:get':
        return await apiCall('GET', `/api/v2/persons/${parameters.resourceId}`, credentials);
      case 'person:getAll':
        return await getAll('/api/v2/persons', parameters, credentials);
      case 'person:update':
        return await apiCall('PATCH', `/api/v2/persons/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      // ── ORGANIZATION ─────────────────────────────────────────
      case 'organization:create':
        return await apiCall('POST', '/api/v2/organizations', credentials, {
          name: parameters.name || '',
          ...cleanAdditional(parameters),
        });
      case 'organization:delete':
        return await apiCall('DELETE', `/api/v2/organizations/${parameters.resourceId}`, credentials);
      case 'organization:get':
        return await apiCall('GET', `/api/v2/organizations/${parameters.resourceId}`, credentials);
      case 'organization:getAll':
        return await getAll('/api/v2/organizations', parameters, credentials);
      case 'organization:update':
        return await apiCall('PATCH', `/api/v2/organizations/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      // ── OPPORTUNITY ──────────────────────────────────────────
      case 'opportunity:create':
        return await apiCall('POST', '/api/v2/opportunities', credentials, {
          name: parameters.name || '',
          list_id: parameters.listId,
          ...cleanAdditional(parameters),
        });
      case 'opportunity:delete':
        return await apiCall('DELETE', `/api/v2/opportunities/${parameters.resourceId}`, credentials);
      case 'opportunity:get':
        return await apiCall('GET', `/api/v2/opportunities/${parameters.resourceId}`, credentials);
      case 'opportunity:getAll':
        return await getAll('/api/v2/opportunities', parameters, credentials);
      case 'opportunity:update':
        return await apiCall('PATCH', `/api/v2/opportunities/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      // ── LIST ─────────────────────────────────────────────────
      case 'list:create':
        return await apiCall('POST', '/api/v2/lists', credentials, {
          name: parameters.name || '',
          type: parameters.type || 0,
          ...cleanAdditional(parameters),
        });
      case 'list:delete':
        return await apiCall('DELETE', `/api/v2/lists/${parameters.resourceId}`, credentials);
      case 'list:get':
        return await apiCall('GET', `/api/v2/lists/${parameters.resourceId}`, credentials);
      case 'list:getAll':
        return await apiCall('GET', '/api/v2/lists', credentials);
      case 'list:update':
        return await apiCall('PATCH', `/api/v2/lists/${parameters.resourceId}`, credentials, cleanAdditional(parameters));

      // ── LIST ENTRY ───────────────────────────────────────────
      case 'listEntry:create':
        return await apiCall('POST', `/api/v2/lists/${parameters.listId}/list-entries`, credentials, {
          entity_id: parameters.entityId,
        });
      case 'listEntry:delete':
        return await apiCall('DELETE', `/api/v2/lists/${parameters.listId}/list-entries/${parameters.resourceId}`, credentials);
      case 'listEntry:get':
        return await apiCall('GET', `/api/v2/lists/${parameters.listId}/list-entries/${parameters.resourceId}`, credentials);
      case 'listEntry:getAll':
        return await getAll(`/api/v2/lists/${parameters.listId}/list-entries`, parameters, credentials);

      // ── NOTE ─────────────────────────────────────────────────
      case 'note:create':
        return await apiCall('POST', '/api/v2/notes', credentials, {
          content: parameters.content || '',
          ...cleanAdditional(parameters),
        });
      case 'note:delete':
        return await apiCall('DELETE', `/api/v2/notes/${parameters.resourceId}`, credentials);
      case 'note:get':
        return await apiCall('GET', `/api/v2/notes/${parameters.resourceId}`, credentials);
      case 'note:getAll':
        return await getAll('/api/v2/notes', parameters, credentials);
      case 'note:update':
        return await apiCall('PATCH', `/api/v2/notes/${parameters.resourceId}`, credentials, {
          content: parameters.content || cleanAdditional(parameters),
        });

      // ── TRIGGER ──────────────────────────────────────────────
      case 'trigger:webhook':
        return { success: true, data: parameters, meta: { type: 'trigger' } };

      default:
        return { success: false, error: `Affinity: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await fetch(`${BASE_URL}/api/v2/persons?limit=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Affinity API returned ${res.status}` };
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
  // Affinity uses Basic auth: username='' password=apiKey
  const token = Buffer.from(`:${creds.apiKey || ''}`).toString('base64');
  return {
    'Authorization': `Basic ${token}`,
    'Content-Type': 'application/json',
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
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.error || JSON.stringify(data);
      return { success: false, error: `Affinity API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Affinity request failed: ${error.message}` };
  }
}

async function getAll(
  path: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 500 : (params.limit || 50);
  const url = `${path}?limit=${limit}`;
  return apiCall('GET', url, creds);
}
