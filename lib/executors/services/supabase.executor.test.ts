// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/supabase.executor.test.ts — Fase 22.4
//
// Cubre:
//   · Dispatch: 6 ops (row:create/update/upsert/get/getAll/delete)
//   · Handshake-driven mode: useExactFieldNames + identityColumn/primaryKey
//     surfacing + offset+limit cursor pagination
//   · Legacy n8n shape preservation: dataToSend + fieldsUi.fieldValues
//   · META_KEYS strip — handshake meta no leaks como columnas
//   · E2E adapter→executor regression: 4 ops handshake-path validados end-to-end
//   · streamBatches + probeSize (preservados Fase 22.0)
//   · testConnection (preservado)
//   · Error paths: missing table, no data, invalid filter, network errors
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseExecutor } from './supabase.executor';
import { supabaseHandshakeAdapter } from '@/lib/handshake/adapters/supabase';
import type { ResolvedIdentity } from '@/lib/handshake/adapters/types';

const FAKE_CREDS: any = {
  host:        'https://abcdproject.supabase.co',
  serviceRole: 'eyJhbGciOiJIUzI1NiJ9.fake.signature',
};

// ─────────────────────── fetch mocking utilities ───────────────────────

interface FetchCall {
  url:     string;
  method:  string;
  headers: Record<string, string>;
  body?:   unknown;
}

let fetchLog: FetchCall[] = [];
let responseQueue: Array<{ status?: number; body?: unknown; headers?: Record<string, string>; throwError?: Error }> = [];
const realFetch = globalThis.fetch;

function makeRes(opts: { status?: number; body?: unknown; headers?: Record<string, string> } = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  return {
    ok:      status >= 200 && status < 300,
    status,
    statusText: status === 204 ? 'No Content' : status >= 400 ? 'Error' : 'OK',
    headers,
    json:    async () => opts.body ?? (status === 204 ? null : []),
    text:    async () => typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? ''),
  } as unknown as Response;
}

function installMockFetch() {
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const url    = typeof input === 'string' ? input : input?.url ?? String(input);
    const method = init.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (init.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v: string, k: string) => { headers[k] = v; });
      } else {
        for (const [k, v] of Object.entries(init.headers)) headers[k] = String(v);
      }
    }
    let body: unknown = init.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { /* leave as string */ }
    }
    fetchLog.push({ url, method, headers, body });

    const next = responseQueue.shift();
    if (!next) return makeRes({ body: [] });
    if (next.throwError) throw next.throwError;
    return makeRes(next);
  }) as any;
}

beforeEach(() => {
  fetchLog = [];
  responseQueue = [];
  installMockFetch();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('supabaseExecutor — metadata', () => {
  it('name is "Supabase"', () => {
    expect(supabaseExecutor.name).toBe('Supabase');
  });

  it('supports 6 operations', () => {
    expect(supabaseExecutor.supportedOperations).toEqual([
      'row:create', 'row:delete', 'row:get', 'row:getAll', 'row:update', 'row:upsert',
    ]);
  });

  it('supports 4 contracts', () => {
    expect(supabaseExecutor.supportedContracts).toEqual([
      'governed', 'reciprocal', 'inbound', 'outbound',
    ]);
  });

  it('default contracts match Fase 22.0 reclassification', () => {
    expect(supabaseExecutor.defaultContractPerOperation).toEqual({
      'row:create': 'reciprocal',
      'row:update': 'outbound',
      'row:upsert': 'outbound',
      'row:get':    'inbound',
      'row:getAll': 'inbound',
      'row:delete': 'governed',
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// dispatch — error paths
// ════════════════════════════════════════════════════════════════════

describe('execute dispatch', () => {
  it('returns error on unsupported operation', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'unknown', parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });

  it('returns error on unsupported resource', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'table', operation: 'create', parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });
});

// ════════════════════════════════════════════════════════════════════
// row:create — handshake path
// ════════════════════════════════════════════════════════════════════

describe('row:create handshake path', () => {
  it('POSTs to /<table> with apikey + Bearer headers', async () => {
    responseQueue.push({ body: [{ id: 99, email: 'a@b.com' }] });

    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', schema: 'public', useCustomSchema: false,
        useExactFieldNames: true,
        email: 'a@b.com', status: 'active',
        identityColumn: 'id', primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchLog).toHaveLength(1);
    const call = fetchLog[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe('https://abcdproject.supabase.co/rest/v1/users');
    expect(call.headers.apikey).toBe(FAKE_CREDS.serviceRole);
    expect(call.headers.Authorization).toBe(`Bearer ${FAKE_CREDS.serviceRole}`);
    expect(call.headers.Prefer).toBe('return=representation');
  });

  it('strips ALL meta keys from body — handshake hints not leaked as columns', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', schema: 'public', useCustomSchema: false,
        useExactFieldNames: true,
        identityColumn: 'id', primaryKey: 'id',
        cursor: 'whatever', limit: 100, offset: 0, returnAll: false,
        email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
    } as any);

    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'a@b.com' });
    expect(body.tableId).toBeUndefined();
    expect(body.identityColumn).toBeUndefined();
    expect(body.primaryKey).toBeUndefined();
    expect(body.cursor).toBeUndefined();
    expect(body.useExactFieldNames).toBeUndefined();
  });

  it('surfaces identityColumn + primaryKey on response envelope', async () => {
    responseQueue.push({ body: [{ id: 99, email: 'a@b.com' }] });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        email: 'a@b.com',
        identityColumn: 'id', primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res as any).identityColumn).toBe('id');
    expect((res as any).primaryKey).toBe('id');
  });

  it('omits identityColumn when params do not provide it (legacy mode)', async () => {
    responseQueue.push({ body: [{ uid: 'x' }] });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', dataToSend: 'autoMapInputData',
        email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect((res as any).identityColumn).toBeUndefined();
    expect((res as any).primaryKey).toBeUndefined();
  });

  it('sends Accept-Profile + Content-Profile when schema != public', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'objects', schema: 'storage', useCustomSchema: true,
        useExactFieldNames: true,
        name: 'file.txt',
      },
      credentials: FAKE_CREDS,
    } as any);

    const headers = fetchLog[0]!.headers;
    expect(headers['Accept-Profile']).toBe('storage');
    expect(headers['Content-Profile']).toBe('storage');
  });

  it('returns error when tableId missing', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: { useExactFieldNames: true, email: 'a@b.com' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/tableId is required/);
  });

  it('returns error when no data columns to send', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: { tableId: 'users', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/No data provided/);
  });

  it('propagates PostgREST 4xx error message', async () => {
    responseQueue.push({
      status: 400,
      headers: { 'content-type': 'application/json' },
      body: { message: 'duplicate key violates unique constraint' },
    });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: { tableId: 'users', useExactFieldNames: true, email: 'dup@x.com' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/duplicate key/);
  });
});

// ════════════════════════════════════════════════════════════════════
// row:update — handshake path with filterString
// ════════════════════════════════════════════════════════════════════

describe('row:update handshake path', () => {
  it('PATCHes to /<table>?<filterString>', async () => {
    responseQueue.push({ body: [{ id: 42, email: 'updated@x.com' }] });

    await supabaseExecutor.execute({
      resource: 'row', operation: 'update',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        filterType: 'string', filterString: 'id=eq.42',
        email: 'updated@x.com',
        primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);

    const call = fetchLog[0]!;
    expect(call.method).toBe('PATCH');
    expect(call.url).toBe('https://abcdproject.supabase.co/rest/v1/users?id=eq.42');
  });

  it('errors when filterString missing (defensive guard)', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'update',
      parameters: { tableId: 'users', useExactFieldNames: true, email: 'x@y.com' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Filter conditions are required/);
  });

  it('surfaces primaryKey hint on response envelope', async () => {
    responseQueue.push({ body: [{ id: 42 }] });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'update',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        filterType: 'string', filterString: 'id=eq.42',
        email: 'x@y.com', primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect((res as any).primaryKey).toBe('id');
  });

  it('strips primaryKey from body — does not leak as column', async () => {
    responseQueue.push({ body: [{ id: 42 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'update',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        filterType: 'string', filterString: 'id=eq.42',
        email: 'x@y.com', primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'x@y.com' });
    expect(body.primaryKey).toBeUndefined();
  });

  it('errors when no SET data after stripping meta', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'update',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        filterType: 'string', filterString: 'id=eq.42',
        primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/No data provided/);
  });
});

// ════════════════════════════════════════════════════════════════════
// row:upsert — handshake path with onConflict
// ════════════════════════════════════════════════════════════════════

describe('row:upsert handshake path', () => {
  it('POSTs with Prefer: resolution=merge-duplicates + on_conflict query', async () => {
    responseQueue.push({ body: [{ id: 1, email: 'a@b.com' }] });

    await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        onConflict: 'email',
        email: 'a@b.com', status: 'x',
      },
      credentials: FAKE_CREDS,
    } as any);

    const call = fetchLog[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe('https://abcdproject.supabase.co/rest/v1/users?on_conflict=email');
    expect(call.headers.Prefer).toBe('return=representation,resolution=merge-duplicates');
  });

  it('omits on_conflict query when not provided', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: { tableId: 'users', useExactFieldNames: true, email: 'a@b.com' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toBe('https://abcdproject.supabase.co/rest/v1/users');
  });

  it('accepts snake_case on_conflict alias (paridad orquestador)', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: { tableId: 'users', useExactFieldNames: true, email: 'a@b.com', on_conflict: 'email' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('on_conflict=email');
  });

  it('encodeURIComponent on_conflict comma-separated', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: { tableId: 'users', useExactFieldNames: true, email: 'a@b.com', onConflict: 'email,org_id' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('on_conflict=email%2Corg_id');
  });

  it('strips on_conflict + onConflict from body', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        onConflict: 'email', on_conflict: 'email',
        email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
    } as any);
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'a@b.com' });
    expect(body.onConflict).toBeUndefined();
    expect(body.on_conflict).toBeUndefined();
  });

  it('surfaces handshake hints', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: { tableId: 'users', useExactFieldNames: true, email: 'a@b.com', primaryKey: 'id' },
      credentials: FAKE_CREDS,
    } as any);
    expect((res as any).primaryKey).toBe('id');
  });
});

// ════════════════════════════════════════════════════════════════════
// row:get — handshake path with filterString
// ════════════════════════════════════════════════════════════════════

describe('row:get handshake path', () => {
  it('GETs with select=*&<filter>&limit=1', async () => {
    responseQueue.push({ body: [{ id: 42, email: 'x@y.com' }] });

    await supabaseExecutor.execute({
      resource: 'row', operation: 'get',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        filterType: 'string', filterString: 'id=eq.42',
        primaryKey: 'id',
      },
      credentials: FAKE_CREDS,
    } as any);

    const call = fetchLog[0]!;
    expect(call.method).toBe('GET');
    expect(call.url).toContain('/users?select=*');
    expect(call.url).toContain('id=eq.42');
    expect(call.url).toContain('limit=1');
  });

  it('returns single object (not array) when row exists', async () => {
    responseQueue.push({ body: [{ id: 42, email: 'x@y.com' }] });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'get',
      parameters: { tableId: 'users', filterType: 'string', filterString: 'id=eq.42' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ id: 42, email: 'x@y.com' });
    expect(Array.isArray(res.data)).toBe(false);
  });

  it('returns null data when no rows match', async () => {
    responseQueue.push({ body: [] });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'get',
      parameters: { tableId: 'users', filterType: 'string', filterString: 'id=eq.999' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.data).toBeNull();
  });

  it('errors when tableId missing', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'get',
      parameters: { filterType: 'string', filterString: 'id=eq.1' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/tableId is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// row:getAll — three pagination paths
// ════════════════════════════════════════════════════════════════════

describe('row:getAll legacy limit-only mode', () => {
  it('appends &limit=N to URL', async () => {
    responseQueue.push({ body: [{ id: 1 }, { id: 2 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', limit: 50 },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('&limit=50');
  });

  it('defaults to limit=50 when not provided', async () => {
    responseQueue.push({ body: [] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('&limit=50');
  });
});

describe('row:getAll handshake cursor mode (offset+limit)', () => {
  it('uses Range header for single-page fetch and surfaces meta.offset', async () => {
    responseQueue.push({
      body: [{ id: 100 }, { id: 101 }, { id: 102 }],
      headers: { 'content-range': '100-102/12345', 'content-type': 'application/json' },
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', useExactFieldNames: true, offset: 100, limit: 100 },
      credentials: FAKE_CREDS,
    } as any);

    const call = fetchLog[0]!;
    expect(call.headers.Range).toBe('100-199');
    expect(call.headers['Range-Unit']).toBe('items');
    expect(call.headers.Prefer).toBe('count=exact');

    expect(res.success).toBe(true);
    expect(res.data).toHaveLength(3);
    expect(res.meta).toEqual({ offset: 100, count: 3, total: 12345, nextOffset: 103 });
  });

  it('emits nextOffset when more rows remain', async () => {
    responseQueue.push({
      body: [{ id: 1 }, { id: 2 }],
      headers: { 'content-range': '0-1/100', 'content-type': 'application/json' },
    });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', offset: 0, limit: 2 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.nextOffset).toBe(2);
  });

  it('omits nextOffset when end of dataset reached (offset + count === total)', async () => {
    responseQueue.push({
      body: [{ id: 99 }],
      headers: { 'content-range': '99-99/100', 'content-type': 'application/json' },
    });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', offset: 99, limit: 50 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.nextOffset).toBeUndefined();
    expect(res.meta?.total).toBe(100);
  });

  it('omits nextOffset when zero rows returned', async () => {
    responseQueue.push({
      body: [],
      headers: { 'content-range': '*/0', 'content-type': 'application/json' },
    });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', offset: 0, limit: 50 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.nextOffset).toBeUndefined();
  });

  it('omits total when Content-Range header missing', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', offset: 0, limit: 100 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.total).toBeUndefined();
    // nextOffset still emitted because items > 0 and total unknown
    expect(res.meta?.nextOffset).toBe(1);
  });

  it('returns error on PostgREST 4xx', async () => {
    responseQueue.push({ status: 401, body: 'unauthorized' });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', offset: 0, limit: 100 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/401/);
  });

  it('passes through filterString in URL', async () => {
    responseQueue.push({
      body: [],
      headers: { 'content-range': '0-0/0', 'content-type': 'application/json' },
    });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: {
        tableId: 'users', offset: 0, limit: 50,
        filterType: 'string', filterString: 'status=eq.active',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('status=eq.active');
  });
});

describe('row:getAll returnAll legacy mode', () => {
  it('paginates using Range header until rows < pageSize', async () => {
    // Page 1 (1000 rows) → continue
    responseQueue.push({
      body: Array.from({ length: 1000 }, (_, i) => ({ id: i })),
      headers: { 'content-type': 'application/json' },
    });
    // Page 2 (500 rows) → stop
    responseQueue.push({
      body: Array.from({ length: 500 }, (_, i) => ({ id: 1000 + i })),
      headers: { 'content-type': 'application/json' },
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', returnAll: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(Array.isArray(res.data) ? res.data.length : 0).toBe(1500);
    expect(res.meta?.total).toBe(1500);
    expect(fetchLog).toHaveLength(2);
    expect(fetchLog[0]!.headers.Range).toBe('0-999');
    expect(fetchLog[1]!.headers.Range).toBe('1000-1999');
  });

  it('aborts on error mid-pagination', async () => {
    responseQueue.push({
      body: Array.from({ length: 1000 }, (_, i) => ({ id: i })),
      headers: { 'content-type': 'application/json' },
    });
    // 503 is retryable → exhaust retry budget (maxAttempts = 5)
    for (let i = 0; i < 5; i++) {
      responseQueue.push({ status: 503, body: 'service unavailable' });
    }
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users', returnAll: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// row:delete — governed (legacy direct)
// ════════════════════════════════════════════════════════════════════

describe('row:delete', () => {
  it('DELETEs to /<table>?<filterString>', async () => {
    responseQueue.push({ status: 204 });
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'delete',
      parameters: { tableId: 'users', filterType: 'string', filterString: 'id=eq.42' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(fetchLog[0]!.method).toBe('DELETE');
    expect(fetchLog[0]!.url).toBe('https://abcdproject.supabase.co/rest/v1/users?id=eq.42');
  });

  it('errors without filterString (no DELETE * safety)', async () => {
    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'delete',
      parameters: { tableId: 'users' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Filter conditions are required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy mode preservation — n8n descriptor shape
// ════════════════════════════════════════════════════════════════════

describe('legacy n8n shape preservation', () => {
  it('autoMapInputData strips meta keys identically to handshake', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', dataToSend: 'autoMapInputData',
        inputsToIgnore: 'extraneous',
        email: 'a@b.com', extraneous: 'remove me',
      },
      credentials: FAKE_CREDS,
    } as any);
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'a@b.com' });
  });

  it('defineBelow reads fieldsUi.fieldValues array', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', dataToSend: 'defineBelow',
        fieldsUi: { fieldValues: [
          { fieldId: 'email', fieldValue: 'a@b.com' },
          { fieldId: 'status', fieldValue: 'active' },
        ]},
      },
      credentials: FAKE_CREDS,
    } as any);
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'a@b.com', status: 'active' });
  });

  it('manual filter type builds &col=op.value composite', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: {
        tableId: 'users', limit: 10,
        filterType: 'manual', matchType: 'allFilters',
        filters: { conditions: [
          { keyName: 'status', condition: 'eq', keyValue: 'active' },
          { keyName: 'org_id', condition: 'eq', keyValue: '5' },
        ]},
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('status=eq.active');
    expect(fetchLog[0]!.url).toContain('org_id=eq.5');
  });

  it('manual matchType=anyFilter wraps conditions in or()', async () => {
    responseQueue.push({ body: [] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: {
        tableId: 'users', limit: 10,
        filterType: 'manual', matchType: 'anyFilter',
        filters: { conditions: [
          { keyName: 'a', condition: 'eq', keyValue: '1' },
          { keyName: 'b', condition: 'eq', keyValue: '2' },
        ]},
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toMatch(/or=\(a=eq\.1,b=eq\.2\)/);
  });
});

// ════════════════════════════════════════════════════════════════════
// E2E adapter→executor regression (lección 16.6 M.2 desde día 1)
// ════════════════════════════════════════════════════════════════════

const SNAPSHOT_USERS: any = {
  resource: 'row',
  schema:   'public',
  table:    { name: 'users', schema: 'public', tableType: 'BASE TABLE' },
  columns: [
    { name: 'id', ordinalPosition: 1, dataType: 'bigint', nativeType: 'supabase:bigint',
      rawFormat: 'bigint', rawType: 'integer', nullable: false,
      isIdentity: true, isPrimaryKey: true, isForeignKey: false },
    { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'supabase:varchar',
      rawFormat: 'character varying', rawType: 'string', nullable: false,
      characterMaxLength: 255,
      isIdentity: false, isPrimaryKey: false, isForeignKey: false },
    { name: 'status', ordinalPosition: 3, dataType: 'text', nativeType: 'supabase:text',
      rawFormat: 'text', rawType: 'string', nullable: false,
      isIdentity: false, isPrimaryKey: false, isForeignKey: false },
  ],
  primaryKey: ['id'],
  identityColumn: 'id',
  host: 'abcdproject.supabase.co',
};

describe('E2E adapter→executor regression', () => {
  it('row:create — adapter assemble → executor → identity in envelope', async () => {
    responseQueue.push({ body: [{ id: 99, email: 'a@b.com', status: 'active' }] });

    const params = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: 'active' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: supabaseHandshakeAdapter.actionProfile('row', 'create'),
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res as any).identityColumn).toBe('id');
    expect((res as any).primaryKey).toBe('id');

    // Body should NOT contain meta keys
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'a@b.com', status: 'active' });

    // Adapter parser can extract identity from envelope hint
    const parsed = supabaseHandshakeAdapter.parseResponse(
      res, supabaseHandshakeAdapter.actionProfile('row', 'create'),
    );
    expect(parsed[0]!.identity).toEqual({ externalId: '99' });
    expect(parsed[0]!.fields._externalId).toBe('99');
  });

  it('row:update — adapter assemble (PK filter) → executor → row patched', async () => {
    responseQueue.push({ body: [{ id: 42, email: 'updated@x.com', status: 'active' }] });

    const params = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'updated@x.com' },
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: supabaseHandshakeAdapter.actionProfile('row', 'update'),
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchLog[0]!.url).toContain('id=eq.42');
    expect(fetchLog[0]!.method).toBe('PATCH');
  });

  it('row:upsert — adapter (default on_conflict from PK) → executor → POST /users?on_conflict=id', async () => {
    responseQueue.push({ body: [{ id: 1, email: 'a@b.com' }] });

    const params = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: 'active' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: supabaseHandshakeAdapter.actionProfile('row', 'upsert'),
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'upsert',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchLog[0]!.url).toContain('on_conflict=id');
    expect(fetchLog[0]!.headers.Prefer).toMatch(/resolution=merge-duplicates/);
  });

  it('row:getAll — adapter (cursor) → executor (handshake mode) → cursor extracted from meta', async () => {
    responseQueue.push({
      body: [{ id: 1 }, { id: 2 }, { id: 3 }],
      headers: { 'content-range': '0-2/100', 'content-type': 'application/json' },
    });

    const profile = supabaseHandshakeAdapter.actionProfile('row', 'getAll');
    const params = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { limit: 3 },
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile,
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'getAll',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.nextOffset).toBe(3);
    expect(fetchLog[0]!.headers.Range).toBe('0-2');

    const cursor = supabaseHandshakeAdapter.extractContinuationToken!(res, profile);
    expect(cursor).not.toBeNull();
    const decoded = JSON.parse(cursor!);
    expect(decoded).toEqual({ k: 'offset', v: 3, s: 'supabase' });
  });

  it('row:get — adapter (PK filter) → executor → single row', async () => {
    responseQueue.push({ body: [{ id: 42, email: 'x@y.com', status: 'active' }] });

    const params = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: supabaseHandshakeAdapter.actionProfile('row', 'get'),
    });

    const res = await supabaseExecutor.execute({
      resource: 'row', operation: 'get',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual({ id: 42, email: 'x@y.com', status: 'active' });
    expect(fetchLog[0]!.url).toContain('id=eq.42');
    expect(fetchLog[0]!.url).toContain('limit=1');
  });
});

// ════════════════════════════════════════════════════════════════════
// streamBatches — preserved Fase 22.0
// ════════════════════════════════════════════════════════════════════

describe('streamBatches', () => {
  it('throws for non-row:getAll request', async () => {
    const gen = supabaseExecutor.streamBatches!(
      { resource: 'row', operation: 'create', parameters: {}, credentials: FAKE_CREDS } as any,
      { pageSize: 100 } as any,
    );
    await expect(gen.next()).rejects.toThrow(/streamBatches supports only row:getAll/);
  });

  it('paginates yielding batches with total from Content-Range', async () => {
    responseQueue.push({
      body: [{ id: 1 }, { id: 2 }],
      headers: { 'content-range': '0-1/5', 'content-type': 'application/json' },
    });
    responseQueue.push({
      body: [{ id: 3 }, { id: 4 }],
      headers: { 'content-range': '2-3/5', 'content-type': 'application/json' },
    });
    responseQueue.push({
      body: [{ id: 5 }],
      headers: { 'content-range': '4-4/5', 'content-type': 'application/json' },
    });

    const batches: any[] = [];
    const gen = supabaseExecutor.streamBatches!(
      { resource: 'row', operation: 'getAll',
        parameters: { tableId: 'users' }, credentials: FAKE_CREDS } as any,
      { pageSize: 2 } as any,
    );
    for await (const b of gen) batches.push(b);

    expect(batches).toHaveLength(3);
    expect(batches[0].items).toHaveLength(2);
    expect(batches[0].total).toBe(5);
    expect(batches[2].hasMore).toBe(false);
  });

  it('throws when tableId missing', async () => {
    const gen = supabaseExecutor.streamBatches!(
      { resource: 'row', operation: 'getAll', parameters: {}, credentials: FAKE_CREDS } as any,
      { pageSize: 100 } as any,
    );
    await expect(gen.next()).rejects.toThrow(/tableId is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// probeSize — preserved Fase 22.0
// ════════════════════════════════════════════════════════════════════

describe('probeSize', () => {
  it('returns total from HEAD Content-Range', async () => {
    responseQueue.push({
      body: '',
      headers: { 'content-range': '0-0/12345', 'content-type': 'application/json' },
    });
    const r = await supabaseExecutor.probeSize!({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users' }, credentials: FAKE_CREDS,
    } as any);
    expect(r.total).toBe(12345);
  });

  it('returns null total when not row:getAll', async () => {
    const r = await supabaseExecutor.probeSize!({
      resource: 'row', operation: 'create',
      parameters: { tableId: 'users' }, credentials: FAKE_CREDS,
    } as any);
    expect(r.total).toBeNull();
  });

  it('returns null total when tableId missing', async () => {
    const r = await supabaseExecutor.probeSize!({
      resource: 'row', operation: 'getAll',
      parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(r.total).toBeNull();
  });

  it('returns null when Content-Range missing', async () => {
    responseQueue.push({ body: '' });
    const r = await supabaseExecutor.probeSize!({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users' }, credentials: FAKE_CREDS,
    } as any);
    expect(r.total).toBeNull();
  });

  it('returns null on network error', async () => {
    for (let i = 0; i < 5; i++) {
      responseQueue.push({ throwError: new Error('ENOTFOUND') });
    }
    const r = await supabaseExecutor.probeSize!({
      resource: 'row', operation: 'getAll',
      parameters: { tableId: 'users' }, credentials: FAKE_CREDS,
    } as any);
    expect(r.total).toBeNull();
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on 200', async () => {
    responseQueue.push({ body: { swagger: '2.0' } });
    const r = await supabaseExecutor.testConnection!(FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('returns failure on 401', async () => {
    responseQueue.push({ status: 401, body: 'unauthorized' });
    const r = await supabaseExecutor.testConnection!(FAKE_CREDS);
    expect(r.success).toBe(false);
  });

  it('returns failure on network error', async () => {
    // Network errors retry → exhaust retry budget (maxAttempts = 5)
    for (let i = 0; i < 5; i++) {
      responseQueue.push({ throwError: new Error('ECONNREFUSED') });
    }
    const r = await supabaseExecutor.testConnection!(FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/ECONNREFUSED/);
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// META_KEYS strip cross-op coverage
// ════════════════════════════════════════════════════════════════════

describe('META_KEYS strip — cross-op coverage', () => {
  it('strips returnAll/cursor/limit/offset from create body', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', useExactFieldNames: true,
        returnAll: true, cursor: 'token', limit: 100, offset: 50,
        email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
    } as any);
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ email: 'a@b.com' });
  });

  it('strips dataToSend/inputsToIgnore/fieldsUi from create body', async () => {
    responseQueue.push({ body: [{ id: 1 }] });
    await supabaseExecutor.execute({
      resource: 'row', operation: 'create',
      parameters: {
        tableId: 'users', dataToSend: 'autoMapInputData',
        inputsToIgnore: '', fieldsUi: { fieldValues: [] },
        email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
    } as any);
    const body = fetchLog[0]!.body as Record<string, unknown>;
    expect(body.dataToSend).toBeUndefined();
    expect(body.inputsToIgnore).toBeUndefined();
    expect(body.fieldsUi).toBeUndefined();
    expect(body).toEqual({ email: 'a@b.com' });
  });
});
