// lib/ml/runner/python/materialize.test.ts
//
// Unit tests for ensureSnapshotReady. Each path injects fake reload /
// mint / fetch / sleep so the tests run sub-second and stay isolated
// from real DB / Storage / network.

import { describe, expect, it, vi } from 'vitest';
import type { DatasetSnapshot } from '@/lib/ml/types';
import {
  RunnerSseError,
  SnapshotFailedError,
  SnapshotPollTimeoutError,
} from './errors';
import { ensureSnapshotReady, type EnsureSnapshotReadyOptions } from './materialize';
import type {
  MaterializeProgressEvent,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

function makeSnapshot(overrides: Partial<DatasetSnapshot> = {}): DatasetSnapshot {
  return {
    id: 'snap-1',
    workspaceId: 'ws-1',
    datasetId: 'ds-1',
    version: 1,
    rowCount: 100,
    schemaHash: 'h',
    columns: [
      { name: 'age', type: 'INTEGER' },
      { name: 'label', type: 'integer', nullable: false },
    ],
    storageUri: null,
    storageFormat: 'parquet',
    status: 'pending',
    error: null,
    materializedAt: null,
    partitionCount: 1,
    ...overrides,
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

function defaultMintMock() {
  return vi.fn(async (_input: { workspaceId: string; datasetId: string; version: number }) => ({
    signedUrl: 'https://upload.example/x?token=abc',
    objectPath: 'ws-1/ds-1/v1/data.parquet',
    publicUrl: 'https://public.example/ws-1/ds-1/v1/data.parquet',
  }));
}

function baseOpts(overrides: Partial<EnsureSnapshotReadyOptions> = {}): EnsureSnapshotReadyOptions {
  return {
    runnerUrl: 'http://runner.local',
    token: 'tok',
    runId: 'run-1',
    sleepImpl: async () => {
      // Avoid real wall-clock waits in tests.
    },
    ...overrides,
  };
}


// ──────────────────────────────────────────────────────────────────
// status='ready' — short-circuit
// ──────────────────────────────────────────────────────────────────

describe('ensureSnapshotReady — ready', () => {
  it('returns the snapshot as-is and does not call any IO', async () => {
    const mint = defaultMintMock();
    const reload = vi.fn(async () => null);
    const fetchImpl = fakeFetch(async () => {
      throw new Error('fetch should not be called for ready snapshot');
    });

    const ready = makeSnapshot({ status: 'ready', storageUri: 'https://x' });
    const result = await ensureSnapshotReady(
      ready,
      baseOpts({ mintUploadUrl: mint, reloadSnapshot: reload, fetchImpl }),
    );

    expect(result).toBe(ready);
    expect(mint).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});


// ──────────────────────────────────────────────────────────────────
// status='failed' — immediate raise
// ──────────────────────────────────────────────────────────────────

describe('ensureSnapshotReady — failed', () => {
  it('throws SnapshotFailedError with the stored error message', async () => {
    const failed = makeSnapshot({ status: 'failed', error: 'PG_CURSOR_FAILED: …' });

    await expect(
      ensureSnapshotReady(failed, baseOpts()),
    ).rejects.toMatchObject({
      name: 'SnapshotFailedError',
      snapshotId: 'snap-1',
      remoteMessage: 'PG_CURSOR_FAILED: …',
    });
  });

  it('uses a fallback message when snapshot.error is null', async () => {
    const failed = makeSnapshot({ status: 'failed', error: null });
    await expect(ensureSnapshotReady(failed, baseOpts()))
      .rejects.toThrow(/no error message/);
  });
});


// ──────────────────────────────────────────────────────────────────
// status='pending' — POST /materialize
// ──────────────────────────────────────────────────────────────────

describe('ensureSnapshotReady — pending', () => {
  it('mints upload URL, posts /materialize, reloads → returns ready snapshot', async () => {
    const mint = defaultMintMock();
    let postedUrl = '';
    let postedBody: any = null;

    const fetchImpl = fakeFetch(async (input, init) => {
      postedUrl = typeof input === 'string' ? input : input.toString();
      postedBody = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      return new Response(
        streamFrom(
          'event: progress\ndata: {"phase":"claim"}\n\n',
          'event: progress\ndata: {"phase":"upload","bytes_uploaded":100,"bytes_total":100}\n\n',
          'event: done\ndata: {"snapshot_id":"snap-1","row_count":100,"size_bytes":1024,"sha256":"abc","storage_uri":"https://x","partition_count":1,"duration_ms":5000}\n\n',
        ),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    });

    const ready = makeSnapshot({
      status: 'ready',
      storageUri: 'https://public.example/ws-1/ds-1/v1/data.parquet',
    });
    const reload = vi.fn(async () => ready);

    const progress: MaterializeProgressEvent[] = [];
    const result = await ensureSnapshotReady(
      makeSnapshot({ status: 'pending' }),
      baseOpts({
        mintUploadUrl: mint,
        reloadSnapshot: reload,
        fetchImpl,
        onProgress: async (e) => {
          progress.push(e);
        },
      }),
    );

    expect(result).toBe(ready);
    expect(mint).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledWith('snap-1');
    expect(postedUrl).toBe('http://runner.local/materialize');
    expect(postedBody).toMatchObject({
      run_id: 'run-1',
      snapshot_id: 'snap-1',
      workspace_id: 'ws-1',
      dataset_id: 'ds-1',
      version: 1,
      expected_row_count: 100,
      upload: {
        signed_url: 'https://upload.example/x?token=abc',
        object_path: 'ws-1/ds-1/v1/data.parquet',
        public_url: 'https://public.example/ws-1/ds-1/v1/data.parquet',
      },
    });
    // Column types are normalized to the wire enum.
    expect(postedBody.columns).toEqual([
      { name: 'age', type: 'integer', nullable: true },
      { name: 'label', type: 'integer', nullable: false },
    ]);
    expect(progress.map((p) => p.phase)).toEqual(['claim', 'upload']);
  });

  it('handles trailing slash in runnerUrl', async () => {
    let postedUrl = '';
    const fetchImpl = fakeFetch(async (input) => {
      postedUrl = typeof input === 'string' ? input : input.toString();
      return new Response(
        streamFrom('event: done\ndata: {"snapshot_id":"snap-1","row_count":0,"size_bytes":1,"sha256":"a","storage_uri":"x","partition_count":1,"duration_ms":1}\n\n'),
        { status: 200 },
      );
    });

    await ensureSnapshotReady(
      makeSnapshot({ status: 'pending' }),
      baseOpts({
        runnerUrl: 'http://runner.local/',
        mintUploadUrl: defaultMintMock(),
        reloadSnapshot: async () => makeSnapshot({ status: 'ready' }),
        fetchImpl,
      }),
    );

    expect(postedUrl).toBe('http://runner.local/materialize');
  });

  it('throws RunnerSseError when the stream emits an error event', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom(
          'event: progress\ndata: {"phase":"claim"}\n\n',
          'event: error\ndata: {"code":"PG_CURSOR_FAILED","message":"connection lost"}\n\n',
        ),
        { status: 200 },
      ),
    );

    const reload = vi.fn();
    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'pending' }),
        baseOpts({
          mintUploadUrl: defaultMintMock(),
          reloadSnapshot: reload,
          fetchImpl,
        }),
      ),
    ).rejects.toMatchObject({
      name: 'RunnerSseError',
      code: 'PG_CURSOR_FAILED',
      remoteMessage: 'connection lost',
    });
    expect(reload).not.toHaveBeenCalled();
  });

  it('throws when the stream ends without done or error', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom('event: progress\ndata: {"phase":"claim"}\n\n'),
        { status: 200 },
      ),
    );

    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'pending' }),
        baseOpts({
          mintUploadUrl: defaultMintMock(),
          reloadSnapshot: async () => makeSnapshot({ status: 'ready' }),
          fetchImpl,
        }),
      ),
    ).rejects.toMatchObject({
      name: 'RunnerSseError',
      code: 'STREAM_ENDED_WITHOUT_TERMINAL',
    });
  });

  it('throws SnapshotFailedError if reload returns failed status post-done', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom('event: done\ndata: {"snapshot_id":"snap-1","row_count":0,"size_bytes":1,"sha256":"a","storage_uri":"x","partition_count":1,"duration_ms":1}\n\n'),
        { status: 200 },
      ),
    );

    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'pending' }),
        baseOpts({
          mintUploadUrl: defaultMintMock(),
          reloadSnapshot: async () => makeSnapshot({ status: 'failed', error: 'race-condition' }),
          fetchImpl,
        }),
      ),
    ).rejects.toMatchObject({
      name: 'SnapshotFailedError',
      remoteMessage: 'race-condition',
    });
  });

  it('throws SnapshotFailedError if the snapshot row vanishes after done', async () => {
    const fetchImpl = fakeFetch(async () =>
      new Response(
        streamFrom('event: done\ndata: {"snapshot_id":"snap-1","row_count":0,"size_bytes":1,"sha256":"a","storage_uri":"x","partition_count":1,"duration_ms":1}\n\n'),
        { status: 200 },
      ),
    );

    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'pending' }),
        baseOpts({
          mintUploadUrl: defaultMintMock(),
          reloadSnapshot: async () => null,
          fetchImpl,
        }),
      ),
    ).rejects.toBeInstanceOf(SnapshotFailedError);
  });
});


// ──────────────────────────────────────────────────────────────────
// status='materializing' — poll
// ──────────────────────────────────────────────────────────────────

describe('ensureSnapshotReady — materializing', () => {
  it('polls until the snapshot becomes ready', async () => {
    let calls = 0;
    const reload = vi.fn(async () => {
      calls += 1;
      if (calls < 3) return makeSnapshot({ status: 'materializing' });
      return makeSnapshot({ status: 'ready', storageUri: 'https://x' });
    });
    const sleep = vi.fn(async () => {});

    const result = await ensureSnapshotReady(
      makeSnapshot({ status: 'materializing' }),
      baseOpts({
        reloadSnapshot: reload,
        sleepImpl: sleep,
        pollIntervalMs: 10,
      }),
    );

    expect(result.status).toBe('ready');
    expect(reload).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2); // sleep between polls 1→2 and 2→3
  });

  it('throws SnapshotFailedError if peer worker marks it failed', async () => {
    const reload = vi.fn(async () =>
      makeSnapshot({ status: 'failed', error: 'peer-died' }),
    );

    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'materializing' }),
        baseOpts({ reloadSnapshot: reload, sleepImpl: async () => {} }),
      ),
    ).rejects.toMatchObject({
      name: 'SnapshotFailedError',
      remoteMessage: 'peer-died',
    });
  });

  it('throws SnapshotPollTimeoutError after pollTimeoutMs', async () => {
    let elapsed = 0;
    const reload = vi.fn(async () => makeSnapshot({ status: 'materializing' }));
    const sleep = vi.fn(async (ms: number) => {
      elapsed += ms;
    });

    // Stub Date.now so the timeout check trips deterministically.
    const realDateNow = Date.now;
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      const v = now;
      now += 50; // each call advances 50ms
      return v;
    });

    try {
      await expect(
        ensureSnapshotReady(
          makeSnapshot({ status: 'materializing' }),
          baseOpts({
            reloadSnapshot: reload,
            sleepImpl: sleep,
            pollIntervalMs: 10,
            pollTimeoutMs: 100,
          }),
        ),
      ).rejects.toBeInstanceOf(SnapshotPollTimeoutError);
    } finally {
      Date.now = realDateNow;
    }
    void elapsed;
  });

  it('respects abort signal mid-poll', async () => {
    const ctrl = new AbortController();
    const reload = vi.fn(async () => {
      // Abort after the first reload but before the next.
      ctrl.abort();
      return makeSnapshot({ status: 'materializing' });
    });

    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'materializing' }),
        baseOpts({
          reloadSnapshot: reload,
          sleepImpl: async () => {},
          signal: ctrl.signal,
          pollIntervalMs: 1,
        }),
      ),
    ).rejects.toBeInstanceOf(SnapshotPollTimeoutError);
  });

  it('throws SnapshotFailedError when the snapshot row vanishes', async () => {
    const reload = vi.fn(async () => null);

    await expect(
      ensureSnapshotReady(
        makeSnapshot({ status: 'materializing' }),
        baseOpts({ reloadSnapshot: reload, sleepImpl: async () => {} }),
      ),
    ).rejects.toMatchObject({
      name: 'SnapshotFailedError',
      remoteMessage: expect.stringContaining('vanished'),
    });
  });
});
