// lib/ml/runner/python/materialize.ts
//
// `ensureSnapshotReady` — make sure a dataset snapshot is materialized
// before the /train endpoint reads it. Four paths based on
// `snapshot.status`:
//
//   ready          → return immediately (reuse, no Python call).
//   failed         → throw SnapshotFailedError (peer worker already failed).
//   pending        → mint signed upload URL, POST /materialize, consume
//                    SSE, reload snapshot from DB, return.
//   materializing  → another worker is doing the work; poll the DB row
//                    with backoff until it flips to ready / failed,
//                    or give up after pollTimeoutMs.
//
// All four paths converge on returning a `DatasetSnapshot` whose
// `status === 'ready'` (or throwing). The PythonRunner (PR4.4.4)
// composes this with trainViaPython to drive the full /train pipeline.

import supabaseAdmin from '@/lib/db/client';
import type { DatasetColumn, DatasetSnapshot } from '@/lib/ml/types';
import {
  ML_BUCKETS,
  signedUploadUrl,
  snapshotSingleFilePath,
} from '@/lib/ml/storage';
import { normalizeColumnType } from './column-types';
import {
  RunnerSseError,
  SnapshotFailedError,
  SnapshotPollTimeoutError,
} from './errors';
import { postAndStreamSse, type SseEvent } from './sse-client';
import type {
  MaterializeColumn,
  MaterializeDoneEvent,
  MaterializeErrorEvent,
  MaterializeProgressEvent,
  MaterializeRequest,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Defaults
// ──────────────────────────────────────────────────────────────────

const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_POLL_TIMEOUT_MS = 30 * 60 * 1000; // 30 min — same envelope as /materialize
const SNAPSHOT_RELOAD_COLUMNS = `
  id, workspace_id, dataset_id, version, row_count, schema_hash, columns,
  storage_uri, storage_format, status, error, materialized_at, partition_count
`;


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface MintedUploadTarget {
  signedUrl: string;
  objectPath: string;
  publicUrl: string;
}

export interface EnsureSnapshotReadyOptions {
  /** Base URL of the Python ml-runner, e.g. http://localhost:8000 */
  runnerUrl: string;
  /** Bearer token for the runner */
  token: string;
  /** Caller-supplied for traceability; runner uses snapshot_id for idempotency */
  runId: string;
  /** Aborts both the /materialize stream and any DB polling */
  signal?: AbortSignal;
  /** Forwarded each time /materialize emits a progress event */
  onProgress?: (event: MaterializeProgressEvent) => void | Promise<void>;

  // Test injection points + tunables
  fetchImpl?: typeof fetch;
  reloadSnapshot?: (id: string) => Promise<DatasetSnapshot | null>;
  mintUploadUrl?: (input: {
    workspaceId: string;
    datasetId: string;
    version: number;
  }) => Promise<MintedUploadTarget>;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  /** Sleep helper, replaced in tests so polling waits don't add seconds. */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}


export async function ensureSnapshotReady(
  snapshot: DatasetSnapshot,
  opts: EnsureSnapshotReadyOptions,
): Promise<DatasetSnapshot> {
  switch (snapshot.status) {
    case 'ready':
      return snapshot;
    case 'failed':
      throw new SnapshotFailedError(
        snapshot.id,
        snapshot.error ?? 'snapshot is in failed state with no error message',
      );
    case 'materializing':
      return waitForReady(snapshot, opts);
    case 'pending':
      return triggerAndWait(snapshot, opts);
  }
}


// ──────────────────────────────────────────────────────────────────
// pending → POST /materialize
// ──────────────────────────────────────────────────────────────────


async function triggerAndWait(
  snapshot: DatasetSnapshot,
  opts: EnsureSnapshotReadyOptions,
): Promise<DatasetSnapshot> {
  const mint = opts.mintUploadUrl ?? defaultMintUploadUrl;
  const reload = opts.reloadSnapshot ?? defaultReloadSnapshot;

  const target = await mint({
    workspaceId: snapshot.workspaceId,
    datasetId: snapshot.datasetId,
    version: snapshot.version,
  });

  const body: MaterializeRequest = {
    run_id: opts.runId,
    snapshot_id: snapshot.id,
    workspace_id: snapshot.workspaceId,
    dataset_id: snapshot.datasetId,
    version: snapshot.version,
    expected_row_count: snapshot.rowCount,
    columns: toMaterializeColumns(snapshot.columns),
    upload: {
      signed_url: target.signedUrl,
      object_path: target.objectPath,
      public_url: target.publicUrl,
    },
  };

  let sawDone = false;
  for await (const evt of postAndStreamSse<
    MaterializeProgressEvent | MaterializeDoneEvent | MaterializeErrorEvent
  >(`${trimTrailingSlash(opts.runnerUrl)}/materialize`, body, {
    token: opts.token,
    signal: opts.signal,
    fetchImpl: opts.fetchImpl,
  })) {
    await handleMaterializeEvent(evt, opts.onProgress, () => {
      sawDone = true;
    });
  }

  if (!sawDone) {
    // Stream ended without `done` and without `error` — treat as terminal
    // for the caller. The snapshot row may still flip later, but we won't
    // wait any longer than the stream's own timeout already did.
    throw new RunnerSseError(
      'STREAM_ENDED_WITHOUT_TERMINAL',
      'materialize stream closed without done or error event',
    );
  }

  const reloaded = await reload(snapshot.id);
  if (!reloaded) {
    throw new SnapshotFailedError(
      snapshot.id,
      'snapshot vanished from DB after materialize done event',
    );
  }
  if (reloaded.status === 'ready') return reloaded;
  if (reloaded.status === 'failed') {
    throw new SnapshotFailedError(
      snapshot.id,
      reloaded.error ?? 'marked failed after materialize done event',
    );
  }
  // 'pending' or 'materializing' after a done event indicates a race with
  // an out-of-order DB write. Surface it loud rather than retry blindly.
  throw new SnapshotFailedError(
    snapshot.id,
    `snapshot in unexpected status '${reloaded.status}' after done event`,
  );
}


async function handleMaterializeEvent(
  evt: SseEvent<
    MaterializeProgressEvent | MaterializeDoneEvent | MaterializeErrorEvent
  >,
  onProgress: EnsureSnapshotReadyOptions['onProgress'],
  markDone: () => void,
): Promise<void> {
  if (evt.event === 'progress') {
    if (onProgress) {
      await onProgress(evt.data as MaterializeProgressEvent);
    }
    return;
  }
  if (evt.event === 'done') {
    markDone();
    return;
  }
  if (evt.event === 'error') {
    const data = evt.data as MaterializeErrorEvent;
    throw new RunnerSseError(data.code ?? 'UNKNOWN', data.message ?? '');
  }
  // Unknown event names are ignored — we tolerate Python adding new
  // event kinds without breaking older bridges.
}


// ──────────────────────────────────────────────────────────────────
// materializing → poll the DB row
// ──────────────────────────────────────────────────────────────────


async function waitForReady(
  snapshot: DatasetSnapshot,
  opts: EnsureSnapshotReadyOptions,
): Promise<DatasetSnapshot> {
  const reload = opts.reloadSnapshot ?? defaultReloadSnapshot;
  const sleep = opts.sleepImpl ?? defaultSleep;
  const interval = opts.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const budget = opts.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const startedAt = Date.now();

  while (true) {
    if (opts.signal?.aborted) {
      // Match the SSE client's behavior: abort signals raise typed errors.
      throw new SnapshotPollTimeoutError(snapshot.id, Date.now() - startedAt);
    }
    const elapsed = Date.now() - startedAt;
    if (elapsed >= budget) {
      throw new SnapshotPollTimeoutError(snapshot.id, elapsed);
    }

    const reloaded = await reload(snapshot.id);
    if (!reloaded) {
      throw new SnapshotFailedError(
        snapshot.id,
        'snapshot row vanished while waiting for ready',
      );
    }
    if (reloaded.status === 'ready') return reloaded;
    if (reloaded.status === 'failed') {
      throw new SnapshotFailedError(
        snapshot.id,
        reloaded.error ?? 'marked failed while waiting',
      );
    }
    // Still pending or materializing. Sleep then retry.
    await sleep(interval, opts.signal);
  }
}


// ──────────────────────────────────────────────────────────────────
// Defaults — production wiring
// ──────────────────────────────────────────────────────────────────


async function defaultReloadSnapshot(id: string): Promise<DatasetSnapshot | null> {
  const { data, error } = await supabaseAdmin
    .from('ml_dataset_snapshots')
    .select(SNAPSHOT_RELOAD_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`snapshot reload failed: ${error.message}`);
  if (!data) return null;
  return rowToSnapshot(data);
}


async function defaultMintUploadUrl(input: {
  workspaceId: string;
  datasetId: string;
  version: number;
}): Promise<MintedUploadTarget> {
  const objectPath = snapshotSingleFilePath(
    input.workspaceId,
    input.datasetId,
    input.version,
  );
  const upload = await signedUploadUrl(ML_BUCKETS.SNAPSHOTS, objectPath);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL not set — cannot derive public_url');
  }
  return {
    signedUrl: upload.signedUrl,
    objectPath,
    publicUrl: `${supabaseUrl}/storage/v1/object/${ML_BUCKETS.SNAPSHOTS}/${objectPath}`,
  };
}


function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function toMaterializeColumns(columns: DatasetColumn[]): MaterializeColumn[] {
  return columns.map((c) => ({
    name: c.name,
    type: normalizeColumnType(c.type),
    nullable: c.nullable ?? true,
  }));
}


function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}


function rowToSnapshot(row: any): DatasetSnapshot {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    datasetId: row.dataset_id,
    version: row.version,
    rowCount: row.row_count ?? 0,
    schemaHash: row.schema_hash,
    columns: row.columns,
    storageUri: row.storage_uri,
    storageFormat: row.storage_format,
    status: row.status,
    error: row.error,
    materializedAt: row.materialized_at,
    partitionCount: row.partition_count ?? 1,
  };
}
