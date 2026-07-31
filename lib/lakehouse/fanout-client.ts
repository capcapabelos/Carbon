// lib/lakehouse/fanout-client.ts
//
// Node-side client for the ml-runner FAN-OUT endpoints (Fase 5). A single logical
// full_sync of a large table is parallelized across N partition workers:
//
//   1. initLakehouseTable()   — the coordinator creates the fresh table ONCE.
//   2. stageLakehouseParquet() — N workers stream their partition's rows to Parquet on
//      R2 concurrently (no commit).
//   3. commitLakehouseFiles() — the coordinator registers EVERY file in one snapshot.
//
// P·3 · El paso 2 llevaba un `rowIndexBase` RESERVADO por partición (rangos disjuntos de
// 2**40) para que `__row_index` fuera monótono entre escritores concurrentes. Se fue con
// el keyset que lo justificaba (P·1). Ver docs/architecture/legacy-plane-removal.md §P·3.
//
// init/commit are short JSON POSTs (global fetch). stage is a long streaming NDJSON POST
// (the timeout-disabled long-lived transport, shared with ingest-client). Every call
// takes an optional `fetchImpl` so tests can inject without touching the network.

import { IcebergIngestField } from './ingest-client';
import { buildNdjsonBody, longLivedFetch, RunnerFetch, runnerConfig } from './runner-fetch';
import { resolveDatasetNamespace } from './dataset-namespace';

export type FanoutField = IcebergIngestField;

export interface InitTableResult {
  identifier: string;
  location: string;
  /** Filas que la tabla YA tenía: 0 en un replace fresco, el total actual en append.
   *  Es un CONTEO, no una base de identidad — el commit lo usa para calcular el
   *  `expectedTotal` con el que `commit_add_files` detecta una escritura parcial.
   *  (Se llamaba `startOffset` cuando además era la base de `__row_index`; P·3 le
   *  quitó ese segundo trabajo, así que ahora se llama por lo que es.) */
  existingRows: number;
}

export interface StageParquetResult {
  /** R2 paths of this partition's Parquet files (to be registered by the coordinator). */
  paths: string[];
  rows: number;
  sizeBytes: number;
}

export interface CommitFilesResult {
  identifier: string;
  rows: number;
  snapshotId: number | null;
  location: string;
  sizeBytes: number;
}

export interface InitTableOptions {
  namespace?: string;
  /** 'replace' = full overwrite (full_sync) — el vaciado viaja en el commit, no en el
   *  init; 'append' = load existing. */
  writeMode?: 'replace' | 'append';
  signal?: AbortSignal;
  /** Test seam — inject a fetch. Defaults to the global fetch. */
  fetchImpl?: RunnerFetch;
}

export interface StageParquetOptions {
  namespace?: string;
  signal?: AbortSignal;
  /** Test seam — inject a fetch. Defaults to the timeout-disabled long-lived transport. */
  fetchImpl?: RunnerFetch;
}

export interface CommitFilesOptions {
  namespace?: string;
  paths: string[];
  /** Expected table total-records AFTER this commit (filas existentes + las stageadas). */
  expectedTotal: number;
  sizeBytes?: number;
  /**
   * Empty the table INSIDE this same commit — el reemplazo que conserva el linaje.
   * Debe reflejar el `writeMode` con que se hizo el init: `replace` → true. Por
   * defecto false (la opción no destructiva).
   */
  replace?: boolean;
  /** La marca de procedencia del ledger (JOP): el txnId. Sin ella el commit no es
   *  atribuible y `ratify` no puede confirmarlo. */
  operationId?: string;
  signal?: AbortSignal;
  /** Test seam — inject a fetch. Defaults to the global fetch. */
  fetchImpl?: RunnerFetch;
}

function jsonHeaders(token: string): Record<string, string> {
  return { 'content-type': 'application/json', authorization: `Bearer ${token}` };
}

/** Create the target iceberg-native table ONCE before fanning out. */
export async function initLakehouseTable(
  datasetId: string,
  fields: FanoutField[],
  opts: InitTableOptions = {},
): Promise<InitTableResult> {
  const { url, token } = runnerConfig();
  const doFetch = opts.fetchImpl ?? (fetch as unknown as RunnerFetch);
  const res = await doFetch(`${url}/lakehouse/table/init`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({
      dataset_id: datasetId,
      namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
      schema: fields,
      write_mode: opts.writeMode ?? 'replace',
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/table/init ${res.status}: ${body.slice(0, 300)}`);
  }
  const j = (await res.json()) as { identifier: string; location: string; existing_rows: number };
  return { identifier: j.identifier, location: j.location, existingRows: j.existing_rows };
}

/** Stage ONE partition's rows as Parquet files on R2 (NO commit). Safe to run
 *  concurrently for one dataset — the table must already exist (init ran first). */
export async function stageLakehouseParquet(
  datasetId: string,
  fields: FanoutField[],
  rows: AsyncIterable<Record<string, unknown>>,
  opts: StageParquetOptions = {},
): Promise<StageParquetResult> {
  const { url, token } = runnerConfig();
  const doFetch = opts.fetchImpl ?? longLivedFetch;
  const meta = {
    dataset_id: datasetId,
    namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
    schema: fields,
  };
  const res = await doFetch(`${url}/lakehouse/stage`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson', authorization: `Bearer ${token}` },
    body: buildNdjsonBody(meta, rows),
    signal: opts.signal,
    duplex: 'half',
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/stage ${res.status}: ${body.slice(0, 300)}`);
  }
  const j = (await res.json()) as {
    paths: string[];
    rows: number;
    size_bytes: number;
  };
  return { paths: j.paths, rows: j.rows, sizeBytes: j.size_bytes };
}

/** Register every partition's staged Parquet paths in ONE add_files snapshot. */
export async function commitLakehouseFiles(
  datasetId: string,
  opts: CommitFilesOptions,
): Promise<CommitFilesResult> {
  const { url, token } = runnerConfig();
  const doFetch = opts.fetchImpl ?? (fetch as unknown as RunnerFetch);
  const res = await doFetch(`${url}/lakehouse/commit`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify({
      dataset_id: datasetId,
      namespace: opts.namespace ?? (await resolveDatasetNamespace(datasetId)),
      paths: opts.paths,
      expected_total: opts.expectedTotal,
      size_bytes: opts.sizeBytes ?? 0,
      replace: opts.replace ?? false,
      operation_id: opts.operationId ?? null,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ml-runner /lakehouse/commit ${res.status}: ${body.slice(0, 300)}`);
  }
  const j = (await res.json()) as {
    identifier: string;
    rows: number;
    snapshot_id: number | null;
    location: string;
    size_bytes: number;
  };
  return {
    identifier: j.identifier,
    rows: j.rows,
    snapshotId: j.snapshot_id,
    location: j.location,
    sizeBytes: j.size_bytes,
  };
}
