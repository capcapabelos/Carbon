// lib/ml/runner/python/predict.test.ts
//
// Unit tests for predictViaPython. Uses vi.fn fetch fakes — no real
// runner involved. Covers:
//   - Happy path per task family (verifies body shape, headers, URL)
//   - Default vs injected mintModelDownloadUrl
//   - 4xx with structured `{code,message}` → RunnerPredictError
//   - 4xx/5xx with non-JSON body → RunnerHttpError
//   - Caller AbortSignal → RunnerAbortError
//   - timeoutMs elapsed → RunnerTimeoutError
//   - Network failure → RunnerStreamError
//   - Invalid JSON success body → RunnerStreamError

import { describe, expect, it, vi } from 'vitest';
import {
  RunnerAbortError,
  RunnerHttpError,
  RunnerPredictError,
  RunnerStreamError,
  RunnerTimeoutError,
} from './errors';
import {
  predictViaAlias,
  predictViaAliasWithFallback,
  predictViaPython,
  type PredictViaAliasInput,
  type PredictViaPythonInput,
  type PredictViaPythonOptions,
} from './predict';
import type {
  PredictResponseAnomaly,
  PredictResponseClassification,
  PredictResponseClustering,
  PredictResponseRegression,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain' },
  });
}

function baseInput(over: Partial<PredictViaPythonInput> = {}): PredictViaPythonInput {
  return {
    workspaceId: 'ws-1',
    modelId: 'm-1',
    version: 1,
    algorithm: 'xgboost_classifier',
    task: 'binary_classification',
    artifactHash: 'sha-1',
    signatureInputs: [
      { name: 'f0', type: 'number' },
      { name: 'f1', type: 'number' },
    ],
    instances: [{ f0: 0.1, f1: 0.2 }],
    ...over,
  };
}

function baseOpts(
  over: Partial<PredictViaPythonOptions> = {},
): PredictViaPythonOptions {
  return {
    runnerUrl: 'http://runner.local',
    token: 'tok',
    mintModelDownloadUrl: vi.fn(async () => 'https://signed.example/model.joblib?t=abc'),
    ...over,
  };
}


// ──────────────────────────────────────────────────────────────────
// predictViaAlias — egress context (mode A′)
// ──────────────────────────────────────────────────────────────────


describe('predictViaAlias — egress context', () => {
  const okBody = {
    task: 'custom',
    n_instances: 1,
    model: { id: 'm-1', version: 1, sha256: '', size_bytes: 0 },
    cache: { hit: true },
    predictions: [0.9],
  };

  it('passes egress_context/sig/deadline through to /predict/alias', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, okBody));
    await predictViaAlias(
      {
        workspaceId: 'ws-1',
        modelName: 'churn',
        alias: 'production',
        instances: [{ x: 1 }],
        egressContext: { workspaceId: 'ws-1', versionId: 'v1' },
        egressSig: 'sig-abc',
        egressDeadlineUnixMs: 1_717_000_000_000,
      },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('http://runner.local/predict/alias');
    const body = JSON.parse(call[1].body as string);
    expect(body).toMatchObject({
      workspace_id: 'ws-1',
      model_name: 'churn',
      alias: 'production',
      egress_context: { workspaceId: 'ws-1', versionId: 'v1' },
      egress_sig: 'sig-abc',
      egress_deadline_unix_ms: 1_717_000_000_000,
    });
  });

  it('omits egress fields when no context is provided', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, okBody));
    await predictViaAlias(
      { workspaceId: 'ws-1', modelName: 'churn', alias: 'production', instances: [{ x: 1 }] },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(call[1].body as string);
    expect(body).not.toHaveProperty('egress_context');
    expect(body).not.toHaveProperty('egress_sig');
  });
});


// ──────────────────────────────────────────────────────────────────
// Happy paths per task family
// ──────────────────────────────────────────────────────────────────


describe('predictViaPython — happy paths', () => {
  it('binary classification: posts the wire body and returns the JSON response', async () => {
    const okBody: PredictResponseClassification = {
      task: 'binary_classification',
      n_instances: 1,
      model: { id: 'm-1', version: 1, sha256: 'sha-1', size_bytes: 1234 },
      cache: { hit: false },
      predictions: [1],
      probabilities: [[0.2, 0.8]],
      classes: [0, 1],
    };
    const fetchImpl = vi.fn(async () => jsonResponse(200, okBody));

    const result = await predictViaPython(
      baseInput(),
      baseOpts({ fetchImpl }),
    );

    expect(result).toEqual(okBody);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const [url, init] = call;
    expect(url).toBe('http://runner.local/predict');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');

    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      workspace_id: 'ws-1',
      model_id: 'm-1',
      version: 1,
      algorithm: 'xgboost_classifier',
      task: 'binary_classification',
      expected_sha256: 'sha-1',
      model_download_url: 'https://signed.example/model.joblib?t=abc',
      signature_inputs: [
        { name: 'f0', type: 'number' },
        { name: 'f1', type: 'number' },
      ],
      instances: [{ f0: 0.1, f1: 0.2 }],
    });
  });

  it('regression: sets task=regression and returns the regression payload', async () => {
    const okBody: PredictResponseRegression = {
      task: 'regression',
      n_instances: 2,
      model: { id: 'm-1', version: 1, sha256: 'sha', size_bytes: 1 },
      cache: { hit: false },
      predictions: [1.5, 2.5],
    };
    const fetchImpl = vi.fn(async () => jsonResponse(200, okBody));

    const result = await predictViaPython(
      baseInput({ algorithm: 'xgboost_regressor', task: 'regression' }),
      baseOpts({ fetchImpl }),
    );
    expect(result.task).toBe('regression');
    expect((result as PredictResponseRegression).predictions).toEqual([1.5, 2.5]);
  });

  it('clustering: returns clusters[]', async () => {
    const okBody: PredictResponseClustering = {
      task: 'clustering',
      n_instances: 3,
      model: { id: 'm-1', version: 1, sha256: 'sha', size_bytes: 1 },
      cache: { hit: true },
      clusters: [0, 1, 0],
    };
    const fetchImpl = vi.fn(async () => jsonResponse(200, okBody));

    const result = await predictViaPython(
      baseInput({ algorithm: 'kmeans', task: 'clustering' }),
      baseOpts({ fetchImpl }),
    );
    expect((result as PredictResponseClustering).clusters).toEqual([0, 1, 0]);
    expect(result.cache.hit).toBe(true);
  });

  it('anomaly_detection: returns anomaly_scores + is_anomaly', async () => {
    const okBody: PredictResponseAnomaly = {
      task: 'anomaly_detection',
      n_instances: 2,
      model: { id: 'm-1', version: 1, sha256: 'sha', size_bytes: 1 },
      cache: { hit: false },
      anomaly_scores: [0.1, 0.9],
      is_anomaly: [false, true],
    };
    const fetchImpl = vi.fn(async () => jsonResponse(200, okBody));

    const result = await predictViaPython(
      baseInput({ algorithm: 'isolation_forest', task: 'anomaly_detection' }),
      baseOpts({ fetchImpl }),
    );
    const anomaly = result as PredictResponseAnomaly;
    expect(anomaly.anomaly_scores).toEqual([0.1, 0.9]);
    expect(anomaly.is_anomaly).toEqual([false, true]);
  });

  it('null-coerces missing artifactHash to expected_sha256=null', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {
      task: 'regression', n_instances: 0,
      model: { id: 'm', version: 1, sha256: 's', size_bytes: 0 },
      cache: { hit: false }, predictions: [],
    }));

    await predictViaPython(
      baseInput({ artifactHash: undefined }),
      baseOpts({ fetchImpl }),
    );
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(call[1].body as string);
    expect(body.expected_sha256).toBeNull();
  });

  it('trims a trailing slash from runnerUrl', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {
      task: 'regression', n_instances: 0,
      model: { id: 'm', version: 1, sha256: 's', size_bytes: 0 },
      cache: { hit: false }, predictions: [],
    }));

    await predictViaPython(
      baseInput(),
      baseOpts({ fetchImpl, runnerUrl: 'http://runner.local/' }),
    );
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('http://runner.local/predict');
  });
});


// ──────────────────────────────────────────────────────────────────
// Mint URL injection
// ──────────────────────────────────────────────────────────────────


describe('predictViaPython — model download URL minting', () => {
  it('passes (workspaceId, modelId, version) to mintModelDownloadUrl', async () => {
    const mint = vi.fn(async () => 'https://signed/x');
    const fetchImpl = vi.fn(async () => jsonResponse(200, {
      task: 'regression', n_instances: 0,
      model: { id: 'm', version: 7, sha256: 's', size_bytes: 0 },
      cache: { hit: false }, predictions: [],
    }));

    await predictViaPython(
      baseInput({ version: 7 }),
      baseOpts({ mintModelDownloadUrl: mint, fetchImpl }),
    );

    expect(mint).toHaveBeenCalledWith({
      workspaceId: 'ws-1',
      modelId: 'm-1',
      version: 7,
    });
  });

  it('mint throwing surfaces directly (caller decides retry)', async () => {
    const mint = vi.fn(async () => {
      throw new Error('storage 503');
    });
    const fetchImpl = vi.fn();

    await expect(
      predictViaPython(baseInput(), baseOpts({ mintModelDownloadUrl: mint, fetchImpl })),
    ).rejects.toThrowError(/storage 503/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});


// ──────────────────────────────────────────────────────────────────
// Error mapping
// ──────────────────────────────────────────────────────────────────


describe('predictViaPython — error mapping', () => {
  it('structured 400 body → RunnerPredictError carrying code + status', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(400, {
      code: 'INSTANCES_INVALID',
      message: 'instances are missing required columns: ["f3"]',
    }));

    let captured: unknown;
    try {
      await predictViaPython(baseInput(), baseOpts({ fetchImpl }));
    } catch (err) {
      captured = err;
    }
    expect(captured).toBeInstanceOf(RunnerPredictError);
    const err = captured as RunnerPredictError;
    expect(err.status).toBe(400);
    expect(err.code).toBe('INSTANCES_INVALID');
    expect(err.remoteMessage).toContain('f3');
  });

  it('structured 502 body → RunnerPredictError MODEL_DOWNLOAD_FAILED', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(502, {
      code: 'MODEL_DOWNLOAD_FAILED',
      message: 'storage 401',
    }));

    await expect(
      predictViaPython(baseInput(), baseOpts({ fetchImpl })),
    ).rejects.toMatchObject({
      status: 502,
      code: 'MODEL_DOWNLOAD_FAILED',
    });
  });

  it('non-JSON 500 → RunnerHttpError with body preview', async () => {
    const fetchImpl = vi.fn(async () => textResponse(500, 'Internal Server Error'));

    let captured: unknown;
    try {
      await predictViaPython(baseInput(), baseOpts({ fetchImpl }));
    } catch (err) {
      captured = err;
    }
    expect(captured).toBeInstanceOf(RunnerHttpError);
    const err = captured as RunnerHttpError;
    expect(err.status).toBe(500);
    expect(err.bodyPreview).toContain('Internal Server Error');
  });

  it('JSON without code/message keys falls through to RunnerHttpError', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(503, { something: 'else' }));

    await expect(
      predictViaPython(baseInput(), baseOpts({ fetchImpl })),
    ).rejects.toBeInstanceOf(RunnerHttpError);
  });

  it('invalid JSON in a 2xx response → RunnerStreamError', async () => {
    const fetchImpl = vi.fn(async () => textResponse(200, 'not-json{'));

    await expect(
      predictViaPython(baseInput(), baseOpts({ fetchImpl })),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });

  it('fetch network throw → RunnerStreamError', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });

    await expect(
      predictViaPython(baseInput(), baseOpts({ fetchImpl })),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });
});


// ──────────────────────────────────────────────────────────────────
// Abort + timeout
// ──────────────────────────────────────────────────────────────────


describe('predictViaPython — abort + timeout', () => {
  it('caller AbortSignal → RunnerAbortError', async () => {
    const controller = new AbortController();

    const fetchImpl: typeof fetch = vi.fn(async (_url, init) => {
      // Honor the signal — abort while pending
      return new Promise<Response>((_resolve, reject) => {
        const sig = (init as RequestInit | undefined)?.signal as AbortSignal | undefined;
        sig?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    const promise = predictViaPython(
      baseInput(),
      baseOpts({ fetchImpl, signal: controller.signal, timeoutMs: 60_000 }),
    );
    // Trigger the abort after a tick.
    queueMicrotask(() => controller.abort());

    await expect(promise).rejects.toBeInstanceOf(RunnerAbortError);
  });

// ──────────────────────────────────────────────────────────────────
// M4.2 — Dual-read fallback
// ──────────────────────────────────────────────────────────────────


describe('predictViaAliasWithFallback — dual-read', () => {
  const aliasInput: PredictViaAliasInput = {
    workspaceId: 'ws-1',
    modelName: 'churn',
    alias: 'production',
    instances: [{ age: 30 }],
    validate: 'soft',
  };

  const legacyInput: PredictViaPythonInput = {
    workspaceId: 'ws-1',
    modelId: 'm-1',
    version: 3,
    algorithm: 'xgboost_classifier',
    task: 'binary_classification',
    signatureInputs: [{ name: 'age', type: 'integer' }],
    instances: [{ age: 30 }],
  };

  const okAliasResponse: PredictResponseClassification = {
    task: 'binary_classification',
    n_instances: 1,
    model: { id: 'm-1', version: 3, sha256: 's', size_bytes: 100 },
    cache: { hit: true },
    predictions: [1],
    probabilities: [[0.1, 0.9]],
    classes: [0, 1],
  };

  const okLegacyResponse: PredictResponseClassification = {
    task: 'binary_classification',
    n_instances: 1,
    model: { id: 'm-1', version: 3, sha256: 's', size_bytes: 100 },
    cache: { hit: false },
    predictions: [1],
    probabilities: [[0.1, 0.9]],
    classes: [0, 1],
  };

  it('happy path: alias resolves → resolvedBy="alias" (no fallback)', async () => {
    // predictViaAlias succeeds → predictViaPython never called
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify(okAliasResponse), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const mint = vi.fn();

    const result = await predictViaAliasWithFallback(
      { alias: aliasInput, legacy: legacyInput },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl, mintModelDownloadUrl: mint },
    );

    expect(result.resolvedBy).toBe('alias');
    expect(result.response).toEqual(okAliasResponse);
    // Only one call to /predict/alias, not two
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = (fetchImpl.mock.calls[0] as unknown as [string, ...unknown[]])[0];
    expect(url).toContain('/predict/alias');
    // Legacy mint function should NOT be called
    expect(mint).not.toHaveBeenCalled();
  });

  it('alias returns ALIAS_NOT_FOUND + legacy provided → fallback, resolvedBy="legacy"', async () => {
    // First call: alias fails with 404 ALIAS_NOT_FOUND
    // Second call: legacy /predict succeeds
    const fetchImpl = vi.fn()
      .mockImplementationOnce(async () =>
        new Response(JSON.stringify({ code: 'ALIAS_NOT_FOUND', message: 'not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockImplementationOnce(async () =>
        new Response(JSON.stringify(okLegacyResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    const mint = vi.fn(async () => 'https://signed.example/model.joblib?t=abc');

    const result = await predictViaAliasWithFallback(
      { alias: aliasInput, legacy: legacyInput },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl, mintModelDownloadUrl: mint },
    );

    expect(result.resolvedBy).toBe('legacy');
    expect(result.response).toEqual(okLegacyResponse);
    // Two calls: alias path then legacy
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // Legacy mint function WAS called
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it('alias returns ALIAS_NOT_FOUND but no legacy input → error propagates', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ code: 'ALIAS_NOT_FOUND', message: 'not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      predictViaAliasWithFallback(
        { alias: aliasInput },  // ← no .legacy
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerPredictError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('alias returns non-ALIAS_NOT_FOUND error (e.g. 503) → error propagates, no fallback', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Alias resolver not configured',
      }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      predictViaAliasWithFallback(
        { alias: aliasInput, legacy: legacyInput },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

    // Only one call attempted — no fallback
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('alias fails with network error (e.g. ECONNREFUSED) → RunnerStreamError, no fallback', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });

    await expect(
      predictViaAliasWithFallback(
        { alias: aliasInput, legacy: legacyInput },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerStreamError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});


// ──────────────────────────────────────────────────────────────────
// Abort + timeout
// ──────────────────────────────────────────────────────────────────


  it('timeoutMs elapsed → RunnerTimeoutError', async () => {
    const fetchImpl: typeof fetch = vi.fn(async (_url, init) => {
      return new Promise<Response>((_resolve, reject) => {
        const sig = (init as RequestInit | undefined)?.signal as AbortSignal | undefined;
        sig?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });

    let captured: unknown;
    try {
      await predictViaPython(
        baseInput(),
        baseOpts({ fetchImpl, timeoutMs: 10 }),
      );
    } catch (err) {
      captured = err;
    }
    expect(captured).toBeInstanceOf(RunnerTimeoutError);
    expect((captured as RunnerTimeoutError).timeoutMs).toBe(10);
  });
});
