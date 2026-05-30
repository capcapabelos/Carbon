// Characterization of performGuardedEgress — the behavior extracted from
// proxyExternal. Locks the six outcomes, the exact breaker accounting
// (5xx→failure, 401/403→none, other-4xx→success, timeout/network/drift→
// failure, url-unsafe/circuit-open→no record), recordBreaker gating, and
// circuit-key separation.

import { describe, it, expect, vi } from 'vitest';
import { performGuardedEgress, type GuardedEgressArgs } from './egress-core';
import { CircuitBreaker } from './external-circuit-breaker';
import { UnsafeExternalUrlError } from './external-url-guard';
import type { ModelSignatureField } from './types';

function fakeResponse(status: number, body: unknown, opts: { nonJson?: boolean } = {}) {
  return {
    status,
    json: async () => {
      if (opts.nonJson) throw new Error('not json');
      return body;
    },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as unknown as Response;
}

function baseArgs(over: Partial<GuardedEgressArgs> = {}): GuardedEgressArgs {
  return {
    workspaceId: 'ws1',
    modelId: 'm1',
    alias: 'production',
    method: 'POST',
    url: 'https://api.example.com/score',
    headers: { 'Content-Type': 'application/json' },
    body: { instances: [{ x: 1 }] },
    timeoutMs: 30_000,
    signatureOutputs: [],
    recordBreaker: true,
    ...over,
  };
}

const okUrl = async () => {};

describe('performGuardedEgress — outcomes', () => {
  it('success (2xx, no signature) → upstream/success + breaker recordSuccess', async () => {
    const breaker = new CircuitBreaker();
    const spy = vi.spyOn(breaker, 'recordSuccess');
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(200, { predictions: [0.9] }),
    });
    expect(r).toMatchObject({ kind: 'upstream', upstreamStatus: 200, breakerAction: 'success' });
    expect(spy).toHaveBeenCalledOnce();
  });

  it('5xx → upstream/failure + breaker recordFailure', async () => {
    const breaker = new CircuitBreaker();
    const fail = vi.spyOn(breaker, 'recordFailure');
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(503, { err: 'down' }),
    });
    expect(r).toMatchObject({ kind: 'upstream', upstreamStatus: 503, breakerAction: 'failure' });
    expect(fail).toHaveBeenCalledOnce();
  });

  it('401 → upstream/none (no breaker mutation)', async () => {
    const breaker = new CircuitBreaker();
    const s = vi.spyOn(breaker, 'recordSuccess');
    const f = vi.spyOn(breaker, 'recordFailure');
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(401, { err: 'unauthorized' }),
    });
    expect(r).toMatchObject({ kind: 'upstream', upstreamStatus: 401, breakerAction: 'none' });
    expect(s).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it('400 (other 4xx) → upstream/success', async () => {
    const breaker = new CircuitBreaker();
    const s = vi.spyOn(breaker, 'recordSuccess');
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(400, { err: 'bad input' }),
    });
    expect(r).toMatchObject({ kind: 'upstream', upstreamStatus: 400, breakerAction: 'success' });
    expect(s).toHaveBeenCalledOnce();
  });

  it('non-JSON upstream is captured as text', async () => {
    const r = await performGuardedEgress(baseArgs(), {
      breaker: new CircuitBreaker(),
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(200, 'plain text', { nonJson: true }),
    });
    expect(r).toMatchObject({ kind: 'upstream', upstreamStatus: 200, upstreamText: 'plain text' });
  });

  it('timeout (AbortError) → guard_reject EXTERNAL_TIMEOUT/504 + recordFailure', async () => {
    const breaker = new CircuitBreaker();
    const fail = vi.spyOn(breaker, 'recordFailure');
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      },
    });
    expect(r).toMatchObject({ kind: 'guard_reject', code: 'EXTERNAL_TIMEOUT', httpStatus: 504, breakerAction: 'failure' });
    expect(fail).toHaveBeenCalledOnce();
  });

  it('network error → guard_reject EXTERNAL_NETWORK_ERROR/502 + recordFailure', async () => {
    const breaker = new CircuitBreaker();
    const fail = vi.spyOn(breaker, 'recordFailure');
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    expect(r).toMatchObject({ kind: 'guard_reject', code: 'EXTERNAL_NETWORK_ERROR', httpStatus: 502, breakerAction: 'failure' });
    expect(fail).toHaveBeenCalledOnce();
  });

  it('url-unsafe → guard_reject EXTERNAL_URL_UNSAFE/502 + NO breaker mutation', async () => {
    const breaker = new CircuitBreaker();
    const s = vi.spyOn(breaker, 'recordSuccess');
    const f = vi.spyOn(breaker, 'recordFailure');
    const fetchImpl = vi.fn();
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: async () => {
        throw new UnsafeExternalUrlError('PRIVATE_IP', 'resolves to a private IP');
      },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r).toMatchObject({ kind: 'guard_reject', code: 'EXTERNAL_URL_UNSAFE', reason: 'PRIVATE_IP', httpStatus: 502, breakerAction: 'none' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(s).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it('schema drift (2xx, outputs declared) → schema_drift/failure + recordFailure', async () => {
    const breaker = new CircuitBreaker();
    const fail = vi.spyOn(breaker, 'recordFailure');
    const outputs: ModelSignatureField[] = [{ name: 'score', type: 'double' }];
    const r = await performGuardedEgress(baseArgs({ signatureOutputs: outputs }), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(200, { wrong: 'shape' }),
    });
    expect(r.kind).toBe('schema_drift');
    expect(fail).toHaveBeenCalledOnce();
  });

  it('circuit open → circuit_open with retryAfterSec, no fetch', async () => {
    let t = 1_000_000;
    const breaker = new CircuitBreaker({ failureThreshold: 1, openDurationMs: 30_000 }, () => t);
    breaker.recordFailure('ws1:m1:production'); // trips open at t
    const fetchImpl = vi.fn();
    const r = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(r).toMatchObject({ kind: 'circuit_open', retryAfterSec: 30 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('performGuardedEgress — recordBreaker gating + key separation', () => {
  it('recordBreaker:false GATES but does not record (no mutation on 5xx)', async () => {
    const breaker = new CircuitBreaker();
    const fail = vi.spyOn(breaker, 'recordFailure');
    const r = await performGuardedEgress(baseArgs({ recordBreaker: false }), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(500, { err: 'x' }),
    });
    expect(r).toMatchObject({ kind: 'upstream', breakerAction: 'failure' });
    expect(fail).not.toHaveBeenCalled();
  });

  it("circuitKeySuffix ':exec' isolates the executable circuit from the declarative one", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1, openDurationMs: 30_000 });
    // Trip the ':exec' circuit by recording a 5xx failure under the suffix.
    await performGuardedEgress(baseArgs({ circuitKeySuffix: ':exec' }), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(500, {}),
    });
    // exec circuit now open; declarative (no suffix) must still be allowed.
    const decl = await performGuardedEgress(baseArgs(), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(200, {}),
    });
    expect(decl.kind).toBe('upstream');
    // and the exec circuit is indeed open now:
    const exec = await performGuardedEgress(baseArgs({ circuitKeySuffix: ':exec' }), {
      breaker,
      validateUrl: okUrl,
      fetchImpl: async () => fakeResponse(200, {}),
    });
    expect(exec.kind).toBe('circuit_open');
  });
});
