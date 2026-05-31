// lib/ml/runner/python/observability.test.ts
//
// Unit tests for observabilityViaPython.

import { describe, expect, it, vi } from 'vitest';
import {
  RunnerHttpError,
  RunnerStreamError,
  RunnerTimeoutError,
} from './errors';
import {
  observabilityViaPython,
  type ObservabilityResponse,
} from './observability';


function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  });
}


describe('observabilityViaPython — happy path', () => {
  it('GETs the canonical URL with workspace/model/version segments', async () => {
    const payload: ObservabilityResponse = {
      cache_status: 'pinned',
      loaded_at_ms: 1730000000000,
      size_bytes: 12345,
      sha256: 'abc',
      live_health: {
        checked_at_ms: 1730000000000,
        status: 'ok',
        latency_ms: 12,
        error: null,
      },
    };
    const fetchImpl = vi.fn<typeof fetch>(async() => jsonResponse(200, payload));

    const result = await observabilityViaPython(
      { workspaceId: 'ws-1', modelId: 'm-1', version: 7 },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );

    expect(result).toEqual(payload);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://runner.local/serving/observability/ws-1/m-1/v7');
    expect(init?.method).toBe('GET');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer tok' });
  });

  it('handles cache_status=absent + null live_health', async () => {
    const payload: ObservabilityResponse = {
      cache_status: 'absent',
      loaded_at_ms: null,
      size_bytes: null,
      sha256: null,
      live_health: null,
    };
    const fetchImpl = vi.fn<typeof fetch>(async() => jsonResponse(200, payload));

    const result = await observabilityViaPython(
      { workspaceId: 'ws', modelId: 'm', version: 1 },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );

    expect(result.cache_status).toBe('absent');
    expect(result.live_health).toBeNull();
  });

  it('URL-encodes path segments', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      jsonResponse(200, {
        cache_status: 'warm', loaded_at_ms: 1, size_bytes: 1,
        sha256: 'x', live_health: null,
      }),
    );
    await observabilityViaPython(
      { workspaceId: 'ws id', modelId: 'm/with/slash', version: 1 },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );
    const [url] = fetchImpl.mock.calls[0]!;
    expect(url).toContain('ws%20id');
    expect(url).toContain('m%2Fwith%2Fslash');
  });
});


describe('observabilityViaPython — error mapping', () => {
  it('non-2xx → RunnerHttpError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      new Response('cache unavailable', { status: 503 }),
    );
    await expect(
      observabilityViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerHttpError);
  });

  it('invalid JSON → RunnerStreamError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      new Response('not json', { status: 200 }),
    );
    await expect(
      observabilityViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });

  it('network error → RunnerStreamError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() => { throw new Error('ECONNREFUSED'); });
    await expect(
      observabilityViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });

  it('AbortError → RunnerTimeoutError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    });
    await expect(
      observabilityViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl, timeoutMs: 1 },
      ),
    ).rejects.toBeInstanceOf(RunnerTimeoutError);
  });
});
