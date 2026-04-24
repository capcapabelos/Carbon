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
 * Run a SQL query via the jobs.query API.
 */
async function queryRecords(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.projectId) return { success: false, error: 'projectId is required' };
  if (!params.sqlQuery) return { success: false, error: 'sqlQuery is required' };

  const options = params.options || {};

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
  if (options.timeoutMs) body.timeoutMs = options.timeoutMs;
  if (options.dryRun) body.dryRun = true;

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

  // Parse rows into objects using schema
  const schema = result.data?.schema?.fields || [];
  const rawRows = result.data?.rows || [];
  let rows = parseRows(rawRows, schema);

  // Handle pagination if returnAll and jobComplete but more pages
  if (params.returnAll && result.data?.jobReference?.jobId && result.data?.pageToken) {
    let pageToken = result.data.pageToken;
    const jobId = result.data.jobReference.jobId;
    let pages = 0;

    while (pageToken && pages < 100) {
      const pageUrl = `${BQ_API}/projects/${params.projectId}/queries/${jobId}?pageToken=${pageToken}`;
      const pageResult = await apiCall('GET', pageUrl, creds);
      if (!pageResult.success) break;

      const moreRows = parseRows(pageResult.data?.rows || [], schema);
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

/**
 * Parse BigQuery row format into plain objects.
 * BQ returns: { rows: [{ f: [{ v: "val1" }, { v: "val2" }] }] }
 */
function parseRows(rawRows: any[], schema: any[]): Record<string, any>[] {
  return rawRows.map(row => {
    const obj: Record<string, any> = {};
    const fields = row.f || [];
    schema.forEach((field: any, i: number) => {
      const val = fields[i]?.v;
      obj[field.name] = castValue(val, field.type);
    });
    return obj;
  });
}

function castValue(val: any, type: string): any {
  if (val === null || val === undefined) return null;
  switch (type) {
    case 'INTEGER':
    case 'INT64':
      return parseInt(val, 10);
    case 'FLOAT':
    case 'FLOAT64':
    case 'NUMERIC':
    case 'BIGNUMERIC':
      return parseFloat(val);
    case 'BOOLEAN':
    case 'BOOL':
      return val === 'true' || val === true;
    case 'TIMESTAMP':
      // BQ returns epoch seconds as string
      return new Date(parseFloat(val) * 1000).toISOString();
    case 'RECORD':
    case 'STRUCT':
      // Nested — would need recursive handling
      return val;
    default:
      return val;
  }
}
