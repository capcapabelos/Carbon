// lib/lakehouse/read-client.ts
//
// Node-side client for the ml-runner Iceberg read endpoint (Stage 0b · P1). This
// is the Iceberg executor that a reader hands to read-router's run(): it POSTs to
// ml-runner POST /lakehouse/read, parses the NDJSON, and decodes complex columns
// against the dataset schema. Node never grows an Iceberg engine — it proxies to
// PyIceberg through ml-runner, exactly as the Stage 0a sync-worker does for writes.

import { decodeIcebergRow, type SchemaColumn } from '@/lib/types/iceberg-decode';
import { RESERVED_IDENTITY_NAMES, RESERVED_ROW_INDEX } from '@/lib/types/iceberg-types';
import { resolveDatasetNamespace } from './dataset-namespace';

/** Predicate ops (Fase 2 WS3). `value` is unused for is_null/not_null. Most push
 *  down to the Iceberg row_filter; `contains` (case-insensitive substring, Fase 4)
 *  has no pushdown and is refined post-scan in ml-runner. */
export type FilterOp =
  | 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'is_null' | 'not_null'
  | 'starts_with' | 'contains';

export interface IcebergFilter {
  column: string;
  op: FilterOp;
  value?: unknown;
}

export interface IcebergReadOptions {
  /** datasets.schema (the BASE_TYPE SSOT), required to decode complex columns. */
  schema: SchemaColumn[];
  namespace?: string;
  /** Project a subset of columns (defaults to all). */
  columns?: string[];
  /** Best-effort row cap. NB: Stage 0a has no row_index, so order is unspecified
   *  and this is NOT pagination — ordered keyset reads land in Phase 4. */
  limit?: number;
  /** Keep the reserved identity columns (__row_index / __row_id) on each row.
   *  Defaults to false: identity is stripped so a business-row consumer (e.g. the
   *  column-profiling samplers) never sees the reserved columns as data. Keyset /
   *  id-resolving readers (Fase 2 WS3) opt in. */
  includeIdentity?: boolean;
  /** Predicate pushdown (Fase 2 WS3): each is pushed to the Iceberg row_filter,
   *  ANDed together. Structured column predicates only — no full-row text search. */
  filters?: IcebergFilter[];
  /** Keyset cursor: return only rows with __row_index > afterRowIndex, ordered
   *  ascending. Requires an identity-backfilled table. */
  afterRowIndex?: number;
  /** Force ordering by __row_index (implied by afterRowIndex). */
  orderByRowIndex?: boolean;
  signal?: AbortSignal;
}

/** Decode a raw Iceberg row against the schema and (unless opted in) drop the
 *  reserved identity columns so they don't leak into business `data`. */
function projectRow(
  raw: Record<string, unknown>,
  schema: SchemaColumn[],
  includeIdentity: boolean | undefined,
): Record<string, unknown> {
  const row = decodeIcebergRow(raw, schema);
  if (!includeIdentity) {
    for (const k of RESERVED_IDENTITY_NAMES) delete row[k];
  }
  return row;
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

async function requestRead(datasetId: string, opts: IcebergReadOptions): Promise<Response> {
  const { url, token } = runnerConfig();
  const res = await fetch(`${url}/lakehouse/read`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dataset_id: datasetId,
      namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
      columns: opts.columns ?? null,
      limit: opts.limit ?? null,
      format: 'ndjson',
      filters: opts.filters ?? null,
      after_row_index: opts.afterRowIndex ?? null,
      order_by_row_index: opts.orderByRowIndex ?? false,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/read ${res.status}: ${body.slice(0, 300)}`);
  }
  return res;
}

/**
 * Stream rows from the Iceberg lakehouse, decoding each against the schema as it
 * arrives — memory-bounded for large bulk reads (no whole-result-in-memory).
 * Throws on a non-2xx response so read-router can fall back to Postgres.
 */
export async function* readDatasetFromIcebergStream(
  datasetId: string,
  opts: IcebergReadOptions,
): AsyncGenerator<Record<string, unknown>> {
  const res = await requestRead(datasetId, opts);
  if (!res.body) {
    // No web stream (unexpected) → fall back to buffered parse.
    for (const r of parseNdjson(await res.text())) yield projectRow(r, opts.schema, opts.includeIdentity);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield projectRow(JSON.parse(line), opts.schema, opts.includeIdentity);
      }
    }
    const tail = (buf + decoder.decode()).trim();
    if (tail) yield projectRow(JSON.parse(tail), opts.schema, opts.includeIdentity);
  } finally {
    reader.releaseLock();
  }
}

/**
 * Read a dataset from the Iceberg lakehouse into an array, decoded against the
 * schema. For BOUNDED reads (the caller limits rows); large unbounded reads
 * should use readDatasetFromIcebergStream to stay memory-bounded.
 */
export async function readDatasetFromIceberg(
  datasetId: string,
  opts: IcebergReadOptions,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const row of readDatasetFromIcebergStream(datasetId, opts)) out.push(row);
  return out;
}

export interface IcebergPage {
  rows: Record<string, unknown>[];
  /** __row_index of the last row — pass back as `afterRowIndex` for the next page.
   *  null when the page is empty (no more rows). */
  nextCursor: number | null;
}

/**
 * Read ONE keyset page ordered by __row_index, returning the rows + the cursor
 * for the next page. Reads with identity internally to derive the cursor, then
 * strips it unless the caller asked to keep it (includeIdentity). Pass the
 * returned `nextCursor` as `afterRowIndex` to fetch the next page; stop when it
 * is null or the row count is below `limit`.
 */
export async function readDatasetPage(
  datasetId: string,
  opts: IcebergReadOptions,
): Promise<IcebergPage> {
  const raw: Record<string, unknown>[] = [];
  for await (const row of readDatasetFromIcebergStream(datasetId, {
    ...opts,
    orderByRowIndex: true,
    includeIdentity: true,
  })) {
    raw.push(row);
  }
  const nextCursor =
    raw.length > 0 ? Number(raw[raw.length - 1][RESERVED_ROW_INDEX]) : null;
  if (opts.includeIdentity) return { rows: raw, nextCursor };
  const rows = raw.map((r) => {
    const c = { ...r };
    for (const k of RESERVED_IDENTITY_NAMES) delete c[k];
    return c;
  });
  return { rows, nextCursor };
}

/** One distinct value of a column + its occurrence count. */
export interface DistinctValue {
  value: string;
  count: number;
}

export interface AggregateOptions {
  /** The column to aggregate distinct values over. */
  column: string;
  /** Case-insensitive substring narrow (the typed `q`). Omit for all values. */
  contains?: string;
  /** Top-N by count desc (value asc tie-break). Omit for all distinct values. */
  limit?: number;
  namespace?: string;
  signal?: AbortSignal;
}

/**
 * Faceted distinct-values aggregation over Iceberg (Fase 4) — the executor behind
 * graph.explorer.values. Proxies to ml-runner POST /lakehouse/aggregate, which
 * counts GLOBALLY (not a 500-row sample like the PG path). Throws on a non-2xx so
 * read-router falls back to Postgres.
 */
export async function aggregateDistinctValues(
  datasetId: string,
  opts: AggregateOptions,
): Promise<DistinctValue[]> {
  const { url, token } = runnerConfig();
  const res = await fetch(`${url}/lakehouse/aggregate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dataset_id: datasetId,
      namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
      column: opts.column,
      contains: opts.contains ?? null,
      limit: opts.limit ?? null,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/aggregate ${res.status}: ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as { values?: DistinctValue[] };
  return json.values ?? [];
}
