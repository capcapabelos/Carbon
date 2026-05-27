// lib/ml/runs/use-run-detail.test.ts
//
// Pure-function coverage for the run-detail hook plumbing.
// The hook itself is composed of three testable pieces:
//   • fetchRunDetail        — HTTP fetch + parsing + error mapping
//   • shouldKeepPolling     — terminal-stop decision (refetchInterval)
//   • isTerminalStatus      — re-exported from types-detail, smoke test
//
// We don't render the hook here (the project doesn't have
// @testing-library/react installed). The TanStack Query runtime is
// generic and well-tested upstream; what we own is the data layer.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchRunDetail,
  shouldKeepPolling,
} from './use-run-detail';
import { isTerminalStatus } from './types-detail';

// ─────────────────────────────────────────────────────────────────
// Global fetch mock
// ─────────────────────────────────────────────────────────────────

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
// fetchRunDetail
// ─────────────────────────────────────────────────────────────────

describe('fetchRunDetail', () => {
  const payload = {
    run: {
      id: 'run-1',
      workspace_id: 'ws-1',
      name: 'r',
      description: null,
      dataset_snapshot_id: 'snap',
      config: { purpose: 'regression' },
      purpose: 'regression',
      config_version: 2,
      status: 'succeeded',
      error: null,
      error_code: null,
      bullmq_job_id: 'ml-run-run-1',
      idempotency_key: null,
      started_at: '2026-05-26T00:00:00Z',
      finished_at: '2026-05-26T00:01:00Z',
      duration_ms: 60_000,
      initiated_by: 'u',
      created_at: '2026-05-26T00:00:00Z',
      updated_at: '2026-05-26T00:01:00Z',
    },
    snapshot: null,
    params: [],
    metrics: [],
    artifacts: [],
  };

  it('returns the parsed JSON on a 200 response', async () => {
    mockFetch(async () => jsonResponse(payload));
    const result = await fetchRunDetail('run-1');
    expect(result.run.id).toBe('run-1');
    expect(result.run.config_version).toBe(2);
  });

  it('encodes the runId into the path (path traversal safety)', async () => {
    let captured = '';
    mockFetch(async (input) => {
      captured = String(input);
      return jsonResponse(payload);
    });
    await fetchRunDetail('run-with/slash');
    expect(captured).toContain('run-with%2Fslash');
  });

  it('throws "run_not_found" on a 404', async () => {
    mockFetch(async () => new Response('', { status: 404 }));
    await expect(fetchRunDetail('absent')).rejects.toThrow(/run_not_found/);
  });

  it('surfaces the server message on a 500', async () => {
    mockFetch(async () => jsonResponse({ error: 'boom', message: 'PG down' }, 500));
    await expect(fetchRunDetail('run-1')).rejects.toThrow(/PG down/);
  });

  it('falls back to HTTP status code when the body is not JSON', async () => {
    mockFetch(async () => new Response('<html>oops</html>', { status: 502 }));
    await expect(fetchRunDetail('run-1')).rejects.toThrow(/502/);
  });
});

// ─────────────────────────────────────────────────────────────────
// shouldKeepPolling
// ─────────────────────────────────────────────────────────────────

describe('shouldKeepPolling', () => {
  it.each([
    ['pending', true],
    ['running', true],
  ] as const)('keeps polling while status=%s', (status, expected) => {
    expect(shouldKeepPolling(status)).toBe(expected);
  });

  it.each([
    ['succeeded', false],
    ['failed', false],
    ['cancelled', false],
  ] as const)('stops polling on terminal status=%s', (status, expected) => {
    expect(shouldKeepPolling(status)).toBe(expected);
  });

  it('keeps polling when status is undefined (initial fetch in flight)', () => {
    expect(shouldKeepPolling(undefined)).toBe(true);
  });

  it('respects stopOnTerminal=false (forever-poll override)', () => {
    expect(shouldKeepPolling('succeeded', { stopOnTerminal: false })).toBe(true);
    expect(shouldKeepPolling('failed', { stopOnTerminal: false })).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────
// isTerminalStatus
// ─────────────────────────────────────────────────────────────────

describe('isTerminalStatus', () => {
  it('returns true for the three terminal states', () => {
    expect(isTerminalStatus('succeeded')).toBe(true);
    expect(isTerminalStatus('failed')).toBe(true);
    expect(isTerminalStatus('cancelled')).toBe(true);
  });

  it('returns false for active states', () => {
    expect(isTerminalStatus('pending')).toBe(false);
    expect(isTerminalStatus('running')).toBe(false);
  });

  it('returns false for nullish input', () => {
    expect(isTerminalStatus(null)).toBe(false);
    expect(isTerminalStatus(undefined)).toBe(false);
  });
});
