// lib/ml/runner/python/train.test.ts
//
// Unit tests for trainViaPython. We inject mintSnapshotDownloadUrl,
// mintArtifactUploads, and fetchImpl so the tests run sub-second
// without touching Supabase or the network.

import { describe, expect, it, vi } from 'vitest';
import type { DatasetSnapshot, TrainingRunConfig } from '@/lib/ml/types';
import { RunnerSseError, TrainConfigInvalidError } from './errors';
import { trainViaPython, type TrainViaPythonOptions } from './train';
import type {
  TrainArtifactUploads,
  TrainProgressEvent,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function snapshot(): DatasetSnapshot {
  return {
    id: 'snap-1',
    workspaceId: 'ws-1',
    datasetId: 'ds-1',
    version: 1,
    rowCount: 1000,
    schemaHash: 'h',
    columns: [
      { name: 'age', type: 'integer' },
      { name: 'country', type: 'string' },
      { name: 'label', type: 'integer' },
    ],
    storageUri: 'https://x',
    storageFormat: 'parquet',
    status: 'ready',
    error: null,
    materializedAt: '2026-01-01',
    partitionCount: 1,
  };
}

function uploads(): TrainArtifactUploads {
  const t = (n: string) => ({
    signed_url: `https://up.example/${n}?token=t`,
    object_path: `ws-1/run-1/${n}`,
    public_url: `https://pub.example/ws-1/run-1/${n}`,
  });
  return {
    model: t('model.joblib'),
    metrics: t('metrics.json'),
    feature_importance: t('importance.json'),
  };
}

function defaultConfig(): TrainingRunConfig {
  return {
    algorithm: 'xgboost_classifier',
    ml_task: 'classification',
    target_column: 'label',
  };
}

function streamFrom(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

function fakeFetch(impl: (input: RequestInfo, init?: RequestInit) => Promise<Response>) {
  return impl as unknown as typeof fetch;
}

function baseOpts(overrides: Partial<TrainViaPythonOptions> = {}): TrainViaPythonOptions {
  return {
    runnerUrl: 'http://runner.local',
    token: 'tok',
    mintSnapshotDownloadUrl: async () => 'https://download.example/snap?token=d',
    mintArtifactUploads: async () => uploads(),
    ...overrides,
  };
}

const DONE_EVENT = {
  run_id: 'run-1',
  model_uri: 'https://pub.example/ws-1/run-1/model.joblib',
  metrics_uri: 'https://pub.example/ws-1/run-1/metrics.json',
  feature_importance_uri: 'https://pub.example/ws-1/run-1/importance.json',
  metrics: { 'val.accuracy': 0.91, 'test.accuracy': 0.88 },
  best_params: null,
  n_train: 600,
  n_val: 200,
  n_test: 200,
  n_features: 2,
  duration_ms: 12345,
};


// ──────────────────────────────────────────────────────────────────
// Happy path
// ──────────────────────────────────────────────────────────────────

describe('trainViaPython — happy path', () => {
  it('mints URLs, posts /train, forwards progress, returns done', async () => {
    let postedUrl = '';
    let postedBody: any = null;

    const fetchImpl = fakeFetch(async (input, init) => {
      postedUrl = typeof input === 'string' ? input : input.toString();
      postedBody = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      return new Response(
        streamFrom(
          'event: progress\ndata: {"phase":"claim"}\n\n',
          'event: progress\ndata: {"phase":"fit"}\n\n',
          `event: done\ndata: ${JSON.stringify(DONE_EVENT)}\n\n`,
        ),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    });

    const progress: TrainProgressEvent[] = [];
    const mintDownload = vi.fn(async () => 'https://download.example/x');
    const mintUploads = vi.fn(async () => uploads());

    const done = await trainViaPython(
      { runId: 'run-1', snapshot: snapshot(), config: defaultConfig() },
      baseOpts({
        fetchImpl,
        mintSnapshotDownloadUrl: mintDownload,
        mintArtifactUploads: mintUploads,
        onProgress: async (e) => {
          progress.push(e);
        },
      }),
    );

    expect(done).toEqual(DONE_EVENT);
    expect(postedUrl).toBe('http://runner.local/train');
    expect(postedBody).toMatchObject({
      run_id: 'run-1',
      snapshot_id: 'snap-1',
      workspace_id: 'ws-1',
      dataset_id: 'ds-1',
      algorithm: 'xgboost_classifier',
      target: { column: 'label', task: 'binary_classification' },
      snapshot_download_url: 'https://download.example/x',
    });
    expect(postedBody.feature_columns.map((c: any) => c.name)).toEqual(['age', 'country']);
    expect(postedBody.artifact_uploads).toEqual(uploads());
    expect(progress.map((p) => p.phase)).toEqual(['claim', 'fit']);
    expect(mintDownload).toHaveBeenCalledOnce();
    expect(mintUploads).toHaveBeenCalledWith({ workspaceId: 'ws-1', runId: 'run-1' });
  });

  it('handles trailing slash in runnerUrl', async () => {
    let postedUrl = '';
    const fetchImpl = fakeFetch(async (input) => {
      postedUrl = typeof input === 'string' ? input : input.toString();
      return new Response(
        streamFrom(`event: done\ndata: ${JSON.stringify(DONE_EVENT)}\n\n`),
        { status: 200 },
      );
    });

    await trainViaPython(
      { runId: 'run-1', snapshot: snapshot(), config: defaultConfig() },
      baseOpts({ runnerUrl: 'http://runner.local/', fetchImpl }),
    );
    expect(postedUrl).toBe('http://runner.local/train');
  });

  it('forwards hpo block when provided', async () => {
    let postedBody: any = null;
    const fetchImpl = fakeFetch(async (_input, init) => {
      postedBody = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      return new Response(
        streamFrom(`event: done\ndata: ${JSON.stringify(DONE_EVENT)}\n\n`),
        { status: 200 },
      );
    });

    const config = {
      ...defaultConfig(),
      hpo: { enabled: true, n_trials: 25 },
    };

    await trainViaPython(
      { runId: 'run-1', snapshot: snapshot(), config },
      baseOpts({ fetchImpl }),
    );
    expect(postedBody.hpo).toEqual({ enabled: true, n_trials: 25 });
  });
});


// ──────────────────────────────────────────────────────────────────
// Adapter / config validation
// ──────────────────────────────────────────────────────────────────

describe('trainViaPython — config validation (no IO yet)', () => {
  it('throws TrainConfigInvalidError before any fetch is issued', async () => {
    const fetchSpy = vi.fn(async () => {
      throw new Error('fetch should not be called');
    });
    const fetchImpl = fakeFetch(fetchSpy);

    await expect(
      trainViaPython(
        {
          runId: 'run-1',
          snapshot: snapshot(),
          config: { ...defaultConfig(), algorithm: 'random_forest' },
        },
        baseOpts({ fetchImpl }),
      ),
    ).rejects.toBeInstanceOf(TrainConfigInvalidError);

    // Mints may have run (they're parallel with adapter validation and
    // idempotent), but no fetch should have been issued.
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});


// ──────────────────────────────────────────────────────────────────
// SSE error / stream-end paths
// ──────────────────────────────────────────────────────────────────

describe('trainViaPython — error paths', () => {
  it('throws RunnerSseError on remote error event', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom(
          'event: progress\ndata: {"phase":"claim"}\n\n',
          'event: error\ndata: {"code":"FIT_FAILED","message":"xgb crashed"}\n\n',
        ),
        { status: 200 },
      ),
    );

    await expect(
      trainViaPython(
        { runId: 'run-1', snapshot: snapshot(), config: defaultConfig() },
        baseOpts({ fetchImpl }),
      ),
    ).rejects.toMatchObject({
      name: 'RunnerSseError',
      code: 'FIT_FAILED',
      remoteMessage: 'xgb crashed',
    });
  });

  it('throws when stream ends without done or error', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom('event: progress\ndata: {"phase":"claim"}\n\n'),
        { status: 200 },
      ),
    );

    await expect(
      trainViaPython(
        { runId: 'run-1', snapshot: snapshot(), config: defaultConfig() },
        baseOpts({ fetchImpl }),
      ),
    ).rejects.toMatchObject({
      name: 'RunnerSseError',
      code: 'STREAM_ENDED_WITHOUT_TERMINAL',
    });
  });

  it('throws RunnerHttpError on 503 from runner', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response('postgres unavailable', { status: 503 }),
    );

    await expect(
      trainViaPython(
        { runId: 'run-1', snapshot: snapshot(), config: defaultConfig() },
        baseOpts({ fetchImpl }),
      ),
    ).rejects.toMatchObject({
      name: 'RunnerHttpError',
      status: 503,
    });
  });

  it('returns the last done event if multiple are emitted', async () => {
    // Defensive: HTTP-2 reorderings can theoretically cause a duplicated
    // terminal. The Python service emits one but we tolerate at the
    // adapter level by keeping the latest.
    const second = { ...DONE_EVENT, duration_ms: 99999 };
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom(
          `event: done\ndata: ${JSON.stringify(DONE_EVENT)}\n\n`,
          `event: done\ndata: ${JSON.stringify(second)}\n\n`,
        ),
        { status: 200 },
      ),
    );

    const done = await trainViaPython(
      { runId: 'run-1', snapshot: snapshot(), config: defaultConfig() },
      baseOpts({ fetchImpl }),
    );
    expect(done.duration_ms).toBe(99999);
  });
});
