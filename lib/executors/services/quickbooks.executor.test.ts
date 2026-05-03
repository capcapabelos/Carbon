// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/quickbooks.executor.test.ts — Fase 20.4
//
// Cubre:
//   · supportedOperations + defaultContractPerOperation (42 legacy + 23 handshake)
//   · Handshake-driven dispatch (TitleCase entity + create/update/list)
//   · Identity Path A capture (response.<Entity>.Id → meta.externalId)
//   · Idempotency-Key UUID v4 header en POST/PUT
//   · Legacy contract gating (lección 17.6 B.2 desde día 1)
//   · 3 E2E adapter→executor regression tests (lección 16.6 M.2 desde día 1)
//   · testConnection happy + error paths
//   · QBO Fault parsing
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { quickbooksExecutor } from './quickbooks.executor';

const FAKE_CREDS: any = {
  accessToken: 'oauth-token-x',
  realmId:     '1234567890',
  environment: 'production',
};
const FAKE_SANDBOX: any = { ...FAKE_CREDS, environment: 'sandbox' };

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

interface FetchCallCapture {
  url:    string;
  method: string;
  headers: Record<string, string>;
  body?:  unknown;
}

let fetchCalls: FetchCallCapture[] = [];
let fetchQueue: MockResponseInit[] = [];

function makeFetchSpy() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    const rawHeaders = init?.headers as Record<string, string> | undefined;
    if (rawHeaders) {
      for (const [k, v] of Object.entries(rawHeaders)) headers[k] = String(v);
    }
    let parsedBody: unknown;
    if (init?.body) {
      try { parsedBody = JSON.parse(String(init.body)); } catch { parsedBody = init.body; }
    }
    fetchCalls.push({
      url:     String(url),
      method:  String(init?.method ?? 'GET'),
      headers,
      body:    parsedBody,
    });
    const next = fetchQueue.shift();
    return makeRes(next ?? { status: 200, body: {} });
  });
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  fetchCalls = [];
  fetchQueue = [];
  globalThis.fetch = makeFetchSpy() as any;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// Catalog (supportedOperations + defaultContractPerOperation)
// ════════════════════════════════════════════════════════════════════

describe('quickbooksExecutor catalog', () => {
  it('exposes 42 legacy + 23 handshake operations', () => {
    const ops = quickbooksExecutor.supportedOperations!;
    expect(ops.length).toBe(65);
    // Legacy (lowercase)
    expect(ops).toContain('bill:create');
    expect(ops).toContain('customer:get');
    expect(ops).toContain('transaction:getReport');
    // Handshake (TitleCase)
    expect(ops).toContain('Bill:create');
    expect(ops).toContain('Customer:list');
    expect(ops).toContain('Vendor:update');
    expect(ops).toContain('Item:list');
    expect(ops).toContain('Purchase:list');
  });

  it('handshake catalog excludes :create/update for read-only entities (Item, Purchase)', () => {
    const ops = quickbooksExecutor.supportedOperations;
    expect(ops).not.toContain('Item:create');
    expect(ops).not.toContain('Item:update');
    expect(ops).not.toContain('Purchase:create');
    expect(ops).not.toContain('Purchase:update');
  });

  it('handshake contracts map correctly', () => {
    const map = quickbooksExecutor.defaultContractPerOperation!;
    expect(map['Bill:create']).toBe('reciprocal');
    expect(map['Customer:update']).toBe('outbound');
    expect(map['Invoice:list']).toBe('inbound');
    expect(map['Item:list']).toBe('inbound');
    expect(map['Vendor:create']).toBe('reciprocal');
  });

  it('legacy 9 get singletons + getReport are governed (Fase 20.0 reclassification)', () => {
    const map = quickbooksExecutor.defaultContractPerOperation!;
    for (const k of ['bill:get', 'customer:get', 'employee:get', 'estimate:get', 'invoice:get',
                     'item:get', 'payment:get', 'purchase:get', 'vendor:get', 'transaction:getReport']) {
      expect(map[k]).toBe('governed');
    }
  });

  it('supportedContracts include the 4 standard kinds', () => {
    expect(quickbooksExecutor.supportedContracts).toEqual(['governed', 'reciprocal', 'inbound', 'outbound']);
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake dispatch — entity:create
// ════════════════════════════════════════════════════════════════════

describe('handshake Customer:create', () => {
  it('POST /customer with body + Idempotency-Key UUID v4', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '99', SyncToken: '0', DisplayName: 'Acme' } } });

    const res = await quickbooksExecutor.execute({
      resource:   'Customer',
      operation:  'create',
      parameters: {
        resource:  'Customer',
        operation: 'create',
        realmId:   '1234567890',
        method:    'POST',
        path:      '/customer',
        body:      { DisplayName: 'Acme' },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toContain('/v3/company/1234567890/customer');
    expect(fetchCalls[0]!.body).toEqual({ DisplayName: 'Acme' });

    // Idempotency-Key + Intuit-TID headers (UUID v4)
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(fetchCalls[0]!.headers['Intuit-TID']).toBe(fetchCalls[0]!.headers['Idempotency-Key']);
    expect(fetchCalls[0]!.headers.Authorization).toBe('Bearer oauth-token-x');
  });

  it('captures Path A externalId from response.<Entity>.Id', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '99', DisplayName: 'X' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.externalId).toBe('99');
    expect(res.meta?.entity).toBe('Customer');
  });

  it('handles numeric Id by stringifying', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: 99, DisplayName: 'X' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.externalId).toBe('99');
  });

  it('different Idempotency-Key per call (UUID v4 fresh)', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '1' } } });
    fetchQueue.push({ status: 200, body: { Customer: { Id: '2' } } });

    await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'A' } },
      credentials: FAKE_CREDS,
    } as any);
    await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'B' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.headers['Idempotency-Key'])
      .not.toBe(fetchCalls[1]!.headers['Idempotency-Key']);
  });

  it('fails when path is missing', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { body: { DisplayName: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/path is required/);
  });

  it('fails when body is missing', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { path: '/customer' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/body is required/);
  });

  it('surfaces QBO Fault on error response', async () => {
    fetchQueue.push({
      status: 400,
      body: { Fault: { Error: [{ Message: 'Required field missing', Detail: 'DisplayName' }] } },
    });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: {} },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Required field missing/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake dispatch — entity:update
// ════════════════════════════════════════════════════════════════════

describe('handshake Customer:update', () => {
  it('POST /customer?operation=update with sparse=true body + Idempotency-Key', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '99', SyncToken: '6', DisplayName: 'Renamed' } } });

    const res = await quickbooksExecutor.execute({
      resource:  'Customer',
      operation: 'update',
      parameters: {
        resource:  'Customer',
        operation: 'update',
        realmId:   '1234567890',
        method:    'POST',
        path:      '/customer',
        qs:        'operation=update',
        body:      { Id: '99', SyncToken: '5', sparse: true, DisplayName: 'Renamed' },
        sparse:    true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toContain('/v3/company/1234567890/customer?operation=update');
    expect(fetchCalls[0]!.body).toEqual({ Id: '99', SyncToken: '5', sparse: true, DisplayName: 'Renamed' });
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toBeTruthy();
  });

  it('surfaces new SyncToken in meta.syncToken (chained updates)', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '99', SyncToken: '6' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'update',
      parameters: { resource: 'Customer', operation: 'update', realmId: '1234567890',
                    method: 'POST', path: '/customer', qs: 'operation=update',
                    body: { Id: '99', SyncToken: '5', sparse: true } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.syncToken).toBe('6');
    expect(res.meta?.externalId).toBe('99');
  });

  it('surfaces stale SyncToken QBO error', async () => {
    fetchQueue.push({
      status: 400,
      body: { Fault: { Error: [{ Message: 'Stale Object Error',
                                  Detail: 'SyncToken provided is older than current.' }] } },
    });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'update',
      parameters: { resource: 'Customer', operation: 'update', realmId: '1234567890',
                    method: 'POST', path: '/customer', qs: 'operation=update',
                    body: { Id: '99', SyncToken: '0', sparse: true } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Stale Object Error/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake dispatch — entity:list
// ════════════════════════════════════════════════════════════════════

describe('handshake Customer:list', () => {
  it('GET /query with QBQL', async () => {
    fetchQueue.push({
      status: 200,
      body: { QueryResponse: {
        Customer: [{ Id: '1', DisplayName: 'A' }, { Id: '2', DisplayName: 'B' }],
        startPosition: 1, maxResults: 100,
      }, time: '2026-04-29T10:00:00.000Z' },
    });

    const res = await quickbooksExecutor.execute({
      resource:  'Customer',
      operation: 'list',
      parameters: {
        resource:  'Customer',
        operation: 'list',
        realmId:   '1234567890',
        method:    'GET',
        path:      '/query',
        qs:        `query=${encodeURIComponent('SELECT * FROM Customer STARTPOSITION 1 MAXRESULTS 100')}`,
        qbql:      'SELECT * FROM Customer STARTPOSITION 1 MAXRESULTS 100',
        startPosition: 1,
        maxResults: 100,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('GET');
    expect(fetchCalls[0]!.url).toContain('/v3/company/1234567890/query?query=');
    expect(fetchCalls[0]!.url).toContain(encodeURIComponent('SELECT * FROM Customer'));
    expect(res.meta?.entity).toBe('Customer');
    expect(res.meta?.startPosition).toBe(1);
    expect(res.meta?.maxResults).toBe(100);
  });

  it('does NOT include Idempotency-Key on GET (read-only)', async () => {
    fetchQueue.push({ status: 200, body: { QueryResponse: { Customer: [] } } });

    await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { resource: 'Customer', operation: 'list', realmId: '1234567890',
                    method: 'GET', path: '/query',
                    qs: `query=${encodeURIComponent('SELECT * FROM Customer')}`,
                    qbql: 'SELECT * FROM Customer' },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.headers['Idempotency-Key']).toBeUndefined();
    expect(fetchCalls[0]!.headers['Intuit-TID']).toBeUndefined();
  });

  it('fails when path is missing', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { qs: 'query=...' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/path is required/);
  });

  it('fails when qs is missing', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { path: '/query' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/qs.*required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Sandbox vs Production routing
// ════════════════════════════════════════════════════════════════════

describe('environment routing', () => {
  it('production URL when environment=production', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '1' } } });

    await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.url).toContain('quickbooks.api.intuit.com');
    expect(fetchCalls[0]!.url).not.toContain('sandbox-');
  });

  it('sandbox URL when environment=sandbox', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '1' } } });

    await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: FAKE_SANDBOX,
    } as any);

    expect(fetchCalls[0]!.url).toContain('sandbox-quickbooks.api.intuit.com');
  });
});

// ════════════════════════════════════════════════════════════════════
// Defensive: realmId / accessToken validation
// ════════════════════════════════════════════════════════════════════

describe('defensive validation', () => {
  it('rejects missing realmId', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: { accessToken: 'tok' },
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/realmId/);
  });

  it('rejects invalid realmId (non-numeric)', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: { accessToken: 'tok', realmId: 'abc-123' },
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/realmId/);
  });

  it('rejects missing access token', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: { realmId: '1234567890' },
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/access token/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy contract gating (lección 17.6 B.2 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('legacy contract gating', () => {
  it('blocks bill:get without contract=governed', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'bill', operation: 'get',
      parameters: { billId: '1' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
    expect(res.error).toMatch(/handshake-driven equivalent/);
  });

  it('blocks transaction:getReport without contract=governed', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'transaction', operation: 'getReport',
      parameters: { filters: {} },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
  });

  it('blocks invoice:send without contract=governed', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'invoice', operation: 'send',
      parameters: { invoiceId: '1', email: 'x@y.com' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
  });

  it('allows bill:get when contract=governed', async () => {
    fetchQueue.push({ status: 200, body: { Bill: { Id: '1' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'bill', operation: 'get',
      parameters: { billId: '1' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(true);
  });

  it('allows transaction:getReport when contract=governed', async () => {
    fetchQueue.push({ status: 200, body: { rows: [] } });

    const res = await quickbooksExecutor.execute({
      resource: 'transaction', operation: 'getReport',
      parameters: { filters: { customer: '1' } },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.url).toContain('/reports/TransactionList?customer=1');
  });

  it('handshake ops bypass legacy gate (no contract specified)', async () => {
    fetchQueue.push({ status: 200, body: { Customer: { Id: '1' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create', realmId: '1234567890',
                    method: 'POST', path: '/customer', body: { DisplayName: 'X' } },
      credentials: FAKE_CREDS,
      // No contract specified
    } as any);
    expect(res.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on 200 + CompanyInfo', async () => {
    fetchQueue.push({ status: 200, body: { CompanyInfo: { CompanyName: 'Acme' } } });

    const res = await quickbooksExecutor.testConnection!(FAKE_CREDS);
    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.url).toContain('/v3/company/1234567890/companyinfo/1234567890');
  });

  it('returns error on missing realmId', async () => {
    const res = await quickbooksExecutor.testConnection!({ accessToken: 'tok' } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/realmId/);
  });

  it('returns error on missing access token', async () => {
    const res = await quickbooksExecutor.testConnection!({ realmId: '1234567890' } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/access token/);
  });

  it('returns error on QBO 401', async () => {
    fetchQueue.push({
      status: 401,
      body: { Fault: { Error: [{ Message: 'Invalid token' }] } },
    });
    const res = await quickbooksExecutor.testConnection!(FAKE_CREDS);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Invalid token/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported ops
// ════════════════════════════════════════════════════════════════════

describe('unsupported operations', () => {
  it('returns error for unknown handshake entity', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'Account', operation: 'create',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });

  it('returns error for unknown legacy operation when governed', async () => {
    const res = await quickbooksExecutor.execute({
      resource: 'bill', operation: 'archive',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });
});

// ════════════════════════════════════════════════════════════════════
// M.2 regression — adapter → executor end-to-end (lección 16.6 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('M.2 regression: adapter → executor end-to-end', () => {
  it('Customer:create — adapter output executes POST + Path A capture', async () => {
    const { quickbooksHandshakeAdapter } = await import('@/lib/handshake/adapters/quickbooks');
    const snap = await quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Customer' });
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const params = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snap.serviceData,
      resolvedOutbound:      { DisplayName: 'Acme Corp' },
      identity:              { kind: 'none' },
      profile,
    });

    fetchQueue.push({ status: 200, body: { Customer: { Id: '99', SyncToken: '0', DisplayName: 'Acme Corp' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toContain('/v3/company/1234567890/customer');
    expect(fetchCalls[0]!.body).toEqual({ DisplayName: 'Acme Corp' });
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toMatch(/^[0-9a-f]{8}-/);
    expect(res.meta?.externalId).toBe('99');

    // adapter parseResponse extracts the same Path A
    const parsed = quickbooksHandshakeAdapter.parseResponse(res.data, profile);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].fields._externalId).toBe('99');
    expect(parsed[0].identity).toEqual({ externalId: '99' });
  });

  it('Customer:update — adapter output executes sparse POST + new SyncToken', async () => {
    const { quickbooksHandshakeAdapter } = await import('@/lib/handshake/adapters/quickbooks');
    const snap = await quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Customer' });
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    const params = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snap.serviceData,
      resolvedOutbound:      { SyncToken: '5', DisplayName: 'Renamed' },
      identity:              { kind: 'externalId', value: '99', serviceField: 'Id' },
      profile,
    });

    fetchQueue.push({ status: 200, body: { Customer: { Id: '99', SyncToken: '6', DisplayName: 'Renamed' } } });

    const res = await quickbooksExecutor.execute({
      resource: 'Customer', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toContain('/v3/company/1234567890/customer?operation=update');
    expect(fetchCalls[0]!.body).toEqual({
      Id: '99', SyncToken: '5', sparse: true, DisplayName: 'Renamed',
    });
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toBeTruthy();
    expect(res.meta?.syncToken).toBe('6');
    expect(res.meta?.externalId).toBe('99');
  });

  it('Bill:list — adapter output executes GET /query + cursor round-trip', async () => {
    const { quickbooksHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/quickbooks');
    const snap = await quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Bill' });
    const profile = quickbooksHandshakeAdapter.actionProfile('Bill', 'list');
    const params = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snap.serviceData,
      resolvedOutbound:      {},
      identity:              { kind: 'insertOnly' },
      profile,
      continuationToken:     encodeCursor({ p: 51, l: 50 }),
    });

    fetchQueue.push({
      status: 200,
      body: { QueryResponse: {
        Bill: Array.from({ length: 50 }, (_, i) => ({ Id: String(51 + i) })),
        startPosition: 51, maxResults: 50,
      } },
    });

    const res = await quickbooksExecutor.execute({
      resource: 'Bill', operation: 'list',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('GET');
    expect(fetchCalls[0]!.url).toContain(encodeURIComponent('STARTPOSITION 51 MAXRESULTS 50'));
    expect(res.meta?.entity).toBe('Bill');
    expect(res.meta?.startPosition).toBe(51);

    // Adapter extractContinuationToken can encode next cursor (round-trip)
    const next = quickbooksHandshakeAdapter.extractContinuationToken!(res.data, profile);
    expect(next).not.toBeNull();
    const { decodeCursor } = await import('@/lib/handshake/adapters/quickbooks');
    const decoded = decodeCursor(next!);
    expect(decoded?.p).toBe(101);
    expect(decoded?.l).toBe(50);
    expect(decoded?.s).toBe('qbo');
  });
});
