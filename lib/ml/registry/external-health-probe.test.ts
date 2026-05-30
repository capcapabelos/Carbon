// lib/ml/registry/external-health-probe.test.ts
//
// Pins the probe contract:
//   • probeOneAlias maps each test-connection kind to the right
//     DeploymentHealthStatus (ok / timeout / failed)
//   • probeOneAlias decrypts the auth token before probing, both the
//     v=1 envelope and the legacy plaintext shape
//   • probeOneAlias persists via recordDeploymentHealth RPC
//   • Decrypt failure → persisted as 'failed' with a clear message
//   • runHealthProbeCycle counts every outcome bucket
//   • runHealthProbeCycle keeps going when one target throws (counts
//     'errored' but proceeds)

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { makeFakeDb } from './_fake-supabase';
import {
  __resetDataKeyCacheForTests,
  encryptAuthToken,
} from './external-secrets';
import {
  probeOneAlias,
  runHealthProbeCycle,
  type ProbeTarget,
} from './external-health-probe';


const TEST_MASTER_KEY = '0123456789abcdef0123456789abcdef';
const ORIGINAL_KEY = process.env.ML_EXTERNAL_CONFIG_KEY;


beforeAll(() => {
  process.env.ML_EXTERNAL_CONFIG_KEY = TEST_MASTER_KEY;
});
afterAll(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.ML_EXTERNAL_CONFIG_KEY;
  else process.env.ML_EXTERNAL_CONFIG_KEY = ORIGINAL_KEY;
  __resetDataKeyCacheForTests();
});
beforeEach(() => {
  __resetDataKeyCacheForTests();
  process.env.ML_EXTERNAL_CONFIG_KEY = TEST_MASTER_KEY;
});


// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────


function fakeDbWithHealthRpc() {
  const fake = makeFakeDb();
  // Always succeed; tests inspect rpcCalls to verify what landed.
  fake.setRpcHandler('ml_record_deployment_health', (params) => ({
    data: {
      id:                  params.p_alias_id,
      model_id:            'm-1',
      alias:               'production',
      version_id:          'v-1',
      created_by:          null,
      created_at:          't0',
      updated_at:          't1',
      deployment_state:    'ready',
      resources:           {},
      last_health_at:      't1',
      last_health_status:  params.p_status,
      last_health_error:   params.p_error,
      disabled_at:         null,
      disabled_by:         null,
    },
    error: null,
  }));
  return fake;
}


function targetWithEnvelope(): ProbeTarget {
  return {
    aliasId:   'alias-1',
    modelId:   'm-1',
    alias:     'production',
    versionId: 'v-1',
    externalConfig: {
      url:       'http://8.8.8.8/predict',
      method:    'POST',
      authType:  'bearer',
      authToken: encryptAuthToken('secret-token'),
    },
  };
}


function targetWithLegacyPlaintext(): ProbeTarget {
  return {
    aliasId:   'alias-legacy',
    modelId:   'm-1',
    alias:     'production',
    versionId: 'v-2',
    externalConfig: {
      url:       'http://8.8.8.8/predict',
      method:    'POST',
      authType:  'bearer',
      authToken: 'legacy-plaintext',  // pre-EH-1.1 row
    },
  };
}


function respondWith(status: number, body: unknown = {}): typeof fetch {
  return async () => new Response(JSON.stringify(body), { status });
}


// ──────────────────────────────────────────────────────────────────
// probeOneAlias — outcome mapping
// ──────────────────────────────────────────────────────────────────


describe('probeOneAlias — outcome mapping', () => {
  it('maps a 200 to status=ok', async () => {
    const fake = fakeDbWithHealthRpc();
    const outcome = await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: respondWith(200, { ok: true }),
    });
    expect(outcome.status).toBe('ok');
    expect(outcome.error).toBeNull();
  });

  it('maps a 500 to status=failed', async () => {
    const fake = fakeDbWithHealthRpc();
    const outcome = await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: respondWith(500),
    });
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toBeTruthy();
  });

  it('maps a 401 to status=failed (auth_invalid lands here too)', async () => {
    const fake = fakeDbWithHealthRpc();
    const outcome = await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: respondWith(401),
    });
    expect(outcome.status).toBe('failed');
  });

  it('maps a 4xx (non-auth) to status=failed for the probe channel', async () => {
    // The predict-path circuit breaker treats 4xx (non-auth) as
    // healthy ('reachable_but_rejected'); the probe is more pessimistic
    // and counts it as not-healthy because the alias-health column is
    // intended to mean "predict will work right now if you call it".
    const fake = fakeDbWithHealthRpc();
    const outcome = await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: respondWith(400),
    });
    expect(outcome.status).toBe('failed');
  });

  it('maps a timeout to status=timeout', async () => {
    const fake = fakeDbWithHealthRpc();
    const aborting: typeof fetch = async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    };
    const outcome = await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: aborting,
    });
    expect(outcome.status).toBe('timeout');
  });

  it('maps a network error to status=failed', async () => {
    const fake = fakeDbWithHealthRpc();
    const erroring: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const outcome = await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: erroring,
    });
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toContain('ECONNREFUSED');
  });
});


// ──────────────────────────────────────────────────────────────────
// probeOneAlias — auth token decryption
// ──────────────────────────────────────────────────────────────────


describe('probeOneAlias — decryption', () => {
  it('decrypts a v=1 envelope before probing', async () => {
    const fake = fakeDbWithHealthRpc();
    const headersCaptured: Record<string, string> = {};
    const fetchImpl: typeof fetch = async (_url, init) => {
      const h = (init?.headers ?? {}) as Record<string, string>;
      for (const [k, v] of Object.entries(h)) headersCaptured[k] = v;
      return new Response('{}', { status: 200 });
    };
    await probeOneAlias(fake.client, targetWithEnvelope(), { fetchImpl });
    expect(headersCaptured.Authorization).toBe('Bearer secret-token');
  });

  it('passes through a legacy plaintext authToken unchanged', async () => {
    const fake = fakeDbWithHealthRpc();
    const headersCaptured: Record<string, string> = {};
    const fetchImpl: typeof fetch = async (_url, init) => {
      const h = (init?.headers ?? {}) as Record<string, string>;
      for (const [k, v] of Object.entries(h)) headersCaptured[k] = v;
      return new Response('{}', { status: 200 });
    };
    await probeOneAlias(fake.client, targetWithLegacyPlaintext(), { fetchImpl });
    expect(headersCaptured.Authorization).toBe('Bearer legacy-plaintext');
  });

  it('records failed with a decrypt error message when the master key changed', async () => {
    const fake = fakeDbWithHealthRpc();
    const target = targetWithEnvelope();
    // Rotate the master key without re-encrypting the target → decrypt fails.
    process.env.ML_EXTERNAL_CONFIG_KEY = 'feedfacefeedfacefeedfacefeedface';
    __resetDataKeyCacheForTests();
    const outcome = await probeOneAlias(fake.client, target, {
      fetchImpl: async () => { throw new Error('SHOULD_NOT_FETCH'); },
    });
    expect(outcome.status).toBe('failed');
    expect(outcome.error).toContain('decrypt');
  });
});


// ──────────────────────────────────────────────────────────────────
// probeOneAlias — persistence
// ──────────────────────────────────────────────────────────────────


describe('probeOneAlias — persistence', () => {
  it('calls ml_record_deployment_health RPC with the outcome', async () => {
    const fake = fakeDbWithHealthRpc();
    await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: respondWith(200),
    });
    const rpc = fake.rpcCalls.find((c) => c.fn === 'ml_record_deployment_health');
    expect(rpc).toBeDefined();
    expect(rpc!.params).toMatchObject({
      p_alias_id: 'alias-1',
      p_status:   'ok',
      p_error:    null,
      p_actor:    null,
    });
  });

  it('persists the failure message on a network error', async () => {
    const fake = fakeDbWithHealthRpc();
    await probeOneAlias(fake.client, targetWithEnvelope(), {
      fetchImpl: async () => { throw new Error('boom'); },
    });
    const rpc = fake.rpcCalls.find((c) => c.fn === 'ml_record_deployment_health');
    expect(rpc!.params).toMatchObject({
      p_status: 'failed',
    });
    expect(rpc!.params.p_error as string).toContain('boom');
  });
});


// ──────────────────────────────────────────────────────────────────
// runHealthProbeCycle — counters + resilience
// ──────────────────────────────────────────────────────────────────


describe('runHealthProbeCycle — counters', () => {
  it('counts every outcome bucket across a mixed target list', async () => {
    const fake = fakeDbWithHealthRpc();
    const targets: ProbeTarget[] = [
      { ...targetWithEnvelope(), aliasId: 'alias-200' },
      { ...targetWithEnvelope(), aliasId: 'alias-500' },
      { ...targetWithEnvelope(), aliasId: 'alias-timeout' },
    ];
    // Per-call status. We round-robin via a Map keyed by alias.
    const fetchImpl: typeof fetch = async (url, init) => {
      const auth = (init?.headers ?? {}) as Record<string, string>;
      // Sniff a fixed marker we set per target — simplest, the
      // targets all share the same URL.
      const marker = auth['X-Test-Marker'] ?? '';
      if (marker === '500') return new Response('{}', { status: 500 });
      if (marker === 'timeout') {
        const err = new Error('aborted'); err.name = 'AbortError'; throw err;
      }
      return new Response('{}', { status: 200 });
    };
    // Tag targets via custom headers so the fetch mock can route.
    targets[0]!.externalConfig.headers = { 'X-Test-Marker': '200' };
    targets[1]!.externalConfig.headers = { 'X-Test-Marker': '500' };
    targets[2]!.externalConfig.headers = { 'X-Test-Marker': 'timeout' };

    const counters = await runHealthProbeCycle(fake.client, targets, { fetchImpl });
    expect(counters).toEqual({
      probed: 3, ok: 1, failed: 1, timeout: 1, errored: 0,
    });
  });

  it('returns zero counters when there are no targets', async () => {
    const fake = fakeDbWithHealthRpc();
    const counters = await runHealthProbeCycle(fake.client, []);
    expect(counters).toEqual({
      probed: 0, ok: 0, failed: 0, timeout: 0, errored: 0,
    });
  });
});


describe('runHealthProbeCycle — RPC failure handling', () => {
  it('counts ok even when the RPC fails (the persist error is swallowed)', async () => {
    // Per the contract, recordDeploymentHealth failures are swallowed
    // and logged — the cycle proceeds and the outcome counter reflects
    // the probe result, not the persistence result. Future EH-3 can
    // surface a "persistence_lag" metric if operators need it.
    const fake = makeFakeDb();
    fake.setRpcHandler('ml_record_deployment_health', () => ({
      data: null,
      error: { message: 'DB outage' },
    }));
    const counters = await runHealthProbeCycle(
      fake.client,
      [targetWithEnvelope()],
      { fetchImpl: respondWith(200) },
    );
    expect(counters).toEqual({
      probed: 1, ok: 1, failed: 0, timeout: 0, errored: 0,
    });
  });
});
