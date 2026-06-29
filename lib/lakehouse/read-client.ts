// lib/lakehouse/read-client.ts
//
// Node-side client for the ml-runner Iceberg read endpoint (Stage 0b · P1). This
// is the Iceberg executor that a reader hands to read-router's run(): it POSTs to
// ml-runner POST /lakehouse/read, parses the NDJSON, and decodes complex columns
// against the dataset schema. Node never grows an Iceberg engine — it proxies to
// PyIceberg through ml-runner, exactly as the Stage 0a sync-worker does for writes.

import { decodeIcebergRow, type SchemaColumn } from '@/lib/types/iceberg-decode';

export interface IcebergReadOptions {
  /** datasets.schema (the BASE_TYPE SSOT), required to decode complex columns. */
  schema: SchemaColumn[];
  namespace?: string;
  /** Project a subset of columns (defaults to all). */
  columns?: string[];
  /** Best-effort row cap. NB: Stage 0a has no row_index, so order is unspecified
   *  and this is NOT pagination — ordered keyset reads land in Phase 4. */
  limit?: number;
  signal?: AbortSignal;
}

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — cannot reach the lakehouse reader');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

/** Parse NDJSON text into row objects (skips blank lines). */
export function parseNdjson(text: string): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t) rows.push(JSON.parse(t));
  }
  return rows;
}

/**
 * Read a dataset from the Iceberg lakehouse and return rows decoded against the
 * provided schema (complex columns parsed back from JSON strings). Throws on a
 * non-2xx response so read-router can fall back to Postgres.
 */
export async function readDatasetFromIceberg(
  datasetId: string,
  opts: IcebergReadOptions,
): Promise<Record<string, unknown>[]> {
  const { url, token } = runnerConfig();
  const res = await fetch(`${url}/lakehouse/read`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dataset_id: datasetId,
      namespace: opts.namespace ?? process.env.LAKEHOUSE_NAMESPACE ?? 'datasets',
      columns: opts.columns ?? null,
      limit: opts.limit ?? null,
      format: 'ndjson',
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/read ${res.status}: ${body.slice(0, 300)}`);
  }
  const rows = parseNdjson(await res.text());
  return rows.map((r) => decodeIcebergRow(r, opts.schema));
}
