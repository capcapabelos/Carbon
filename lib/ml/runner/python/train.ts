// lib/ml/runner/python/train.ts
//
// `trainViaPython` — drives the Python /train endpoint end-to-end:
//   1. Mint signed download URL for the snapshot Parquet.
//   2. Mint 3 signed upload URLs (model.joblib + metrics.json + importance.json).
//   3. Build the wire-shape `TrainRequest` via the adapter (validates config).
//   4. POST + consume SSE; forward progress to the caller; collect `done`.
//
// The function returns the raw Python `TrainDoneEvent`. Higher-level
// translation to `RunnerOutput` lives in PythonRunner (PR4.4.4) so each
// layer maps to its own contract.

import {
  ML_BUCKETS,
  artifactPath,
  signedDownloadUrl,
  signedUploadUrl,
  snapshotSingleFilePath,
} from '@/lib/ml/storage';
import type { DatasetSnapshot, TrainingRunConfig } from '@/lib/ml/types';
import { RunnerSseError } from './errors';
import { postAndStreamSse, type SseEvent } from './sse-client';
import { buildTrainRequest } from './train-adapter';
import type {
  TrainArtifactKind,
  TrainArtifactTarget,
  TrainArtifactUploads,
  TrainDoneEvent,
  TrainErrorEvent,
  TrainProgressEvent,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Config
// ──────────────────────────────────────────────────────────────────


const ARTIFACT_FILENAMES: Record<TrainArtifactKind, string> = {
  model: 'model.joblib',
  metrics: 'metrics.json',
  feature_importance: 'feature_importance.json',
};

const SNAPSHOT_DOWNLOAD_TTL_SECONDS = 30 * 60; // 30 min — large parquet may take time


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface TrainViaPythonInput {
  runId: string;
  /** Must be `status='ready'` (caller's responsibility — usually ensureSnapshotReady). */
  snapshot: DatasetSnapshot;
  config: TrainingRunConfig;
}


export interface TrainViaPythonOptions {
  /** Base URL of the Python ml-runner. */
  runnerUrl: string;
  /** Bearer token. */
  token: string;
  /** Aborts the SSE stream. */
  signal?: AbortSignal;
  /** Forwarded each time /train emits a progress event. */
  onProgress?: (event: TrainProgressEvent) => void | Promise<void>;

  // Test injection points
  fetchImpl?: typeof fetch;
  mintSnapshotDownloadUrl?: (snapshot: DatasetSnapshot) => Promise<string>;
  mintArtifactUploads?: (input: {
    workspaceId: string;
    runId: string;
  }) => Promise<TrainArtifactUploads>;
}


/**
 * Drive the Python /train pipeline. Returns the terminal `done` event.
 *
 * Throws:
 *   - TrainConfigInvalidError  if the adapter rejects the config (no IO yet)
 *   - RunnerHttpError          on non-2xx from /train
 *   - RunnerSseError           on a remote `error` SSE event, or a stream
 *                              that ended without `done`/`error`
 *   - RunnerStreamError        on connection failure mid-stream
 *   - RunnerAbortError         if the caller aborts
 */
export async function trainViaPython(
  input: TrainViaPythonInput,
  opts: TrainViaPythonOptions,
): Promise<TrainDoneEvent> {
  const mintDownload = opts.mintSnapshotDownloadUrl ?? defaultMintSnapshotDownloadUrl;
  const mintUploads = opts.mintArtifactUploads ?? defaultMintArtifactUploads;

  const [snapshotDownloadUrl, artifactUploads] = await Promise.all([
    mintDownload(input.snapshot),
    mintUploads({ workspaceId: input.snapshot.workspaceId, runId: input.runId }),
  ]);

  const body = buildTrainRequest({
    runId: input.runId,
    snapshot: input.snapshot,
    config: input.config,
    snapshotDownloadUrl,
    artifactUploads,
  });

  let doneEvent: TrainDoneEvent | null = null;

  for await (const evt of postAndStreamSse<
    TrainProgressEvent | TrainDoneEvent | TrainErrorEvent
  >(`${trimTrailingSlash(opts.runnerUrl)}/train`, body, {
    token: opts.token,
    signal: opts.signal,
    fetchImpl: opts.fetchImpl,
  })) {
    doneEvent = await handleTrainEvent(evt, opts.onProgress, doneEvent);
  }

  if (!doneEvent) {
    throw new RunnerSseError(
      'STREAM_ENDED_WITHOUT_TERMINAL',
      'train stream closed without done or error event',
    );
  }
  return doneEvent;
}


// ──────────────────────────────────────────────────────────────────
// Internals — event handling
// ──────────────────────────────────────────────────────────────────


async function handleTrainEvent(
  evt: SseEvent<TrainProgressEvent | TrainDoneEvent | TrainErrorEvent>,
  onProgress: TrainViaPythonOptions['onProgress'],
  doneSoFar: TrainDoneEvent | null,
): Promise<TrainDoneEvent | null> {
  if (evt.event === 'progress') {
    if (onProgress) {
      await onProgress(evt.data as TrainProgressEvent);
    }
    return doneSoFar;
  }
  if (evt.event === 'done') {
    return evt.data as TrainDoneEvent;
  }
  if (evt.event === 'error') {
    const data = evt.data as TrainErrorEvent;
    throw new RunnerSseError(data.code ?? 'UNKNOWN', data.message ?? '');
  }
  // Unknown event names are tolerated.
  return doneSoFar;
}


// ──────────────────────────────────────────────────────────────────
// Defaults — production minting
// ──────────────────────────────────────────────────────────────────


async function defaultMintSnapshotDownloadUrl(
  snapshot: DatasetSnapshot,
): Promise<string> {
  const path = snapshotSingleFilePath(
    snapshot.workspaceId,
    snapshot.datasetId,
    snapshot.version,
  );
  return signedDownloadUrl(ML_BUCKETS.SNAPSHOTS, path, {
    ttlSeconds: SNAPSHOT_DOWNLOAD_TTL_SECONDS,
  });
}


async function defaultMintArtifactUploads(input: {
  workspaceId: string;
  runId: string;
}): Promise<TrainArtifactUploads> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL not set — cannot derive public_url');
  }

  const buildTarget = async (kind: TrainArtifactKind): Promise<TrainArtifactTarget> => {
    const objectPath = artifactPath(input.workspaceId, input.runId, ARTIFACT_FILENAMES[kind]);
    const upload = await signedUploadUrl(ML_BUCKETS.ARTIFACTS, objectPath);
    return {
      signed_url: upload.signedUrl,
      object_path: objectPath,
      public_url: `${supabaseUrl}/storage/v1/object/${ML_BUCKETS.ARTIFACTS}/${objectPath}`,
    };
  };

  const [model, metrics, feature_importance] = await Promise.all([
    buildTarget('model'),
    buildTarget('metrics'),
    buildTarget('feature_importance'),
  ]);

  return { model, metrics, feature_importance };
}


function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
