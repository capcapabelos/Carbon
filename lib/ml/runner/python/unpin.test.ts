// lib/ml/runner/python/unpin.test.ts
//
// Unit tests for unpinViaPython — the Node-side bridge that releases
// the cache pin on the Python runner after a disable/stop. Uses vi.fn
// fetch fakes so no real runner is involved.

import { describe, expect, it, vi } from 'vitest';
import {
  RunnerHttpError,
  RunnerStreamError,
  RunnerTimeoutError,
} from './errors';
import { unpinViaPython, type UndeployResponse } from './deploy';


function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}


describe('unpinViaPython — happy path', () => {
  it('POSTs to /undeploy with the typed body', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      jsonResponse(200, { was_pinned: true, pinned_count: 2 } satisfies UndeployResponse),
    );

    const result = await unpinViaPython(
      { workspaceId: 'ws-1', modelId: 'm-1', version: 7 },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );

    expect(result.was_pinned).toBe(true);
    expect(result.pinned_count).toBe(2);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://runner.local/undeploy');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({
      Authorization: 'Bearer tok',
      'Content-Type': 'application/json',
    });
    const body = JSON.parse(init!.body as string);
    expect(body).toEqual({
      workspace_id: 'ws-1',
      model_id: 'm-1',
      version: 7,
    });
  });

  it('trims trailing slash from runnerUrl', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      jsonResponse(200, { was_pinned: false, pinned_count: 0 }),
    );
    await unpinViaPython(
      { workspaceId: 'ws', modelId: 'm', version: 1 },
      { runnerUrl: 'http://runner.local/', token: 'tok', fetchImpl },
    );
    expect(fetchImpl.mock.calls[0]![0]).toBe('http://runner.local/undeploy');
  });

  it('returns was_pinned=false when nothing was pinned', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      jsonResponse(200, { was_pinned: false, pinned_count: 5 }),
    );

    const result = await unpinViaPython(
      { workspaceId: 'ws', modelId: 'm', version: 1 },
      { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
    );

    expect(result.was_pinned).toBe(false);
    expect(result.pinned_count).toBe(5);
  });
});


describe('unpinViaPython — error mapping', () => {
  it('non-2xx → RunnerHttpError with body preview', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      new Response('cache unavailable', { status: 503 }),
    );

    await expect(
      unpinViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerHttpError);
  });

  it('non-JSON 2xx body → RunnerStreamError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() =>
      new Response('not json', { status: 200 }),
    );

    await expect(
      unpinViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });

  it('network failure → RunnerStreamError', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() => {
      throw new Error('ECONNREFUSED');
    });

    await expect(
      unpinViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl },
      ),
    ).rejects.toBeInstanceOf(RunnerStreamError);
  });

  it('AbortError → RunnerTimeoutError when ours fired', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async() => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      throw e;
    });

    await expect(
      unpinViaPython(
        { workspaceId: 'ws', modelId: 'm', version: 1 },
        { runnerUrl: 'http://runner.local', token: 'tok', fetchImpl, timeoutMs: 1 },
      ),
    ).rejects.toBeInstanceOf(RunnerTimeoutError);
  });
});
