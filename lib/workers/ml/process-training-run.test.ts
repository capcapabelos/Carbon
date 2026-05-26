// lib/workers/ml/process-training-run.test.ts
//
// Unit tests for processTrainingRun. We inject every dependency so
// the tests run sub-second without Redis, BullMQ, Postgres, or any
// real Runner.

import { describe, expect, it, vi } from 'vitest';
import type {
  Runner,
  RunnerInput,
  RunnerOutput,
} from '@/lib/ml/runner';
import {
  processTrainingRun,
  type ProcessTrainingRunDeps,
  type RunRow,
  type SnapshotRow,
} from './process-training-run';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function runRow(overrides: Partial<RunRow> = {}): RunRow {
  return {
    id: 'run-1',
    workspace_id: 'ws-1',
    status: 'pending',
    config: {
      algorithm: 'xgboost_classifier',
      ml_task: 'classification',
      target_column: 'label',
    },
    dataset_snapshot_id: 'snap-1',
    purpose: null,
    config_version: 1,
    ...overrides,
  };
}


function snapshotRow(overrides: Partial<SnapshotRow> = {}): SnapshotRow {
  return {
    id: 'snap-1',
    workspace_id: 'ws-1',
    dataset_id: 'ds-1',
    version: 1,
    row_count: 1000,
    schema_hash: 'h',
    columns: [{ name: 'label', type: 'integer' }],
    storage_uri: null,
    storage_format: 'parquet',
    status: 'ready',
    ...overrides,
  };
}


function emptyRunnerOutput(): RunnerOutput {
  return { metrics: {}, artifacts: [] };
}


function fakeRunner(opts: {
  managesLifecycle?: boolean;
  result?: RunnerOutput;
  throwError?: unknown;
  onRun?: (input: RunnerInput) => void | Promise<void>;
}): Runner {
  return {
    name: opts.managesLifecycle ? 'python' : 'mock',
    managesLifecycle: opts.managesLifecycle,
    async run(input) {
      if (opts.onRun) await opts.onRun(input);
      if (opts.throwError) throw opts.throwError;
      return opts.result ?? emptyRunnerOutput();
    },
  };
}


function makeDeps(overrides: Partial<ProcessTrainingRunDeps> = {}): {
  deps: ProcessTrainingRunDeps;
  spies: Required<{
    [K in keyof Omit<ProcessTrainingRunDeps, 'now'>]: ReturnType<typeof vi.fn>;
  }>;
} {
  const fetchRun = vi.fn(async () => runRow());
  const fetchSnapshot = vi.fn(async () => snapshotRow());
  const claimRun = vi.fn(async () => true);
  const markSucceeded = vi.fn(async () => {});
  const markFailed = vi.fn(async () => {});
  const stubMaterializeForMock = vi.fn(async () => {});
  const logMetric = vi.fn(async () => {});
  const logArtifact = vi.fn(async () => {});
  const logEvent = vi.fn(async () => {});
  const getRunner = vi.fn((_v: number) => fakeRunner({ managesLifecycle: false }));

  const deps: ProcessTrainingRunDeps = {
    fetchRun,
    fetchSnapshot,
    claimRun,
    markSucceeded,
    markFailed,
    stubMaterializeForMock,
    logMetric,
    logArtifact,
    logEvent,
    getRunner,
    now: () => 1_000_000,
    ...overrides,
  };
  return {
    deps,
    spies: {
      fetchRun,
      fetchSnapshot,
      claimRun,
      markSucceeded,
      markFailed,
      stubMaterializeForMock,
      logMetric,
      logArtifact,
      logEvent,
      getRunner,
    },
  };
}


// ──────────────────────────────────────────────────────────────────
// Pre-flight
// ──────────────────────────────────────────────────────────────────


describe('processTrainingRun — pre-flight', () => {
  it('returns orphan when run row is missing', async () => {
    const { deps, spies } = makeDeps({
      fetchRun: vi.fn(async () => null),
    });

    const result = await processTrainingRun('run-x', deps);

    expect(result.status).toBe('orphan');
    expect(spies.claimRun).not.toHaveBeenCalled();
    expect(spies.markFailed).not.toHaveBeenCalled();
  });

  for (const status of ['succeeded', 'failed', 'cancelled'] as const) {
    it(`short-circuits when run is already ${status}`, async () => {
      const { deps, spies } = makeDeps({
        fetchRun: vi.fn(async () => runRow({ status })),
      });
      const result = await processTrainingRun('run-1', deps);
      expect(result.status).toBe(status);
      expect(spies.fetchSnapshot).not.toHaveBeenCalled();
    });
  }

  it('marks failed directly when snapshot row is missing (no claim)', async () => {
    const { deps, spies } = makeDeps({
      fetchSnapshot: vi.fn(async () => null),
    });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('failed');
    expect(spies.markFailed).toHaveBeenCalledWith(
      'run-1',
      0,
      'snapshot_not_found',
      'SNAPSHOT_MISSING',
    );
    expect(spies.claimRun).not.toHaveBeenCalled();
  });
});


// ──────────────────────────────────────────────────────────────────
// Mock-mode lifecycle (worker-managed)
// ──────────────────────────────────────────────────────────────────


describe('processTrainingRun — mock mode (worker manages lifecycle)', () => {
  it('stub-materializes a pending snapshot, claims, runs, marks succeeded', async () => {
    const sequence = [
      snapshotRow({ status: 'pending' }),
      snapshotRow({ status: 'ready', storage_uri: 'stub://x' }),
    ];
    const fetchSnapshot = vi.fn(async () => sequence.shift() ?? null);

    const runner = fakeRunner({
      managesLifecycle: false,
      result: { metrics: { accuracy: 0.8 }, artifacts: [] },
    });
    const { deps, spies } = makeDeps({
      fetchSnapshot,
      getRunner: () => runner,
    });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('succeeded');
    expect(spies.stubMaterializeForMock).toHaveBeenCalledWith('snap-1');
    expect(spies.claimRun).toHaveBeenCalledWith('run-1');
    expect(spies.markSucceeded).toHaveBeenCalledOnce();
    expect(spies.markFailed).not.toHaveBeenCalled();
  });

  it('returns skipped when claim fails (peer worker raced ahead)', async () => {
    const { deps, spies } = makeDeps({
      claimRun: vi.fn(async () => false),
    });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('skipped');
    expect(spies.markSucceeded).not.toHaveBeenCalled();
    expect(spies.markFailed).not.toHaveBeenCalled();
  });

  it('routes metric progress events to logMetric', async () => {
    const runner: Runner = {
      name: 'mock',
      managesLifecycle: false,
      async run(input) {
        await input.onProgress!({
          kind: 'metric',
          key: 'accuracy',
          value: 0.91,
          step: 1,
        });
        return emptyRunnerOutput();
      },
    };
    const { deps, spies } = makeDeps({ getRunner: () => runner });

    await processTrainingRun('run-1', deps);

    expect(spies.logMetric).toHaveBeenCalledWith('run-1', 'accuracy', 0.91, 1);
  });

  it('logs each artifact + the model artifact after a successful run', async () => {
    const runner = fakeRunner({
      managesLifecycle: false,
      result: {
        metrics: {},
        artifacts: [
          {
            name: 'training.log',
            uri: 'placeholder://x/log',
            artifactKind: 'log',
          },
        ],
        modelArtifact: {
          uri: 'placeholder://x/model.bin',
          hash: 'a'.repeat(64),
        },
      },
    });
    const { deps, spies } = makeDeps({ getRunner: () => runner });

    await processTrainingRun('run-1', deps);

    expect(spies.logArtifact).toHaveBeenCalledTimes(2);
    expect(spies.logArtifact).toHaveBeenCalledWith(
      'run-1',
      expect.objectContaining({ name: 'training.log' }),
    );
    expect(spies.logArtifact).toHaveBeenCalledWith(
      'run-1',
      // Phase 0 migration widened the enum; the worker now stamps
      // model artifacts with the 'model' kind directly.
      expect.objectContaining({ name: 'model', artifactKind: 'model' }),
    );
  });

  it('marks failed and does NOT log artifacts when runner throws', async () => {
    const runner = fakeRunner({
      managesLifecycle: false,
      throwError: new Error('xgb crashed'),
    });
    const { deps, spies } = makeDeps({ getRunner: () => runner });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('failed');
    expect(spies.markFailed).toHaveBeenCalledWith('run-1', 0, 'xgb crashed', undefined);
    expect(spies.logArtifact).not.toHaveBeenCalled();
    expect(spies.markSucceeded).not.toHaveBeenCalled();
  });
});


// ──────────────────────────────────────────────────────────────────
// Python mode (runner manages lifecycle)
// ──────────────────────────────────────────────────────────────────


describe('processTrainingRun — python mode (runner manages lifecycle)', () => {
  it('skips claim, stub-materialize, mark, log on the happy path', async () => {
    const runner = fakeRunner({
      managesLifecycle: true,
      result: { metrics: { 'val.f1': 0.85 }, artifacts: [] },
    });
    const { deps, spies } = makeDeps({ getRunner: () => runner });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('succeeded');
    expect(spies.claimRun).not.toHaveBeenCalled();
    expect(spies.stubMaterializeForMock).not.toHaveBeenCalled();
    expect(spies.markSucceeded).not.toHaveBeenCalled();
    expect(spies.logArtifact).not.toHaveBeenCalled();
    expect(spies.markFailed).not.toHaveBeenCalled();
  });

  it('passes the snapshot through unchanged even when pending', async () => {
    let sawSnapshotStatus: string | null = null;
    const runner: Runner = {
      name: 'python',
      managesLifecycle: true,
      async run(input) {
        sawSnapshotStatus = input.datasetSnapshot.status;
        return emptyRunnerOutput();
      },
    };
    const { deps, spies } = makeDeps({
      fetchSnapshot: vi.fn(async () => snapshotRow({ status: 'pending' })),
      getRunner: () => runner,
    });

    await processTrainingRun('run-1', deps);

    expect(sawSnapshotStatus).toBe('pending');
    expect(spies.stubMaterializeForMock).not.toHaveBeenCalled();
  });

  // Phase 7.3 — abort propagation. When the DELETE endpoint flips
  // ml_training_runs.status to 'cancelled' while the runner is mid
  // fit, processTrainingRun's cancel-poll loop must abort the
  // AbortController it passes via RunnerInput.signal. The signal
  // propagates through PythonRunnerV2 → SSE close → Python pipeline
  // task cancellation.
  it('aborts the runner signal when status flips to cancelled mid-run (python mode)', async () => {
    let capturedSignal: AbortSignal | undefined;
    let runnerResolve: (() => void) | undefined;

    const runner: Runner = {
      name: 'python',
      managesLifecycle: true,
      async run(input) {
        capturedSignal = input.signal;
        // Block until the test releases us, but also surface the
        // abort by rejecting if the signal fires (mirrors what
        // postAndStreamSse does in production).
        await new Promise<void>((resolve, reject) => {
          runnerResolve = resolve;
          input.signal?.addEventListener('abort', () => {
            reject(new Error('aborted'));
          }, { once: true });
        });
        return emptyRunnerOutput();
      },
    };

    // First fetchRun returns the original row; subsequent calls
    // (the cancel-poll loop) see 'cancelled'.
    let calls = 0;
    const fetchRun = vi.fn(async () => {
      calls += 1;
      return runRow({ status: calls === 1 ? 'pending' : 'cancelled' });
    });
    const { deps } = makeDeps({ fetchRun, getRunner: () => runner });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    const result = processTrainingRun('run-1', deps);

    // Let the runner start + register its signal listener.
    await Promise.resolve();
    await Promise.resolve();

    // Drive the 3s cancel-poll tick.
    await vi.advanceTimersByTimeAsync(3500);

    // The poll loop should have aborted the controller.
    expect(capturedSignal?.aborted).toBe(true);

    // Unblock the runner so the test resolves.
    runnerResolve?.();
    await result.catch(() => {/* expected — runner throws on abort */});

    vi.useRealTimers();
  });

  // The cancel-poll does NOT run in mock mode (managesLifecycle:false)
  // — only when the runner owns the lifecycle. Verifies we don't
  // create stray timers for legacy paths.
  it('does NOT start the cancel-poll in mock mode', async () => {
    let capturedSignal: AbortSignal | undefined;
    const runner: Runner = {
      name: 'mock',
      managesLifecycle: false,
      async run(input) {
        capturedSignal = input.signal;
        return emptyRunnerOutput();
      },
    };
    const fetchRun = vi.fn(async () => runRow());
    const { deps } = makeDeps({ fetchRun, getRunner: () => runner });

    await processTrainingRun('run-1', deps);

    // Signal still passed through (cheap, no harm) — but the poll
    // didn't fire any extra fetchRun calls.
    expect(capturedSignal).toBeDefined();
    expect(fetchRun).toHaveBeenCalledTimes(1); // initial fetch only
    expect(capturedSignal?.aborted).toBe(false);
  });

  it('does NOT call logMetric for metric progress events (python writes them)', async () => {
    const runner: Runner = {
      name: 'python',
      managesLifecycle: true,
      async run(input) {
        await input.onProgress!({
          kind: 'metric',
          key: 'val.accuracy',
          value: 0.91,
          step: 0,
        });
        return emptyRunnerOutput();
      },
    };
    const { deps, spies } = makeDeps({ getRunner: () => runner });

    await processTrainingRun('run-1', deps);

    expect(spies.logMetric).not.toHaveBeenCalled();
  });

  it('on runner failure: skips markFailed when row is already terminal (python wrote it)', async () => {
    const runner = fakeRunner({
      managesLifecycle: true,
      throwError: Object.assign(new Error('FIT_FAILED'), { code: 'FIT_FAILED' }),
    });
    // After the failure, the run row is observed as 'failed' (Python wrote it).
    const fetchRunSpy = vi
      .fn<() => Promise<RunRow | null>>()
      .mockResolvedValueOnce(runRow({ status: 'pending' }))
      .mockResolvedValueOnce(runRow({ status: 'failed' }));
    const { deps, spies } = makeDeps({
      getRunner: () => runner,
      fetchRun: fetchRunSpy,
    });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('failed');
    // Python wrote the failure → worker doesn't double-write.
    expect(spies.markFailed).not.toHaveBeenCalled();
    // Worker re-read the row to make that decision.
    expect(fetchRunSpy).toHaveBeenCalledTimes(2);
  });

  it('on runner failure pre-claim: writes fallback markFailed (network 503 / runner down)', async () => {
    const runner = fakeRunner({
      managesLifecycle: true,
      throwError: Object.assign(
        new Error('runner down'),
        { code: 'STREAM_FAILURE' },
      ),
    });
    // Row is still 'pending' because Python never received the request.
    const fetchRunSpy = vi
      .fn<() => Promise<RunRow | null>>()
      .mockResolvedValueOnce(runRow({ status: 'pending' }))
      .mockResolvedValueOnce(runRow({ status: 'pending' }));
    const { deps, spies } = makeDeps({
      getRunner: () => runner,
      fetchRun: fetchRunSpy,
    });

    const result = await processTrainingRun('run-1', deps);

    expect(result.status).toBe('failed');
    expect(spies.markFailed).toHaveBeenCalledWith(
      'run-1',
      0,
      'runner down',
      'STREAM_FAILURE',
    );
  });

  it('on runner failure with row in running: writes fallback markFailed (Python crashed mid-stream)', async () => {
    const runner = fakeRunner({
      managesLifecycle: true,
      throwError: new Error('connection lost'),
    });
    const fetchRunSpy = vi
      .fn<() => Promise<RunRow | null>>()
      .mockResolvedValueOnce(runRow({ status: 'pending' }))
      .mockResolvedValueOnce(runRow({ status: 'running' }));
    const { deps, spies } = makeDeps({
      getRunner: () => runner,
      fetchRun: fetchRunSpy,
    });

    await processTrainingRun('run-1', deps);

    expect(spies.markFailed).toHaveBeenCalledOnce();
  });
});
