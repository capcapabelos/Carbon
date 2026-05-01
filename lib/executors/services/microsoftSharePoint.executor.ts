// lib/executors/services/microsoftSharePoint.executor.ts
// ============================================================================
// Microsoft SharePoint Executor — files, list items, lists via Graph API
//
// Fase 15.4 — Hardened para handshake paradigm. Dual dispatch (handshake-
// driven vs legacy n8n-shape) preservado para 5 mappable ops:
//
//   · item:create   — handshake reciprocal (identity Path A from response.id)
//   · item:update   — handshake reciprocal (PATCH /fields)
//   · item:get      — handshake inbound (single)
//   · item:getMany  — handshake inbound batch (cursor via @odata.nextLink)
//   · list:getMany  — handshake inbound batch (locator-source)
//
// Detection: `params.useExactFieldNames === true` señaliza handshake-driven.
// Cuando present, branch handshake helpers que aceptan strings directos
// para siteId/listId/itemId, plain `fields` object (sin n8n envelope),
// y respetan `singlePage:true` + `nextLink` absoluto del adapter cursor.
//
// Auth (dual-token resolution paridad Excel/Dynamics):
//   · OAuth2 (canónico) → creds.accessToken
//   · OAuth refresh     → creds.oauthTokenData.access_token
//   · Plain token       → creds.token
//
// Pagination cap defensivo: MAX_AUTO_PAGES=100 con `meta.truncated:true`
// flag cuando se alcanza. Sin MAX_LOOKUP_ROWS (Graph SP soporta `$filter`
// real, a diferencia de Excel Tables).
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';
const MAX_AUTO_PAGES = 100;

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
    'item:delete':  'governed', // solo itemId opaco, no bridge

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

/**
 * Resuelve el bearer token con triple-fallback para paridad cross-Microsoft
 * (Excel/Dynamics/SharePoint comparten esta forma).
 */
function getToken(creds: ResolvedCredentials): string {
  return (creds as any).accessToken
      || (creds as any).oauthTokenData?.access_token
      || (creds as any).token
      || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type':  'application/json',
  };
}

/**
 * Detecta path handshake-driven: el adapter Fase 15.3 setea
 * `useExactFieldNames:true` para señalar que los params vienen ya resueltos
 * (strings directos, plain body shapes), no como n8n locator wrappers.
 */
function isHandshakeDriven(params: Record<string, any>): boolean {
  return params?.useExactFieldNames === true;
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

/**
 * Helper para body de items — acepta tanto n8n envelope `{value: {...}}`
 * (legacy) como plain object (handshake / direct).
 */
function resolveFieldsBody(params: Record<string, any>): Record<string, unknown> {
  const f = params.fields;
  if (!f) return {};
  if (typeof f === 'object' && 'value' in f && typeof f.value === 'object') {
    return f.value;
  }
  return f;
}

/**
 * apiCall — accepta paths relativos (`/sites/...`) o URLs absolutas
 * (`https://graph.microsoft.com/v1.0/...`). El flag absolute es necesario
 * para handshake `nextLink` cursor que viene full-URL del Graph.
 *
 * Error handling: text fallback cuando el body no es JSON (Graph puede
 * devolver `text/html` en errores de gateway). Sin esto, `res.json()`
 * rompe con SyntaxError y oculta el status real.
 */
async function apiCall(
  method:        string,
  pathOrUrl:     string,
  creds:         ResolvedCredentials,
  body?:         any,
  extraHeaders?: Record<string, string>,
): Promise<ExecuteResponse> {
  try {
    const headers: Record<string, string> = { ...authHeaders(creds), ...extraHeaders };
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${GRAPH_API}${pathOrUrl}`;

    const res = await retryFetch(url, {
      method,
      headers,
      ...(body !== undefined && body !== null
        ? { body: typeof body === 'string' ? body : JSON.stringify(body) }
        : {}),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    // Binary response for downloads
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/octet-stream') || ct.includes('application/pdf')) {
      const buffer = await res.arrayBuffer();
      return {
        success: true,
        data: {
          binary:   Buffer.from(buffer).toString('base64'),
          mimeType: ct || 'application/octet-stream',
        },
      };
    }

    // Text-first pattern (paridad Excel/Dynamics) — leer el body UNA vez
    // como text, luego intentar JSON.parse. Sin esto, `res.json().catch()`
    // dejaría el body stream consumed y un fallback `res.text()` rompería
    // con "body already used" en Response nativo (los mocks no exponen
    // este edge case porque devuelven un nuevo promise por método).
    const text = await res.text().catch(() => '');
    let data: any = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // Non-JSON body (HTML maintenance page, gateway redirect text, etc.)
        data = { error: { message: text } };
      }
    }

    if (!res.ok) {
      const msg = data?.error?.message || data?.error?.code || JSON.stringify(data);
      return { success: false, error: `SharePoint API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `SharePoint request failed: ${error?.message ?? 'unknown error'}` };
  }
}

/**
 * Auto-paginate via `@odata.nextLink`. Cap `MAX_AUTO_PAGES=100` con
 * `meta.truncated:true` cuando se alcanza — paridad Excel/Dynamics.
 *
 * Para legacy callers (returnAll). Handshake callers usan `singlePage:true`
 * y manejan paginación via cursor del adapter.
 */
async function autoPaginateOData(
  path:     string,
  creds:    ResolvedCredentials,
  maxPages: number = MAX_AUTO_PAGES,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let url: string | null = `${GRAPH_API}${path}`;
  let pages = 0;
  let truncated = false;

  while (url && pages < maxPages) {
    const res = await apiCall('GET', url, creds);
    if (!res.success) return res;
    const data: any = res.data;
    if (Array.isArray(data?.value)) allItems.push(...data.value);
    else if (Array.isArray(data)) allItems.push(...data);
    url = (data && data['@odata.nextLink']) || null;
    pages++;
  }

  if (url) truncated = true;

  return {
    success: true,
    data:    allItems,
    meta:    { total: allItems.length, ...(truncated ? { truncated: true } : {}) },
  };
}

/**
 * Wrap single-page Graph response para que extractContinuationToken del
 * adapter pueda acceder a `@odata.nextLink`. El adapter parseResponse
 * espera el shape Graph nativo `{value: [...], '@odata.nextLink'?: '...'}`
 * en `data`, así que sólo añadimos `meta.nextLink` para inspectability.
 */
function wrapSinglePageWithMeta(res: ExecuteResponse): ExecuteResponse {
  if (!res.success || !res.data) return res;
  const data = res.data as any;
  const nextLink = data?.['@odata.nextLink'];
  if (!nextLink) return res;
  return {
    ...res,
    meta: { ...(res.meta || {}), nextLink },
  };
}

// ============================================================================
// FILE OPERATIONS (governed — sin handshake dispatch)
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

  if (params.returnAll) return await autoPaginateOData(basePath, creds);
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
// LIST ITEM OPERATIONS — dual dispatch handshake / legacy
// ============================================================================

function listPath(params: Record<string, any>): string {
  return `/sites/${encodeURIComponent(siteId(params))}/lists/${encodeURIComponent(listId(params))}`;
}

// ── createItem ──────────────────────────────────────────────────────────

async function createItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeDriven(params)) return createItemHandshake(params, creds);
  return createItemLegacy(params, creds);
}

async function createItemHandshake(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const sId = siteId(params);
  const lId = listId(params);
  if (!sId || !lId) return { success: false, error: 'siteId and listId are required' };
  const fields = resolveFieldsBody(params);
  return apiCall(
    'POST',
    `/sites/${encodeURIComponent(sId)}/lists/${encodeURIComponent(lId)}/items`,
    creds,
    { fields },
  );
}

async function createItemLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params)) {
    return { success: false, error: 'siteId and listId are required' };
  }
  const fields = resolveFieldsBody(params);
  return apiCall('POST', `${listPath(params)}/items`, creds, { fields });
}

// ── updateItem ──────────────────────────────────────────────────────────

async function updateItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeDriven(params)) return updateItemHandshake(params, creds);
  return updateItemLegacy(params, creds);
}

async function updateItemHandshake(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const sId = siteId(params);
  const lId = listId(params);
  const itemId = typeof params.itemId === 'string' || typeof params.itemId === 'number'
    ? String(params.itemId)
    : '';
  if (!sId || !lId || !itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  const fields = resolveFieldsBody(params);
  return apiCall(
    'PATCH',
    `/sites/${encodeURIComponent(sId)}/lists/${encodeURIComponent(lId)}/items/${encodeURIComponent(itemId)}/fields`,
    creds,
    fields,
  );
}

async function updateItemLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params) || !params.itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  const fields = resolveFieldsBody(params);
  return apiCall('PATCH', `${listPath(params)}/items/${params.itemId}/fields`, creds, fields);
}

// ── getItem ─────────────────────────────────────────────────────────────

async function getItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeDriven(params)) return getItemHandshake(params, creds);
  return getItemLegacy(params, creds);
}

async function getItemHandshake(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const sId = siteId(params);
  const lId = listId(params);
  const itemId = typeof params.itemId === 'string' || typeof params.itemId === 'number'
    ? String(params.itemId)
    : '';
  if (!sId || !lId || !itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  return apiCall(
    'GET',
    `/sites/${encodeURIComponent(sId)}/lists/${encodeURIComponent(lId)}/items/${encodeURIComponent(itemId)}?expand=fields`,
    creds,
  );
}

async function getItemLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params) || !params.itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  return apiCall('GET', `${listPath(params)}/items/${params.itemId}?expand=fields`, creds);
}

// ── deleteItem (governed — sin handshake) ───────────────────────────────

async function deleteItem(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params) || !params.itemId) {
    return { success: false, error: 'siteId, listId, and itemId are required' };
  }
  return apiCall('DELETE', `${listPath(params)}/items/${params.itemId}`, creds);
}

// ── getManyItems ────────────────────────────────────────────────────────

async function getManyItems(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeDriven(params)) return getManyItemsHandshake(params, creds);
  return getManyItemsLegacy(params, creds);
}

async function getManyItemsHandshake(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Cursor continuation: fetch nextLink directo (URL absoluta del Graph)
  if (typeof params.nextLink === 'string' && params.nextLink.length > 0) {
    return wrapSinglePageWithMeta(await apiCall('GET', params.nextLink, creds));
  }

  const sId = siteId(params);
  const lId = listId(params);
  if (!sId || !lId) return { success: false, error: 'siteId and listId are required' };

  const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : 50;
  const path = `/sites/${encodeURIComponent(sId)}/lists/${encodeURIComponent(lId)}/items?$top=${limit}&expand=fields`;
  return wrapSinglePageWithMeta(await apiCall('GET', path, creds));
}

async function getManyItemsLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params)) {
    return { success: false, error: 'siteId and listId are required' };
  }
  if (params.returnAll) {
    return await autoPaginateOData(`${listPath(params)}/items?expand=fields`, creds);
  }
  const limit = params.limit || 50;
  return apiCall('GET', `${listPath(params)}/items?$top=${limit}&expand=fields`, creds);
}

// ============================================================================
// LIST OPERATIONS — dual dispatch para getMany
// ============================================================================

async function getList(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params) || !listId(params)) {
    return { success: false, error: 'siteId and listId are required' };
  }
  return apiCall('GET', `/sites/${encodeURIComponent(siteId(params))}/lists/${encodeURIComponent(listId(params))}`, creds);
}

async function getManyLists(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeDriven(params)) return getManyListsHandshake(params, creds);
  return getManyListsLegacy(params, creds);
}

async function getManyListsHandshake(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (typeof params.nextLink === 'string' && params.nextLink.length > 0) {
    return wrapSinglePageWithMeta(await apiCall('GET', params.nextLink, creds));
  }

  const sId = siteId(params);
  if (!sId) return { success: false, error: 'siteId is required' };

  const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : 50;
  const path = `/sites/${encodeURIComponent(sId)}/lists?$top=${limit}`;
  return wrapSinglePageWithMeta(await apiCall('GET', path, creds));
}

async function getManyListsLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!siteId(params)) return { success: false, error: 'siteId is required' };
  if (params.returnAll) {
    return await autoPaginateOData(`/sites/${encodeURIComponent(siteId(params))}/lists`, creds);
  }
  const limit = params.limit || 50;
  return apiCall('GET', `/sites/${encodeURIComponent(siteId(params))}/lists?$top=${limit}`, creds);
}
