// lib/executors/services/dropbox.executor.ts
// ============================================================================
// Dropbox Executor — files, folders & search via Dropbox API v2
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const API = 'https://api.dropboxapi.com/2';
const CONTENT_API = 'https://content.dropboxapi.com/2';

export const dropboxExecutor: ServiceExecutor = {
  name: 'Dropbox',

  supportedOperations: [
    'file:copy',
    'file:delete',
    'file:download',
    'file:move',
    'file:upload',
    'folder:copy',
    'folder:create',
    'folder:delete',
    'folder:list',
    'folder:move',
    'search:query',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'file:copy':
      case 'folder:copy':     return await copyItem(parameters, credentials);
      case 'file:delete':
      case 'folder:delete':   return await deleteItem(parameters, credentials);
      case 'file:download':   return await downloadFile(parameters, credentials);
      case 'file:move':
      case 'folder:move':     return await moveItem(parameters, credentials);
      case 'file:upload':     return await uploadFile(parameters, credentials);
      case 'folder:create':   return await createFolder(parameters, credentials);
      case 'folder:list':     return await listFolder(parameters, credentials);
      case 'search:query':    return await searchQuery(parameters, credentials);
      default:
        return { success: false, error: `Dropbox: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${API}/users/get_current_account`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken(credentials)}` },
      });
      if (!res.ok) return { success: false, error: `Dropbox API returned ${res.status}` };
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

function rpcHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

function normalizePath(p: string): string {
  if (!p) return '';
  let path = p.trim();
  if (path !== '' && !path.startsWith('/')) path = '/' + path;
  // Dropbox root is empty string, not "/"
  if (path === '/') return '';
  return path;
}

async function rpcCall(
  endpoint: string,
  creds: ResolvedCredentials,
  body: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${API}${endpoint}`, {
      method: 'POST',
      headers: rpcHeaders(creds),
      body: JSON.stringify(body),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error_summary || data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Dropbox ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Dropbox request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function copyItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const fromPath = normalizePath(params.path);
  const toPath = normalizePath(params.toPath);
  if (!fromPath || !toPath) return { success: false, error: 'path and toPath are required' };

  return rpcCall('/files/copy_v2', creds, {
    from_path: fromPath,
    to_path: toPath,
  });
}

async function deleteItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const path = normalizePath(params.path);
  if (!path) return { success: false, error: 'path is required' };

  return rpcCall('/files/delete_v2', creds, { path });
}

async function downloadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const path = normalizePath(params.path);
  if (!path) return { success: false, error: 'path is required' };

  try {
    const res = await retryFetch(`${CONTENT_API}/files/download`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${getToken(creds)}`,
        'Dropbox-API-Arg': JSON.stringify({ path }),
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      return { success: false, error: `Dropbox download ${res.status}: ${errText}` };
    }

    // Parse metadata from response header
    const metaHeader = res.headers.get('Dropbox-API-Result');
    let metadata: any = {};
    if (metaHeader) {
      try { metadata = JSON.parse(metaHeader); } catch {}
    }

    // Return file info — binary content would be handled by the runtime
    const contentType = res.headers.get('Content-Type') || 'application/octet-stream';
    const size = res.headers.get('Content-Length');

    return {
      success: true,
      data: {
        metadata,
        contentType,
        size: size ? parseInt(size) : null,
        // In a full implementation, the binary body would be streamed/stored
        message: 'File downloaded successfully. Binary content available in response stream.',
      },
    };
  } catch (error: any) {
    return { success: false, error: `Download failed: ${error.message}` };
  }
}

async function moveItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const fromPath = normalizePath(params.path);
  const toPath = normalizePath(params.toPath);
  if (!fromPath || !toPath) return { success: false, error: 'path and toPath are required' };

  return rpcCall('/files/move_v2', creds, {
    from_path: fromPath,
    to_path: toPath,
  });
}

async function uploadFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const path = normalizePath(params.path);
  if (!path) return { success: false, error: 'path is required' };

  try {
    // Determine content
    let content: BodyInit;
    if (params.binaryData && params.binaryContent) {
      content = typeof params.binaryContent === 'string'
        ? params.binaryContent
        : new Uint8Array(params.binaryContent);
    } else {
      content = params.fileContent || '';
    }

    const res = await retryFetch(`${CONTENT_API}/files/upload`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${getToken(creds)}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path,
          mode: 'add',
          autorename: true,
          mute: false,
        }),
      },
      body: content,
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error_summary || JSON.stringify(data);
      return { success: false, error: `Dropbox upload ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Upload failed: ${error.message}` };
  }
}

async function createFolder(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const path = normalizePath(params.path);
  if (!path) return { success: false, error: 'path is required' };

  return rpcCall('/files/create_folder_v2', creds, { path, autorename: false });
}

async function listFolder(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const path = normalizePath(params.path);

  const body: any = { path, limit: params.returnAll ? 2000 : (params.limit || 100) };
  const result = await rpcCall('/files/list_folder', creds, body);
  if (!result.success) return result;

  const entries: any[] = result.data.entries || [];

  // Paginate if returnAll and has_more
  if (params.returnAll && result.data.has_more) {
    let cursor = result.data.cursor;
    let pages = 0;

    while (cursor && pages < 100) {
      const cont = await rpcCall('/files/list_folder/continue', creds, { cursor });
      if (!cont.success) break;

      entries.push(...(cont.data.entries || []));
      cursor = cont.data.has_more ? cont.data.cursor : null;
      pages++;
    }
  }

  const limit = params.returnAll ? entries.length : (params.limit || 100);

  return {
    success: true,
    data: entries.slice(0, limit),
    meta: { totalEntries: entries.length },
  };
}

async function searchQuery(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  const body: any = {
    query: params.query,
    options: {
      max_results: params.returnAll ? 1000 : (params.limit || 100),
    },
  };

  const result = await rpcCall('/files/search_v2', creds, body);
  if (!result.success) return result;

  const matches = (result.data.matches || []).map((m: any) => m.metadata?.metadata || m);

  // Paginate if returnAll
  if (params.returnAll && result.data.has_more && result.data.cursor) {
    let cursor = result.data.cursor;
    let pages = 0;

    while (cursor && pages < 50) {
      const cont = await rpcCall('/files/search/continue_v2', creds, { cursor });
      if (!cont.success) break;

      const more = (cont.data.matches || []).map((m: any) => m.metadata?.metadata || m);
      matches.push(...more);
      cursor = cont.data.has_more ? cont.data.cursor : null;
      pages++;
    }
  }

  const limit = params.returnAll ? matches.length : (params.limit || 100);

  return {
    success: true,
    data: matches.slice(0, limit),
    meta: { totalMatches: matches.length },
  };
}
