// lib/executors/services/box.executor.ts
// ============================================================================
// Box Executor — File & Folder operations
// ============================================================================
//
// Box API v2.0 — OAuth2 Bearer auth
// API Reference: https://developer.box.com/reference/
//
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { extractOperationKeys } from '../utils/extract-operations';
import { boxNode } from '@/lib/nodes/box/Box.node';

const AUTO_OPS = extractOperationKeys(boxNode);
const BOX_API = 'https://api.box.com/2.0';
const BOX_UPLOAD = 'https://upload.box.com/api/2.0';

export const boxExecutor: ServiceExecutor = {
  name: 'Box',
  supportedOperations: AUTO_OPS,

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    try {
      switch (opKey) {
        // ══════════════════════════════════════════════════════════════
        // FILE
        // ══════════════════════════════════════════════════════════════
        case 'file:copy': {
          const body: any = {
            parent: { id: parameters.parentId || '0' },
          };
          const af = parameters.additionalFields || {};
          if (af.name) body.name = af.name;
          if (af.version) body.version = af.version;
          const qs = af.fields ? `?fields=${af.fields}` : '';
          return boxRequest('POST', `/files/${parameters.fileId}/copy${qs}`, credentials, body);
        }

        case 'file:delete': {
          return boxRequest('DELETE', `/files/${parameters.fileId}`, credentials);
        }

        case 'file:download': {
          const res = await fetch(`${BOX_API}/files/${parameters.fileId}/content`, {
            headers: authHeaders(credentials),
            redirect: 'follow',
          });
          if (!res.ok) {
            const text = await res.text();
            return { success: false, error: `Box ${res.status}: ${text}` };
          }
          return {
            success: true,
            data: {
              fileId: parameters.fileId,
              contentType: res.headers.get('content-type'),
              contentLength: res.headers.get('content-length'),
              message: 'File content available in binary output',
            },
          };
        }

        case 'file:get': {
          const af = parameters.additionalFields || {};
          const qs = af.fields ? `?fields=${af.fields}` : '';
          return boxRequest('GET', `/files/${parameters.fileId}${qs}`, credentials);
        }

        case 'file:search': {
          return handleSearch(parameters, credentials, 'file');
        }

        case 'file:share': {
          return handleShare('file', parameters.fileId, parameters, credentials);
        }

        case 'file:upload': {
          const parentId = parameters.parentId || '0';
          const fileName = parameters.fileName || 'untitled';
          const content = parameters.fileContent || '';

          const attributes = JSON.stringify({
            name: fileName,
            parent: { id: parentId },
          });

          const formBody = new FormData();
          formBody.append('attributes', attributes);
          formBody.append('file', new Blob([content]), fileName);

          const res = await fetch(`${BOX_UPLOAD}/files/content`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${getToken(credentials)}` },
            body: formBody,
          });

          const data = await res.json();
          if (!res.ok) {
            return { success: false, error: `Box upload ${res.status}: ${data.message || JSON.stringify(data)}` };
          }
          return { success: true, data };
        }

        // ══════════════════════════════════════════════════════════════
        // FOLDER
        // ══════════════════════════════════════════════════════════════
        case 'folder:create': {
          const body: any = {
            name: parameters.name,
            parent: { id: parameters.parentId || '0' },
          };
          const opts = parameters.options || {};
          if (opts.access) body.folder_upload_email = { access: opts.access };
          const qs = opts.fields ? `?fields=${opts.fields}` : '';
          return boxRequest('POST', `/folders${qs}`, credentials, body);
        }

        case 'folder:delete': {
          const recursive = parameters.recursive ? '?recursive=true' : '';
          return boxRequest('DELETE', `/folders/${parameters.folderId}${recursive}`, credentials);
        }

        case 'folder:get': {
          return boxRequest('GET', `/folders/${parameters.folderId}`, credentials);
        }

        case 'folder:search': {
          return handleSearch(parameters, credentials, 'folder');
        }

        case 'folder:share': {
          return handleShare('folder', parameters.folderId, parameters, credentials);
        }

        case 'folder:update': {
          const uf = parameters.updateFields || {};
          const body: any = {};
          if (uf.name) body.name = uf.name;
          if (uf.description) body.description = uf.description;
          if (uf.parentId) body.parent = { id: uf.parentId };
          if (uf.tags) body.tags = uf.tags.split(',').map((t: string) => t.trim());
          if (uf.can_non_owners_invite !== undefined) body.can_non_owners_invite = uf.can_non_owners_invite;
          if (uf.can_non_owners_view_collaborators !== undefined) body.can_non_owners_view_collaborators = uf.can_non_owners_view_collaborators;
          if (uf.is_collaboration_restricted_to_enterprise !== undefined) body.is_collaboration_restricted_to_enterprise = uf.is_collaboration_restricted_to_enterprise;
          const qs = uf.fields ? `?fields=${uf.fields}` : '';
          return boxRequest('PUT', `/folders/${parameters.folderId}${qs}`, credentials, body);
        }

        default:
          return { success: false, error: `Box: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `Box ${opKey} failed: ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const result = await boxRequest('GET', '/users/me', credentials);
    return { success: result.success, error: result.error };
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

async function boxRequest(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const cleanBody = body ? Object.fromEntries(
      Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== '')
    ) : undefined;

    const res = await fetch(`${BOX_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(cleanBody && Object.keys(cleanBody).length > 0 && { body: JSON.stringify(cleanBody) }),
    });

    if (res.status === 204) {
      return { success: true, data: { deleted: true } };
    }

    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: `Box API ${res.status}: ${data.message || data.error || JSON.stringify(data)}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Box request failed: ${error.message}` };
  }
}

/**
 * Handle search for both files and folders.
 * Box search API is unified — we filter by type.
 */
async function handleSearch(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  type: 'file' | 'folder',
): Promise<ExecuteResponse> {
  const query = encodeURIComponent(params.query || '');
  const limit = params.returnAll ? 200 : (params.limit || 100);
  const af = params.additionalFields || {};

  const qsParams: string[] = [
    `query=${query}`,
    `type=${type}`,
    `limit=${limit}`,
  ];

  if (af.content_types) qsParams.push(`content_types=${af.content_types}`);
  if (af.file_extensions) qsParams.push(`file_extensions=${af.file_extensions}`);
  if (af.ancestor_folder_ids) qsParams.push(`ancestor_folder_ids=${af.ancestor_folder_ids}`);
  if (af.scope) qsParams.push(`scope=${af.scope}`);
  if (af.sort) qsParams.push(`sort=${af.sort}`);
  if (af.direction) qsParams.push(`direction=${af.direction}`);
  if (af.trash_content) qsParams.push(`trash_content=${af.trash_content}`);
  if (af.fields) qsParams.push(`fields=${af.fields}`);

  return boxRequest('GET', `/search?${qsParams.join('&')}`, creds);
}

/**
 * Handle share (create collaboration) for both files and folders.
 */
async function handleShare(
  itemType: 'file' | 'folder',
  itemId: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body: any = {
    item: { type: itemType, id: itemId },
    role: params.role || 'editor',
  };

  if (params.accessibleBy === 'group') {
    body.accessible_by = { type: 'group', id: params.groupId };
  } else {
    if (params.useEmail) {
      body.accessible_by = { type: 'user', login: params.email };
    } else {
      body.accessible_by = { type: 'user', id: params.userId };
    }
  }

  const opts = params.options || {};
  const qsParams: string[] = [];
  if (opts.fields) qsParams.push(`fields=${opts.fields}`);
  if (opts.notify !== undefined) qsParams.push(`notify=${opts.notify}`);
  const qs = qsParams.length > 0 ? `?${qsParams.join('&')}` : '';

  const reqBody: any = { ...body };
  if (opts.can_view_path !== undefined) reqBody.can_view_path = opts.can_view_path;
  if (opts.expires_at) reqBody.expires_at = opts.expires_at;

  return boxRequest('POST', `/collaborations${qs}`, creds, reqBody);
}