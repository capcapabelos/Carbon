// lib/lakehouse/checksum-client.ts
//
// Node-side client for the ml-runner content-checksum endpoint (Stage 0c · P2d) —
// the P3 cutover gate. It asks ml-runner to compare PG vs Iceberg business-column
// content (both digests computed there in Python, identical canonicalization by
// construction) and returns the verdict. Node never hashes rows itself.

import type { IcebergField } from '@/lib/types/iceberg-types';
import { resolveDatasetNamespace } from './dataset-namespace';

export interface ChecksumResult {
  dataset_id: string;
  /** 64-bit order-independent digest, as a string (not JS-safe as a number). */
  pg_digest: string;
  iceberg_digest: string;
  pg_rows: number;
  iceberg_rows: number;
  /** digests AND row counts agree. */
  match: boolean;
}

export interface ChecksumOptions {
  namespace?: string;
  signal?: AbortSignal;
}

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — cannot reach the lakehouse checksum');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

/**
 * Compute PG-vs-Iceberg content parity for a dataset. `fields` is the resolved
 * Iceberg schema (resolveIcebergSchema(datasets.schema)). Throws on a non-2xx.
 */
export async function checksumDataset(
  datasetId: string,
  fields: IcebergField[],
  opts: ChecksumOptions = {},
): Promise<ChecksumResult> {
  const { url, token } = runnerConfig();
  const res = await fetch(`${url}/lakehouse/checksum`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dataset_id: datasetId,
      namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
      schema: fields,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/checksum ${res.status}: ${body.slice(0, 300)}`);
  }
  return (await res.json()) as ChecksumResult;
}
