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
// Pagination model:
//   Azure Blob service list operations (containers and blobs) return XML
//   with an `<EnumerationResults>` root that carries:
//     • repeated `<Container>` / `<Blob>` elements (each with a `<Name>`)
//     • a `<NextMarker>` element — non-empty when more pages exist
//
//   Page size is controlled by the `maxresults` query param (1–5000).
//   The continuation token is passed on the next request as `marker`.
//
//   We centralise this in `paginateAzureList()` and share it between the
//   sync `execute()` path (for returnAll / limit) and `streamBatches`.
//
// API Reference: https://learn.microsoft.com/en-us/rest/api/storageservices/
// ============================================================================

import type {
  ServiceExecutor,
  ExecuteRequest,
  ExecuteResponse,
  ResolvedCredentials,
  StreamBatch,
} from '../types';
import { extractOperationKeys } from '../utils/extract-operations';
import { retryFetch } from '../utils/rate-limit';
import { azureStorageNode } from '@/lib/nodes/azure/AzureStorage.node';

const AUTO_OPS = extractOperationKeys(azureStorageNode);

// Azure hard-caps `maxresults` at 5000 per list request.
const AZURE_MAX_PAGE_SIZE = 5000;
const AZURE_DEFAULT_PAGE_SIZE = 50;
// Safety net for the page loop — ≈500M items before we bail out.
const MAX_PAGES = 100_000;

export const azureStorageExecutor: ServiceExecutor = {
  name: 'Azure Storage',
  supportedOperations: AUTO_OPS,

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;
    const baseUrl = getBaseUrl(credentials);

    try {
      // ── Unified list path for all getAll ops ───────────────────
      const listUrl = buildListUrl(opKey, parameters, baseUrl);
      if (listUrl) {
        const returnAll = Boolean(parameters.returnAll);
        const requestedLimit = Number(parameters.limit) || AZURE_DEFAULT_PAGE_SIZE;
        const pageSize = returnAll
          ? AZURE_MAX_PAGE_SIZE
          : Math.min(AZURE_MAX_PAGE_SIZE, Math.max(1, requestedLimit));

        const all: any[] = [];
        for await (const page of paginateAzureList(listUrl, credentials, pageSize)) {
          all.push(...page.items);
          if (!returnAll && all.length >= requestedLimit) break;
        }

        const data = returnAll ? all : all.slice(0, requestedLimit);
        return {
          success: true,
          data,
          meta: {
            total: data.length,
            truncated: !returnAll && all.length >= requestedLimit,
          },
        };
      }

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

        // ══════════════════════════════════════════════════════════════
        // BLOB (non-list)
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
          const res = await retryFetch(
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

  /**
   * Streaming contract — iterates `container:getAll` and
   * `blob:getAll` via Azure's native `marker`/`NextMarker`
   * continuation tokens.  Honors AbortSignal through fetch's
   * native signal option.
   *
   * `pageSize` is clamped to 5000 (Azure hard cap).  `total` is
   * always `null` — Azure exposes no cheap count primitive.
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;
    const baseUrl = getBaseUrl(credentials);

    const listUrl = buildListUrl(opKey, parameters, baseUrl);
    if (!listUrl) {
      throw new Error(`Azure Storage streamBatches does not support ${opKey}`);
    }

    for await (const page of paginateAzureList(listUrl, credentials, opts.pageSize, { signal: opts.signal })) {
      const batch: StreamBatch = {
        items: page.items,
        pageIndex: page.pageIndex,
        total: null,
        hasMore: page.hasMore,
      };
      yield batch;
    }
  },

  /**
   * Azure Storage exposes no cheap count primitive for container
   * or blob listings.  Returning `null` tells the wrapper to fall
   * back to heuristics (returnAll / limit) when picking the tier.
   */
  async probeSize(): Promise<{ total: number | null }> {
    return { total: null };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const baseUrl = getBaseUrl(credentials);
      const res = await retryFetch(`${baseUrl}/?comp=list&maxresults=1`, {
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
// LIST-OP PAGINATION
// ============================================================================

/**
 * Builds the base list URL (without `maxresults` / `marker`) for a
 * list operation, or `null` for non-list ops.
 */
function buildListUrl(opKey: string, parameters: Record<string, any>, baseUrl: string): string | null {
  switch (opKey) {
    case 'container:getAll':
      return `${baseUrl}/?comp=list`;
    case 'blob:getAll': {
      const container = resolveResourceLocator(parameters.containerName);
      return `${baseUrl}/${container}?restype=container&comp=list`;
    }
    default:
      return null;
  }
}

/**
 * Shared marker-based pagination for Azure list operations.
 *
 * Stops as soon as the `<NextMarker>` element in the response is
 * absent or empty — Azure's canonical "no more pages" signal.
 * Honors AbortSignal by threading it through native fetch.
 */
async function* paginateAzureList(
  listUrl: string,
  credentials: ResolvedCredentials,
  pageSize: number,
  opts: { signal?: AbortSignal; maxPages?: number } = {},
): AsyncGenerator<{ items: any[]; pageIndex: number; hasMore: boolean }, void, void> {
  const clamped = Math.min(AZURE_MAX_PAGE_SIZE, Math.max(1, pageSize));
  const maxPages = opts.maxPages ?? MAX_PAGES;

  let marker: string | null = null;
  let pageIndex = 0;

  while (pageIndex < maxPages) {
    if (opts.signal?.aborted) return;

    const url = `${listUrl}&maxresults=${clamped}${marker ? `&marker=${encodeURIComponent(marker)}` : ''}`;
    const res = await retryFetch(url, {
      headers: buildAuthHeaders(credentials),
    }, { signal: opts.signal });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Azure Storage ${res.status}: ${text}`);
    }

    const text = await res.text();
    const { items, nextMarker } = parseAzureListXml(text);
    const hasMore = Boolean(nextMarker);

    yield { items, pageIndex, hasMore };

    if (!hasMore) return;
    marker = nextMarker;
    pageIndex += 1;
  }
}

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

    const res = await retryFetch(url, {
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

    // Azure returns XML — parse basic info or return raw.  For list
    // ops the paginated path above handles NextMarker; this branch
    // is used by non-list GETs (e.g. container:get).
    try {
      const { items } = parseAzureListXml(text);
      return { success: true, data: items.length > 0 ? items : text };
    } catch {
      return { success: true, data: text };
    }
  } catch (error: any) {
    return { success: false, error: `Azure Storage request failed: ${error.message}` };
  }
}

/**
 * Lightweight XML parser for Azure list responses.
 *
 * Extracts:
 *   • `items`      — one object per `<Name>` element, shaped as `{name}`.
 *                    The shape stays minimal on purpose; richer per-item
 *                    metadata (Last-Modified, ETag, ContentLength…) would
 *                    require a real XML parser and is intentionally
 *                    deferred.
 *   • `nextMarker` — the `<NextMarker>` element contents, or `null` when
 *                    absent or empty.  Azure's canonical end-of-stream
 *                    signal is an empty NextMarker, so we normalise both
 *                    "missing tag" and "empty tag" to `null`.
 */
function parseAzureListXml(xml: string): { items: Array<{ name: string }>; nextMarker: string | null } {
  const items: Array<{ name: string }> = [];
  const nameRegex = /<Name>([^<]+)<\/Name>/g;
  let match: RegExpExecArray | null;
  while ((match = nameRegex.exec(xml)) !== null) {
    items.push({ name: match[1] });
  }

  // NextMarker — Azure sometimes self-closes it (<NextMarker />) when
  // the current page is the last, so we handle both forms.
  const markerMatch = xml.match(/<NextMarker>([^<]*)<\/NextMarker>/);
  const nextMarker = markerMatch && markerMatch[1].length > 0 ? markerMatch[1] : null;

  return { items, nextMarker };
}
