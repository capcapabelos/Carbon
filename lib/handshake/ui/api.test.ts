// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/api.test.ts — Fase 5.12
//
// Tests de integración del client API: cubren happy path, error paths
// (4xx con issues, 5xx, malformed JSON, network failure, abort),
// y headers/body shape de los requests.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  discoverSchemaApi,
  loadHandshakeByVersionApi,
  signHandshakeApi,
  validateHandshakeApi,
} from './api';
import type {
  Handshake,
  HandshakeDraft,
  HandshakeValidationIssue,
  ServiceSchemaSnapshot,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Mock fetch utilities
// ──────────────────────────────────────────────────────────────────

interface MockResponseOptions {
  status?: number;
  body?:   unknown;
  /** Override raw text body (skips JSON.stringify). */
  rawText?: string;
  throws?: Error;
}

function mockResponse(opts: MockResponseOptions = {}): Response {
  const status = opts.status ?? 200;
  const text =
    opts.rawText !== undefined
      ? opts.rawText
      : opts.body !== undefined ? JSON.stringify(opts.body) : '';
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
  } as unknown as Response;
}

function installFetchMock(opts: MockResponseOptions = {}) {
  const fn = vi.fn((..._args: unknown[]) => {
    if (opts.throws) return Promise.reject(opts.throws);
    return Promise.resolve(mockResponse(opts));
  });
  globalThis.fetch = fn as unknown as typeof fetch;
  return fn;
}

const realFetch = globalThis.fetch;

beforeEach(() => {
  globalThis.fetch = realFetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function mockDraft(): HandshakeDraft {
  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:  'reciprocal',
    service:   'airtable',
    resource:  'record',
    operation: 'create',
    identity: { kind: 'none' },
    outbound: [],
    inbound:  [],
    policies: {},
    serviceSchemaSnapshot: {
      service: 'airtable', version: 'v0',
      discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: {},
    },
  };
}

function mockHandshake(): Handshake {
  return {
    id: 'h-1',
    actionTypeId: 'at-1',
    actionTypeVersionId: 'atv-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:  'reciprocal',
    service:   'airtable',
    resource:  'record',
    operation: 'create',
    identity: { kind: 'none' },
    outbound: [],
    inbound:  [],
    policies: {},
    serviceSchemaSnapshot: {
      service: 'airtable', version: 'v0',
      discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: {},
    },
    handshakeHash: 'hash',
    signedAt: '2026-04-27T00:00:00Z',
    signedBy: 'user-1',
  };
}

// ════════════════════════════════════════════════════════════════════
// validateHandshakeApi
// ════════════════════════════════════════════════════════════════════

describe('validateHandshakeApi', () => {
  it('returns ok=true on success with empty issues', async () => {
    installFetchMock({ status: 200, body: { ok: true, issues: [] } });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.ok).toBe(true);
      expect(result.data.issues).toEqual([]);
    }
  });

  it('returns ok=true with ok=false in payload when issues present (validation result, not network result)', async () => {
    const issues: HandshakeValidationIssue[] = [{
      severity: 'error', path: '$.identity', code: 'invalid_identity', message: 'oops',
    }];
    installFetchMock({ status: 200, body: { ok: false, issues } });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(true); // network OK
    if (result.ok) {
      expect(result.data.ok).toBe(false); // validation failed
      expect(result.data.issues).toEqual(issues);
    }
  });

  it('POSTs JSON to /api/handshake/validate', async () => {
    const fetchMock = installFetchMock({ status: 200, body: { ok: true, issues: [] } });
    await validateHandshakeApi(mockDraft());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/handshake/validate');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(typeof init.body).toBe('string');
  });

  it('returns ok=false for HTTP 401', async () => {
    installFetchMock({ status: 401, body: { error: 'unauthorized' } });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(result.error).toBe('unauthorized');
    }
  });

  it('returns ok=false for malformed JSON body', async () => {
    installFetchMock({ status: 200, rawText: '{not valid json' });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('invalid JSON');
    }
  });

  it('returns ok=false on network failure', async () => {
    installFetchMock({ throws: new TypeError('Failed to fetch') });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(0);
      expect(result.error).toBe('Failed to fetch');
    }
  });

  it('returns ok=false with error="aborted" when AbortSignal fires', async () => {
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
    installFetchMock({ throws: abortError });
    const ctrl = new AbortController();
    const result = await validateHandshakeApi(mockDraft(), { signal: ctrl.signal });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(0);
      expect(result.error).toBe('aborted');
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// signHandshakeApi
// ════════════════════════════════════════════════════════════════════

describe('signHandshakeApi', () => {
  it('returns ok=true with response payload on success', async () => {
    installFetchMock({
      status: 200,
      body: {
        ok: true,
        actionTypeVersionId: 'atv-uuid-1',
        versionNumber: 5,
        handshakeHash: 'abc123',
        signedAt: '2026-04-27T15:00:00Z',
        signedBy: 'user-clerk-1',
      },
    });
    const result = await signHandshakeApi(mockDraft());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({
        actionTypeVersionId: 'atv-uuid-1',
        versionNumber: 5,
        handshakeHash: 'abc123',
        signedAt: '2026-04-27T15:00:00Z',
        signedBy: 'user-clerk-1',
      });
    }
  });

  it('returns ok=false when payload.ok is false (server-side error)', async () => {
    installFetchMock({ status: 200, body: { ok: false } });
    const result = await signHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('malformed payload');
    }
  });

  it('returns ok=false for HTTP 422 with issues from server validation', async () => {
    const issues: HandshakeValidationIssue[] = [{
      severity: 'error', path: '$.identity', code: 'invalid_identity', message: 'bad',
    }];
    installFetchMock({
      status: 422,
      body: { error: 'validation_failed', issues },
    });
    const result = await signHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(422);
      expect(result.error).toBe('validation_failed');
      expect(result.issues).toEqual(issues);
    }
  });

  it('returns ok=false for HTTP 500 with sign_failed mid-transaction', async () => {
    installFetchMock({
      status: 500,
      body: { error: 'sign_failed', message: 'handshakes insert: db down' },
    });
    const result = await signHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(500);
      expect(result.error).toBe('handshakes insert: db down');
    }
  });

  it('POSTs JSON to /api/handshake/sign', async () => {
    installFetchMock({
      status: 200,
      body: {
        ok: true,
        actionTypeVersionId: 'a', versionNumber: 1, handshakeHash: 'h',
        signedAt: 't', signedBy: 'u',
      },
    });
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    await signHandshakeApi(mockDraft());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/handshake/sign');
    expect(init.method).toBe('POST');
  });
});

// ════════════════════════════════════════════════════════════════════
// loadHandshakeByVersionApi
// ════════════════════════════════════════════════════════════════════

describe('loadHandshakeByVersionApi', () => {
  it('returns handshake on success', async () => {
    installFetchMock({
      status: 200,
      body: { ok: true, handshake: mockHandshake(), versionNumber: 7 },
    });
    const result = await loadHandshakeByVersionApi('atv-uuid-1');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.handshake.id).toBe('h-1');
      expect(result.data.versionNumber).toBe(7);
    }
  });

  it('GET request, no body', async () => {
    const fetchMock = installFetchMock({
      status: 200,
      body: { ok: true, handshake: mockHandshake(), versionNumber: 1 },
    });
    await loadHandshakeByVersionApi('atv-1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/handshake/by-version/atv-1');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  });

  it('encodes the version id for URL safety', async () => {
    const fetchMock = installFetchMock({
      status: 200,
      body: { ok: true, handshake: mockHandshake(), versionNumber: 1 },
    });
    await loadHandshakeByVersionApi('weird/id with space');
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/handshake/by-version/weird%2Fid%20with%20space');
  });

  it('returns ok=false for 404', async () => {
    installFetchMock({
      status: 404,
      body: { error: 'handshake_not_found' },
    });
    const result = await loadHandshakeByVersionApi('atv-missing');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(404);
      expect(result.error).toBe('handshake_not_found');
    }
  });

  it('returns ok=false when handshake field absent in response', async () => {
    installFetchMock({ status: 200, body: { ok: true, versionNumber: 1 } });
    const result = await loadHandshakeByVersionApi('atv-1');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('handshake not present');
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchemaApi — Fase 6.3
// ════════════════════════════════════════════════════════════════════

function mockSnapshot(): ServiceSchemaSnapshot {
  return {
    service: 'airtable',
    version: 'v0',
    discoveredAt: '2026-04-27T15:00:00Z',
    serviceData: {
      base:  { id: 'app1', name: 'CRM' },
      table: { id: 'tbl1', name: 'Customers' },
      fields: [
        { id: 'fld1', name: 'Name',  type: 'singleLineText' },
        { id: 'fld2', name: 'Email', type: 'email' },
      ],
    } as Record<string, unknown>,
  };
}

describe('discoverSchemaApi', () => {
  it('returns snapshot on success', async () => {
    installFetchMock({
      status: 200,
      body: { ok: true, snapshot: mockSnapshot() },
    });
    const result = await discoverSchemaApi({
      service:      'airtable',
      credentialId: 'cred-uuid-1',
      params:       { baseId: 'app1', tableId: 'tbl1' },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.service).toBe('airtable');
      expect(result.data.serviceData).toMatchObject({
        table: { name: 'Customers' },
      });
    }
  });

  it('POSTs to /api/handshake/discover-schema with the request body', async () => {
    const fetchMock = installFetchMock({
      status: 200,
      body: { ok: true, snapshot: mockSnapshot() },
    });
    await discoverSchemaApi({
      service:      'airtable',
      credentialId: 'cred-uuid-1',
      params:       { baseId: 'app1', tableId: 'tbl1' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/handshake/discover-schema');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      service:      'airtable',
      credentialId: 'cred-uuid-1',
      params:       { baseId: 'app1', tableId: 'tbl1' },
    });
  });

  it('returns ok=false when payload missing snapshot field', async () => {
    installFetchMock({ status: 200, body: { ok: true } });
    const result = await discoverSchemaApi({
      service: 'airtable', credentialId: 'cred-1', params: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('malformed');
    }
  });

  it('returns ok=false for HTTP 422 schema_discovery_failed', async () => {
    installFetchMock({
      status: 422,
      body: {
        error: 'schema_discovery_failed',
        message: 'Airtable Meta API: NOT_FOUND',
      },
    });
    const result = await discoverSchemaApi({
      service: 'airtable', credentialId: 'cred-1', params: { baseId: 'gone' },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(422);
      expect(result.error).toBe('Airtable Meta API: NOT_FOUND');
    }
  });

  it('returns ok=false for HTTP 404 unknown_service', async () => {
    installFetchMock({
      status: 404,
      body: { error: 'unknown_service', service: 'fictional' },
    });
    const result = await discoverSchemaApi({
      service: 'fictional', credentialId: 'cred-1', params: {},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(404);
      expect(result.error).toBe('unknown_service');
    }
  });

  it('returns ok=false when AbortSignal fires', async () => {
    const abortError = Object.assign(new Error('aborted'), { name: 'AbortError' });
    installFetchMock({ throws: abortError });
    const ctrl = new AbortController();
    const result = await discoverSchemaApi(
      { service: 'airtable', credentialId: 'cred-1', params: {} },
      { signal: ctrl.signal },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(0);
      expect(result.error).toBe('aborted');
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// Cross-cutting: empty body handling
// ════════════════════════════════════════════════════════════════════

describe('jsonRequest: empty body', () => {
  it('empty 200 returns ok with parser deciding', async () => {
    // Empty body + status 200. The validate parser tolerates it
    // (missing 'ok' coerces to false).
    installFetchMock({ status: 200, rawText: '' });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.ok).toBe(false);
      expect(result.data.issues).toEqual([]);
    }
  });

  it('empty 4xx returns ok=false with HTTP fallback message', async () => {
    installFetchMock({ status: 401, rawText: '' });
    const result = await validateHandshakeApi(mockDraft());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe('HTTP 401');
    }
  });
});
