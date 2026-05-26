// lib/ml/runs/use-workspace-runs.test.ts
//
// Pure-function coverage for the workspace-runs list fetcher.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWorkspaceRuns } from './use-workspace-runs';

const originalFetch = globalThis.fetch;

function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  globalThis.fetch = impl as unknown as typeof fetch;
}

beforeEach(() => {
  globalThis.fetch = vi.fn() as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('fetchWorkspaceRuns', () => {
  const emptyPayload = { runs: [] };

  it('returns runs on a 200 response', async () => {
    mockFetch(async () => jsonResponse({
      runs: [
        {
          id: 'run-1', name: 'a', description: null, status: 'succeeded',
          config: {}, purpose: 'regression', config_version: 2,
          dataset_snapshot_id: 'snap', started_at: null, finished_at: null,
          duration_ms: null, error: null,
          created_at: '2026-05-26T00:00:00Z', updated_at: '2026-05-26T00:00:00Z',
        },
      ],
    }));
    const result = await fetchWorkspaceRuns();
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0].id).toBe('run-1');
  });

  it('defaults to limit=50 + no status filter', async () => {
    let captured = '';
    mockFetch(async (input) => {
      captured = String(input);
      return jsonResponse(emptyPayload);
    });
    await fetchWorkspaceRuns();
    expect(captured).toContain('limit=50');
    expect(captured).not.toContain('status=');
  });

  it('serialises status + limit into query params', async () => {
    let captured = '';
    mockFetch(async (input) => {
      captured = String(input);
      return jsonResponse(emptyPayload);
    });
    await fetchWorkspaceRuns({ status: 'running', limit: 10 });
    expect(captured).toContain('limit=10');
    expect(captured).toContain('status=running');
  });

  it('omits status when explicitly null (matches the "all statuses" semantics)', async () => {
    let captured = '';
    mockFetch(async (input) => {
      captured = String(input);
      return jsonResponse(emptyPayload);
    });
    await fetchWorkspaceRuns({ status: null, limit: 25 });
    expect(captured).toContain('limit=25');
    expect(captured).not.toContain('status=');
  });

  it('surfaces server error message on non-2xx', async () => {
    mockFetch(async () => jsonResponse({ error: 'list_failed', message: 'PG timeout' }, 500));
    await expect(fetchWorkspaceRuns()).rejects.toThrow(/PG timeout/);
  });

  it('falls back to HTTP status when the body is not JSON', async () => {
    mockFetch(async () => new Response('html', { status: 503 }));
    await expect(fetchWorkspaceRuns()).rejects.toThrow(/503/);
  });
});
