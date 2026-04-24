// lib/executors/services/supabase.executor.ts
// ============================================================================
// Supabase Executor — row CRUD via PostgREST API
// No external deps needed — uses fetch with Supabase REST
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials, StreamBatch } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const supabaseExecutor: ServiceExecutor = {
  name: 'Supabase',

  supportedOperations: [
    'row:create', 'row:delete', 'row:get', 'row:getAll', 'row:update',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // PostgREST con return=representation devuelve rows completas en writes
    'row:create': 'reciprocal',
    'row:update': 'reciprocal',
    'row:get':    'inbound',
    'row:getAll': 'inbound',
    'row:delete': 'outbound',
  },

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

  /**
   * Cheap size probe for row:getAll.  Uses a HEAD request with
   * `Prefer: count=exact` — returns a `Content-Range` header of the
   * form `0-0/<total>` with no row body.  Lets the ActionType wrapper
   * choose the right tier (inline / streaming / background job)
   * before committing to a fetch.
   */
  async probeSize(request: ExecuteRequest): Promise<{ total: number | null }> {
    const { resource, operation, parameters, credentials } = request;
    if (resource !== 'row' || operation !== 'getAll') {
      return { total: null };
    }

    const table = getTable(parameters);
    if (!table) return { total: null };

    const filter = buildFilterString(parameters);
    const schema = getSchema(parameters);

    try {
      const res = await retryFetch(
        `${getBaseUrl(credentials)}/${table}?select=*${filter}`,
        {
          method: 'HEAD',
          headers: headers(credentials, {
            ...(schema !== 'public' ? { 'Accept-Profile': schema } : {}),
            'Range':  '0-0',
            'Prefer': 'count=exact',
          }),
        },
      );
      if (!res.ok) return { total: null };
      const cr = res.headers.get('content-range');
      if (!cr) return { total: null };
      const slash = cr.lastIndexOf('/');
      if (slash < 0) return { total: null };
      const rhs = cr.slice(slash + 1);
      const parsed = Number.parseInt(rhs, 10);
      return { total: Number.isNaN(parsed) ? null : parsed };
    } catch {
      return { total: null };
    }
  },

  /**
   * Streaming contract — paginates row:getAll via PostgREST `Range`
   * headers.  `Prefer: count=exact` asks Supabase to return a total
   * count in the `Content-Range` response header so progress bars
   * are accurate.
   *
   * Yields one batch per page.  Terminates when:
   *   • fewer rows than pageSize come back (end of dataset)
   *   • `total` is known and we've consumed it all
   *   • the AbortSignal fires
   */
  async *streamBatches(request: ExecuteRequest, opts) {
    const { resource, operation, parameters, credentials } = request;
    if (resource !== 'row' || operation !== 'getAll') {
      throw new Error(`Supabase streamBatches supports only row:getAll, got ${resource}:${operation}`);
    }

    const table = getTable(parameters);
    if (!table) throw new Error('tableId is required');

    const filter = buildFilterString(parameters);
    const schema = getSchema(parameters);
    const pageSize = Math.max(1, opts.pageSize);

    let offset = 0;
    let pageIndex = 0;
    let total: number | null = null;

    while (true) {
      if (opts.signal?.aborted) return;

      const from = offset;
      const to   = offset + pageSize - 1;

      const res = await retryFetch(
        `${getBaseUrl(credentials)}/${table}?select=*${filter}`,
        {
          method: 'GET',
          headers: headers(credentials, {
            ...(schema !== 'public' ? { 'Accept-Profile': schema } : {}),
            'Range-Unit': 'items',
            'Range':      `${from}-${to}`,
            'Prefer':     'count=exact',
          }),
        },
        { signal: opts.signal },
      );

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Supabase ${res.status}: ${body || res.statusText}`);
      }

      // Parse Content-Range: "0-499/12345" (or "* /0" for empty)
      if (total === null) {
        const cr = res.headers.get('content-range');
        if (cr) {
          const slash = cr.lastIndexOf('/');
          const rhs = slash >= 0 ? cr.slice(slash + 1) : '';
          const parsed = Number.parseInt(rhs, 10);
          if (!Number.isNaN(parsed)) total = parsed;
        }
      }

      const rows: any[] = await res.json().catch(() => []);

      // hasMore priority:
      //   1. total known  → continue until we've consumed all `total` rows.
      //                      Critical when PostgREST's max-rows setting caps
      //                      the response below pageSize on a large table —
      //                      otherwise we'd stop at the first page.
      //   2. total unknown → fall back to "full page returned ⇒ probably more".
      //   3. zero rows     → always stop.
      const hasMore =
        rows.length > 0 &&
        (total !== null
          ? offset + rows.length < total
          : rows.length === pageSize);

      const batch: StreamBatch = {
        items: rows,
        pageIndex,
        total,
        hasMore,
      };
      yield batch;

      if (!hasMore) return;
      offset    += rows.length;
      pageIndex += 1;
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
    const res = await retryFetch(`${getBaseUrl(creds)}${path}`, {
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
