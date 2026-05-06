// lib/executors/services/copper.executor.ts
// ============================================================================
// Copper Executor — Companies, Customers, Leads, Opportunities, People, Projects, Tasks
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const BASE_URL = 'https://api.copper.com/developer_api/v1';

export const copperExecutor: ServiceExecutor = {
  name: 'Copper',

  supportedOperations: [
    'company:create', 'company:delete', 'company:get', 'company:getAll', 'company:update',
    'customer:create', 'customer:delete', 'customer:get', 'customer:getAll', 'customer:update',
    'lead:create', 'lead:delete', 'lead:get', 'lead:getAll', 'lead:update',
    'opportunity:create', 'opportunity:delete', 'opportunity:get', 'opportunity:getAll', 'opportunity:update',
    'person:create', 'person:delete', 'person:get', 'person:getAll', 'person:update',
    'project:create', 'project:delete', 'project:get', 'project:getAll', 'project:update',
    'task:create', 'task:delete', 'task:get', 'task:getAll', 'task:update',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'lead:create':        'reciprocal',
    'lead:update':        'reciprocal',
    'lead:get':           'inbound',
    'lead:getAll':        'inbound',
    'lead:delete':        'governed',
    'opportunity:create': 'reciprocal',
    'opportunity:update': 'reciprocal',
    'opportunity:get':    'inbound',
    'opportunity:getAll': 'inbound',
    'opportunity:delete': 'governed',
    'person:create':      'reciprocal',
    'person:update':      'reciprocal',
    'person:get':         'inbound',
    'person:getAll':      'inbound',
    'person:delete':      'governed',
    'company:create':     'reciprocal',
    'company:update':     'reciprocal',
    'company:get':        'inbound',
    'company:getAll':     'inbound',
    'company:delete':     'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Map resource to Copper API endpoint segment
    const endpointMap: Record<string, string> = {
      company:     'companies',
      customer:    'companies',   // Copper calls them "companies"
      lead:        'leads',
      opportunity: 'opportunities',
      person:      'people',
      project:     'projects',
      task:        'tasks',
    };

    const endpoint = endpointMap[resource];
    if (!endpoint) {
      return { success: false, error: `Copper: unknown resource "${resource}"` };
    }

    switch (operation) {
      case 'create': {
        const body = buildBody(resource, parameters);
        return await apiCall('POST', `/${endpoint}`, credentials, body);
      }
      case 'delete':
        return await apiCall('DELETE', `/${endpoint}/${parameters.resourceId}`, credentials);
      case 'get':
        return await apiCall('GET', `/${endpoint}/${parameters.resourceId}`, credentials);
      case 'getAll': {
        const limit = parameters.returnAll ? 200 : (parameters.limit || 50);
        return await apiCall('POST', `/${endpoint}/search`, credentials, {
          page_size: limit,
          sort_by: 'name',
        });
      }
      case 'update': {
        const body = cleanAdditional(parameters);
        return await apiCall('PUT', `/${endpoint}/${parameters.resourceId}`, credentials, body);
      }
      default:
        return { success: false, error: `Copper: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await fetch(`${BASE_URL}/account`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Copper API returned ${res.status}` };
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
  return {
    'X-PW-AccessToken': creds.apiKey || '',
    'X-PW-Application': 'developer_api',
    'X-PW-UserEmail':   creds.email || '',
    'Content-Type':     'application/json',
  };
}

function buildBody(resource: string, params: Record<string, any>): Record<string, any> {
  const base: Record<string, any> = {};

  if (params.name)  base.name  = params.name;
  if (params.email) base.email = { email: params.email, category: 'work' };
  if (params.phone) base.phone_numbers = [{ number: params.phone, category: 'work' }];

  // Lead-specific
  if (resource === 'lead') {
    if (params.firstName) base.name = `${params.firstName} ${params.lastName || ''}`.trim();
    if (params.status) base.status = params.status;
  }

  return { ...base, ...cleanAdditional(params) };
}

function cleanAdditional(params: Record<string, any>): Record<string, any> {
  const additional = params.additionalFields || params.updateFields || {};
  const skip = new Set(['resourceId', 'returnAll', 'limit', 'additionalFields', 'updateFields']);
  return Object.fromEntries(
    Object.entries({ ...params, ...additional }).filter(([k, v]) =>
      !skip.has(k) && v !== undefined && v !== null && v !== ''
    )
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
      const msg = data?.message || JSON.stringify(data);
      return { success: false, error: `Copper API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Copper request failed: ${error.message}` };
  }
}
