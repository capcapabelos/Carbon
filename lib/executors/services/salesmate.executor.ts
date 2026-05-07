// lib/executors/services/salesmate.executor.ts
// ============================================================================
// Salesmate Executor — Activities, Companies, Deals
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const salesmateExecutor: ServiceExecutor = {
  name: 'Salesmate',

  supportedOperations: [
    'activity:create', 'activity:delete', 'activity:get', 'activity:getAll', 'activity:update',
    'company:create', 'company:delete', 'company:get', 'company:getAll', 'company:update',
    'deal:create', 'deal:delete', 'deal:get', 'deal:getAll', 'deal:update',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'activity:create': 'reciprocal',
    'activity:update': 'reciprocal',
    'activity:get':    'inbound',
    'activity:getAll': 'inbound',
    'activity:delete': 'governed',
    'company:create':  'reciprocal',
    'company:update':  'reciprocal',
    'company:get':     'inbound',
    'company:getAll':  'inbound',
    'company:delete':  'governed',
    'deal:create':     'reciprocal',
    'deal:update':     'reciprocal',
    'deal:get':        'inbound',
    'deal:getAll':     'inbound',
    'deal:delete':     'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Salesmate URL is per-workspace
    const workspaceUrl = (credentials.url || '').replace(/\/$/, '');
    if (!workspaceUrl) return { success: false, error: 'Salesmate workspace URL is required in credentials' };
    const BASE_URL = `https://${workspaceUrl}.salesmate.io/apis/v3`;

    // Map resource → API path
    const pathMap: Record<string, string> = {
      activity: 'activities',
      company:  'companies',
      deal:     'deals',
    };
    const path = pathMap[resource];
    if (!path) return { success: false, error: `Salesmate: unknown resource "${resource}"` };

    switch (operation) {
      case 'create': {
        const body = buildBody(resource, parameters);
        return await apiCall('POST', `${BASE_URL}/${path}`, credentials, body);
      }
      case 'delete':
        return await apiCall('DELETE', `${BASE_URL}/${path}/${parameters.resourceId}`, credentials);
      case 'get':
        return await apiCall('GET', `${BASE_URL}/${path}/${parameters.resourceId}`, credentials);
      case 'getAll': {
        const rows = parameters.returnAll ? 200 : (parameters.limit || 50);
        return await apiCall('POST', `${BASE_URL}/${path}/search`, credentials, {
          query: { group: { operator: 'AND', rules: [] } },
          pageNo: 1,
          rows,
          sortBy: 'modifiedAt',
          sortOrder: 'desc',
          fields: getDefaultFields(resource),
        });
      }
      case 'update': {
        const body = { ...cleanAdditional(parameters), id: parameters.resourceId };
        return await apiCall('PUT', `${BASE_URL}/${path}/${parameters.resourceId}`, credentials, body);
      }
      default:
        return { success: false, error: `Salesmate: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const workspaceUrl = (credentials.url || '').replace(/\/$/, '');
    if (!workspaceUrl) return { success: false, error: 'Workspace URL is required' };
    try {
      const res = await fetch(`https://${workspaceUrl}.salesmate.io/apis/v3/users/me`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Salesmate API returned ${res.status}` };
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
    'sessionToken': creds.sessionToken || creds.apiKey || '',
    'x-linkname':   creds.linkname || creds.subdomain || '',
    'Content-Type': 'application/json',
  };
}

function getDefaultFields(resource: string): string[] {
  const fieldsMap: Record<string, string[]> = {
    activity: ['id', 'title', 'type', 'dueDate', 'status', 'ownerId'],
    company:  ['id', 'name', 'email', 'phone', 'website', 'ownerId'],
    deal:     ['id', 'title', 'status', 'dealValue', 'expectedCloseDate', 'ownerId'],
  };
  return fieldsMap[resource] || ['id', 'name'];
}

function buildBody(resource: string, params: Record<string, any>): Record<string, any> {
  const base: Record<string, any> = { ...cleanAdditional(params) };
  if (resource === 'deal') {
    if (params.title) base.title = params.title;
    if (params.dealValue) base.dealValue = params.dealValue;
    if (params.status) base.status = params.status;
  } else if (resource === 'company') {
    if (params.name) base.name = params.name;
    if (params.email) base.email = params.email;
    if (params.phone) base.phone = params.phone;
  } else if (resource === 'activity') {
    if (params.title) base.title = params.title;
    if (params.type) base.type = params.type;
    if (params.dueDate) base.dueDate = params.dueDate;
  }
  return base;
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

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.error || JSON.stringify(data);
      return { success: false, error: `Salesmate API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Salesmate request failed: ${error.message}` };
  }
}
