// lib/executors/services/microsoftGraphSecurity.executor.ts
// ============================================================================
// Microsoft Graph Security Executor — secure scores & control profiles
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0/security';

export const microsoftGraphSecurityExecutor: ServiceExecutor = {
  name: 'Microsoft Graph Security',

  supportedOperations: [
    'secureScore:get',
    'secureScore:getAll',
    'secureScoreControlProfile:get',
    'secureScoreControlProfile:getAll',
    'secureScoreControlProfile:update',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'secureScore:get':                      return await getSecureScore(parameters, credentials);
      case 'secureScore:getAll':                   return await getAllSecureScores(parameters, credentials);
      case 'secureScoreControlProfile:get':        return await getControlProfile(parameters, credentials);
      case 'secureScoreControlProfile:getAll':     return await getAllControlProfiles(parameters, credentials);
      case 'secureScoreControlProfile:update':     return await updateControlProfile(parameters, credentials);
      default:
        return { success: false, error: `Graph Security: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/secureScores?$top=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Graph Security API returned ${res.status}` };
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

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const cleanBody = body
      ? Object.fromEntries(Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== ''))
      : undefined;

    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(cleanBody && Object.keys(cleanBody).length > 0 && { body: JSON.stringify(cleanBody) }),
    });

    if (res.status === 204) return { success: true, data: { updated: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Graph Security ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Graph Security request failed: ${error.message}` };
  }
}

function buildODataQuery(params: Record<string, any>): string {
  const parts: string[] = [];
  const filters = params.filters || {};

  if (filters.filter) parts.push(`$filter=${encodeURIComponent(filters.filter)}`);

  const limit = params.returnAll ? undefined : (params.limit || 50);
  if (limit) parts.push(`$top=${limit}`);

  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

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
        return { success: false, error: `Graph Security ${res.status}: ${msg}` };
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

// ============================================================================
// SECURE SCORE OPERATIONS
// ============================================================================

async function getSecureScore(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.secureScoreId) return { success: false, error: 'secureScoreId is required' };
  return apiCall('GET', `/secureScores/${params.secureScoreId}`, creds);
}

async function getAllSecureScores(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const query = buildODataQuery(params);

  // Handle includeControlScores filter
  const filters = params.filters || {};
  let selectQuery = '';
  if (!filters.includeControlScores) {
    // By default the API includes controlScores which is heavy — exclude if not wanted
    selectQuery = query ? '&$select=id,azureTenantId,activeUserCount,createdDateTime,currentScore,maxScore' : '?$select=id,azureTenantId,activeUserCount,createdDateTime,currentScore,maxScore';
  }

  if (params.returnAll) return await paginateAll('/secureScores', query + selectQuery, creds);
  return apiCall('GET', `/secureScores${query}${selectQuery}`, creds);
}

// ============================================================================
// SECURE SCORE CONTROL PROFILE OPERATIONS
// ============================================================================

async function getControlProfile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.secureScoreControlProfileId) return { success: false, error: 'secureScoreControlProfileId is required' };
  return apiCall('GET', `/secureScoreControlProfiles/${params.secureScoreControlProfileId}`, creds);
}

async function getAllControlProfiles(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const query = buildODataQuery(params);
  if (params.returnAll) return await paginateAll('/secureScoreControlProfiles', query, creds);
  return apiCall('GET', `/secureScoreControlProfiles${query}`, creds);
}

async function updateControlProfile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.secureScoreControlProfileId) return { success: false, error: 'secureScoreControlProfileId is required' };
  if (!params.provider) return { success: false, error: 'provider is required' };
  if (!params.vendor) return { success: false, error: 'vendor is required' };

  const updateFields = params.updateFields || {};

  const body: any = {
    vendorInformation: {
      provider: params.provider,
      vendor: params.vendor,
    },
  };

  if (updateFields.assignedTo) body.assignedTo = updateFields.assignedTo;
  if (updateFields.comment) body.comment = updateFields.comment;
  if (updateFields.state) body.state = updateFields.state;
  if (updateFields.tenantNote) body.tenantNote = updateFields.tenantNote;

  return apiCall('PATCH', `/secureScoreControlProfiles/${params.secureScoreControlProfileId}`, creds, body);
}
