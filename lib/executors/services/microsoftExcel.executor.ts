// lib/executors/services/microsoftExcel.executor.ts
// ═══════════════════════════════════════════════════════════════════
// Microsoft Excel 365 Executor — Fase 14.4 hardening
// ═══════════════════════════════════════════════════════════════════
//
// Workbooks, worksheets & tables via Microsoft Graph API v1.0.
//
// Cambios Fase 14.4 vs legacy
// ────────────────────────────
//  · Handshake-aware paths para `table:addRow/getRows/lookup` —
//    detect `params.workbookId` + `params.tableName` (flat strings) →
//    dispatch al handler nuevo. Legacy callers (locator objects en
//    `params.workbook/worksheet/table`) siguen al path original.
//  · `singlePage:true` flag honored — response trae `meta.nextLink` +
//    `meta.columns` para que el adapter `extractContinuationToken` y
//    `parseResponse` los consuman.
//  · Workbook-wide table addressing (`/workbook/tables/{tbl}`) en el
//    path nuevo — Tables son entidades workbook-wide, no requieren
//    worksheet scope. Legacy path (worksheet-scoped) preservado.
//  · `driveId` override para SharePoint/Teams (`/drives/{id}/items/...`).
//    Sin override, default `/me/drive`.
//  · `apiCall` con text fallback en error parsing — paridad con
//    Salesforce 12.6 / Dynamics 13.6 (cubre 401 sin body, 503 HTML).
//  · `getToken` con `oauthTokenData.access_token` fallback — paridad
//    con Dynamics auth dual.
//  · `MAX_LOOKUP_ROWS = 5000` cap defensive para `table:lookup` scan
//    + `meta.truncated: true` cuando hit el cap (paridad SF 12.6).
//  · Auto-paginate via `@odata.nextLink` para legacy returnAll path.
//
// Backward compat
// ─────────────────
//  · Legacy callers (n8n node UI) siguen funcionando — el dispatch
//    detecta presencia de handshake params y degrada limpio al legacy
//    path cuando no están.
//  · `flattenAdditionalFields` no aplica aquí (Excel Tables body shape
//    es `{values: [[...]]}` — no nested address composite).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';
const MAX_AUTO_PAGES = 100;
const MAX_LOOKUP_ROWS = 5000;

export const microsoftExcelExecutor: ServiceExecutor = {
  name: 'Microsoft Excel 365',

  supportedOperations: [
    // Workbook
    'workbook:addWorksheet',
    'workbook:getAll',
    // Worksheet
    'worksheet:append',
    'worksheet:clear',
    'worksheet:delete',
    'worksheet:getAll',
    'worksheet:readRows',
    'worksheet:update',
    'worksheet:upsert',
    // Table
    'table:addRow',
    'table:convertToRange',
    'table:deleteRow',
    'table:getColumns',
    'table:getAll',
    'table:getRows',
    'table:lookup',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Worksheet — bridge real en ops con data (append/update/upsert/read)
    'worksheet:append':   'outbound',   // OT row → append (bridge data)
    'worksheet:update':   'outbound',   // OT values → cells (bridge data)
    'worksheet:upsert':   'reciprocal', // upsert por key column
    'worksheet:readRows': 'inbound',    // rows → OT
    'worksheet:clear':    'governed',   // clear range, no bridge data
    'worksheet:delete':   'governed',   // drop sheet, no bridge
    'worksheet:getAll':   'governed',   // admin

    // Table — Excel Tables son OT-shaped por naturaleza
    'table:addRow':         'outbound',  // OT → row (bridge)
    'table:getRows':        'inbound',   // rows → OT
    'table:lookup':         'inbound',   // lookup returns matching row
    'table:deleteRow':      'governed',  // solo índice opaco, no bridge
    'table:getColumns':     'governed',
    'table:getAll':         'governed',
    'table:convertToRange': 'governed',

    // Workbook — admin
    'workbook:addWorksheet': 'governed',
    'workbook:getAll':       'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── Workbook ──
      case 'workbook:addWorksheet':  return await addWorksheet(parameters, credentials);
      case 'workbook:getAll':        return await getAllWorkbooks(parameters, credentials);

      // ── Worksheet ──
      case 'worksheet:append':       return await appendToWorksheet(parameters, credentials);
      case 'worksheet:clear':        return await clearWorksheet(parameters, credentials);
      case 'worksheet:delete':       return await deleteWorksheet(parameters, credentials);
      case 'worksheet:getAll':       return await getAllWorksheets(parameters, credentials);
      case 'worksheet:readRows':     return await readRows(parameters, credentials);
      case 'worksheet:update':       return await updateWorksheet(parameters, credentials);
      case 'worksheet:upsert':       return await upsertWorksheet(parameters, credentials);

      // ── Table ──
      case 'table:addRow':           return await addTableRow(parameters, credentials);
      case 'table:convertToRange':   return await convertTableToRange(parameters, credentials);
      case 'table:deleteRow':        return await deleteTableRow(parameters, credentials);
      case 'table:getColumns':       return await getTableColumns(parameters, credentials);
      case 'table:getAll':           return await getAllTables(parameters, credentials);
      case 'table:getRows':          return await getTableRows(parameters, credentials);
      case 'table:lookup':           return await lookupTableRow(parameters, credentials);

      default:
        return { success: false, error: `Microsoft Excel: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${GRAPH_API}/me/drive`, {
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
  // Auth dual (Fase 14.4): Excel credential soporta `oauthApp`
  // (client_credentials) + `accessToken` paste manual. El credential
  // resolver upstream pone el token en `accessToken` o `oauthTokenData.
  // access_token`. Paridad con Dynamics getToken().
  return creds.accessToken
      || creds.oauthTokenData?.access_token
      || creds.token
      || '';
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

/** Base path for a workbook item in OneDrive */
function workbookPath(workbookId: string): string {
  return `/me/drive/items/${workbookId}/workbook`;
}

/** Base path for a specific worksheet */
function worksheetPath(workbookId: string, worksheetIdOrName: string): string {
  // If it looks like a GUID, use ID; otherwise use name
  const isId = worksheetIdOrName.startsWith('{') || worksheetIdOrName.length > 30;
  if (isId) {
    return `${workbookPath(workbookId)}/worksheets/${worksheetIdOrName}`;
  }
  return `${workbookPath(workbookId)}/worksheets/${encodeURIComponent(worksheetIdOrName)}`;
}

/** Base path for a specific table */
function tablePath(workbookId: string, worksheetId: string, tableIdOrName: string): string {
  return `${worksheetPath(workbookId, worksheetId)}/tables/${encodeURIComponent(tableIdOrName)}`;
}

async function apiCall(
  method: string,
  path:   string,
  creds:  ResolvedCredentials,
  body?:  any,
): Promise<ExecuteResponse> {
  try {
    // Path puede ser absoluto (`@odata.nextLink` continuation) o relativo.
    const url = path.startsWith('http') ? path : `${GRAPH_API}${path}`;
    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    // Read body as text first — covers JSON, empty body, HTML maintenance
    // pages (503), redirect HTML (login wall). Parse JSON best-effort.
    // Fase 14.4 hardening — antes el `.json()` directo crasheaba con
    // body no-JSON, perdía info en 401 sin body.
    const text = await res.text().catch(() => '');
    let data: any = {};
    if (text) {
      try { data = JSON.parse(text); }
      catch { data = {}; }
    }

    if (!res.ok) {
      const parsed = data?.error?.message || data?.message;
      const fallback = !parsed && text
        ? text.slice(0, 200).replace(/\s+/g, ' ').trim()
        : '';
      const msg = parsed || fallback || `HTTP ${res.status}`;
      return { success: false, error: `Graph API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Excel request failed: ${error.message}` };
  }
}

function extractIds(params: Record<string, any>): { workbookId: string; worksheetId: string; tableId: string } {
  return {
    workbookId: resolveLocator(params.workbook),
    worksheetId: resolveLocator(params.worksheet),
    tableId: resolveLocator(params.table),
  };
}

// ============================================================================
// HANDSHAKE-AWARE HELPERS (Fase 14.4)
// ============================================================================

/**
 * Detecta si los params vienen del handshake adapter — flag `useExactFieldNames`
 * O presence de `workbookId` + `tableName` flat strings señaliza handshake path.
 */
function isHandshakeDriven(params: Record<string, any>): boolean {
  if (params.useExactFieldNames === true) return true;
  return typeof params.workbookId === 'string' && params.workbookId !== ''
      && typeof params.tableName === 'string' && params.tableName !== '';
}

/**
 * Resuelve el drive base path. Default `/me/drive`; opt-in `/drives/{id}`
 * para SharePoint Document Libraries / Teams files.
 */
function resolveDriveBase(params: Record<string, any>): string {
  if (typeof params.driveId === 'string' && params.driveId) {
    return `/drives/${encodeURIComponent(params.driveId)}`;
  }
  return '/me/drive';
}

/**
 * Workbook-wide table path — `/items/{wb}/workbook/tables/{tbl}`.
 * Tables son entidades workbook-wide, no requieren worksheet scope.
 */
function tablePathHandshake(
  driveBase:     string,
  workbookId:    string,
  tableNameOrId: string,
): string {
  return `${driveBase}/items/${encodeURIComponent(workbookId)}` +
         `/workbook/tables/${encodeURIComponent(tableNameOrId)}`;
}

/**
 * Wrap `singlePage:true` response — surface `meta.nextLink` para que el
 * adapter `extractContinuationToken` lo capture, y `meta.columns` para
 * que `parseResponse` aplane row values con column names.
 */
function wrapSinglePageWithMeta(
  result:   ExecuteResponse,
  columns?: unknown,
): ExecuteResponse {
  if (!result.success) return result;
  const data: any = result.data ?? {};
  const nextLink = typeof data['@odata.nextLink'] === 'string' ? data['@odata.nextLink'] : undefined;
  return {
    success: true,
    data,
    meta: {
      ...(result.meta ?? {}),
      type: 'singlePage',
      done: !nextLink,
      ...(nextLink ? { nextLink } : {}),
      ...(columns ? { columns } : {}),
    },
  };
}

/**
 * Auto-paginate via `@odata.nextLink` para legacy returnAll. Cap defensivo
 * a `MAX_AUTO_PAGES` — surface `meta.truncated: true` cuando hit el cap
 * con páginas pendientes (lección Salesforce 12.6 / Dynamics 13.6).
 */
async function autoPaginateRows(
  initial: ExecuteResponse,
  creds:   ResolvedCredentials,
): Promise<ExecuteResponse> {
  const all: any[] = Array.isArray((initial.data as any)?.value)
    ? [...(initial.data as any).value]
    : [];
  let nextUrl: string | undefined =
    typeof (initial.data as any)?.['@odata.nextLink'] === 'string'
      ? (initial.data as any)['@odata.nextLink']
      : undefined;
  let pages = 1;

  while (nextUrl && pages < MAX_AUTO_PAGES) {
    const next = await apiCall('GET', nextUrl, creds);
    if (!next.success) return next;
    const recs = (next.data as any)?.value;
    if (Array.isArray(recs)) all.push(...recs);
    nextUrl = typeof (next.data as any)?.['@odata.nextLink'] === 'string'
      ? (next.data as any)['@odata.nextLink']
      : undefined;
    pages++;
  }

  const truncated = !!nextUrl && pages >= MAX_AUTO_PAGES;

  return {
    success: true,
    data: { value: all, totalRows: all.length },
    meta: {
      type: 'autoPaginated',
      pages,
      ...(truncated ? { truncated: true, lastNextLink: nextUrl } : {}),
    },
  };
}

// ============================================================================
// WORKBOOK OPERATIONS
// ============================================================================

async function addWorksheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId } = extractIds(params);
  if (!workbookId) return { success: false, error: 'workbook is required' };

  const body: any = {};
  if (params.name) body.name = params.name;

  return apiCall('POST', `${workbookPath(workbookId)}/worksheets/add`, creds, body);
}

async function getAllWorkbooks(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Search OneDrive for Excel files
  const limit = params.returnAll ? 999 : (params.limit || 50);
  const path = `/me/drive/root/search(q='.xlsx')?$top=${limit}&$select=id,name,webUrl,createdDateTime,lastModifiedDateTime`;

  return apiCall('GET', path, creds);
}

// ============================================================================
// WORKSHEET OPERATIONS
// ============================================================================

async function appendToWorksheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId } = extractIds(params);
  if (!workbookId || !worksheetId) return { success: false, error: 'workbook and worksheet are required' };

  const options = params.options || {};
  const dataLocation = options.dataLocationOnSheet?.values || {};
  const headerRow = dataLocation.headerRow || 1;

  // Get used range to find where to append
  const rangeRes = await apiCall('GET', `${worksheetPath(workbookId, worksheetId)}/usedRange`, creds);
  if (!rangeRes.success) return rangeRes;

  const usedRange = rangeRes.data;
  const lastRow = usedRange?.rowCount || headerRow;

  // Build values array based on dataMode
  let values: any[][];
  if (params.dataMode === 'raw' && params.values) {
    values = typeof params.values === 'string' ? JSON.parse(params.values) : params.values;
  } else {
    // autoMap or manual — expect params to contain column:value pairs
    const rowData = { ...params };
    delete rowData.workbook; delete rowData.worksheet; delete rowData.dataMode; delete rowData.options;
    values = [Object.values(rowData)];
  }

  const startCell = `A${lastRow + 1}`;
  const endCol = String.fromCharCode(64 + (values[0]?.length || 1));
  const endCell = `${endCol}${lastRow + values.length}`;
  const range = `${startCell}:${endCell}`;

  return apiCall(
    'PATCH',
    `${worksheetPath(workbookId, worksheetId)}/range(address='${range}')`,
    creds,
    { values },
  );
}

async function clearWorksheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId } = extractIds(params);
  if (!workbookId || !worksheetId) return { success: false, error: 'workbook and worksheet are required' };

  const range = params.range;
  const path = range
    ? `${worksheetPath(workbookId, worksheetId)}/range(address='${encodeURIComponent(range)}')/clear`
    : `${worksheetPath(workbookId, worksheetId)}/usedRange/clear`;

  return apiCall('POST', path, creds, { applyTo: 'All' });
}

async function deleteWorksheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId } = extractIds(params);
  if (!workbookId || !worksheetId) return { success: false, error: 'workbook and worksheet are required' };

  return apiCall('DELETE', worksheetPath(workbookId, worksheetId), creds);
}

async function getAllWorksheets(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId } = extractIds(params);
  if (!workbookId) return { success: false, error: 'workbook is required' };

  return apiCall('GET', `${workbookPath(workbookId)}/worksheets`, creds);
}

async function readRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId } = extractIds(params);
  if (!workbookId || !worksheetId) return { success: false, error: 'workbook and worksheet are required' };

  const range = params.range;
  const path = range
    ? `${worksheetPath(workbookId, worksheetId)}/range(address='${encodeURIComponent(range)}')`
    : `${worksheetPath(workbookId, worksheetId)}/usedRange`;

  const result = await apiCall('GET', path, creds);
  if (!result.success) return result;

  const options = params.options || {};
  if (options.rawData) return result;

  // Parse into objects using header row
  const values: any[][] = result.data?.values || [];
  if (values.length < 2) return { success: true, data: [] };

  const dataLocation = options.dataLocationOnSheet?.values || {};
  const headerIdx = (dataLocation.headerRow || 1) - 1;
  const firstDataIdx = (dataLocation.firstDataRow || 2) - 1;

  const headers = values[headerIdx] || [];
  const rows = values.slice(firstDataIdx);

  const limit = params.returnAll ? rows.length : (params.limit || 50);
  const parsed = rows.slice(0, limit).map((row: any[]) => {
    const obj: Record<string, any> = {};
    headers.forEach((h: string, i: number) => {
      if (h) obj[h] = row[i] ?? null;
    });
    return obj;
  });

  return { success: true, data: parsed, meta: { totalRows: rows.length, returned: parsed.length } };
}

async function updateWorksheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId } = extractIds(params);
  if (!workbookId || !worksheetId) return { success: false, error: 'workbook and worksheet are required' };
  if (!params.columnToMatchOn) return { success: false, error: 'columnToMatchOn is required' };

  // Read existing data to find the row
  const readResult = await readRows({ ...params, returnAll: true, options: { rawData: true } }, creds);
  if (!readResult.success) return readResult;

  const values: any[][] = readResult.data?.values || [];
  if (values.length < 2) return { success: false, error: 'Worksheet has no data rows' };

  const headers: string[] = values[0];
  const matchColIdx = headers.indexOf(params.columnToMatchOn);
  if (matchColIdx === -1) return { success: false, error: `Column "${params.columnToMatchOn}" not found` };

  const matchValue = params.valueToMatchOn;
  const rowIdx = values.findIndex((row, i) => i > 0 && String(row[matchColIdx]) === String(matchValue));
  if (rowIdx === -1) return { success: false, error: `No row found matching "${params.columnToMatchOn}" = "${matchValue}"` };

  // Build updated row
  const updateData = { ...params };
  delete updateData.workbook; delete updateData.worksheet; delete updateData.columnToMatchOn;
  delete updateData.valueToMatchOn; delete updateData.dataMode; delete updateData.options;

  const newRow = [...values[rowIdx]];
  for (const [key, val] of Object.entries(updateData)) {
    const colIdx = headers.indexOf(key);
    if (colIdx !== -1) newRow[colIdx] = val;
  }

  const rowNum = rowIdx + 1;
  const endCol = String.fromCharCode(64 + headers.length);
  const range = `A${rowNum}:${endCol}${rowNum}`;

  return apiCall(
    'PATCH',
    `${worksheetPath(workbookId, worksheetId)}/range(address='${range}')`,
    creds,
    { values: [newRow] },
  );
}

async function upsertWorksheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Try update first; if no matching row found, append instead
  const updateResult = await updateWorksheet(params, creds);
  if (updateResult.success) return updateResult;

  if (updateResult.error?.includes('No row found matching')) {
    return await appendToWorksheet(params, creds);
  }

  return updateResult;
}

// ============================================================================
// TABLE OPERATIONS
// ============================================================================

async function addTableRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Handshake-driven path (Fase 14.4) — workbookId + tableName flat strings
  if (isHandshakeDriven(params)) {
    return await addTableRowHandshake(params, creds);
  }

  // Legacy path — locator objects + Object.values fallback
  const { workbookId, worksheetId, tableId } = extractIds(params);
  if (!workbookId || !worksheetId || !tableId) {
    return { success: false, error: 'workbook, worksheet, and table are required' };
  }

  let values: any[];
  if (params.dataMode === 'raw' && params.values) {
    values = typeof params.values === 'string' ? JSON.parse(params.values) : params.values;
  } else {
    const rowData = { ...params };
    delete rowData.workbook; delete rowData.worksheet; delete rowData.table;
    delete rowData.dataMode; delete rowData.options;
    values = [Object.values(rowData)];
  }

  return apiCall(
    'POST',
    `${tablePath(workbookId, worksheetId, tableId)}/rows/add`,
    creds,
    { values },
  );
}

/**
 * Handshake-driven addRow — body viene pre-formado del adapter:
 * `{ values: [[v1, v2, ...]] }` con cells en column-order ya resueltos.
 */
async function addTableRowHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const driveBase = resolveDriveBase(params);
  const path = `${tablePathHandshake(driveBase, params.workbookId, params.tableName)}/rows/add`;
  const body = params.body && typeof params.body === 'object' ? params.body : { values: [] };
  return apiCall('POST', path, creds, body);
}

async function convertTableToRange(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId, tableId } = extractIds(params);
  if (!workbookId || !worksheetId || !tableId) {
    return { success: false, error: 'workbook, worksheet, and table are required' };
  }

  return apiCall('POST', `${tablePath(workbookId, worksheetId, tableId)}/convertToRange`, creds);
}

async function deleteTableRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId, tableId } = extractIds(params);
  if (!workbookId || !worksheetId || !tableId) {
    return { success: false, error: 'workbook, worksheet, and table are required' };
  }

  const rowIndex = params.rowIndex ?? params.index;
  if (rowIndex === undefined) return { success: false, error: 'rowIndex is required' };

  return apiCall(
    'POST',
    `${tablePath(workbookId, worksheetId, tableId)}/rows/itemAt(index=${rowIndex})/delete`,
    creds,
  );
}

async function getTableColumns(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId, tableId } = extractIds(params);
  if (!workbookId || !worksheetId || !tableId) {
    return { success: false, error: 'workbook, worksheet, and table are required' };
  }

  return apiCall('GET', `${tablePath(workbookId, worksheetId, tableId)}/columns`, creds);
}

async function getAllTables(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const { workbookId, worksheetId } = extractIds(params);
  if (!workbookId) return { success: false, error: 'workbook is required' };

  // Tables can be at workbook or worksheet level
  const path = worksheetId
    ? `${worksheetPath(workbookId, worksheetId)}/tables`
    : `${workbookPath(workbookId)}/tables`;

  return apiCall('GET', path, creds);
}

async function getTableRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Handshake-driven path (Fase 14.4)
  if (isHandshakeDriven(params)) {
    return await getTableRowsHandshake(params, creds);
  }

  // Legacy path — single page, slice, no @odata.nextLink handling
  const { workbookId, worksheetId, tableId } = extractIds(params);
  if (!workbookId || !worksheetId || !tableId) {
    return { success: false, error: 'workbook, worksheet, and table are required' };
  }

  const result = await apiCall('GET', `${tablePath(workbookId, worksheetId, tableId)}/rows`, creds);
  if (!result.success) return result;

  const rows = result.data?.value || [];
  const limit = params.returnAll ? rows.length : (params.limit || 50);

  return { success: true, data: rows.slice(0, limit), meta: { totalRows: rows.length } };
}

/**
 * Handshake-driven getRows — 3 paths convergentes:
 *   · `nextLink` presente → continuation page (skip query build).
 *   · `singlePage:true` → primera página + meta.nextLink + meta.columns.
 *   · default (legacy via handshake) → auto-paginate full set.
 *
 * Workbook-wide table addressing — no requiere worksheetId scope.
 */
async function getTableRowsHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const singlePage = params.singlePage === true;
  const columns = params.columns;  // propagado del adapter para parseResponse

  // Path 1: continuation via nextLink (URL absoluto del response anterior)
  if (typeof params.nextLink === 'string' && params.nextLink) {
    const result = await apiCall('GET', params.nextLink, creds);
    if (!result.success) return result;
    if (singlePage) return wrapSinglePageWithMeta(result, columns);
    return await autoPaginateRows(result, creds);
  }

  // Path 2 + 3: build query string
  const driveBase = resolveDriveBase(params);
  const limit = typeof params.limit === 'number' ? params.limit : 100;
  const path = `${tablePathHandshake(driveBase, params.workbookId, params.tableName)}/rows?$top=${limit}`;

  const result = await apiCall('GET', path, creds);
  if (!result.success) return result;

  if (singlePage) return wrapSinglePageWithMeta(result, columns);

  // Auto-paginate (legacy returnAll equivalent)
  return await autoPaginateRows(result, creds);
}

async function lookupTableRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Handshake-driven path (Fase 14.4)
  if (isHandshakeDriven(params)) {
    return await lookupTableRowHandshake(params, creds);
  }

  // Legacy path — fetch columns + rows, JS-filter, return mapped object
  const { workbookId, worksheetId, tableId } = extractIds(params);
  if (!workbookId || !worksheetId || !tableId) {
    return { success: false, error: 'workbook, worksheet, and table are required' };
  }
  if (!params.lookupColumn || params.lookupValue === undefined) {
    return { success: false, error: 'lookupColumn and lookupValue are required' };
  }

  // Get columns to find the index
  const colsResult = await apiCall('GET', `${tablePath(workbookId, worksheetId, tableId)}/columns`, creds);
  if (!colsResult.success) return colsResult;

  const columns: any[] = colsResult.data?.value || [];
  const matchCol = columns.find((c: any) => c.name === params.lookupColumn);
  if (!matchCol) return { success: false, error: `Column "${params.lookupColumn}" not found in table` };

  // Get all rows and filter
  const rowsResult = await apiCall('GET', `${tablePath(workbookId, worksheetId, tableId)}/rows`, creds);
  if (!rowsResult.success) return rowsResult;

  const rows: any[] = rowsResult.data?.value || [];
  const colIdx = columns.findIndex((c: any) => c.name === params.lookupColumn);

  const matches = rows.filter((row: any) => {
    const val = row.values?.[0]?.[colIdx];
    return String(val) === String(params.lookupValue);
  });

  if (matches.length === 0) {
    return { success: false, error: `No row found with "${params.lookupColumn}" = "${params.lookupValue}"` };
  }

  // Map to objects
  const colNames = columns.map((c: any) => c.name);
  const mapped = matches.map((row: any) => {
    const obj: Record<string, any> = {};
    colNames.forEach((name: string, i: number) => {
      obj[name] = row.values?.[0]?.[i] ?? null;
    });
    return obj;
  });

  return { success: true, data: mapped };
}

/**
 * Handshake-driven lookup — scan + JS-filter strategy con cap defensivo.
 *
 * Microsoft Graph Tables/rows endpoint NO soporta `$filter` nativamente
 * (a diferencia de SObjects.SOQL en Salesforce o OData en Dynamics).
 * Workarounds futuros (Fase 15+):
 *   · `/workbook/functions/match` server-side function call
 *   · Bulk Read API + paging
 *
 * Por ahora usamos scan-and-filter con `MAX_LOOKUP_ROWS=5000` cap.
 * Si la table excede el cap, surface `meta.truncated:true` y devolver
 * el primer match dentro del cap (best-effort, no fail-loud — same
 * pattern que Salesforce 12.6 / Dynamics 13.6 truncated flag).
 *
 * Surface `meta.columns` para que parseResponse aplane row con names.
 */
async function lookupTableRowHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const { workbookId, tableName, lookupColumn, lookupValue } = params;
  if (!lookupColumn) {
    return { success: false, error: 'lookupColumn is required' };
  }
  if (lookupValue === undefined || lookupValue === null || lookupValue === '') {
    return { success: false, error: 'lookupValue is required' };
  }

  const driveBase = resolveDriveBase(params);
  const tableBase = tablePathHandshake(driveBase, workbookId, tableName);

  // Resolve column index — Fase 14.6 dedupe: prefer snapshot.columns
  // (propagado del adapter Fase 14.3 via assembleLookup) sobre fetch
  // a /columns API. Cuando handshake-driven, ahorramos un round-trip
  // (~50-200ms latency). Fallback al fetch solo cuando snapshot ausente
  // (legacy callers o test stubs sin columns en params).
  let colIdx: number;
  const snapshotColumns = Array.isArray(params.columns) ? params.columns : null;
  if (snapshotColumns) {
    const matchCol = snapshotColumns.find((c: any) => c?.name === lookupColumn);
    if (!matchCol) {
      return {
        success: false,
        error: `Column "${lookupColumn}" not found in table "${tableName}"`,
      };
    }
    colIdx = typeof matchCol.index === 'number' ? matchCol.index : 0;
  } else {
    // Fallback: fetch columns from API (legacy or non-handshake callers)
    const colsResult = await apiCall('GET', `${tableBase}/columns?$select=id,name,index`, creds);
    if (!colsResult.success) return colsResult;
    const columns: any[] = (colsResult.data as any)?.value || [];
    const matchCol = columns.find((c: any) => c.name === lookupColumn);
    if (!matchCol) {
      return {
        success: false,
        error: `Column "${lookupColumn}" not found in table "${tableName}"`,
      };
    }
    colIdx = typeof matchCol.index === 'number' ? matchCol.index : 0;
  }

  // Scan rows con cap defensive
  const rowsResult = await apiCall(
    'GET',
    `${tableBase}/rows?$top=${MAX_LOOKUP_ROWS}`,
    creds,
  );
  if (!rowsResult.success) return rowsResult;

  const rows: any[] = (rowsResult.data as any)?.value || [];
  const truncated = rows.length >= MAX_LOOKUP_ROWS;

  const match = rows.find((row: any) => {
    const val = row?.values?.[0]?.[colIdx];
    return String(val) === String(lookupValue);
  });

  if (!match) {
    const errSuffix = truncated
      ? ` (scanned first ${MAX_LOOKUP_ROWS} rows — table may have more)`
      : '';
    return {
      success: false,
      error: `No row found with "${lookupColumn}" = "${lookupValue}"${errSuffix}`,
    };
  }

  // Surface columns for parseResponse + truncation flag
  return {
    success: true,
    data: match,
    meta: {
      ...(params.columns ? { columns: params.columns } : {}),
      ...(truncated ? { truncated: true, scannedRows: MAX_LOOKUP_ROWS } : {}),
    },
  };
}
