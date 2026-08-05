// lib/lakehouse/read-client.ts
//
// Node-side client for the ml-runner Iceberg read endpoint (Stage 0b · P1). This
// is the Iceberg executor that a reader hands to read-router's run(): it POSTs to
// ml-runner POST /lakehouse/read, parses the NDJSON, and decodes complex columns
// against the dataset schema. Node never grows an Iceberg engine — it proxies to
// PyIceberg through ml-runner, exactly as the Stage 0a sync-worker does for writes.

import { decodeIcebergRow, type SchemaColumn } from '@/lib/types/iceberg-decode';
import { resolveDatasetNamespace } from './dataset-namespace';
import { tenantWarehouseNameForDataset } from '@/lib/storage/tenant-warehouse';
import { warehouseWriterConfig } from './runner-fetch';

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

/** One sort key of the result (P·1 — order is a property of the QUERY). */
export interface OrderBy {
  column: string;
  desc?: boolean;
}

export interface IcebergReadOptions {
  /** datasets.schema (the BASE_TYPE SSOT), required to decode complex columns. */
  schema: SchemaColumn[];
  namespace?: string;
  /** Project a subset of columns (defaults to all). */
  columns?: string[];
  /** Row cap — the size of the window. */
  limit?: number;
  /** Keep the reserved identity columns (__row_index / __row_id) on each row.
   *  Defaults to false: identity is stripped so a business-row consumer (e.g. the
   *  column-profiling samplers) never sees the reserved columns as data. */
  includeIdentity?: boolean;
  /** Predicate pushdown (Fase 2 WS3): each is pushed to the Iceberg row_filter,
   *  ANDed together. Structured column predicates only — no full-row text search. */
  filters?: IcebergFilter[];
  /** P·1 — start position WITHIN THE ORDERED RESULT (0-based). Together with
   *  `limit` this is the window; no row has to carry its own position. */
  offset?: number;
  /** P·1 — the order of the result. Empty/omitted = scan order (best-effort;
   *  pin `snapshotId` so successive windows agree). */
  orderBy?: OrderBy[];
  /** P·1 — read against this snapshot instead of the current one, so paging
   *  through a table someone else is writing stays coherent. */
  snapshotId?: number | null;
  signal?: AbortSignal;
}

/** Decodifica una fila cruda de Iceberg contra el esquema.
 *  D-4 - Antes retiraba ademas las columnas de identidad reservadas para que no se
 *  colaran en la fila de negocio. Ya no hay ninguna que retirar. */
function projectRow(
  raw: Record<string, unknown>,
  schema: SchemaColumn[],
): Record<string, unknown> {
  return decodeIcebergRow(raw, schema);
}

function runnerConfig(): { url: string; token: string } {
  // B6 · por el punto unico (ver runner-fetch.ts).
  const { url, token } = warehouseWriterConfig();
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
      // P4-bis · el espacio de la organización, igual que en la escritura.
      warehouse: (await tenantWarehouseNameForDataset(datasetId)) ?? undefined,
      columns: opts.columns ?? null,
      limit: opts.limit ?? null,
      format: 'ndjson',
      filters: opts.filters ?? null,
      offset: opts.offset ?? null,
      order_by: opts.orderBy?.length ? opts.orderBy.map((o) => ({ column: o.column, desc: !!o.desc })) : null,
      snapshot_id: opts.snapshotId ?? null,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/read ${res.status}: ${body.slice(0, 300)}`);
  }
  return res;
}

/** Out-param for the per-read metadata that does NOT ride on the rows (P·1: the
 *  snapshot the window was served against). Filled in before the first row. */
export interface ReadMeta {
  snapshotId: number | null;
}

/**
 * Stream rows from the Iceberg lakehouse, decoding each against the schema as it
 * arrives — memory-bounded for large bulk reads (no whole-result-in-memory).
 * Throws on a non-2xx response so read-router can fall back to Postgres.
 */
export async function* readDatasetFromIcebergStream(
  datasetId: string,
  opts: IcebergReadOptions,
  meta?: ReadMeta,
): AsyncGenerator<Record<string, unknown>> {
  const res = await requestRead(datasetId, opts);
  if (meta) {
    const h = res.headers.get('x-iceberg-snapshot-id');
    meta.snapshotId = h ? Number(h) : null;
  }
  if (!res.body) {
    // No web stream (unexpected) → fall back to buffered parse.
    for (const r of parseNdjson(await res.text())) yield projectRow(r, opts.schema);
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
        if (line) yield projectRow(JSON.parse(line), opts.schema);
      }
    }
    const tail = (buf + decoder.decode()).trim();
    if (tail) yield projectRow(JSON.parse(tail), opts.schema);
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
  /** Offset of the next window (`offset + rows.length`), or null when this window
   *  came up short of `limit` — i.e. the result is exhausted. */
  nextOffset: number | null;
  /** Snapshot this window was served against; pass it back to keep paging coherent. */
  snapshotId: number | null;
  /** The order actually applied (empty ⇒ scan order, best-effort). */
  orderBy?: OrderBy[];
}

/**
 * Read ONE window of the result — `offset`/`limit` over the order the caller
 * declared (`orderBy`), served against one snapshot.
 *
 * P·1: no identity column is involved. The cursor used to be read OFF THE ROW
 * (`__row_index` of the last one), which is what forced every writer to stamp a
 * monotonic counter into the data. The position now belongs to the result, so a
 * business-row consumer stays a business-row consumer.
 */
export async function readDatasetPage(
  datasetId: string,
  opts: IcebergReadOptions,
): Promise<IcebergPage> {
  const meta: ReadMeta = { snapshotId: null };
  const rows: Record<string, unknown>[] = [];
  for await (const row of readDatasetFromIcebergStream(datasetId, opts, meta)) rows.push(row);
  const offset = opts.offset ?? 0;
  const nextOffset =
    opts.limit != null && rows.length >= opts.limit ? offset + rows.length : null;
  return { rows, nextOffset, snapshotId: meta.snapshotId, orderBy: opts.orderBy };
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
      // P4-bis · el espacio de la organización, igual que en la escritura.
      warehouse: (await tenantWarehouseNameForDataset(datasetId)) ?? undefined,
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
