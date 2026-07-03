// lib/lakehouse/parquet-ingest-client.ts
//
// Cliente del data-plane "Parquet ya en R2" (Fase 4). Sibling de ingest-client.ts:
// llama a ml-runner /lakehouse/{inspect,ingest}-parquet. La fuente Parquet es
// server-side (hermana de /sync); esto es solo el transporte HTTP.

interface RunnerConfig {
  url: string;
  token: string;
}
function runnerConfig(): RunnerConfig {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — cannot reach the lakehouse writer');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const { url, token } = runnerConfig();
  const res = await fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`ml-runner ${path} ${res.status}: ${text.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

export interface ParquetField {
  name: string;
  type: string;
  nullable: boolean;
}
export interface ParquetInspectResult {
  fields: ParquetField[];        // BASE types (para datasets.schema / control plane)
  iceberg_fields: ParquetField[];
  row_count: number;
}

/** Inspecciona un Parquet de R2 → schema BASE + iceberg + row_count. */
export function inspectParquet(sourcePath: string): Promise<ParquetInspectResult> {
  return post<ParquetInspectResult>('/lakehouse/inspect-parquet', { source_path: sourcePath });
}

export interface ParquetIngestResult {
  identifier: string;
  rows: number;
  snapshot_id: number | null;
  location: string;
  size_bytes: number;
}

/** Registra un Parquet de R2 como snapshot Iceberg nativo (reusa run_lakehouse_ingest). */
export function ingestParquetToIceberg(
  datasetId: string,
  sourcePath: string,
  opts: { namespace?: string; writeMode?: 'replace' | 'append' } = {},
): Promise<ParquetIngestResult> {
  return post<ParquetIngestResult>('/lakehouse/ingest-parquet', {
    dataset_id: datasetId,
    source_path: sourcePath,
    namespace: opts.namespace,
    write_mode: opts.writeMode ?? 'replace',
  });
}
