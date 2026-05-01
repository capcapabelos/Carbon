// lib/executors/services/googleBigQuery.executor.ts
// ============================================================================
// Google BigQuery Executor — records via BigQuery API v2
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const BQ_API = 'https://bigquery.googleapis.com/bigquery/v2';

export const googleBigQueryExecutor: ServiceExecutor = {
  name: 'Google BigQuery',

  supportedOperations: [
    'record:create',
    'record:getAll',
  ],

  // Fase 8.8 — BigQuery es analytics warehouse columnar append-only.
  // Sin upsert ni update individual eficiente: bi-sync no aplica.
  // Caso pivote canónico: query enriquece OT (Airbnb, Spotify, cualquier
  // empresa GCP-native con stack data-driven). Inserts desde workflow
  // son marginales — los ETL pipelines (Dataflow, Airflow, Pub/Sub→BQ)
  // dominan ese caso. Governed cubre inserts ad-hoc con audit completo.
  supportedContracts: ['governed', 'inbound'],

  defaultContractPerOperation: {
    'record:getAll': 'inbound',  // query → enriquece OT (pattern canónico data-driven)
    'record:create': 'governed', // insert desde workflow ad-hoc; ETL pipelines dominan el caso
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'record:create': return await insertRows(parameters, credentials);
      case 'record:getAll': return await queryRecords(parameters, credentials);
      default:
        return { success: false, error: `BigQuery: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${BQ_API}/projects?maxResults=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `BigQuery API returned ${res.status}` };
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

async function apiCall(
  method: string,
  url: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `BigQuery API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `BigQuery request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

/**
 * Insert rows into a BigQuery table using the tabledata.insertAll streaming API.
 */
async function insertRows(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.projectId) return { success: false, error: 'projectId is required' };
  if (!params.datasetId) return { success: false, error: 'datasetId is required' };
  if (!params.tableId) return { success: false, error: 'tableId is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  const columns = params.columns.split(',').map((c: string) => c.trim());
  const options = params.options || {};

  // Build row(s) — the params should contain values matching column names
  // In a workflow, multiple items would be batched. Here we handle single + batch.
  const rows: any[] = [];

  if (params.rows && Array.isArray(params.rows)) {
    // Batch mode: array of objects
    for (const row of params.rows) {
      const json: Record<string, any> = {};
      for (const col of columns) {
        if (row[col] !== undefined) json[col] = row[col];
      }
      rows.push({ json });
    }
  } else {
    // Single row: pick column values from params
    const json: Record<string, any> = {};
    for (const col of columns) {
      if (params[col] !== undefined) json[col] = params[col];
    }
    rows.push({ json });
  }

  const body: any = {
    kind: 'bigquery#tableDataInsertAllRequest',
    rows,
  };

  if (options.ignoreUnknownValues) body.ignoreUnknownValues = true;
  if (options.skipInvalidRows) body.skipInvalidRows = true;
  if (options.templateSuffix) body.templateSuffix = options.templateSuffix;
  if (options.traceId) body.traceId = options.traceId;

  const url = `${BQ_API}/projects/${params.projectId}/datasets/${params.datasetId}/tables/${params.tableId}/insertAll`;
  const result = await apiCall('POST', url, creds, body);

  if (!result.success) return result;

  // Check for insert errors
  const insertErrors = result.data?.insertErrors;
  if (insertErrors?.length > 0) {
    return {
      success: false,
      error: `Insert errors: ${JSON.stringify(insertErrors)}`,
      data: result.data,
    };
  }

  return { success: true, data: { inserted: rows.length, ...result.data } };
}

/**
 * Run a SQL query — Fase 9.4 hardening.
 *
 * Tres rutas posibles, decididas en orden:
 *
 *   1. Continuation: si `params.options.pageToken` está set (composite
 *      cursor `{j,l,p}` JSON-encoded), saltamos directo a `getQueryResults`
 *      del jobId del cursor. La query original NO se re-ejecuta.
 *
 *   2. Async + singlePage (handshake-driven): POST /queries con timeoutMs
 *      moderado, polling de `getQueryResults` si !jobComplete, surface de
 *      `meta.pageToken` (composite cursor) cuando hay más páginas. El
 *      pipeline drives la pagination externa.
 *
 *   3. Sync legacy: POST /queries con timeoutMs default; si returnAll →
 *      pagination interna cap 100. Sin `meta.pageToken`. Comportamiento
 *      retrocompat 100%.
 *
 * El flag `singlePage:true` (lo set el handshake adapter Fase 9.3) opta
 * a la ruta async; legacy callers siguen en sync. `params.async` puede
 * forzar override explícito.
 */
async function queryRecords(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.projectId) return { success: false, error: 'projectId is required' };

  const options = params.options || {};

  // ── Ruta 1: continuation (next page del mismo jobId) ───────────
  if (options.pageToken) {
    return await fetchNextPage(params.projectId, options, creds);
  }

  if (!params.sqlQuery) return { success: false, error: 'sqlQuery is required' };

  const body: any = {
    query: params.sqlQuery,
    useLegacySql: options.useLegacySql || false,
  };

  if (options.defaultDataset) {
    body.defaultDataset = {
      projectId: params.projectId,
      datasetId: options.defaultDataset,
    };
  }
  if (options.location) body.location = options.location;
  if (options.maximumBytesBilled) body.maximumBytesBilled = options.maximumBytesBilled;
  if (options.dryRun) body.dryRun = true;

  // Sync mode: timeoutMs default 10s; user override respected.
  // Async mode: timeoutMs ya viene del user o default 30s — damos chance
  // a queries cortas de completar sin polling round.
  const singlePage = !!params.singlePage;
  const useAsync   = params.async !== undefined ? !!params.async : singlePage;

  if (options.timeoutMs)             body.timeoutMs = options.timeoutMs;
  else if (useAsync)                 body.timeoutMs = 30000;

  const limit = params.returnAll ? undefined : (params.limit || 50);
  if (limit) body.maxResults = limit;

  const url = `${BQ_API}/projects/${params.projectId}/queries`;
  const result = await apiCall('POST', url, creds, body);
  if (!result.success) return result;

  // Dry run — return statistics only
  if (options.dryRun) {
    return {
      success: true,
      data: {
        totalBytesProcessed: result.data?.totalBytesProcessed,
        cacheHit: result.data?.cacheHit,
      },
      meta: { dryRun: true },
    };
  }

  // ── Ruta 2: async — wait for jobComplete, then return first page ──
  if (useAsync) {
    return await runAsyncQuery(params.projectId, options, result.data, creds, singlePage);
  }

  // ── Ruta 3: sync legacy — schema + rows directamente del response ──
  const schema  = result.data?.schema?.fields || [];
  const rawRows = result.data?.rows || [];
  let rows = parseRowsWithSchema(rawRows, schema);

  // Handle pagination if returnAll and jobComplete but more pages
  if (params.returnAll && result.data?.jobReference?.jobId && result.data?.pageToken) {
    let pageToken = result.data.pageToken;
    const jobId = result.data.jobReference.jobId;
    const location = result.data.jobReference.location ?? options.location;
    let pages = 0;

    while (pageToken && pages < 100) {
      const pageUrl = buildQueryResultsUrl(params.projectId, jobId, pageToken, location);
      const pageResult = await apiCall('GET', pageUrl, creds);
      if (!pageResult.success) break;

      const moreRows = parseRowsWithSchema(pageResult.data?.rows || [], schema);
      rows.push(...moreRows);
      pageToken = pageResult.data?.pageToken;
      pages++;
    }
  }

  // Apply limit if not returnAll
  if (!params.returnAll && limit) {
    rows = rows.slice(0, limit);
  }

  const response: ExecuteResponse = {
    success: true,
    data: rows,
    meta: {
      totalRows: result.data?.totalRows,
      totalBytesProcessed: result.data?.totalBytesProcessed,
      cacheHit: result.data?.cacheHit,
      returned: rows.length,
    },
  };

  if (options.includeSchema) {
    response.meta!.schema = schema;
  }

  return response;
}

// ============================================================================
// ASYNC PATH
// ============================================================================

/**
 * Tras POST /queries, espera a que `jobComplete=true`. Si la query es
 * larga (no completó dentro del timeoutMs inicial), polleamos
 * `getQueryResults` con timeoutMs:10s hasta cap de 60 rounds (~10min).
 * Cuando completa, devuelve la primera página con composite cursor en
 * `meta.pageToken` (singlePage) o pagina interna hasta agotar (returnAll).
 */
async function runAsyncQuery(
  projectId:  string,
  options:    Record<string, any>,
  initial:    any,
  creds:      ResolvedCredentials,
  singlePage: boolean,
): Promise<ExecuteResponse> {
  const jobRef   = initial?.jobReference;
  const jobId    = jobRef?.jobId;
  const location = jobRef?.location ?? initial?.location ?? options.location;

  let data = initial;
  let pollCount = 0;
  const MAX_POLLS = 60; // ~10min con timeoutMs=10s per poll

  while (data?.jobComplete === false && jobId && pollCount < MAX_POLLS) {
    const pollUrl = buildQueryResultsUrl(projectId, jobId, undefined, location, 10000);
    const pollResult = await apiCall('GET', pollUrl, creds);
    if (!pollResult.success) return pollResult;
    data = pollResult.data;
    pollCount++;
  }

  if (data?.jobComplete === false) {
    return {
      success: false,
      error: `BigQuery job ${jobId} did not complete within ${MAX_POLLS * 10}s`,
    };
  }

  const schema  = data?.schema?.fields || [];
  const rawRows = data?.rows || [];
  let rows = parseRowsWithSchema(rawRows, schema);

  const meta: Record<string, any> = {
    totalRows: data?.totalRows,
    totalBytesProcessed: data?.totalBytesProcessed,
    cacheHit: data?.cacheHit,
    returned: rows.length,
  };
  if (options.includeSchema) meta.schema = schema;

  // singlePage: surface composite cursor + return only first page.
  if (singlePage) {
    meta.pageToken = data?.pageToken && jobId
      ? encodeCursor({ j: jobId, l: location, p: data.pageToken })
      : null;
    meta.jobId    = jobId ?? null;
    meta.location = location ?? null;
    return { success: true, data: rows, meta };
  }

  // Multi-page (returnAll): paginate internally con cap defensivo.
  if (data?.pageToken && jobId) {
    let pageToken = data.pageToken;
    let pages = 0;
    const MAX_PAGES = 100;

    while (pageToken && pages < MAX_PAGES) {
      const pageUrl = buildQueryResultsUrl(projectId, jobId, pageToken, location);
      const pageResult = await apiCall('GET', pageUrl, creds);
      if (!pageResult.success) break;

      const moreRows = parseRowsWithSchema(pageResult.data?.rows || [], schema);
      rows.push(...moreRows);
      pageToken = pageResult.data?.pageToken;
      pages++;
    }
    meta.returned = rows.length;
  }

  return { success: true, data: rows, meta };
}

/**
 * Continuation path — fetch next page del mismo jobId. El cursor viene
 * codificado como JSON `{j,l,p}` en `options.pageToken`. Devuelve el
 * próximo composite cursor en `meta.pageToken` (o null = última página).
 */
async function fetchNextPage(
  projectId: string,
  options:   Record<string, any>,
  creds:     ResolvedCredentials,
): Promise<ExecuteResponse> {
  const cursor = decodeCursor(options.pageToken);
  if (!cursor) {
    return { success: false, error: 'invalid pageToken: expected composite cursor JSON' };
  }
  const { j: jobId, l: location, p: pageToken } = cursor;
  if (!jobId || !pageToken) {
    return { success: false, error: 'invalid pageToken: missing jobId or pageToken' };
  }

  const url = buildQueryResultsUrl(projectId, jobId, pageToken, location);
  const result = await apiCall('GET', url, creds);
  if (!result.success) return result;

  const schema  = result.data?.schema?.fields || [];
  const rawRows = result.data?.rows || [];
  const rows = parseRowsWithSchema(rawRows, schema);

  const meta: Record<string, any> = {
    totalRows: result.data?.totalRows,
    returned: rows.length,
    jobId,
    location: location ?? null,
  };
  if (options.includeSchema) meta.schema = schema;

  meta.pageToken = result.data?.pageToken
    ? encodeCursor({ j: jobId, l: location, p: result.data.pageToken })
    : null;

  return { success: true, data: rows, meta };
}

// ============================================================================
// CURSOR + URL HELPERS
// ============================================================================

interface CursorShape {
  /** jobId */
  j: string;
  /** location (multi-region o region) */
  l?: string;
  /** pageToken raw del response */
  p: string;
}

function encodeCursor(cursor: CursorShape): string {
  return JSON.stringify(cursor);
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    const j = parsed.j;
    const p = parsed.p;
    if (typeof j !== 'string' || typeof p !== 'string') return null;
    const l = typeof parsed.l === 'string' ? parsed.l : undefined;
    return { j, l, p };
  } catch {
    return null;
  }
}

function buildQueryResultsUrl(
  projectId: string,
  jobId:     string,
  pageToken?: string,
  location?:  string,
  timeoutMs?: number,
): string {
  const qs: string[] = [];
  if (pageToken) qs.push(`pageToken=${encodeURIComponent(pageToken)}`);
  if (location)  qs.push(`location=${encodeURIComponent(location)}`);
  if (timeoutMs) qs.push(`timeoutMs=${timeoutMs}`);
  const query = qs.length ? `?${qs.join('&')}` : '';
  return `${BQ_API}/projects/${projectId}/queries/${jobId}${query}`;
}

// ============================================================================
// PARSING — Fase 9.4: REPEATED + STRUCT recursive + value coercion
// ============================================================================

/**
 * Parse BigQuery row format → plain objects, schema-aware.
 *
 * Format del wire:
 *   row             = { f: [{ v: ... }, ...] }
 *   v escalar       = "string"
 *   v REPEATED      = [{ v: elem1 }, { v: elem2 }, ...]
 *   v RECORD/STRUCT = { f: [{ v: ... }, ...] }    (recursivo)
 *   v REPEATED RECORD = [{ v: { f: [...] } }, ...] (combo)
 */
export function parseRowsWithSchema(rawRows: any[], schema: any[]): Record<string, any>[] {
  if (!Array.isArray(rawRows)) return [];
  return rawRows.map((row) => parseRow(row, schema));
}

function parseRow(row: any, schema: any[]): Record<string, any> {
  const obj: Record<string, any> = {};
  const fields = row?.f || [];
  schema.forEach((field: any, i: number) => {
    obj[field.name] = parseFieldValue(fields[i]?.v, field);
  });
  return obj;
}

function parseFieldValue(val: any, field: any): any {
  if (val === null || val === undefined) return null;

  // REPEATED: val es array de { v: ... }. Aplicamos el mismo parsing
  // al inner usando el field con mode=NULLABLE (no recursamos por mode).
  if (field.mode === 'REPEATED') {
    if (!Array.isArray(val)) return null;
    const innerField = { ...field, mode: 'NULLABLE' };
    return val.map((elem: any) => parseFieldValue(elem?.v, innerField));
  }

  // STRUCT/RECORD: val es { f: [...] }, parseamos recursivamente.
  const upperType = String(field.type ?? '').toUpperCase();
  if (upperType === 'RECORD' || upperType === 'STRUCT') {
    if (!val || typeof val !== 'object' || !Array.isArray(val.f)) return null;
    return parseRow(val, field.fields ?? []);
  }

  return castValue(val, upperType);
}

/**
 * Coerce raw BigQuery value a JS type apropriado.
 *
 *   INTEGER/INT64        → number, o string si excede MAX_SAFE_INTEGER
 *   FLOAT/FLOAT64        → number (parseFloat)
 *   NUMERIC/BIGNUMERIC   → string (preserva precisión arbitraria)
 *   BOOL/BOOLEAN         → boolean
 *   TIMESTAMP            → ISO 8601 string (epoch float seconds → Date)
 *   DATE/DATETIME/TIME   → string passthrough (ya en formato canonical)
 *   GEOGRAPHY            → string passthrough (WKT raw)
 *   JSON                 → string passthrough (BQ devuelve string JSON-encoded)
 *   STRING/BYTES/default → string passthrough
 */
export function castValue(val: any, type: string): any {
  if (val === null || val === undefined) return null;
  switch (type) {
    case 'INTEGER':
    case 'INT64': {
      const parsed = parseInt(val, 10);
      // Preserve precision: si la conversión back-to-string difiere del
      // input crudo, el number perdió bits — fallback a string para que
      // OT canonical Long pueda persistir el valor exacto.
      if (!Number.isFinite(parsed)) return String(val);
      if (!Number.isSafeInteger(parsed) || String(parsed) !== String(val).trim()) {
        return String(val);
      }
      return parsed;
    }
    case 'FLOAT':
    case 'FLOAT64':
      return parseFloat(val);
    case 'NUMERIC':
    case 'BIGNUMERIC':
      // Decimal canonical preserva precisión arbitraria — string passthrough.
      // BIGNUMERIC tiene 76 dígitos; parseFloat la destruye silenciosamente.
      return String(val);
    case 'BOOLEAN':
    case 'BOOL':
      return val === 'true' || val === true;
    case 'TIMESTAMP': {
      // BQ devuelve epoch float seconds como string ('1730000000.123456').
      const seconds = parseFloat(val);
      if (!Number.isFinite(seconds)) return String(val);
      return new Date(seconds * 1000).toISOString();
    }
    // BQ ya devuelve estos en formato canonical:
    //   DATE     → 'YYYY-MM-DD'
    //   DATETIME → 'YYYY-MM-DDTHH:MM:SS[.SSSSSS]'  (sin TZ)
    //   TIME     → 'HH:MM:SS[.SSSSSS]'
    //   GEOGRAPHY → 'POINT(...)' / 'POLYGON(...)'  (WKT)
    //   JSON     → string JSON-encoded
    //   BYTES    → base64-encoded string
    default:
      return val;
  }
}
