// ═══════════════════════════════════════════════════════════════════
// lib/services/airtable/schema.test.ts — Fase 6.2
//
// Verifica que `airtableFetch` (Meta API) usa `retryFetch` y por tanto
// sobrevive 429/5xx. Antes de Fase 6.2 era `fetch` raw — moría a la
// primera 429 inesperada.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listBases, listTables, getTableSchema } from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_CREDS: ServiceCredentials = { apiKey: 'pat_test_xxx' };

// Mock global.fetch — retryFetch llama fetch internamente, así
// inspeccionamos cuántas veces se intentó la llamada.
const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?: number;
  body?:   unknown;
  headers?: Record<string, string>;
}

function makeRes(opts: MockResponseInit = {}): Response {
  const status = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

beforeEach(() => {
  globalThis.fetch = realFetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

// ──────────────────────────────────────────────────────────────────
// Happy path — 1 fetch call, 1 response
// ──────────────────────────────────────────────────────────────────

describe('airtableFetch — happy path', () => {
  it('listBases hits Meta API once and parses bases array', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 200,
      body: { bases: [
        { id: 'app1', name: 'CRM', permissionLevel: 'create' },
        { id: 'app2', name: 'Inv', permissionLevel: 'read' },
      ] },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listBases(FAKE_CREDS);
    expect(out).toEqual([
      { id: 'app1', name: 'CRM', permissionLevel: 'create' },
      { id: 'app2', name: 'Inv', permissionLevel: 'read' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('listTables hits Meta API with baseId in path', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/bases/appXYZ/tables');
      return makeRes({
        status: 200,
        body: { tables: [{ id: 'tbl1', name: 'Customers', primaryFieldId: 'fldA' }] },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listTables(FAKE_CREDS, 'appXYZ');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'tbl1', name: 'Customers' });
  });

  it('getTableSchema returns fields when table found by id', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 200,
      body: { tables: [{
        id: 'tbl1',
        name: 'Customers',
        fields: [
          { id: 'fld1', name: 'Name',  type: 'singleLineText' },
          { id: 'fld2', name: 'Email', type: 'email' },
        ],
      }] },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await getTableSchema(FAKE_CREDS, 'appXYZ', 'tbl1');
    expect(out).toHaveLength(2);
    expect(out.map((f) => f.name)).toEqual(['Name', 'Email']);
  });
});

// ──────────────────────────────────────────────────────────────────
// Retry on 429 — Fase 6.2 fix
// ──────────────────────────────────────────────────────────────────

describe('airtableFetch — retry on 429', () => {
  it('retries on 429 then returns the eventual 200 response', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async () => {
      attempt++;
      if (attempt < 3) {
        return makeRes({ status: 429, headers: { 'Retry-After': '0' } });
      }
      return makeRes({ status: 200, body: { bases: [{ id: 'app1', name: 'OK' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listBases(FAKE_CREDS);
    expect(out).toEqual([{ id: 'app1', name: 'OK', permissionLevel: undefined }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);  // 2 retries + 1 success
  }, 15_000);

  it('retries on 503 (transient server error)', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async () => {
      attempt++;
      if (attempt === 1) return makeRes({ status: 503, headers: { 'Retry-After': '0' } });
      return makeRes({ status: 200, body: { tables: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await listTables(FAKE_CREDS, 'appXYZ');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }, 15_000);

  it('does NOT retry on non-retryable errors (404)', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 404,
      body: { error: { message: 'NOT_FOUND' } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(listTables(FAKE_CREDS, 'appXYZ'))
      .rejects.toThrow(/Airtable Meta API.*NOT_FOUND/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does NOT retry on 401 (auth — user must fix creds)', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 401,
      body: { error: { type: 'INVALID_TOKEN' } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(listBases(FAKE_CREDS))
      .rejects.toThrow(/INVALID_TOKEN/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('eventually surfaces error if 429 persists past max attempts', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 429,
      headers: { 'Retry-After': '0' },
      body: { error: { message: 'TOO_MANY_REQUESTS' } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(listBases(FAKE_CREDS))
      .rejects.toThrow(/TOO_MANY_REQUESTS/);
    // retryFetch default is 5 attempts → 5 fetch calls
    expect(fetchMock).toHaveBeenCalledTimes(5);
  }, 30_000);
});

// ──────────────────────────────────────────────────────────────────
// listBases — pagination via offset (existing behavior, verify intact)
// ──────────────────────────────────────────────────────────────────

describe('listBases — Meta API pagination', () => {
  it('follows offset across multiple pages', async () => {
    let call = 0;
    const fetchMock = vi.fn(async (url: string) => {
      call++;
      if (call === 1) {
        // First page returns offset for page 2
        expect(url).not.toContain('offset=');
        return makeRes({
          status: 200,
          body: { bases: [{ id: 'app1', name: 'Page1' }], offset: 'page-2-cursor' },
        });
      }
      // Second page (offset present in URL) returns no offset → done
      expect(url).toContain('offset=page-2-cursor');
      return makeRes({
        status: 200,
        body: { bases: [{ id: 'app2', name: 'Page2' }] },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listBases(FAKE_CREDS);
    expect(out).toHaveLength(2);
    expect(out.map((b) => b.id)).toEqual(['app1', 'app2']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
