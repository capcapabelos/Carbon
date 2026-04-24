// lib/executors/services/microsoftSharePoint.executor.ts
// ============================================================================
// Microsoft SharePoint Executor — files, list items, lists via Graph API
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';

export const microsoftSharePointExecutor: ServiceExecutor = {
  name: 'Microsoft SharePoint',

  supportedOperations: [
    'file:download', 'file:get', 'file:getMany', 'file:upload', 'file:delete',
    'item:create', 'item:delete', 'item:get', 'item:getMany', 'item:update',
    'list:get', 'list:getMany',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // File — storage puro, paralelo OneDrive
    'file:get':      'governed',
    'file:getMany':  'governed',
    'file:download': 'governed',
    'file:upload':   'governed',
    'file:delete':   'governed',

    // Item — SharePoint List items SON OT rows (joya del servicio)
    'item:create':  'reciprocal',
    'item:update':  'reciprocal',
    'item:get':     'inbound',
    'item:getMany': 'inbound',
    'item:delete':  'outbound',

    // List — schema admin
    'list:get':     'governed',
    'list:getMany': 'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'file:get':      return await getFile(parameters, credentials);
      case 'file:getMany':  return await getManyFiles(parameters, credentials);
      case 'file:download': return await downloadFile(parameters, credentials);
      case 'file:upload':   return await uploadFile(parameters, credentials);
      case 'file:delete':   return await deleteFile(parameters, credentials);

      case 'item:create':   return await createItem(parameters, credentials);
      case 'item:delete':   return await deleteItem(parameters, credentials);
      case 'item:get':      return await getItem(parameters, credentials);
      case 'item:getMany':  return await getManyItems(parameters, credentials);
      case 'item:update':   return await updateItem(parameters, credentials);

      case 'list:get':      return await getList(parameters, credentials);
      case 'list:getMany':  return await getManyLists(parameters, credentials);

      default:
        return { success: false, error: `SharePoint: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/sites?search=*&$top=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `SharePoint API returned ${res.status}` };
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

function resolveLocator(param: any): string {
  if (!param) return '';
  if (typeof param === 'string') return param;
  return param.value || param.id || '';
}

function siteId(params: Record<string, any>): string {
  return resolveLocator(params.siteId);
}

function driveId(params: Record<string, any>): string {
  return resolveLocator(params.driveId);
}

function fileId(params: Record<string, any>): string {
  return resolveLocator(params.fileId);
}

function listId(params: Record<string, any>): string {
  return resolveLocator(params.listId);
}

function parentId(params: Record<string, any>): string {
  return resolveLocator(params.parentId);
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
  extraHeaders?: Record<string, string>,
): Promise<ExecuteResponse> {
  try {
    const headers: Record<string, string> = { ...authHeaders(creds), ...extraHeaders };

    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers,
      ...(body && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    // Binary response for downloads
    if (res.headers.get('content-type')?.includes('application/octet-stream') ||
        res.headers.get('content-type')?.includes('application/pdf')) {
      const buffer = await res.arrayBuffer();
      return {
        success: true,
        data: {
          binary: Buffer.from(buffer).toString('base64'),
          mimeType: res.headers.get('content-type') || 'application/octet-stream',
        },
      };
    }

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `SharePoint API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `SharePoint request failed: ${error.message}` };
  }
}

async function paginateOData(
  path: string,
  creds: ResolvedCredentials,
  maxPages: number = 50,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let url: string | null = `${GRAPH_API}${path}`;
  let pages = 0;

  while (url && pages < maxPages) {
    const res: Response = await retryFetch(url, { headers: authHeaders(creds) });
    const data: any = await res.json();
    if (!res.ok) {
      return { success: false, error: `SharePoint API ${res.status}: ${data?.error?.message || JSON.stringify(data)}` };
    }
    if (data.value) allItems.push(...data.value);
    url = data['@odata.nextLink'] || null;
    pages++;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}

// ============================================================================
// FILE OPERATIONS
// ============================================================================

function drivePath(params: Record<string, any>): string {
  return `/sites/${siteId(params)}/drives/${driveId(params)}`;
}

async function getFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !driveId(params) || !fileId(params)) {
    return { success: false, error: 'siteId, driveId, and fileId are required' };
  }
  return apiCall('GET', `${drivePath(params)}/items/${fileId(params)}`, creds);
}

async function getManyFiles(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !driveId(params)) {
    return { success: false, error: 'siteId and driveId are required' };
  }

  const folder = parentId(params);
  const basePath = folder
    ? `${drivePath(params)}/items/${folder}/children`
    : `${drivePath(params)}/root/children`;

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return await paginateOData(basePath, creds);
  return apiCall('GET', `${basePath}${qs}`, creds);
}

async function downloadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !driveId(params) || !fileId(params)) {
    return { success: false, error: 'siteId, driveId, and fileId are required' };
  }
  return apiCall('GET', `${drivePath(params)}/items/${fileId(params)}/content`, creds);
}

async function uploadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !driveId(params) || !params.fileName) {
    return { success: false, error: 'siteId, driveId, and fileName are required' };
  }

  const folder = parentId(params) || 'root';
  const folderPart = folder === 'root' ? 'root' : `items/${folder}`;
  const path = `${drivePath(params)}/${folderPart}:/${encodeURIComponent(params.fileName)}:/content`;

  // Binary upload
  return apiCall('PUT', path, creds, params.binaryContent || '', {
    'Content-Type': 'application/octet-stream',
  });
}

async function deleteFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !driveId(params) || !fileId(params)) {
    return { success: false, error: 'siteId, driveId, and fileId are required' };
  }
  return apiCall('DELETE', `${drivePath(params)}/items/${fileId(params)}`, creds);
}

// ============================================================================
// LIST ITEM OPERATIONS
// ============================================================================

function listPath(params: Record<string, any>): string {
  return `/sites/${siteId(params)}/lists/${listId(params)}`;
}

async function createItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params)) {
    return { success: false, error: 'siteId and listId are required' };
  }

  const fields = params.fields?.value || params.fields || {};
  return apiCall('POST', `${listPath(params)}/items`, creds, { fields });
}

async function deleteItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params) || !params.itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  return apiCall('DELETE', `${listPath(params)}/items/${params.itemId}`, creds);
}

async function getItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params) || !params.itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  return apiCall('GET', `${listPath(params)}/items/${params.itemId}?expand=fields`, creds);
}

async function getManyItems(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params)) {
    return { success: false, error: 'siteId and listId are required' };
  }

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}&expand=fields` : '?expand=fields';

  if (params.returnAll) return await paginateOData(`${listPath(params)}/items?expand=fields`, creds);
  return apiCall('GET', `${listPath(params)}/items${qs}`, creds);
}

async function updateItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params) || !params.itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }

  const fields = params.fields?.value || params.fields || {};
  return apiCall('PATCH', `${listPath(params)}/items/${params.itemId}/fields`, creds, fields);
}

// ============================================================================
// LIST OPERATIONS
// ============================================================================

async function getList(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params)) {
    return { success: false, error: 'siteId and listId are required' };
  }
  return apiCall('GET', `/sites/${siteId(params)}/lists/${listId(params)}`, creds);
}

async function getManyLists(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params)) return { success: false, error: 'siteId is required' };

  const limit = params.returnAll ? undefined : (params.limit || 50);
  const qs = limit ? `?$top=${limit}` : '';

  if (params.returnAll) return await paginateOData(`/sites/${siteId(params)}/lists`, creds);
  return apiCall('GET', `/sites/${siteId(params)}/lists${qs}`, creds);
}
