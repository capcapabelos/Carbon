// lib/executors/services/googleSheets.executor.ts
// ============================================================================
// Google Sheets Executor — documents & sheets via Sheets API v4
// Also handles GoogleSheetsTrigger polling.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';

export const googleSheetsExecutor: ServiceExecutor = {
  name: 'Google Sheets',

  supportedOperations: [
    // Document
    'document:create',
    'document:delete',
    // Sheet
    'sheet:append',
    'sheet:appendOrUpdate',
    'sheet:clear',
    'sheet:create',
    'sheet:delete',
    'sheet:read',
    'sheet:remove',
    'sheet:update',
    // Trigger
    'trigger:rowAdded',
    'trigger:rowUpdate',
    'trigger:anyUpdate',
  ],

  // Fase 8.8 — Sheets es la "DB visual de pobre" de millones de SMBs.
  // Más penetración real que Airtable (gratuito + Google Workspace).
  // Caso pivote: startups pre-seed/seed con Sheets como CRM, ops teams
  // con tracking que escapa al ERP, local businesses, marketing agencies.
  // Pattern canónico: Sheets como source of truth + Storely automation.
  // Cada sheet = OT efectivo, cada row = entidad de negocio modelable.
  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Sheet rows — caso pivote canónico, bi-sync con OT
    'sheet:appendOrUpdate': 'reciprocal', // upsert por key column → bi-sync genuino
    'sheet:read':           'inbound',    // hidrata OT desde Sheets (sync periódico)
    'sheet:append':         'outbound',   // fire-and-forget add row
    'sheet:update':         'outbound',   // update por index conocido, sin retorno útil
    'sheet:clear':          'outbound',   // archive workflow
    'sheet:remove':         'outbound',   // maintenance ops

    // Sheet/document admin — gestión, no business workflow
    'sheet:create':         'governed',   // crear tab dentro de un document
    'sheet:delete':         'governed',   // borrar tab
    'document:create':      'governed',   // crear spreadsheet entero
    'document:delete':      'governed',   // borrar spreadsheet

    // Triggers — eventos del canvas, no ops del wizard ontológico
    'trigger:rowAdded':     'governed',
    'trigger:rowUpdate':    'governed',
    'trigger:anyUpdate':    'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── Document ──
      case 'document:create': return await createDocument(parameters, credentials);
      case 'document:delete': return await deleteDocument(parameters, credentials);

      // ── Sheet ──
      case 'sheet:append':         return await appendRows(parameters, credentials);
      case 'sheet:appendOrUpdate':  return await appendOrUpdateRows(parameters, credentials);
      case 'sheet:clear':          return await clearSheet(parameters, credentials);
      case 'sheet:create':         return await createSheet(parameters, credentials);
      case 'sheet:delete':         return await deleteSheet(parameters, credentials);
      case 'sheet:read':           return await readRows(parameters, credentials);
      case 'sheet:remove':         return await removeRowsOrColumns(parameters, credentials);
      case 'sheet:update':         return await updateRows(parameters, credentials);

      // ── Trigger ──
      case 'trigger:rowAdded':
      case 'trigger:rowUpdate':
      case 'trigger:anyUpdate':    return await pollForChanges(parameters, credentials, operation);

      default:
        return { success: false, error: `Google Sheets: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${DRIVE_API}/files?q=mimeType='application/vnd.google-apps.spreadsheet'&pageSize=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Sheets API returned ${res.status}` };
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

function getSheetName(params: Record<string, any>): string {
  const raw = resolveLocator(params.sheetName);
  return raw || 'Sheet1';
}

function getSpreadsheetId(params: Record<string, any>): string {
  return resolveLocator(params.documentId);
}

async function sheetsApiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const url = path.startsWith('http') ? path : `${SHEETS_API}${path}`;
    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Sheets API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Sheets request failed: ${error.message}` };
  }
}

function getRange(params: Record<string, any>): string {
  const options = params.options || {};
  const sheetName = getSheetName(params);

  if (options.range) {
    return `${sheetName}!${options.range}`;
  }

  return sheetName;
}

function getCellFormat(params: Record<string, any>): string {
  return params.options?.cellFormat || 'USER_ENTERED';
}

// ============================================================================
// DOCUMENT OPERATIONS
// ============================================================================

async function createDocument(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };

  return sheetsApiCall('POST', '', creds, {
    properties: { title: params.title },
  });
}

async function deleteDocument(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  // Delete via Drive API
  try {
    const res = await retryFetch(`${DRIVE_API}/files/${spreadsheetId}`, {
      method: 'DELETE',
      headers: authHeaders(creds),
    });

    if (res.status === 204 || res.ok) return { success: true, data: { deleted: true } };

    const data = await res.json().catch(() => ({}));
    return { success: false, error: `Drive API ${res.status}: ${data?.error?.message || 'Delete failed'}` };
  } catch (error: any) {
    return { success: false, error: `Delete failed: ${error.message}` };
  }
}

// ============================================================================
// SHEET OPERATIONS
// ============================================================================

async function readRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  const range = encodeURIComponent(getRange(params));
  const options = params.options || {};
  const renderMode = options.valueRenderMode || 'UNFORMATTED_VALUE';

  const result = await sheetsApiCall(
    'GET',
    `/${spreadsheetId}/values/${range}?valueRenderOption=${renderMode}`,
    creds,
  );
  if (!result.success) return result;

  const values: any[][] = result.data?.values || [];
  if (values.length === 0) return { success: true, data: [] };

  // Parse into objects using header row
  const dataLocation = options.dataLocationOnSheet?.values || {};
  const headerIdx = (dataLocation.headerRow || 1) - 1;
  const firstDataIdx = (dataLocation.firstDataRow || 2) - 1;

  if (headerIdx >= values.length) return { success: true, data: [] };

  const headers = values[headerIdx];
  const rows = values.slice(firstDataIdx);

  const parsed = rows.map((row: any[]) => {
    const obj: Record<string, any> = {};
    headers.forEach((h: string, i: number) => {
      if (h) obj[h] = row[i] ?? null;
    });
    return obj;
  });

  return { success: true, data: parsed, meta: { totalRows: parsed.length } };
}

async function appendRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  const range = encodeURIComponent(getRange(params));
  const inputOption = getCellFormat(params);

  // Build values — depends on mappingColumnMode
  let values: any[][];
  if (params.mappingColumnMode === 'raw' && params.values) {
    values = typeof params.values === 'string' ? JSON.parse(params.values) : params.values;
  } else {
    // auto or manual — extract data columns
    const rowData = { ...params };
    const controlKeys = ['documentId', 'sheetName', 'mappingColumnMode', 'options', 'resource', 'operation'];
    for (const k of controlKeys) delete rowData[k];
    values = [Object.values(rowData)];
  }

  return sheetsApiCall(
    'POST',
    `/${spreadsheetId}/values/${range}:append?valueInputOption=${inputOption}&insertDataOption=INSERT_ROWS`,
    creds,
    { values },
  );
}

async function appendOrUpdateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Try to find existing row first, if match column provided
  if (params.matchColumn && params.matchValue) {
    const readResult = await readRows({ ...params, options: {} }, creds);
    if (readResult.success && Array.isArray(readResult.data)) {
      const matchIdx = readResult.data.findIndex(
        (row: any) => String(row[params.matchColumn]) === String(params.matchValue)
      );
      if (matchIdx !== -1) {
        return await updateRows(params, creds);
      }
    }
  }

  return await appendRows(params, creds);
}

async function clearSheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  const range = encodeURIComponent(getRange(params));

  return sheetsApiCall('POST', `/${spreadsheetId}/values/${range}:clear`, creds);
}

async function createSheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  const sheetName = getSheetName(params);

  return sheetsApiCall('POST', `/${spreadsheetId}:batchUpdate`, creds, {
    requests: [
      {
        addSheet: {
          properties: { title: sheetName },
        },
      },
    ],
  });
}

async function deleteSheet(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  // Need the sheet ID (not name) — get spreadsheet metadata
  const metaResult = await sheetsApiCall('GET', `/${spreadsheetId}?fields=sheets.properties`, creds);
  if (!metaResult.success) return metaResult;

  const sheetName = getSheetName(params);
  const sheet = (metaResult.data?.sheets || []).find(
    (s: any) => s.properties?.title === sheetName
  );

  if (!sheet) return { success: false, error: `Sheet "${sheetName}" not found` };

  return sheetsApiCall('POST', `/${spreadsheetId}:batchUpdate`, creds, {
    requests: [
      {
        deleteSheet: { sheetId: sheet.properties.sheetId },
      },
    ],
  });
}

async function removeRowsOrColumns(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  // Get sheet ID
  const metaResult = await sheetsApiCall('GET', `/${spreadsheetId}?fields=sheets.properties`, creds);
  if (!metaResult.success) return metaResult;

  const sheetName = getSheetName(params);
  const sheet = (metaResult.data?.sheets || []).find(
    (s: any) => s.properties?.title === sheetName
  );
  if (!sheet) return { success: false, error: `Sheet "${sheetName}" not found` };

  const dimension = params.dimension || 'ROWS';
  const startIndex = params.startIndex ?? 0;
  const endIndex = params.endIndex ?? (startIndex + 1);

  return sheetsApiCall('POST', `/${spreadsheetId}:batchUpdate`, creds, {
    requests: [
      {
        deleteDimension: {
          range: {
            sheetId: sheet.properties.sheetId,
            dimension,
            startIndex,
            endIndex,
          },
        },
      },
    ],
  });
}

async function updateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const spreadsheetId = getSpreadsheetId(params);
  if (!spreadsheetId) return { success: false, error: 'documentId is required' };

  const range = encodeURIComponent(getRange(params));
  const inputOption = getCellFormat(params);

  let values: any[][];
  if (params.mappingColumnMode === 'raw' && params.values) {
    values = typeof params.values === 'string' ? JSON.parse(params.values) : params.values;
  } else {
    const rowData = { ...params };
    const controlKeys = ['documentId', 'sheetName', 'mappingColumnMode', 'options', 'resource', 'operation', 'matchColumn', 'matchValue'];
    for (const k of controlKeys) delete rowData[k];
    values = [Object.values(rowData)];
  }

  return sheetsApiCall(
    'PUT',
    `/${spreadsheetId}/values/${range}?valueInputOption=${inputOption}`,
    creds,
    { values },
  );
}

// ============================================================================
// TRIGGER: POLL FOR CHANGES
// ============================================================================

/**
 * Poll the sheet and compare with previous snapshot to detect changes.
 * The trigger infrastructure provides `lastSnapshot` in params.
 */
async function pollForChanges(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  eventType: string,
): Promise<ExecuteResponse> {
  // Read current data
  const readResult = await readRows(params, creds);
  if (!readResult.success) return readResult;

  const currentRows: any[] = readResult.data || [];
  const previousRows: any[] = params.lastSnapshot || [];

  let changes: any[] = [];

  if (eventType === 'rowAdded') {
    // New rows = current rows beyond previous count
    if (currentRows.length > previousRows.length) {
      changes = currentRows.slice(previousRows.length);
    }
  } else if (eventType === 'rowUpdate') {
    // Changed rows (compare by JSON equality)
    changes = currentRows.filter((row, idx) => {
      if (idx >= previousRows.length) return false;
      return JSON.stringify(row) !== JSON.stringify(previousRows[idx]);
    });
  } else {
    // anyUpdate — both new and changed
    const newRows = currentRows.length > previousRows.length
      ? currentRows.slice(previousRows.length)
      : [];
    const updatedRows = currentRows.filter((row, idx) => {
      if (idx >= previousRows.length) return false;
      return JSON.stringify(row) !== JSON.stringify(previousRows[idx]);
    });
    changes = [...updatedRows, ...newRows];
  }

  // Include old version if requested
  const includeInOutput = params.includeInOutput || 'new';
  if (includeInOutput === 'both' || includeInOutput === 'old') {
    changes = changes.map((row, i) => {
      const oldRow = previousRows[currentRows.indexOf(row)] || null;
      if (includeInOutput === 'both') return { new: row, old: oldRow };
      return oldRow || row;
    });
  }

  return {
    success: true,
    data: changes,
    meta: {
      type: 'trigger',
      eventType,
      currentRowCount: currentRows.length,
      previousRowCount: previousRows.length,
      changesDetected: changes.length,
      // The trigger infra should store this as lastSnapshot for next poll
      snapshot: currentRows,
    },
  };
}
