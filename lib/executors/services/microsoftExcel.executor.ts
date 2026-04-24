// lib/executors/services/microsoftExcel.executor.ts
// ============================================================================
// Microsoft Excel 365 Executor — workbooks, worksheets & tables via Graph API
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';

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
    // Worksheet — ranges crudas
    'worksheet:append':   'outbound',
    'worksheet:update':   'outbound',
    'worksheet:upsert':   'reciprocal',
    'worksheet:clear':    'outbound',
    'worksheet:delete':   'outbound',
    'worksheet:readRows': 'inbound',
    'worksheet:getAll':   'governed',

    // Table — Excel Tables son OT-shaped por naturaleza
    'table:addRow':         'outbound',
    'table:deleteRow':      'outbound',
    'table:getRows':        'inbound',
    'table:lookup':         'inbound',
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
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: authHeaders(creds),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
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

async function lookupTableRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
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
