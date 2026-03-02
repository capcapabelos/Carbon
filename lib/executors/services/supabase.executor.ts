// lib/executors/services/supabase.executor.ts
// ============================================================================
// Supabase Executor — row CRUD via PostgREST API
// No external deps needed — uses fetch with Supabase REST
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const supabaseExecutor: ServiceExecutor = {
  name: 'Supabase',

  supportedOperations: [
    'row:create', 'row:delete', 'row:get', 'row:getAll', 'row:update',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'row:create': return await createRow(parameters, credentials);
      case 'row:delete': return await deleteRows(parameters, credentials);
      case 'row:get':    return await getRow(parameters, credentials);
      case 'row:getAll': return await getAllRows(parameters, credentials);
      case 'row:update': return await updateRows(parameters, credentials);
      default:
        return { success: false, error: `Supabase: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await supaFetch('GET', '/', credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  const host = (creds.host || creds.url || '').replace(/\/+$/, '');
  return `${host}/rest/v1`;
}

function headers(creds: ResolvedCredentials, extra?: Record<string, string>): Record<string, string> {
  const apiKey = creds.serviceRole || creds.apiKey || creds.token || '';
  return {
    'apikey': apiKey,
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation',
    ...extra,
  };
}

function getSchema(params: Record<string, any>): string {
  return params.useCustomSchema ? (params.schema || 'public') : 'public';
}

function getTable(params: Record<string, any>): string {
  return params.tableId || params.table || '';
}

async function supaFetch(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
  extraHeaders?: Record<string, string>,
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(`${getBaseUrl(creds)}${path}`, {
      method,
      headers: headers(creds, extraHeaders),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: [] };

    const contentType = res.headers.get('content-type') || '';
    let data: any;
    if (contentType.includes('json')) {
      data = await res.json();
    } else {
      data = await res.text();
    }

    if (!res.ok) {
      const msg = typeof data === 'object' ? (data?.message || data?.hint || JSON.stringify(data)) : data;
      return { success: false, error: `Supabase ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Supabase request failed: ${error.message}` };
  }
}

function buildFilterString(params: Record<string, any>): string {
  if (params.filterType === 'string' && params.filterString) {
    return `&${params.filterString}`;
  }

  const conditions = params.filters?.conditions || [];
  if (conditions.length === 0) return '';

  const matchAll = params.matchType !== 'anyFilter';
  const parts = conditions.map((c: any) => `${c.keyName}=${c.condition}.${c.keyValue}`);

  if (!matchAll && parts.length > 1) {
    return `&or=(${parts.join(',')})`;
  }

  return '&' + parts.join('&');
}

function buildRowData(params: Record<string, any>): Record<string, any> {
  if (params.dataToSend === 'autoMapInputData') {
    const ignore = (params.inputsToIgnore || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    const data = { ...params };
    // Remove meta fields
    for (const key of ['dataToSend', 'inputsToIgnore', 'tableId', 'table', 'resource', 'operation', 'useCustomSchema', 'schema', 'filterType', 'matchType', 'filters', 'filterString']) {
      delete data[key];
    }
    for (const key of ignore) delete data[key];
    return data;
  }

  // defineBelow
  const result: Record<string, any> = {};
  const fieldValues = params.fieldsUi?.fieldValues || [];
  for (const field of fieldValues) {
    if (field.fieldId) result[field.fieldId] = field.fieldValue;
  }
  return result;
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function createRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const table = getTable(params);
  if (!table) return { success: false, error: 'tableId is required' };

  const data = buildRowData(params);
  if (Object.keys(data).length === 0) return { success: false, error: 'No data provided' };

  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema, 'Content-Profile': schema }
    : {};

  return supaFetch('POST', `/${table}`, creds, data, schemaHeader);
}

async function getRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const table = getTable(params);
  if (!table) return { success: false, error: 'tableId is required' };

  const filter = buildFilterString(params);
  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema }
    : {};

  const result = await supaFetch('GET', `/${table}?select=*${filter}&limit=1`, creds, undefined, schemaHeader);
  if (!result.success) return result;

  const rows = Array.isArray(result.data) ? result.data : [result.data];
  return { success: true, data: rows[0] || null };
}

async function getAllRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const table = getTable(params);
  if (!table) return { success: false, error: 'tableId is required' };

  const filter = buildFilterString(params);
  const limit = params.returnAll ? '' : `&limit=${params.limit || 50}`;
  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema }
    : {};

  // For returnAll, paginate with Range header
  if (params.returnAll) {
    const allRows: any[] = [];
    let offset = 0;
    const pageSize = 1000;

    while (true) {
      const rangeHeader: Record<string, string> = { ...schemaHeader, 'Range': `${offset}-${offset + pageSize - 1}` };
      const result = await supaFetch('GET', `/${table}?select=*${filter}`, creds, undefined, rangeHeader);
      if (!result.success) return result;

      const rows = Array.isArray(result.data) ? result.data : [];
      allRows.push(...rows);
      if (rows.length < pageSize) break;
      offset += pageSize;
    }

    return { success: true, data: allRows, meta: { total: allRows.length } };
  }

  return supaFetch('GET', `/${table}?select=*${filter}${limit}`, creds, undefined, schemaHeader);
}

async function updateRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const table = getTable(params);
  if (!table) return { success: false, error: 'tableId is required' };

  const filter = buildFilterString(params);
  if (!filter) return { success: false, error: 'Filter conditions are required for update' };

  const data = buildRowData(params);
  if (Object.keys(data).length === 0) return { success: false, error: 'No data provided' };

  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema, 'Content-Profile': schema }
    : {};

  return supaFetch('PATCH', `/${table}?${filter.replace(/^&/, '')}`, creds, data, schemaHeader);
}

async function deleteRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const table = getTable(params);
  if (!table) return { success: false, error: 'tableId is required' };

  const filter = buildFilterString(params);
  if (!filter) return { success: false, error: 'Filter conditions are required for delete' };

  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema, 'Content-Profile': schema }
    : {};

  return supaFetch('DELETE', `/${table}?${filter.replace(/^&/, '')}`, creds, undefined, schemaHeader);
}