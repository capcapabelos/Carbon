// lib/lakehouse/ingest-client.ts
//
// Node-side client for the ml-runner iceberg-native write endpoint (Stage 0c · P2).
// The mirror of read-client.ts: it streams rows to ml-runner POST /lakehouse/ingest
// as NDJSON (meta line + one row per line) and returns the snapshot result. Node
// never grows an Iceberg engine — it proxies to PyIceberg through ml-runner, just
// like the read path and the Stage 0a sync-worker.
//
// The body is a streamed ReadableStream so a multi-million-row sync never holds the
// whole dataset in Node's memory (the bound is one row at a time on this side).

export interface IcebergIngestField {
  name: string;
  /** Resolved Iceberg type token (e.g. 'string', 'long', 'timestamptz'). */
  type: string;
  nullable: boolean;
}

export interface IcebergIngestResult {
  identifier: string;
  rows: number;
  snapshot_id: number | null;
  location: string;
  size_bytes: number;
}

export interface IcebergIngestOptions {
  namespace?: string;
  /** 'replace' = full overwrite snapshot (full_sync); 'upsert' = merge the delta
   *  by primaryKey (incremental_sync); 'append' = append a batch (CDC changelog). */
  writeMode?: 'replace' | 'upsert' | 'append';
  /** Required for 'upsert': the dataset's primary-key column name(s) (join cols). */
  primaryKey?: string[];
  signal?: AbortSignal;
}

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — cannot reach the lakehouse writer');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

/**
 * Build the NDJSON request body: the first line is the meta envelope
 * {dataset_id, namespace, schema, write_mode}, then one JSON row per line.
 * Streamed so the dataset is never fully realized in memory on this side.
 */
export function buildIngestBody(
  meta: Record<string, unknown>,
  rows: AsyncIterable<Record<string, unknown>>,
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        controller.enqueue(enc.encode(JSON.stringify(meta) + '\n'));
        for await (const row of rows) {
          controller.enqueue(enc.encode(JSON.stringify(row) + '\n'));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

/**
 * Write a dataset snapshot straight to the Iceberg lakehouse. Throws on a non-2xx
 * response — the iceberg-native sink is fail-LOUD (no Postgres fallback; see
 * write-router.ts).
 */
export async function ingestDatasetToIceberg(
  datasetId: string,
  fields: IcebergIngestField[],
  rows: AsyncIterable<Record<string, unknown>>,
  opts: IcebergIngestOptions = {},
): Promise<IcebergIngestResult> {
  const { url, token } = runnerConfig();
  const meta = {
    dataset_id: datasetId,
    namespace: opts.namespace ?? process.env.LAKEHOUSE_NAMESPACE ?? 'datasets',
    schema: fields,
    write_mode: opts.writeMode ?? 'replace',
    primary_key: opts.primaryKey ?? null,
  };

  const res = await fetch(`${url}/lakehouse/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson', authorization: `Bearer ${token}` },
    body: buildIngestBody(meta, rows),
    signal: opts.signal,
    // Streaming request bodies require half-duplex; not yet in the DOM RequestInit type.
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/ingest ${res.status}: ${body.slice(0, 300)}`);
  }
  return (await res.json()) as IcebergIngestResult;
}
