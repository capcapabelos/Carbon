// lib/ml/registry/external-test-connection.test.ts
//
// Pins down the test-connection contract:
//   • classifyProbeStatus → correct kind for each status family
//   • runTestConnection happy path + auth header injection
//   • Custom headers passthrough
//   • SSRF guard runs FIRST (no network I/O on unsafe URLs)
//   • Auth token never appears in the result struct (security)
//   • Timeout / network error → distinct kinds, latencyMs populated
//   • Empty/invalid config → invalid_config (no network I/O)

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  classifyProbeStatus,
  runTestConnection,
} from './external-test-connection';


const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

beforeAll(() => {
  // Stay out of production fail-fast for the master key resolver in
  // any chained code. We never touch encryption here, but defensive.
});

afterAll(() => {
  (process.env as Record<string, string | undefined>).NODE_ENV = ORIGINAL_NODE_ENV;
});


// ──────────────────────────────────────────────────────────────────
// classifyProbeStatus
// ──────────────────────────────────────────────────────────────────


describe('classifyProbeStatus', () => {
  it('maps 2xx to ok', () => {
    expect(classifyProbeStatus(200, 50)).toMatchObject({
      ok: true, kind: 'ok', statusCode: 200, latencyMs: 50,
    });
    expect(classifyProbeStatus(204, 12)).toMatchObject({ ok: true, kind: 'ok' });
  });

  it('maps 401/403 to auth_invalid', () => {
    expect(classifyProbeStatus(401, 50)).toMatchObject({ ok: false, kind: 'auth_invalid' });
    expect(classifyProbeStatus(403, 50)).toMatchObject({ ok: false, kind: 'auth_invalid' });
  });

  it('maps 5xx to upstream_error', () => {
    expect(classifyProbeStatus(500, 50)).toMatchObject({ ok: false, kind: 'upstream_error' });
    expect(classifyProbeStatus(503, 50)).toMatchObject({ ok: false, kind: 'upstream_error' });
    expect(classifyProbeStatus(599, 50)).toMatchObject({ ok: false, kind: 'upstream_error' });
  });

  it('maps other 4xx to reachable_but_rejected (not auth)', () => {
    expect(classifyProbeStatus(400, 50)).toMatchObject({
      ok: false, kind: 'reachable_but_rejected',
    });
    expect(classifyProbeStatus(404, 50)).toMatchObject({ kind: 'reachable_but_rejected' });
    expect(classifyProbeStatus(422, 50)).toMatchObject({ kind: 'reachable_but_rejected' });
  });

  it('echoes status and latency into the result', () => {
    const r = classifyProbeStatus(418, 117);
    expect(r.statusCode).toBe(418);
    expect(r.latencyMs).toBe(117);
  });
});


// ──────────────────────────────────────────────────────────────────
// runTestConnection — input validation + SSRF gate
// ──────────────────────────────────────────────────────────────────


describe('runTestConnection — invalid config', () => {
  it('returns invalid_config when url is missing', async () => {
    const result = await runTestConnection(
      { url: '' } as never,
      { fetchImpl: failingFetch('SHOULD_NOT_FETCH') },
    );
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('invalid_config');
  });

  it('returns invalid_config when url is non-string', async () => {
    const result = await runTestConnection(
      { url: 123 as unknown as string },
      { fetchImpl: failingFetch('SHOULD_NOT_FETCH') },
    );
    expect(result.kind).toBe('invalid_config');
  });
});


describe('runTestConnection — SSRF gate runs FIRST', () => {
  it('rejects loopback IPv4 without doing any network I/O', async () => {
    let fetchCalls = 0;
    const result = await runTestConnection(
      { url: 'http://127.0.0.1:5432/predict' },
      { fetchImpl: async () => { fetchCalls += 1; return new Response('x'); } },
    );
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('unsafe_url');
    expect(result.unsafeReason).toBe('PRIVATE_IP');
    expect(fetchCalls).toBe(0);
  });

  it('rejects AWS metadata IP', async () => {
    const result = await runTestConnection(
      { url: 'http://169.254.169.254/' },
      { fetchImpl: failingFetch('SHOULD_NOT_FETCH') },
    );
    expect(result.kind).toBe('unsafe_url');
    expect(result.unsafeReason).toBe('PRIVATE_IP');
  });

  it('rejects metadata.google.internal', async () => {
    const result = await runTestConnection(
      { url: 'http://metadata.google.internal/x' },
      { fetchImpl: failingFetch('SHOULD_NOT_FETCH') },
    );
    expect(result.kind).toBe('unsafe_url');
    expect(result.unsafeReason).toBe('METADATA_HOST');
  });

  it('rejects non-http schemes', async () => {
    const result = await runTestConnection(
      { url: 'file:///etc/passwd' },
      { fetchImpl: failingFetch('SHOULD_NOT_FETCH') },
    );
    expect(result.kind).toBe('unsafe_url');
    expect(result.unsafeReason).toBe('NON_HTTP_SCHEME');
  });
});


// ──────────────────────────────────────────────────────────────────
// runTestConnection — happy path + headers
// ──────────────────────────────────────────────────────────────────


describe('runTestConnection — happy path', () => {
  it('returns ok=true on a 200 response', async () => {
    const result = await runTestConnection(
      { url: 'http://8.8.8.8/predict', method: 'POST' },
      {
        fetchImpl: respondWith(200, { ok: true }),
        now: stepClock(1000, 1050),
      },
    );
    expect(result).toMatchObject({
      ok: true, kind: 'ok', statusCode: 200, latencyMs: 50,
    });
  });

  it('injects a Bearer Authorization header when authType is bearer', async () => {
    const captured: Record<string, string> = {};
    await runTestConnection(
      {
        url: 'http://8.8.8.8/predict',
        method: 'POST',
        authType: 'bearer',
        authToken: 'token-XYZ',
      },
      { fetchImpl: captureHeaders(captured, 200) },
    );
    expect(captured.Authorization).toBe('Bearer token-XYZ');
  });

  it('injects a Basic Authorization header when authType is basic', async () => {
    const captured: Record<string, string> = {};
    await runTestConnection(
      {
        url: 'http://8.8.8.8/predict',
        method: 'POST',
        authType: 'basic',
        authToken: 'dXNlcjpwYXNz',
      },
      { fetchImpl: captureHeaders(captured, 200) },
    );
    expect(captured.Authorization).toBe('Basic dXNlcjpwYXNz');
  });

  it('sets no Authorization header when authType is not set', async () => {
    const captured: Record<string, string> = {};
    await runTestConnection(
      { url: 'http://8.8.8.8/predict', method: 'POST' },
      { fetchImpl: captureHeaders(captured, 200) },
    );
    expect(captured.Authorization).toBeUndefined();
  });

  it('forwards custom headers exactly', async () => {
    const captured: Record<string, string> = {};
    await runTestConnection(
      {
        url: 'http://8.8.8.8/predict',
        method: 'POST',
        headers: { 'X-Tenant': 'pos', 'X-Zone': 'eu' },
      },
      { fetchImpl: captureHeaders(captured, 200) },
    );
    expect(captured['X-Tenant']).toBe('pos');
    expect(captured['X-Zone']).toBe('eu');
  });

  it('sets the probe-marker header so users can identify our probe', async () => {
    const captured: Record<string, string> = {};
    await runTestConnection(
      { url: 'http://8.8.8.8/predict', method: 'POST' },
      { fetchImpl: captureHeaders(captured, 200) },
    );
    expect(captured['X-Node-Connection-Test']).toBe('1');
  });

  it('sends the canonical { instances: [{}] } body for POST', async () => {
    let capturedBody: string | undefined;
    const fetchImpl: typeof fetch = async (_url, init) => {
      capturedBody = init?.body as string | undefined;
      return new Response(JSON.stringify({}), { status: 200 });
    };
    await runTestConnection(
      { url: 'http://8.8.8.8/predict', method: 'POST' },
      { fetchImpl },
    );
    expect(capturedBody).toBe(JSON.stringify({ instances: [{}] }));
  });

  it('omits the body when method is GET', async () => {
    let capturedBody: unknown;
    const fetchImpl: typeof fetch = async (_url, init) => {
      capturedBody = init?.body;
      return new Response('ok', { status: 200 });
    };
    await runTestConnection(
      { url: 'http://8.8.8.8/predict', method: 'GET' },
      { fetchImpl },
    );
    expect(capturedBody).toBeUndefined();
  });
});


// ──────────────────────────────────────────────────────────────────
// runTestConnection — failure paths
// ──────────────────────────────────────────────────────────────────


describe('runTestConnection — failure paths', () => {
  it('returns timeout when the request is aborted', async () => {
    const fetchImpl: typeof fetch = async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    };
    const result = await runTestConnection(
      { url: 'http://8.8.8.8/predict' },
      { fetchImpl, now: stepClock(1000, 6000) },
    );
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('timeout');
    expect(result.latencyMs).toBe(5000);
  });

  it('returns network_error on generic fetch failure', async () => {
    const fetchImpl: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const result = await runTestConnection(
      { url: 'http://8.8.8.8/predict' },
      { fetchImpl, now: stepClock(1000, 1015) },
    );
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('network_error');
    expect(result.message).toContain('ECONNREFUSED');
    expect(result.latencyMs).toBe(15);
  });

  it('returns auth_invalid on 401', async () => {
    const result = await runTestConnection(
      { url: 'http://8.8.8.8/predict' },
      { fetchImpl: respondWith(401, { error: 'bad token' }) },
    );
    expect(result.kind).toBe('auth_invalid');
  });

  it('returns upstream_error on 500', async () => {
    const result = await runTestConnection(
      { url: 'http://8.8.8.8/predict' },
      { fetchImpl: respondWith(500, 'boom') },
    );
    expect(result.kind).toBe('upstream_error');
  });

  it('returns reachable_but_rejected on 400 (connectivity OK, contract not)', async () => {
    const result = await runTestConnection(
      { url: 'http://8.8.8.8/predict' },
      { fetchImpl: respondWith(400, { error: 'missing feature' }) },
    );
    expect(result.kind).toBe('reachable_but_rejected');
  });
});


// ──────────────────────────────────────────────────────────────────
// Security — auth token NEVER leaks into the result
// ──────────────────────────────────────────────────────────────────


describe('runTestConnection — security', () => {
  it('never embeds the auth token in the returned result struct', async () => {
    const result = await runTestConnection(
      {
        url: 'http://8.8.8.8/predict',
        authType: 'bearer',
        authToken: 'super-secret-bearer-token',
      },
      { fetchImpl: respondWith(401, { error: 'token rejected' }) },
    );
    expect(JSON.stringify(result)).not.toContain('super-secret-bearer-token');
  });
});


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function failingFetch(reason: string): typeof fetch {
  return async () => {
    throw new Error(`unexpected fetch: ${reason}`);
  };
}


function respondWith(status: number, body: unknown): typeof fetch {
  return async () => new Response(
    typeof body === 'string' ? body : JSON.stringify(body),
    { status },
  );
}


function captureHeaders(
  into: Record<string, string>,
  status: number,
): typeof fetch {
  return async (_url, init) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    for (const [k, v] of Object.entries(headers)) into[k] = v;
    return new Response('{}', { status });
  };
}


/** Returns a clock that yields `start` on first call, `end` on second.
 *  runTestConnection calls `now()` exactly twice when the request
 *  completes (start + after fetch / catch), so the difference is
 *  predictable. */
function stepClock(start: number, end: number): () => number {
  let calls = 0;
  return () => {
    calls += 1;
    return calls === 1 ? start : end;
  };
}
