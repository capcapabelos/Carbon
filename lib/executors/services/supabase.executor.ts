// lib/executors/services/supabase.executor.ts
// ============================================================================
// Supabase Executor — row CRUD via PostgREST API
// No external deps needed — uses fetch with Supabase REST
//
// Handshake wiring (Fase 22.4)
// ────────────────────────────
// El executor acepta payloads tanto del legacy node descriptor como del
// handshake adapter (Fase 22.2). Cuando el adapter envía
// `useExactFieldNames: true`, las columnas vienen flat (no nested en
// fieldsUi.fieldValues), pero el dispatch es el MISMO — single resource
// `row` con 6 ops (create/update/upsert/get/getAll/delete).
//
// Diferenciadores handshake:
//   1. `buildRowData` ahora striping META_KEYS extendido (incluye
//      identityColumn, primaryKey, useExactFieldNames, onConflict,
//      cursor, limit, offset, returnAll) para evitar leaks como
//      columnas en el body PostgREST.
//   2. `surfaceHandshakeHints` adjunta `identityColumn` + `primaryKey`
//      en el response envelope cuando params los provee — adapter parser
//      los lee post-write para Path A identity capture.
//   3. `getAllRows` añade un tercer path (offset+limit single-page con
//      Range header + Content-Range parse) cuando el caller provee
//      `offset` numeric — handshake cursor mode. Returns `meta.nextOffset`
//      para el adapter `extractContinuationToken`.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials, StreamBatch } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const supabaseExecutor: ServiceExecutor = {
  name: 'Supabase',

  supportedOperations: [
    'row:create', 'row:delete', 'row:get', 'row:getAll', 'row:update', 'row:upsert',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    'row:create': 'reciprocal', // identity capture via Prefer: return=representation
    'row:update': 'outbound',   // write-only; response usado para confirmation, no enrichment
    'row:upsert': 'outbound',   // write con resolution=merge-duplicates
    'row:get':    'inbound',    // fields dinámicos del schema → enriquecen OT declarativamente
    'row:getAll': 'inbound',    // streaming + cursor + total count via Content-Range
    'row:delete': 'governed',   // DELETE WHERE solo predicate, no data bridge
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
      case 'row:upsert': return await upsertRow(parameters, credentials);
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

/**
 * Meta keys que NUNCA pertenecen al body PostgREST. Combina:
 *   · Locator system fields (schema/table/tableId)
 *   · Adapter-output (filterType, filterString, primaryKey, identityColumn,
 *     onConflict, useExactFieldNames, useCustomSchema, dataToSend)
 *   · Pagination (cursor, limit, offset, returnAll)
 *   · Legacy node descriptor (matchType, filters, fieldsUi, inputsToIgnore)
 *
 * Compartido entre legacy `dataToSend: 'autoMapInputData'` y handshake
 * `useExactFieldNames: true` (que también flatten columnas en params).
 */
const META_KEYS: ReadonlySet<string> = new Set([
  'resource', 'operation',
  'schema', 'table', 'tableId',
  'useCustomSchema', 'useExactFieldNames',
  'dataToSend', 'inputsToIgnore', 'fieldsUi',
  'filterType', 'matchType', 'filters', 'filterString',
  'cursor', 'limit', 'offset', 'returnAll',
  'primaryKey', 'identityColumn',
  'onConflict', 'on_conflict',
]);

function buildRowData(params: Record<string, any>): Record<string, any> {
  // Handshake adapter output — `useExactFieldNames: true` flatten columns
  // directly in params alongside meta keys. Legacy `autoMapInputData`
  // shares the same shape (post-strip). Path mergeado.
  const useFlat = params.useExactFieldNames === true || params.dataToSend === 'autoMapInputData';

  if (useFlat) {
    const ignore = (params.inputsToIgnore || '').split(',').map((s: string) => s.trim()).filter(Boolean);
    const data: Record<string, any> = {};
    for (const [key, value] of Object.entries(params)) {
      if (META_KEYS.has(key)) continue;
      if (ignore.includes(key)) continue;
      data[key] = value;
    }
    return data;
  }

  // defineBelow (legacy n8n shape)
  const result: Record<string, any> = {};
  const fieldValues = params.fieldsUi?.fieldValues || [];
  for (const field of fieldValues) {
    if (field.fieldId) result[field.fieldId] = field.fieldValue;
  }
  return result;
}

/**
 * Adjunta `identityColumn` + `primaryKey` al response envelope cuando
 * params los provee — handshake adapter parser los lee post-write para
 * Path A identity capture (lección 22.2 — paridad Postgres RETURNING).
 *
 * No-op cuando los params no los proveen (legacy mode).
 */
function surfaceHandshakeHints(
  result: ExecuteResponse,
  params: Record<string, any>,
): ExecuteResponse {
  if (!result.success) return result;
  const hints: Record<string, unknown> = {};
  if (typeof params.identityColumn === 'string' && params.identityColumn) {
    hints.identityColumn = params.identityColumn;
  }
  if (typeof params.primaryKey === 'string' && params.primaryKey) {
    hints.primaryKey = params.primaryKey;
  }
  return Object.keys(hints).length > 0 ? { ...result, ...hints } as ExecuteResponse : result;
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

  const result = await supaFetch('POST', `/${table}`, creds, data, schemaHeader);
  return surfaceHandshakeHints(result, params);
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
  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema }
    : {};

  // Path 1 — `returnAll: true` legacy mode: auto-paginate, return entire dataset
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

  // Path 2 — handshake cursor mode: `offset` numeric provided → single-page
  // fetch via Range header + `count=exact` para Content-Range total.
  // Returns meta.{offset, total, nextOffset} for adapter extractContinuationToken.
  if (typeof params.offset === 'number' && Number.isFinite(params.offset) && params.offset >= 0) {
    const offset = params.offset;
    const limit = typeof params.limit === 'number' && params.limit > 0 ? params.limit : 100;
    const to = offset + limit - 1;

    const rangeHeader: Record<string, string> = {
      ...schemaHeader,
      'Range': `${offset}-${to}`,
      'Range-Unit': 'items',
      'Prefer': 'count=exact',
    };

    try {
      const res = await retryFetch(
        `${getBaseUrl(creds)}/${table}?select=*${filter}`,
        { method: 'GET', headers: headers(creds, rangeHeader) },
      );

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return { success: false, error: `Supabase ${res.status}: ${body || res.statusText}` };
      }

      const rows = await res.json().catch(() => []);
      const cr = res.headers.get('content-range');
      let total: number | null = null;
      if (cr) {
        const slash = cr.lastIndexOf('/');
        if (slash >= 0) {
          const rhs = cr.slice(slash + 1);
          const parsed = Number.parseInt(rhs, 10);
          if (!Number.isNaN(parsed)) total = parsed;
        }
      }

      const items: any[] = Array.isArray(rows) ? rows : [];
      const nextOffset = items.length > 0 && (total === null || offset + items.length < total)
        ? offset + items.length
        : null;

      const meta: Record<string, unknown> = { offset, count: items.length };
      if (total !== null) meta.total = total;
      if (nextOffset !== null) meta.nextOffset = nextOffset;

      return { success: true, data: items, meta };
    } catch (error: any) {
      return { success: false, error: `Supabase request failed: ${error.message}` };
    }
  }

  // Path 3 — legacy `limit`-only mode (default 50)
  const legacyLimit = `&limit=${params.limit || 50}`;
  return supaFetch('GET', `/${table}?select=*${filter}${legacyLimit}`, creds, undefined, schemaHeader);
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

  const result = await supaFetch('PATCH', `/${table}?${filter.replace(/^&/, '')}`, creds, data, schemaHeader);
  return surfaceHandshakeHints(result, params);
}

async function upsertRow(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const table = getTable(params);
  if (!table) return { success: false, error: 'tableId is required' };

  const data = buildRowData(params);
  if (Object.keys(data).length === 0) return { success: false, error: 'No data provided' };

  const schema = getSchema(params);
  const schemaHeader: Record<string, string> = schema !== 'public'
    ? { 'Accept-Profile': schema, 'Content-Profile': schema }
    : {};

  const onConflict = typeof params.onConflict === 'string' && params.onConflict.trim()
    ? params.onConflict.trim()
    : (typeof params.on_conflict === 'string' && params.on_conflict.trim()
        ? params.on_conflict.trim()
        : '');

  const path = onConflict
    ? `/${table}?on_conflict=${encodeURIComponent(onConflict)}`
    : `/${table}`;

  const result = await supaFetch('POST', path, creds, data, {
    ...schemaHeader,
    'Prefer': 'return=representation,resolution=merge-duplicates',
  });
  return surfaceHandshakeHints(result, params);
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
