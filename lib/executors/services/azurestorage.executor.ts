// lib/executors/services/azurestorage.executor.ts
// ============================================================================
// Azure Storage Executor — Blob & Container operations
// ============================================================================
//
// Azure Storage REST API uses either:
//   - SharedKey auth (HMAC-SHA256 signing of each request)
//   - OAuth2 Bearer token
//
// For simplicity we support OAuth2 Bearer and SharedKey via the
// Authorization header. SharedKey signing is complex (canonical headers,
// string-to-sign, etc.) so we provide a helper.
//
// API Reference: https://learn.microsoft.com/en-us/rest/api/storageservices/
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { extractOperationKeys } from '../utils/extract-operations';
import { azureStorageNode } from '@/lib/nodes/azure/AzureStorage.node';

const AUTO_OPS = extractOperationKeys(azureStorageNode);

export const azureStorageExecutor: ServiceExecutor = {
  name: 'Azure Storage',
  supportedOperations: AUTO_OPS,

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;
    const baseUrl = getBaseUrl(credentials);

    try {
      switch (opKey) {
        // ══════════════════════════════════════════════════════════════
        // CONTAINER
        // ══════════════════════════════════════════════════════════════
        case 'container:create': {
          const containerName = parameters.containerName;
          const headers: Record<string, string> = {};
          const accessLevel = parameters.additionalFields?.accessLevel;
          if (accessLevel && accessLevel !== 'private') {
            headers['x-ms-blob-public-access'] = accessLevel;
          }
          return azureRequest(
            'PUT',
            `${baseUrl}/${containerName}?restype=container`,
            credentials,
            undefined,
            headers,
          );
        }

        case 'container:delete': {
          return azureRequest(
            'DELETE',
            `${baseUrl}/${parameters.containerName}?restype=container`,
            credentials,
          );
        }

        case 'container:get': {
          return azureRequest(
            'GET',
            `${baseUrl}/${parameters.containerName}?restype=container`,
            credentials,
          );
        }

        case 'container:getAll': {
          const limit = parameters.returnAll ? '' : `&maxresults=${parameters.limit || 50}`;
          return azureRequest(
            'GET',
            `${baseUrl}/?comp=list${limit}`,
            credentials,
          );
        }

        // ══════════════════════════════════════════════════════════════
        // BLOB
        // ══════════════════════════════════════════════════════════════
        case 'blob:create': {
          const container = resolveResourceLocator(parameters.containerName);
          const blobName = parameters.blobName;
          const body = parameters.fileContent || '';
          const headers: Record<string, string> = {
            'x-ms-blob-type': 'BlockBlob',
          };
          return azureRequest(
            'PUT',
            `${baseUrl}/${container}/${encodeURIComponent(blobName)}`,
            credentials,
            body,
            headers,
          );
        }

        case 'blob:delete': {
          const container = resolveResourceLocator(parameters.containerName);
          const blobName = resolveResourceLocator(parameters.blobName);
          return azureRequest(
            'DELETE',
            `${baseUrl}/${container}/${encodeURIComponent(blobName)}`,
            credentials,
          );
        }

        case 'blob:get': {
          const container = resolveResourceLocator(parameters.containerName);
          const blobName = resolveResourceLocator(parameters.blobName);
          const res = await fetch(
            `${baseUrl}/${container}/${encodeURIComponent(blobName)}`,
            { headers: buildAuthHeaders(credentials) },
          );
          if (!res.ok) {
            const text = await res.text();
            return { success: false, error: `Azure Storage ${res.status}: ${text}` };
          }
          return {
            success: true,
            data: {
              blobName,
              container,
              contentType: res.headers.get('content-type'),
              contentLength: res.headers.get('content-length'),
              lastModified: res.headers.get('last-modified'),
              eTag: res.headers.get('etag'),
            },
          };
        }

        case 'blob:getAll': {
          const container = resolveResourceLocator(parameters.containerName);
          const limit = parameters.returnAll ? '' : `&maxresults=${parameters.limit || 50}`;
          return azureRequest(
            'GET',
            `${baseUrl}/${container}?restype=container&comp=list${limit}`,
            credentials,
          );
        }

        default:
          return { success: false, error: `Azure Storage: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return {
        success: false,
        error: `Azure Storage ${opKey} failed: ${error.message}`,
      };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const baseUrl = getBaseUrl(credentials);
      const res = await fetch(`${baseUrl}/?comp=list&maxresults=1`, {
        headers: buildAuthHeaders(credentials),
      });
      if (!res.ok) {
        const text = await res.text();
        return { success: false, error: `Azure Storage ${res.status}: ${text}` };
      }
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
  if (creds.endpoint) return creds.endpoint.replace(/\/$/, '');
  const account = creds.accountName || creds.storageAccountName || '';
  return `https://${account}.blob.core.windows.net`;
}

/**
 * Resolve resourceLocator fields — they can be { mode, value } or plain strings
 */
function resolveResourceLocator(field: any): string {
  if (!field) return '';
  if (typeof field === 'string') return field;
  if (typeof field === 'object' && field.value) return field.value;
  return String(field);
}

function buildAuthHeaders(creds: ResolvedCredentials): Record<string, string> {
  const headers: Record<string, string> = {
    'x-ms-version': '2023-11-03',
    'x-ms-date': new Date().toUTCString(),
  };

  // OAuth2 Bearer token
  if (creds.accessToken || creds.token) {
    headers['Authorization'] = `Bearer ${creds.accessToken || creds.token}`;
    return headers;
  }

  // SharedKey — for full implementation, Azure SharedKey requires HMAC-SHA256
  // signing of a canonical string. For now we pass the key as-is for
  // environments that handle signing at a proxy/middleware level.
  if (creds.accountKey || creds.sharedKey) {
    const account = creds.accountName || creds.storageAccountName || '';
    headers['Authorization'] = `SharedKey ${account}:${creds.accountKey || creds.sharedKey}`;
  }

  return headers;
}

async function azureRequest(
  method: string,
  url: string,
  creds: ResolvedCredentials,
  body?: any,
  extraHeaders?: Record<string, string>,
): Promise<ExecuteResponse> {
  try {
    const headers: Record<string, string> = {
      ...buildAuthHeaders(creds),
      ...extraHeaders,
    };

    if (body && typeof body === 'string') {
      headers['Content-Type'] = 'application/octet-stream';
      headers['Content-Length'] = String(Buffer.byteLength(body));
    }

    const res = await fetch(url, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    });

    if (res.status === 201 || res.status === 202) {
      return { success: true, data: { status: res.status, message: 'Created' } };
    }
    if (res.status === 204) {
      return { success: true, data: { deleted: true } };
    }

    const text = await res.text();
    if (!res.ok) {
      return { success: false, error: `Azure Storage ${res.status}: ${text}` };
    }

    // Azure returns XML — parse basic info or return raw
    try {
      // Attempt simple XML extraction for list operations
      return { success: true, data: parseXmlResponse(text) };
    } catch {
      return { success: true, data: text };
    }
  } catch (error: any) {
    return { success: false, error: `Azure Storage request failed: ${error.message}` };
  }
}

/**
 * Very lightweight XML "parser" for Azure list responses.
 * Extracts container/blob names from XML without a full parser dependency.
 */
function parseXmlResponse(xml: string): any {
  // Try to extract items from EnumerationResults
  const items: Record<string, string>[] = [];
  const containerRegex = /<Name>([^<]+)<\/Name>/g;
  let match;
  while ((match = containerRegex.exec(xml)) !== null) {
    items.push({ name: match[1] });
  }
  if (items.length > 0) return items;
  return xml;
}
