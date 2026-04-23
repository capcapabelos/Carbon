// lib/executors/services/n8n.executor.ts
// ============================================================================
// n8n Executor — manage workflows, executions, credentials, audits
// Talks to the n8n REST API (self-hosted or cloud instance)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const n8nExecutor: ServiceExecutor = {
  name: 'n8n',

  supportedOperations: [
    'audit:generate',
    'credential:create', 'credential:delete', 'credential:getSchema',
    'execution:delete', 'execution:get', 'execution:getAll',
    'workflow:activate', 'workflow:create', 'workflow:deactivate', 'workflow:delete',
    'workflow:get', 'workflow:getAll', 'workflow:update',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'audit:generate':       return await generateAudit(parameters, credentials);

      case 'credential:create':    return await createCredential(parameters, credentials);
      case 'credential:delete':    return await deleteCredential(parameters, credentials);
      case 'credential:getSchema': return await getCredentialSchema(parameters, credentials);

      case 'execution:delete':     return await deleteExecution(parameters, credentials);
      case 'execution:get':        return await getExecution(parameters, credentials);
      case 'execution:getAll':     return await getAllExecutions(parameters, credentials);

      case 'workflow:activate':    return await activateWorkflow(parameters, credentials);
      case 'workflow:create':      return await createWorkflow(parameters, credentials);
      case 'workflow:deactivate':  return await deactivateWorkflow(parameters, credentials);
      case 'workflow:delete':      return await deleteWorkflow(parameters, credentials);
      case 'workflow:get':         return await getWorkflow(parameters, credentials);
      case 'workflow:getAll':      return await getAllWorkflows(parameters, credentials);
      case 'workflow:update':      return await updateWorkflow(parameters, credentials);

      default:
        return { success: false, error: `n8n: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${getBaseUrl(credentials)}/api/v1/workflows?limit=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `n8n API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  return (creds.baseUrl || creds.url || '').replace(/\/+$/, '');
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'X-N8N-API-KEY': creds.apiKey || '',
    'Content-Type': 'application/json',
    'Accept': 'application/json',
  };
}

function resolveLocator(param: any): string {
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
    const base = getBaseUrl(creds);
    if (!base) return { success: false, error: 'n8n baseUrl is required in credentials' };

    const res = await retryFetch(`${base}/api/v1${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || JSON.stringify(data);
      return { success: false, error: `n8n API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `n8n request failed: ${error.message}` };
  }
}

// ============================================================================
// AUDIT
// ============================================================================

async function generateAudit(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const options = params.options || {};
  const body: any = {};

  if (options.categories?.length) body.categories = options.categories;
  if (options.daysAbandonedWorkflow) body.daysAbandonedWorkflow = options.daysAbandonedWorkflow;

  return apiCall('POST', '/audit', creds, Object.keys(body).length > 0 ? body : undefined);
}

// ============================================================================
// CREDENTIAL OPERATIONS
// ============================================================================

async function createCredential(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.credentialTypeName) return { success: false, error: 'credentialTypeName is required' };
  if (!params.name) return { success: false, error: 'name is required' };

  let data: any = {};
  if (params.data) {
    data = typeof params.data === 'string' ? JSON.parse(params.data) : params.data;
  }

  return apiCall('POST', '/credentials', creds, {
    name: params.name,
    type: params.credentialTypeName,
    data,
  });
}

async function deleteCredential(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.credentialId) return { success: false, error: 'credentialId is required' };
  return apiCall('DELETE', `/credentials/${params.credentialId}`, creds);
}

async function getCredentialSchema(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.credentialTypeName) return { success: false, error: 'credentialTypeName is required' };
  return apiCall('GET', `/credentials/schema/${params.credentialTypeName}`, creds);
}

// ============================================================================
// EXECUTION OPERATIONS
// ============================================================================

async function deleteExecution(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.executionId) return { success: false, error: 'executionId is required' };
  return apiCall('DELETE', `/executions/${params.executionId}`, creds);
}

async function getExecution(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.executionId) return { success: false, error: 'executionId is required' };

  const options = params.options || {};
  const qs = options.includeData ? '?includeData=true' : '';

  return apiCall('GET', `/executions/${params.executionId}${qs}`, creds);
}

async function getAllExecutions(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [];

  const limit = params.returnAll ? 250 : (params.limit || 50);
  parts.push(`limit=${limit}`);
  if (filters.workflowId) parts.push(`workflowId=${filters.workflowId}`);
  if (filters.status) parts.push(`status=${filters.status}`);

  const qs = `?${parts.join('&')}`;

  if (params.returnAll) {
    const allItems: any[] = [];
    let cursor: string | undefined;
    let pages = 0;

    while (pages < 50) {
      const cursorQs = cursor ? `${qs}&cursor=${cursor}` : qs;
      const result = await apiCall('GET', `/executions${cursorQs}`, creds);
      if (!result.success) return result;

      const items = result.data?.data || result.data || [];
      if (Array.isArray(items)) allItems.push(...items);
      else break;

      cursor = result.data?.nextCursor;
      if (!cursor) break;
      pages++;
    }

    return { success: true, data: allItems, meta: { total: allItems.length } };
  }

  return apiCall('GET', `/executions${qs}`, creds);
}

// ============================================================================
// WORKFLOW OPERATIONS
// ============================================================================

async function activateWorkflow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = resolveLocator(params.workflowId);
  if (!id) return { success: false, error: 'workflowId is required' };
  return apiCall('PATCH', `/workflows/${id}`, creds, { active: true });
}

async function createWorkflow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  let workflowData: any;
  if (params.workflowJson) {
    workflowData = typeof params.workflowJson === 'string' ? JSON.parse(params.workflowJson) : params.workflowJson;
  }
  if (!workflowData) return { success: false, error: 'workflowJson is required' };

  return apiCall('POST', '/workflows', creds, workflowData);
}

async function deactivateWorkflow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = resolveLocator(params.workflowId);
  if (!id) return { success: false, error: 'workflowId is required' };
  return apiCall('PATCH', `/workflows/${id}`, creds, { active: false });
}

async function deleteWorkflow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = resolveLocator(params.workflowId);
  if (!id) return { success: false, error: 'workflowId is required' };
  return apiCall('DELETE', `/workflows/${id}`, creds);
}

async function getWorkflow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = resolveLocator(params.workflowId);
  if (!id) return { success: false, error: 'workflowId is required' };
  return apiCall('GET', `/workflows/${id}`, creds);
}

async function getAllWorkflows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [];

  const limit = params.returnAll ? 250 : (params.limit || 50);
  parts.push(`limit=${limit}`);
  if (filters.active !== undefined) parts.push(`active=${filters.active}`);
  if (filters.tags) parts.push(`tags=${encodeURIComponent(filters.tags)}`);

  const qs = `?${parts.join('&')}`;

  if (params.returnAll) {
    const allItems: any[] = [];
    let cursor: string | undefined;
    let pages = 0;

    while (pages < 50) {
      const cursorQs = cursor ? `${qs}&cursor=${cursor}` : qs;
      const result = await apiCall('GET', `/workflows${cursorQs}`, creds);
      if (!result.success) return result;

      const items = result.data?.data || result.data || [];
      if (Array.isArray(items)) allItems.push(...items);
      else break;

      cursor = result.data?.nextCursor;
      if (!cursor) break;
      pages++;
    }

    return { success: true, data: allItems, meta: { total: allItems.length } };
  }

  return apiCall('GET', `/workflows${qs}`, creds);
}

async function updateWorkflow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = resolveLocator(params.workflowId);
  if (!id) return { success: false, error: 'workflowId is required' };

  const fields = params.updateFields || {};
  const body: any = {};

  if (fields.name) body.name = fields.name;
  if (fields.nodes) body.nodes = typeof fields.nodes === 'string' ? JSON.parse(fields.nodes) : fields.nodes;
  if (fields.connections) body.connections = typeof fields.connections === 'string' ? JSON.parse(fields.connections) : fields.connections;
  if (fields.settings) body.settings = typeof fields.settings === 'string' ? JSON.parse(fields.settings) : fields.settings;

  if (Object.keys(body).length === 0) return { success: false, error: 'At least one update field is required' };

  return apiCall('PATCH', `/workflows/${id}`, creds, body);
}
