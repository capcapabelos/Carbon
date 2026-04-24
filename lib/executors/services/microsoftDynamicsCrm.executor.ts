// lib/executors/services/microsoftDynamicsCrm.executor.ts
// ============================================================================
// Microsoft Dynamics CRM Executor — accounts via Dynamics 365 Web API
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const microsoftDynamicsCrmExecutor: ServiceExecutor = {
  name: 'Microsoft Dynamics CRM',

  supportedOperations: [
    'account:create',
    'account:delete',
    'account:get',
    'account:getAll',
    'account:update',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    'account:create': 'reciprocal',
    'account:update': 'reciprocal',
    'account:get':    'inbound',
    'account:getAll': 'inbound',
    'account:delete': 'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'account:create':  return await createAccount(parameters, credentials);
      case 'account:delete':  return await deleteAccount(parameters, credentials);
      case 'account:get':     return await getAccount(parameters, credentials);
      case 'account:getAll':  return await getAllAccounts(parameters, credentials);
      case 'account:update':  return await updateAccount(parameters, credentials);
      default:
        return { success: false, error: `Dynamics CRM: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const baseUrl = getBaseUrl(credentials);
      const res = await retryFetch(`${baseUrl}/accounts?$top=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Dynamics API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

/**
 * Dynamics 365 base URL is instance-specific.
 * Format: https://{org}.crm.dynamics.com/api/data/v9.2
 */
function getBaseUrl(creds: ResolvedCredentials): string {
  const instanceUrl = (creds.instanceUrl || creds.url || '').replace(/\/+$/, '');
  if (!instanceUrl) return '';
  // Ensure we have the API path
  if (instanceUrl.includes('/api/data/')) return instanceUrl;
  return `${instanceUrl}/api/data/v9.2`;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
    'OData-MaxVersion': '4.0',
    'OData-Version': '4.0',
    'Accept': 'application/json',
    'Prefer': 'return=representation',
  };
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  const baseUrl = getBaseUrl(creds);
  if (!baseUrl) return { success: false, error: 'instanceUrl is required in credentials' };

  try {
    const cleanBody = body
      ? Object.fromEntries(
          Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== ''),
        )
      : undefined;

    const res = await retryFetch(`${baseUrl}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(cleanBody && Object.keys(cleanBody).length > 0 && { body: JSON.stringify(cleanBody) }),
    });

    if (res.status === 204) return { success: true, data: { success: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Dynamics API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Dynamics request failed: ${error.message}` };
  }
}

function buildSelectExpand(options: Record<string, any>): string {
  const parts: string[] = [];
  if (options.returnFields?.length) parts.push(`$select=${options.returnFields.join(',')}`);
  if (options.expandFields?.length) parts.push(`$expand=${options.expandFields.join(',')}`);
  return parts.join('&');
}

function flattenAdditionalFields(fields: Record<string, any>): Record<string, any> {
  const body: Record<string, any> = { ...fields };

  // Handle nested addresses → flatten to Dynamics format (address1_line1, etc.)
  if (body.addresses?.address) {
    const addresses: any[] = body.addresses.address;
    addresses.forEach((addr: any, idx: number) => {
      const prefix = `address${idx + 1}_`;
      if (addr.line1) body[`${prefix}line1`] = addr.line1;
      if (addr.line2) body[`${prefix}line2`] = addr.line2;
      if (addr.city) body[`${prefix}city`] = addr.city;
      if (addr.stateorprovince) body[`${prefix}stateorprovince`] = addr.stateorprovince;
      if (addr.postalcode) body[`${prefix}postalcode`] = addr.postalcode;
      if (addr.country) body[`${prefix}country`] = addr.country;
      if (addr.addresstypecode) body[`${prefix}addresstypecode`] = addr.addresstypecode;
    });
    delete body.addresses;
  }

  return body;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function createAccount(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.name) return { success: false, error: 'Account name is required' };

  const additional = flattenAdditionalFields(params.additionalFields || {});
  const body = { name: params.name, ...additional };

  const options = params.options || {};
  let qs = buildSelectExpand(options);
  if (qs) qs = '?' + qs;

  return apiCall('POST', `/accounts${qs}`, creds, body);
}

async function deleteAccount(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.accountId) return { success: false, error: 'accountId is required' };
  return apiCall('DELETE', `/accounts(${params.accountId})`, creds);
}

async function getAccount(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.accountId) return { success: false, error: 'accountId is required' };

  const options = params.options || {};
  let qs = buildSelectExpand(options);
  if (qs) qs = '?' + qs;

  return apiCall('GET', `/accounts(${params.accountId})${qs}`, creds);
}

async function getAllAccounts(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const parts: string[] = [];

  const options = params.options || {};
  const se = buildSelectExpand(options);
  if (se) parts.push(se);

  const filters = params.filters || {};
  if (filters.query) parts.push(`$filter=${encodeURIComponent(filters.query)}`);

  const limit = params.returnAll ? undefined : (params.limit || 50);
  if (limit) parts.push(`$top=${limit}`);

  const qs = parts.length > 0 ? '?' + parts.join('&') : '';

  if (params.returnAll) {
    return await paginateAll('/accounts', qs, creds);
  }

  const result = await apiCall('GET', `/accounts${qs}`, creds);
  if (!result.success) return result;

  return { success: true, data: result.data?.value || result.data };
}

async function updateAccount(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.accountId) return { success: false, error: 'accountId is required' };

  const fields = flattenAdditionalFields(params.updateFields || {});
  if (Object.keys(fields).length === 0) return { success: false, error: 'At least one update field is required' };

  const options = params.options || {};
  let qs = buildSelectExpand(options);
  if (qs) qs = '?' + qs;

  return apiCall('PATCH', `/accounts(${params.accountId})${qs}`, creds, fields);
}

// ============================================================================
// PAGINATION (Dynamics uses @odata.nextLink)
// ============================================================================

async function paginateAll(
  basePath: string,
  initialQuery: string,
  creds: ResolvedCredentials,
  maxPages: number = 100,
): Promise<ExecuteResponse> {
  const baseUrl = getBaseUrl(creds);
  if (!baseUrl) return { success: false, error: 'instanceUrl is required in credentials' };

  const allItems: any[] = [];
  let url: string | null = `${baseUrl}${basePath}${initialQuery}`;
  let pages = 0;

  try {
    while (url && pages < maxPages) {
      const res: Response = await retryFetch(url, { headers: authHeaders(creds) });
      const data: any = await res.json();

      if (!res.ok) {
        const msg = data?.error?.message || JSON.stringify(data);
        return { success: false, error: `Dynamics API ${res.status}: ${msg}` };
      }

      if (data.value) allItems.push(...data.value);
      url = data['@odata.nextLink'] || null;
      pages++;
    }

    return { success: true, data: allItems, meta: { totalItems: allItems.length, pages } };
  } catch (error: any) {
    return { success: false, error: `Pagination failed: ${error.message}` };
  }
}
