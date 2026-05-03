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
    // Sheet rows — bridge ontológico real (row values ↔ OT columns)
    'sheet:appendOrUpdate': 'reciprocal', // upsert por key column → bi-sync genuino
    'sheet:read':           'inbound',    // hidrata OT desde Sheets
    'sheet:append':         'outbound',   // OT row → new row
    'sheet:update':         'outbound',   // OT values → row at index

    // Ops que solo toman identificador (sin bridge de data) — governed
    'sheet:clear':          'governed',   // clear-all, no data mapping
    'sheet:remove':         'governed',   // delete row by index, no bridge

    // Sheet/document admin — gestión, no business workflow
    'sheet:create':         'governed',   // crear tab
    'sheet:delete':         'governed',   // borrar tab
    'document:create':      'governed',   // crear spreadsheet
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
  const singlePage = !!params.singlePage;
  const renderMode = options.valueRenderMode || 'UNFORMATTED_VALUE';

  // Fase 10.4 — handshake-driven path defaults a FORMATTED_STRING para
  // que dates lleguen como ISO strings (detectables vía regex en el adapter).
  // Legacy default (Sheets API) es SERIAL_NUMBER (Excel epoch float). Si el
  // user explicitly setea options.dateTimeRenderOption, ese override gana.
  const dateTimeRender: string | undefined =
    options.dateTimeRenderOption
    ?? (singlePage ? 'FORMATTED_STRING' : undefined);

  let url = `/${spreadsheetId}/values/${range}?valueRenderOption=${renderMode}`;
  if (dateTimeRender) url += `&dateTimeRenderOption=${dateTimeRender}`;

  const result = await sheetsApiCall('GET', url, creds);
  if (!result.success) return result;

  const values: any[][] = result.data?.values || [];

  // Parse into objects using header row
  const dataLocation = options.dataLocationOnSheet?.values || {};
  const headerIdx = (dataLocation.headerRow || 1) - 1;
  const firstDataIdx = (dataLocation.firstDataRow || 2) - 1;

  if (values.length === 0 || headerIdx >= values.length) {
    const emptyResp: ExecuteResponse = { success: true, data: [], meta: { totalRows: 0 } };
    // Fase 10.4 — surface explicit pagination contract para handshake pipeline.
    // Sheets API es one-shot por range; no hay continuation. El adapter
    // extractContinuationToken devuelve null incondicional, pero el meta
    // explícito ayuda a introspección y debug.
    if (singlePage) emptyResp.meta!.pageToken = null;
    return emptyResp;
  }

  const headers = values[headerIdx];
  const rows = values.slice(firstDataIdx);

  const parsed = rows.map((row: any[]) => {
    const obj: Record<string, any> = {};
    headers.forEach((h: string, i: number) => {
      if (h) obj[h] = row[i] ?? null;
    });
    return obj;
  });

  const response: ExecuteResponse = {
    success: true,
    data: parsed,
    meta: { totalRows: parsed.length },
  };
  if (singlePage) response.meta!.pageToken = null;
  return response;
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
    // Fase 10.4 — preserve dataLocationOnSheet en el inner read para que
    // la search use el mismo headerRow/firstDataRow del caller (legacy
    // resetea options={} sin esto, rompiendo en sheets con custom layout).
    const innerOptions = params.options?.dataLocationOnSheet
      ? { dataLocationOnSheet: params.options.dataLocationOnSheet }
      : {};
    const readResult = await readRows(
      { ...params, options: innerOptions, singlePage: false },
      creds,
    );
    // Fase 10.6 — BUG FIX: si el inner read FALLA (4xx/5xx, network), NO
    // hacemos fallthrough silencioso a append — eso podría crear
    // duplicates si la row existía pero el read falló. Surface el error
    // al caller para que decida (retry, alertar, etc.). El comportamiento
    // legacy era data duplication risk.
    if (!readResult.success) return readResult;
    if (Array.isArray(readResult.data)) {
      const matchIdx = readResult.data.findIndex(
        (row: any) => String(row[params.matchColumn]) === String(params.matchValue)
      );
      if (matchIdx !== -1) {
        // Fase 10.4 — BUG FIX pre-existente: el código legacy llamaba
        // updateRows(params) sin setear options.range al row encontrado.
        // Resultado: getRange devolvía solo sheetName → PUT escribía desde
        // A1 sobreescribiendo la header row. Catastrófico. Aquí computamos
        // el row real y pasamos options.range = "A<row>".
        const firstDataRow =
          params.options?.dataLocationOnSheet?.values?.firstDataRow || 2;
        const sheetRowNum = matchIdx + firstDataRow;
        const updateParams = {
          ...params,
          options: { ...(params.options || {}), range: `A${sheetRowNum}` },
        };
        const result = await updateRows(updateParams, creds);
        if (result.success && result.meta) {
          result.meta.matchedRow = sheetRowNum;
          result.meta.action = 'updated';
        } else if (result.success) {
          result.meta = { matchedRow: sheetRowNum, action: 'updated' };
        }
        return result;
      }
    }
  }

  const appendResult = await appendRows(params, creds);
  if (appendResult.success && appendResult.meta) {
    appendResult.meta.action = 'appended';
  } else if (appendResult.success) {
    appendResult.meta = { action: 'appended' };
  }
  return appendResult;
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
