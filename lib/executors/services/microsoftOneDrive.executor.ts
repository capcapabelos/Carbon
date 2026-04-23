// lib/executors/services/microsoftOneDrive.executor.ts
// ============================================================================
// Microsoft OneDrive Executor — files, folders + polling trigger
// All via Microsoft Graph API v1.0
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0/me/drive';

export const microsoftOneDriveExecutor: ServiceExecutor = {
  name: 'Microsoft OneDrive',

  supportedOperations: [
    'file:copy', 'file:delete', 'file:download', 'file:get', 'file:rename',
    'file:search', 'file:share', 'file:upload',
    'folder:create', 'folder:delete', 'folder:getChildren', 'folder:rename',
    'folder:search', 'folder:share',
    'trigger:fileCreated', 'trigger:fileUpdated', 'trigger:folderCreated', 'trigger:folderUpdated',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'file:copy':     return await copyFile(parameters, credentials);
      case 'file:delete':   return await deleteItem(parameters.fileId, credentials);
      case 'file:download': return await downloadFile(parameters, credentials);
      case 'file:get':      return await getItem(parameters.fileId, credentials);
      case 'file:rename':   return await renameItem(parameters, credentials);
      case 'file:search':   return await searchItems(parameters, credentials);
      case 'file:share':    return await shareItem(parameters.fileId, parameters, credentials);
      case 'file:upload':   return await uploadFile(parameters, credentials);

      case 'folder:create':      return await createFolder(parameters, credentials);
      case 'folder:delete':      return await deleteItem(parameters.folderId, credentials);
      case 'folder:getChildren': return await getChildren(parameters, credentials);
      case 'folder:rename':      return await renameItem(parameters, credentials);
      case 'folder:search':      return await searchItems(parameters, credentials);
      case 'folder:share':       return await shareItem(parameters.folderId, parameters, credentials);

      case 'trigger:fileCreated':
      case 'trigger:fileUpdated':
      case 'trigger:folderCreated':
      case 'trigger:folderUpdated':
        return await pollDelta(parameters, credentials, operation);

      default:
        return { success: false, error: `OneDrive: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/root`, { headers: authHeaders(credentials) });
      if (!res.ok) return { success: false, error: `OneDrive API returned ${res.status}` };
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

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
  extraHeaders?: Record<string, string>,
): Promise<ExecuteResponse> {
  try {
    const hdrs: Record<string, string> = { ...authHeaders(creds), ...extraHeaders };
    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: hdrs,
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };
    if (res.status === 202) return { success: true, data: { accepted: true, location: res.headers.get('Location') } };

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/octet-stream') || contentType.includes('image/') || contentType.includes('application/pdf')) {
      const buffer = await res.arrayBuffer();
      return { success: true, data: { binary: Buffer.from(buffer).toString('base64'), mimeType: contentType } };
    }

    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: `OneDrive API ${res.status}: ${data?.error?.message || JSON.stringify(data)}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `OneDrive request failed: ${error.message}` };
  }
}

// ============================================================================
// FILE OPERATIONS
// ============================================================================

async function getItem(itemId: string, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!itemId) return { success: false, error: 'itemId is required' };
  return apiCall('GET', `/items/${itemId}`, creds);
}

async function deleteItem(itemId: string, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!itemId) return { success: false, error: 'itemId is required' };
  return apiCall('DELETE', `/items/${itemId}`, creds);
}

async function downloadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.fileId) return { success: false, error: 'fileId is required' };
  return apiCall('GET', `/items/${params.fileId}/content`, creds);
}

async function copyFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.fileId) return { success: false, error: 'fileId is required' };

  const body: any = {};
  const additional = params.additionalFields || {};
  if (additional.name) body.name = additional.name;

  const parentRef = params.parentReference || {};
  if (Object.keys(parentRef).length > 0) {
    body.parentReference = {};
    if (parentRef.driveId) body.parentReference.driveId = parentRef.driveId;
    if (parentRef.id) body.parentReference.id = parentRef.id;
    if (parentRef.path) body.parentReference.path = parentRef.path;
  }

  return apiCall('POST', `/items/${params.fileId}/copy`, creds, body);
}

async function renameItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const itemId = params.itemId;
  if (!itemId) return { success: false, error: 'itemId is required' };
  if (!params.newName) return { success: false, error: 'newName is required' };

  return apiCall('PATCH', `/items/${itemId}`, creds, { name: params.newName });
}

async function searchItems(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };
  return apiCall('GET', `/root/search(q='${encodeURIComponent(params.query)}')`, creds);
}

async function shareItem(itemId: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!itemId) return { success: false, error: 'itemId is required' };

  return apiCall('POST', `/items/${itemId}/createLink`, creds, {
    type: params.type || 'view',
    scope: params.scope || 'anonymous',
  });
}

async function uploadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.parentId) return { success: false, error: 'parentId is required' };

  const fileName = params.fileName || 'upload.txt';
  const content = params.binaryContent || params.fileContent || '';

  return apiCall('PUT', `/items/${params.parentId}:/${encodeURIComponent(fileName)}:/content`, creds, content, {
    'Content-Type': 'application/octet-stream',
  });
}

// ============================================================================
// FOLDER OPERATIONS
// ============================================================================

async function createFolder(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.name) return { success: false, error: 'folder name is required' };

  const options = params.options || {};
  const parentPath = options.parentFolderId
    ? `/items/${options.parentFolderId}/children`
    : '/root/children';

  return apiCall('POST', parentPath, creds, {
    name: params.name,
    folder: {},
    '@microsoft.graph.conflictBehavior': 'rename',
  });
}

async function getChildren(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.folderId) return { success: false, error: 'folderId is required' };
  return apiCall('GET', `/items/${params.folderId}/children`, creds);
}

// ============================================================================
// TRIGGER: DELTA POLLING
// ============================================================================

async function pollDelta(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  event: string,
): Promise<ExecuteResponse> {
  try {
    const folderId = resolveLocator(params.folderId);
    const fileId = resolveLocator(params.fileId);

    // Specific file watch
    if (event === 'fileUpdated' && params.watch === 'selectedFile' && fileId) {
      const result = await apiCall('GET', `/items/${fileId}`, creds);
      if (!result.success) return result;

      const item = result.data;
      const lastModified = item?.lastModifiedDateTime;

      if (params.lastTimestamp && lastModified && lastModified > params.lastTimestamp) {
        return {
          success: true,
          data: [item],
          meta: { type: 'trigger', event, snapshot: { lastTimestamp: lastModified } },
        };
      }

      return {
        success: true,
        data: [],
        meta: { type: 'trigger', event, snapshot: { lastTimestamp: lastModified || params.lastTimestamp } },
      };
    }

    // Delta query for folder or root
    const deltaPath = folderId
      ? `/items/${folderId}/delta`
      : '/root/delta';

    const deltaToken = params.deltaToken;
    const url = deltaToken ? `${deltaPath}?token=${deltaToken}` : deltaPath;

    const result = await apiCall('GET', url, creds);
    if (!result.success) return result;

    const items = result.data?.value || [];
    const nextDeltaLink = result.data?.['@odata.deltaLink'];
    const nextToken = nextDeltaLink
      ? new URL(nextDeltaLink).searchParams.get('token')
      : undefined;

    // Filter by event type
    const isFileEvent = event.startsWith('file');
    const isCreated = event.includes('Created');

    const filtered = items.filter((item: any) => {
      const isFolder = !!item.folder;
      if (isFileEvent && isFolder) return false;
      if (!isFileEvent && !isFolder) return false;

      if (isCreated) {
        return item.createdDateTime === item.lastModifiedDateTime;
      }
      return true;
    });

    return {
      success: true,
      data: filtered,
      meta: {
        type: 'trigger',
        event,
        count: filtered.length,
        snapshot: { deltaToken: nextToken },
      },
    };
  } catch (error: any) {
    return { success: false, error: `OneDrive poll failed: ${error.message}` };
  }
}
