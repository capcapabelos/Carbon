// lib/ml/runner/python/train-v2.ts
//
// `trainViaPythonV2` — drives the Python /train/v2 endpoint end-to-end.
//
// Sibling of `trainViaPython` (v1) but speaks the Node Trainer
// contract:
//   1. Mint signed download URL for the snapshot Parquet.
//   2. Mint 4-6 signed upload URLs (model + metrics + leaderboard +
//      feature_importance, plus shap/predictions when applicable).
//   3. Assemble the wire-shape `TrainRequestV2` payload.
//   4. POST + consume SSE; forward progress; collect `done`.
//
// The function returns the raw `TrainV2DoneEvent`. PythonRunnerV2
// (next file) translates it to the engine-agnostic `RunnerOutput`.

import type {
  TrainRequestV2,
  TrainV2Config,
  TrainV2DoneEvent,
  TrainV2ErrorEvent,
  TrainV2ProgressEvent,
} from '@/lib/ml/contracts/train-v2';
import {
  ML_BUCKETS,
  artifactPath,
  signedDownloadUrl,
  signedUploadUrl,
  snapshotSingleFilePath,
} from '@/lib/ml/storage';
import type { DatasetSnapshot } from '@/lib/ml/types';

import { RunnerSseError } from './errors';
import { postAndStreamSse, type SseEvent } from './sse-client';

// ─────────────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────────────

const SNAPSHOT_DOWNLOAD_TTL_SECONDS = 30 * 60; // 30 min — large Parquet

const ARTIFACT_FILENAMES = {
  model:              'model.bin',
  metrics:            'metrics.json',
  leaderboard:        'leaderboard.json',
  feature_importance: 'feature_importance.json',
  shap:               'shap.json',
  predictions:        'predictions.json',
} as const;

// ─────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────

// TrainV2Config is the wizard-facing config subset (no run_id,
// workspace_id, dataset, or artifact_uploads). See its definition in
// lib/ml/contracts/train-v2.ts.
export type { TrainV2Config };

export interface TrainViaPythonV2Input {
  runId: string;
  /** Must be `status='ready'` (caller's responsibility — usually ensureSnapshotReady). */
  snapshot: DatasetSnapshot;
  /** Subset of the wizard payload, minus identity + dataset + uploads. */
  config: TrainV2Config;
}

export interface TrainViaPythonV2Options {
  /** Base URL of the Python ml-runner. */
  runnerUrl: string;
  /** Bearer token. */
  token: string;
  /** Aborts the SSE stream. */
  signal?: AbortSignal;
  /** Forwarded each time /train/v2 emits a progress event. */
  onProgress?: (event: TrainV2ProgressEvent) => void | Promise<void>;

  // Test injection points
  fetchImpl?: typeof fetch;
  mintSnapshotDownloadUrl?: (snapshot: DatasetSnapshot) => Promise<string>;
  mintArtifactUploads?: (input: {
    workspaceId: string;
    runId: string;
    needShap: boolean;
    needPredictions: boolean;
  }) => Promise<ArtifactUploadsWire>;
}

/** Wire shape of `artifact_uploads` — mirror of Pydantic ArtifactUploadsV2. */
export interface ArtifactUploadsWire {
  model: ArtifactTargetWire;
  metrics: ArtifactTargetWire;
  leaderboard: ArtifactTargetWire;
  feature_importance: ArtifactTargetWire;
  shap: ArtifactTargetWire | null;
  predictions: ArtifactTargetWire | null;
}

export interface ArtifactTargetWire {
  signed_url: string;
  object_path: string;
  public_url: string;
}

/**
 * Drive the Python /train/v2 pipeline. Returns the terminal `done` event.
 *
 * Throws:
 *   - RunnerHttpError    on non-2xx from /train/v2
 *   - RunnerSseError     on a remote `error` SSE event, or stream ending
 *                        without `done`/`error`
 *   - RunnerStreamError  on connection failure mid-stream
 *   - RunnerAbortError   if the caller aborts
 */
export async function trainViaPythonV2(
  input: TrainViaPythonV2Input,
  opts: TrainViaPythonV2Options,
): Promise<TrainV2DoneEvent> {
  const mintDownload = opts.mintSnapshotDownloadUrl ?? defaultMintSnapshotDownloadUrl;
  const mintUploads = opts.mintArtifactUploads ?? defaultMintArtifactUploads;

  const needShap = wantsShap(input.config);
  // predictions are always optional; we mint a target so the trainer
  // can opt-in without a second roundtrip.
  const needPredictions = true;

  const [snapshotDownloadUrl, artifactUploads] = await Promise.all([
    mintDownload(input.snapshot),
    mintUploads({
      workspaceId: input.snapshot.workspaceId,
      runId: input.runId,
      needShap,
      needPredictions,
    }),
  ]);

  const body: TrainRequestV2 = buildTrainRequestV2({
    runId: input.runId,
    snapshot: input.snapshot,
    snapshotDownloadUrl,
    config: input.config,
    artifactUploads,
  });

  let doneEvent: TrainV2DoneEvent | null = null;

  for await (const evt of postAndStreamSse<
    TrainV2ProgressEvent | TrainV2DoneEvent | TrainV2ErrorEvent
  >(`${trimTrailingSlash(opts.runnerUrl)}/train/v2`, body, {
    token: opts.token,
    signal: opts.signal,
    fetchImpl: opts.fetchImpl,
  })) {
    await handleEvent(evt, opts.onProgress, (done) => {
      doneEvent = done;
    });
  }

  if (doneEvent === null) {
    throw new RunnerSseError(
      'STREAM_ENDED_WITHOUT_TERMINAL',
      'train/v2 stream closed without done or error event',
    );
  }
  return doneEvent;
}

// ─────────────────────────────────────────────────────────────────────
// SSE event dispatch
// ─────────────────────────────────────────────────────────────────────

async function handleEvent(
  evt: SseEvent<TrainV2ProgressEvent | TrainV2DoneEvent | TrainV2ErrorEvent>,
  onProgress: TrainViaPythonV2Options['onProgress'],
  markDone: (done: TrainV2DoneEvent) => void,
): Promise<void> {
  if (evt.event === 'progress') {
    if (onProgress) await onProgress(evt.data as TrainV2ProgressEvent);
    return;
  }
  if (evt.event === 'done') {
    markDone(evt.data as TrainV2DoneEvent);
    return;
  }
  if (evt.event === 'error') {
    const data = evt.data as TrainV2ErrorEvent;
    throw new RunnerSseError(data.code ?? 'UNKNOWN', data.message ?? '');
  }
  // Unknown event names tolerated for forward compatibility.
}

// ─────────────────────────────────────────────────────────────────────
// Wire-payload assembly
// ─────────────────────────────────────────────────────────────────────

interface BuildTrainRequestV2Input {
  runId: string;
  snapshot: DatasetSnapshot;
  snapshotDownloadUrl: string;
  config: TrainV2Config;
  artifactUploads: ArtifactUploadsWire;
}

function buildTrainRequestV2(input: BuildTrainRequestV2Input): TrainRequestV2 {
  const { config, snapshot, artifactUploads } = input;

  return {
    config_version: 2,
    run_id: input.runId,
    workspace_id: snapshot.workspaceId,
    purpose: config.purpose,
    dataset: {
      dataset_id: snapshot.datasetId,
      snapshot_id: snapshot.id,
      download_url: input.snapshotDownloadUrl,
      schema: snapshot.columns.map((c) => ({
        name: c.name,
        type: c.type,
        nullable: c.nullable ?? true,
      })),
    },
    forecast_column_mapping: config.forecastColumnMapping ?? null,
    tabular_column_mapping: config.tabularColumnMapping ?? null,
    forecast_training_config: config.forecastTrainingConfig ?? null,
    regression_training_config: config.regressionTrainingConfig ?? null,
    classification_training_config: config.classificationTrainingConfig ?? null,
    resource_config: config.resourceConfig,
    artifact_uploads: artifactUploads,
  };
}

function wantsShap(config: TrainV2Config): boolean {
  if (config.purpose === 'regression') {
    return config.regressionTrainingConfig?.shap_explanations ?? false;
  }
  if (config.purpose === 'classification') {
    return config.classificationTrainingConfig?.shap_explanations ?? false;
  }
  return false; // forecast purpose doesn't surface SHAP in the wizard
}

// ─────────────────────────────────────────────────────────────────────
// Default mints — production wiring
// ─────────────────────────────────────────────────────────────────────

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
  needShap: boolean;
  needPredictions: boolean;
}): Promise<ArtifactUploadsWire> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error(
      '[trainViaPythonV2] NEXT_PUBLIC_SUPABASE_URL not set — cannot derive public_url',
    );
  }

  const mint = async (filename: string): Promise<ArtifactTargetWire> => {
    const objectPath = artifactPath(input.workspaceId, input.runId, filename);
    const upload = await signedUploadUrl(ML_BUCKETS.ARTIFACTS, objectPath);
    return {
      signed_url: upload.signedUrl,
      object_path: objectPath,
      public_url: `${supabaseUrl}/storage/v1/object/${ML_BUCKETS.ARTIFACTS}/${objectPath}`,
    };
  };

  const [model, metrics, leaderboard, feature_importance] = await Promise.all([
    mint(ARTIFACT_FILENAMES.model),
    mint(ARTIFACT_FILENAMES.metrics),
    mint(ARTIFACT_FILENAMES.leaderboard),
    mint(ARTIFACT_FILENAMES.feature_importance),
  ]);

  const [shap, predictions] = await Promise.all([
    input.needShap ? mint(ARTIFACT_FILENAMES.shap) : Promise.resolve(null),
    input.needPredictions ? mint(ARTIFACT_FILENAMES.predictions) : Promise.resolve(null),
  ]);

  return { model, metrics, leaderboard, feature_importance, shap, predictions };
}

function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
