// lib/executors/services/microsoftEntra.executor.ts
// ============================================================================
// Microsoft Entra ID Executor — users & groups via Microsoft Graph API
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';

export const microsoftEntraExecutor: ServiceExecutor = {
  name: 'Microsoft Entra ID',

  supportedOperations: [
    'group:create',
    'group:delete',
    'group:get',
    'group:getAll',
    'group:update',
    'user:create',
    'user:delete',
    'user:get',
    'user:getAll',
    'user:update',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // User — identity core, JML provisioning + audit
    'user:create': 'reciprocal',
    'user:update': 'reciprocal',
    'user:get':    'inbound',
    'user:getAll': 'inbound',
    'user:delete': 'outbound',

    // Group — access boundaries + M365 provisioning
    'group:create': 'reciprocal',
    'group:update': 'outbound',
    'group:get':    'inbound',
    'group:getAll': 'inbound',
    'group:delete': 'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'group:create':  return await createGroup(parameters, credentials);
      case 'group:delete':  return await deleteGroup(parameters, credentials);
      case 'group:get':     return await getGroup(parameters, credentials);
      case 'group:getAll':  return await getAllGroups(parameters, credentials);
      case 'group:update':  return await updateGroup(parameters, credentials);
      case 'user:create':   return await createUser(parameters, credentials);
      case 'user:delete':   return await deleteUser(parameters, credentials);
      case 'user:get':      return await getUser(parameters, credentials);
      case 'user:getAll':   return await getAllUsers(parameters, credentials);
      case 'user:update':   return await updateUser(parameters, credentials);
      default:
        return { success: false, error: `Microsoft Entra: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/me`, {
        headers: { Authorization: `Bearer ${getToken(credentials)}` },
      });
      if (!res.ok) return { success: false, error: `Graph API returned ${res.status}` };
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

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

function resolveResourceLocator(param: any): string {
  if (!param) return '';
  if (typeof param === 'string') return param;
  return param.value || param.id || '';
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const cleanBody = body
      ? Object.fromEntries(
          Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== ''),
        )
      : undefined;

    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(cleanBody && Object.keys(cleanBody).length > 0 && { body: JSON.stringify(cleanBody) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Graph API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Entra request failed: ${error.message}` };
  }
}

function buildODataQuery(params: Record<string, any>): string {
  const parts: string[] = [];
  const options = params.options || {};

  if (options.select?.length) parts.push(`$select=${options.select.join(',')}`);
  if (options.filter) parts.push(`$filter=${encodeURIComponent(options.filter)}`);

  const limit = params.returnAll ? undefined : (params.limit || 50);
  if (limit) parts.push(`$top=${limit}`);

  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

// ============================================================================
// GROUP OPERATIONS
// ============================================================================

async function createGroup(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.displayName) return { success: false, error: 'displayName is required' };

  const groupType = params.groupType || 'security';
  const additional = params.additionalFields || {};

  const body: any = {
    displayName: params.displayName,
    mailEnabled: groupType === 'microsoft365' ? true : (additional.mailEnabled ?? false),
    securityEnabled: additional.securityEnabled ?? (groupType === 'security'),
    mailNickname: additional.mailNickname || params.displayName.replace(/\s+/g, '-').toLowerCase(),
  };

  if (groupType === 'microsoft365') body.groupTypes = ['Unified'];
  if (additional.description) body.description = additional.description;
  if (additional.visibility) body.visibility = additional.visibility;

  return apiCall('POST', '/groups', creds, body);
}

async function deleteGroup(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const groupId = resolveResourceLocator(params.groupId);
  if (!groupId) return { success: false, error: 'groupId is required' };
  return apiCall('DELETE', `/groups/${groupId}`, creds);
}

async function getGroup(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const groupId = resolveResourceLocator(params.groupId);
  if (!groupId) return { success: false, error: 'groupId is required' };

  const options = params.options || {};
  const qs = options.select?.length ? `?$select=${options.select.join(',')}` : '';

  return apiCall('GET', `/groups/${groupId}${qs}`, creds);
}

async function getAllGroups(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const query = buildODataQuery(params);
  if (params.returnAll) return await paginateAll('/groups', query, creds);
  return apiCall('GET', `/groups${query}`, creds);
}

async function updateGroup(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const groupId = resolveResourceLocator(params.groupId);
  if (!groupId) return { success: false, error: 'groupId is required' };

  const fields = params.updateFields || {};
  if (Object.keys(fields).length === 0) return { success: false, error: 'At least one update field is required' };

  return apiCall('PATCH', `/groups/${groupId}`, creds, fields);
}

// ============================================================================
// USER OPERATIONS
// ============================================================================

async function createUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.displayName) return { success: false, error: 'displayName is required' };
  if (!params.userPrincipalName) return { success: false, error: 'userPrincipalName is required' };
  if (!params.mailNickname) return { success: false, error: 'mailNickname is required' };
  if (!params.password) return { success: false, error: 'password is required' };

  const additional = params.additionalFields || {};

  const body: any = {
    displayName: params.displayName,
    userPrincipalName: params.userPrincipalName,
    mailNickname: params.mailNickname,
    accountEnabled: additional.accountEnabled ?? true,
    passwordProfile: {
      password: params.password,
      forceChangePasswordNextSignIn: additional.forceChangePasswordNextSignIn ?? false,
    },
  };

  if (additional.givenName) body.givenName = additional.givenName;
  if (additional.surname) body.surname = additional.surname;
  if (additional.department) body.department = additional.department;
  if (additional.jobTitle) body.jobTitle = additional.jobTitle;
  if (additional.mobilePhone) body.mobilePhone = additional.mobilePhone;
  if (additional.officeLocation) body.officeLocation = additional.officeLocation;
  if (additional.usageLocation) body.usageLocation = additional.usageLocation;

  return apiCall('POST', '/users', creds, body);
}

async function deleteUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const userId = resolveResourceLocator(params.userId);
  if (!userId) return { success: false, error: 'userId is required' };
  return apiCall('DELETE', `/users/${userId}`, creds);
}

async function getUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const userId = resolveResourceLocator(params.userId);
  if (!userId) return { success: false, error: 'userId is required' };

  const options = params.options || {};
  const qs = options.select?.length ? `?$select=${options.select.join(',')}` : '';

  return apiCall('GET', `/users/${userId}${qs}`, creds);
}

async function getAllUsers(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const query = buildODataQuery(params);
  if (params.returnAll) return await paginateAll('/users', query, creds);
  return apiCall('GET', `/users${query}`, creds);
}

async function updateUser(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const userId = resolveResourceLocator(params.userId);
  if (!userId) return { success: false, error: 'userId is required' };

  const fields = params.updateFields || {};
  if (Object.keys(fields).length === 0) return { success: false, error: 'At least one update field is required' };

  return apiCall('PATCH', `/users/${userId}`, creds, fields);
}

// ============================================================================
// PAGINATION (Microsoft Graph @odata.nextLink)
// ============================================================================

async function paginateAll(
  basePath: string,
  initialQuery: string,
  creds: ResolvedCredentials,
  maxPages: number = 100,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let url: string | null = `${GRAPH_API}${basePath}${initialQuery}`;
  let pages = 0;

  try {
    while (url && pages < maxPages) {
      const res: Response = await retryFetch(url, { headers: authHeaders(creds) });
const data: any = await res.json();

      if (!res.ok) {
        const msg = data?.error?.message || JSON.stringify(data);
        return { success: false, error: `Graph API ${res.status}: ${msg}` };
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
