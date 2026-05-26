// lib/ml/runs/use-cancel-run.test.ts
//
// Pure fetcher coverage for the cancel mutation. The hook itself
// is just a TanStack `useMutation` wrapper; the wire contract lives
// in `cancelRun()` which we exercise here without a QueryClient.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelRun, CancelRunError } from './use-cancel-run';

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

// ─────────────────────────────────────────────────────────────────
// Happy path
// ─────────────────────────────────────────────────────────────────

describe('cancelRun', () => {
  it('uses DELETE on the run endpoint', async () => {
    let capturedMethod = '';
    let capturedUrl = '';
    mockFetch(async (input, init) => {
      capturedUrl = String(input);
      capturedMethod = init?.method ?? 'GET';
      return jsonResponse({ run: { id: 'r1', status: 'cancelled', error: null, error_code: 'USER_CANCELLED', finished_at: 't', duration_ms: 1000 } });
    });
    await cancelRun('r1');
    expect(capturedMethod).toBe('DELETE');
    expect(capturedUrl).toContain('/api/ml/runs/r1');
  });

  it('returns the cancelled run on 200', async () => {
    mockFetch(async () => jsonResponse({
      run: {
        id: 'r1', status: 'cancelled', error: 'Cancelled by user',
        error_code: 'USER_CANCELLED', finished_at: '2026-05-26T20:00:00Z', duration_ms: 5000,
      },
    }));
    const out = await cancelRun('r1');
    expect(out.status).toBe('cancelled');
    expect(out.error_code).toBe('USER_CANCELLED');
    expect(out.duration_ms).toBe(5000);
  });

  it('encodes the runId into the path (path traversal safety)', async () => {
    let captured = '';
    mockFetch(async (input) => {
      captured = String(input);
      return jsonResponse({ run: { id: 'x', status: 'cancelled', error: null, error_code: null, finished_at: null, duration_ms: null } });
    });
    await cancelRun('run-with/slash');
    expect(captured).toContain('run-with%2Fslash');
  });
});

// ─────────────────────────────────────────────────────────────────
// Error mapping
// ─────────────────────────────────────────────────────────────────

describe('cancelRun — error mapping', () => {
  it('throws CancelRunError with code "run_already_terminal" on 409', async () => {
    mockFetch(async () => jsonResponse(
      { error: 'run_already_terminal', status: 'succeeded' },
      409,
    ));
    await expect(cancelRun('r1')).rejects.toMatchObject({
      name: 'CancelRunError',
      code: 'run_already_terminal',
      status: 409,
    });
  });

  it('throws with "run_not_found" on 404', async () => {
    mockFetch(async () => jsonResponse({ error: 'run_not_found' }, 404));
    await expect(cancelRun('absent')).rejects.toMatchObject({
      code: 'run_not_found',
      status: 404,
    });
  });

  it('surfaces server message when present', async () => {
    mockFetch(async () => jsonResponse({ error: 'cancel_failed', message: 'PG down' }, 500));
    await expect(cancelRun('r1')).rejects.toThrow(/PG down/);
  });

  it('falls back to HTTP status when the body is not JSON', async () => {
    mockFetch(async () => new Response('<html>oops</html>', { status: 502 }));
    await expect(cancelRun('r1')).rejects.toMatchObject({
      code: 'cancel_failed',
      status: 502,
    });
  });

  it('CancelRunError is instanceof Error', () => {
    const e = new CancelRunError('x', 'y');
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('CancelRunError');
    expect(e.code).toBe('x');
    expect(e.message).toBe('y');
  });
});
