// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/stripe.executor.test.ts — Fase 21.4
//
// Cubre:
//   · supportedOperations + defaultContractPerOperation (24 legacy + 11 handshake)
//   · Handshake-driven dispatch (TitleCase entity + create/update/list)
//   · Identity Path A capture (response.id → meta.externalId)
//   · Idempotency-Key UUID v4 header en POST/PUT
//   · Stripe-Version header pinning
//   · Optional Stripe-Account header (Connect)
//   · Form-urlencoded body encoding (paridad adapter)
//   · Legacy contract gating (lección 17.6 B.2)
//   · 3 E2E adapter→executor regression tests (lección 16.6 M.2)
//   · testConnection happy + error paths
//   · Stripe error envelope parsing
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stripeExecutor } from './stripe.executor';

const FAKE_CREDS: any = {
  secretKey: 'sk_test_abcdef0123456789',
};
const FAKE_LIVE: any = {
  secretKey: 'sk_live_abcdef0123456789',
};
const FAKE_CONNECT: any = {
  secretKey: 'sk_test_abcdef0123456789',
  stripeAccountId: 'acct_1ABCdefGHIjklMNO',
};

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
  url:     string;
  method:  string;
  headers: Record<string, string>;
  body?:   string;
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
    fetchCalls.push({
      url:     String(url),
      method:  String(init?.method ?? 'GET'),
      headers,
      body:    typeof init?.body === 'string' ? init.body : undefined,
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

describe('stripeExecutor catalog', () => {
  it('exposes 20 legacy + 11 handshake operations', () => {
    const ops = stripeExecutor.supportedOperations!;
    expect(ops.length).toBe(31);
    // Legacy (lowercase)
    expect(ops).toContain('balance:get');
    expect(ops).toContain('charge:create');
    expect(ops).toContain('customer:get');
    expect(ops).toContain('source:create');
    // Handshake (TitleCase)
    expect(ops).toContain('Customer:create');
    expect(ops).toContain('Customer:update');
    expect(ops).toContain('Customer:list');
    expect(ops).toContain('Charge:list');
    expect(ops).toContain('Coupon:create');
    expect(ops).toContain('MeterEvent:create');
    expect(ops).toContain('Token:create');
  });

  it('handshake catalog excludes :update/:list for write-only entities (MeterEvent, Token)', () => {
    const ops = stripeExecutor.supportedOperations;
    expect(ops).not.toContain('MeterEvent:update');
    expect(ops).not.toContain('MeterEvent:list');
    expect(ops).not.toContain('Token:update');
    expect(ops).not.toContain('Token:list');
  });

  it('handshake contracts map correctly', () => {
    const map = stripeExecutor.defaultContractPerOperation!;
    expect(map['Customer:create']).toBe('reciprocal');
    expect(map['Customer:update']).toBe('outbound');
    expect(map['Customer:list']).toBe('inbound');
    expect(map['Charge:create']).toBe('reciprocal');
    expect(map['Coupon:list']).toBe('inbound');
    expect(map['MeterEvent:create']).toBe('outbound');  // write-only stream
    expect(map['Token:create']).toBe('reciprocal');     // Path A capture
  });

  it('legacy 3 get singletons + balance:get are governed (Fase 21.0 reclassification)', () => {
    const map = stripeExecutor.defaultContractPerOperation!;
    expect(map['balance:get']).toBe('governed');
    expect(map['charge:get']).toBe('governed');
    expect(map['customer:get']).toBe('governed');
  });

  it('supportedContracts include the 4 standard kinds', () => {
    expect(stripeExecutor.supportedContracts).toEqual(['governed', 'reciprocal', 'inbound', 'outbound']);
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake dispatch — entity:create
// ════════════════════════════════════════════════════════════════════

describe('handshake Customer:create', () => {
  it('POST /v1/customers form-urlencoded with body + Idempotency-Key UUID v4', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99', object: 'customer', name: 'Acme' } });

    const res = await stripeExecutor.execute({
      resource:  'Customer',
      operation: 'create',
      parameters: {
        resource:    'Customer',
        operation:   'create',
        apiVersion:  '2024-04-10',
        method:      'POST',
        path:        '/v1/customers',
        body:        { name: 'Acme', email: 'billing@acme.com' },
        encoding:    'form',
        requiresIdempotency: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/customers');

    // Form-urlencoded body
    expect(fetchCalls[0]!.body).toBe('name=Acme&email=billing%40acme.com');
    expect(fetchCalls[0]!.headers['Content-Type']).toBe('application/x-www-form-urlencoded');

    // Idempotency-Key UUID v4
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    // Auth + Stripe-Version
    expect(fetchCalls[0]!.headers.Authorization).toBe('Bearer sk_test_abcdef0123456789');
    expect(fetchCalls[0]!.headers['Stripe-Version']).toBe('2024-04-10');
  });

  it('captures Path A externalId from response.id', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99', name: 'X' } });

    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.externalId).toBe('cus_99');
    expect(res.meta?.entity).toBe('Customer');
  });

  it('different Idempotency-Key per call (UUID v4 fresh)', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_1' } });
    fetchQueue.push({ status: 200, body: { id: 'cus_2' } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'A' } },
      credentials: FAKE_CREDS,
    } as any);
    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'B' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.headers['Idempotency-Key'])
      .not.toBe(fetchCalls[1]!.headers['Idempotency-Key']);
  });

  it('includes Stripe-Account header when Connect creds', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99' } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: FAKE_CONNECT,
    } as any);

    expect(fetchCalls[0]!.headers['Stripe-Account']).toBe('acct_1ABCdefGHIjklMNO');
  });

  it('omits Stripe-Account header when not Connect', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99' } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.headers['Stripe-Account']).toBeUndefined();
  });

  it('encodes nested body with bracket notation', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99' } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: {
        resource: 'Customer', operation: 'create',
        method: 'POST', path: '/v1/customers',
        body: { name: 'X', metadata: { order_id: 'abc' } },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.body).toContain('metadata%5Border_id%5D=abc');
    // ^ encoded `metadata[order_id]=abc`
  });

  it('fails when path is missing', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { body: { name: 'X' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/path is required/);
  });

  it('fails when body is missing', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { method: 'POST', path: '/v1/customers' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/body is required/);
  });

  it('surfaces Stripe error envelope', async () => {
    fetchQueue.push({
      status: 400,
      body: { error: { type: 'invalid_request_error', message: 'Missing required param: amount' } },
    });

    const res = await stripeExecutor.execute({
      resource: 'Charge', operation: 'create',
      parameters: { resource: 'Charge', operation: 'create',
                    method: 'POST', path: '/v1/charges', body: { currency: 'usd' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Missing required param: amount/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake dispatch — entity:update
// ════════════════════════════════════════════════════════════════════

describe('handshake Customer:update', () => {
  it('POST /v1/customers/{id} sparse body + Idempotency-Key', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99', name: 'Renamed' } });

    const res = await stripeExecutor.execute({
      resource:  'Customer',
      operation: 'update',
      parameters: {
        resource:   'Customer',
        operation:  'update',
        apiVersion: '2024-04-10',
        method:     'POST',
        path:       '/v1/customers/cus_99',
        body:       { name: 'Renamed' },
        encoding:   'form',
        requiresIdempotency: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/customers/cus_99');
    expect(fetchCalls[0]!.body).toBe('name=Renamed');
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toBeTruthy();
    expect(fetchCalls[0]!.headers['Stripe-Version']).toBe('2024-04-10');
  });

  it('captures Path A externalId from response.id (chained updates)', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99', name: 'New' } });

    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'update',
      parameters: { resource: 'Customer', operation: 'update',
                    method: 'POST', path: '/v1/customers/cus_99',
                    body: { name: 'New' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.externalId).toBe('cus_99');
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake dispatch — entity:list
// ════════════════════════════════════════════════════════════════════

describe('handshake Customer:list', () => {
  it('GET /v1/customers?limit&starting_after', async () => {
    fetchQueue.push({
      status: 200,
      body: { object: 'list', data: [{ id: 'cus_1' }, { id: 'cus_2' }], has_more: false },
    });

    const res = await stripeExecutor.execute({
      resource:  'Customer',
      operation: 'list',
      parameters: {
        resource:   'Customer',
        operation:  'list',
        apiVersion: '2024-04-10',
        method:     'GET',
        path:       '/v1/customers',
        qs:         'limit=10',
        limit:      10,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('GET');
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/customers?limit=10');
    expect(res.meta?.entity).toBe('Customer');
    expect(res.meta?.limit).toBe(10);
  });

  it('does NOT include Idempotency-Key on GET (read-only)', async () => {
    fetchQueue.push({ status: 200, body: { object: 'list', data: [], has_more: false } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { resource: 'Customer', operation: 'list',
                    method: 'GET', path: '/v1/customers', qs: 'limit=10' },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.headers['Idempotency-Key']).toBeUndefined();
  });

  it('surfaces startingAfter in meta when cursor present', async () => {
    fetchQueue.push({ status: 200, body: { object: 'list', data: [], has_more: false } });

    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { resource: 'Customer', operation: 'list',
                    method: 'GET', path: '/v1/customers',
                    qs: 'limit=10&starting_after=cus_x',
                    limit: 10, startingAfter: 'cus_x' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.startingAfter).toBe('cus_x');
  });

  it('fails when path is missing', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { qs: 'limit=10' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/path is required/);
  });

  it('fails when qs is missing', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'list',
      parameters: { path: '/v1/customers' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/qs.*required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Custom apiVersion routing
// ════════════════════════════════════════════════════════════════════

describe('apiVersion routing', () => {
  it('uses default 2024-04-10 when no apiVersion in creds', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99' } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchCalls[0]!.headers['Stripe-Version']).toBe('2024-04-10');
  });

  it('uses custom apiVersion when set in creds', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_99' } });

    await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: { ...FAKE_CREDS, apiVersion: '2023-08-16' },
    } as any);

    expect(fetchCalls[0]!.headers['Stripe-Version']).toBe('2023-08-16');
  });
});

// ════════════════════════════════════════════════════════════════════
// Defensive: secret key / Stripe-Account validation
// ════════════════════════════════════════════════════════════════════

describe('defensive validation', () => {
  it('rejects missing secret key', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: {},
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/secret key/);
  });

  it('rejects publishable key (pk_*)', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: { secretKey: 'pk_live_abc123' },
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/secret key/);
  });

  it('rejects malformed Stripe-Account', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: { secretKey: 'sk_test_abc123', stripeAccountId: 'invalid' },
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Stripe-Account/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy contract gating (lección 17.6 B.2)
// ════════════════════════════════════════════════════════════════════

describe('legacy contract gating', () => {
  it('blocks customer:get without contract=governed', async () => {
    const res = await stripeExecutor.execute({
      resource: 'customer', operation: 'get',
      parameters: { customerId: 'cus_1' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
    expect(res.error).toMatch(/handshake-driven equivalent/);
  });

  it('blocks balance:get without contract=governed', async () => {
    const res = await stripeExecutor.execute({
      resource: 'balance', operation: 'get',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
  });

  it('blocks customerCard:add without contract=governed', async () => {
    const res = await stripeExecutor.execute({
      resource: 'customerCard', operation: 'add',
      parameters: { customerId: 'cus_1', token: 'tok_visa' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
  });

  it('allows customer:get when contract=governed', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_1' } });

    const res = await stripeExecutor.execute({
      resource: 'customer', operation: 'get',
      parameters: { customerId: 'cus_1' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(true);
  });

  it('allows balance:get when contract=governed', async () => {
    fetchQueue.push({ status: 200, body: { available: [], pending: [] } });

    const res = await stripeExecutor.execute({
      resource: 'balance', operation: 'get',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/balance');
  });

  it('handshake ops bypass legacy gate (no contract specified)', async () => {
    fetchQueue.push({ status: 200, body: { id: 'cus_1' } });

    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: { resource: 'Customer', operation: 'create',
                    method: 'POST', path: '/v1/customers', body: { name: 'X' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on 200 + balance shape', async () => {
    fetchQueue.push({ status: 200, body: { object: 'balance', livemode: false, available: [], pending: [] } });

    const res = await stripeExecutor.testConnection!(FAKE_CREDS);
    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/balance');
  });

  it('returns error on missing secret key', async () => {
    const res = await stripeExecutor.testConnection!({} as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/secret key/);
  });

  it('returns error on invalid Stripe-Account', async () => {
    const res = await stripeExecutor.testConnection!({
      secretKey: 'sk_test_abc123', stripeAccountId: 'bad' } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Stripe-Account/);
  });

  it('returns error on Stripe 401', async () => {
    fetchQueue.push({
      status: 401,
      body: { error: { type: 'invalid_request_error', message: 'Invalid API Key' } },
    });
    const res = await stripeExecutor.testConnection!(FAKE_CREDS);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Invalid API Key/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported ops
// ════════════════════════════════════════════════════════════════════

describe('unsupported operations', () => {
  it('returns error for unknown handshake entity', async () => {
    const res = await stripeExecutor.execute({
      resource: 'Subscription', operation: 'create',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });

  it('returns error for unknown legacy operation when governed', async () => {
    const res = await stripeExecutor.execute({
      resource: 'customer', operation: 'archive',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });
});

// ════════════════════════════════════════════════════════════════════
// M.2 regression — adapter → executor end-to-end (lección 16.6)
// ════════════════════════════════════════════════════════════════════

describe('M.2 regression: adapter → executor end-to-end', () => {
  it('Customer:create — adapter output executes POST + Path A capture', async () => {
    const { stripeHandshakeAdapter } = await import('@/lib/handshake/adapters/stripe');
    const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Customer' });
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const params = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snap.serviceData,
      resolvedOutbound:      { name: 'Acme Corp', email: 'billing@acme.com' },
      identity:              { kind: 'none' },
      profile,
    });

    fetchQueue.push({ status: 200, body: { id: 'cus_99', object: 'customer', name: 'Acme Corp' } });

    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'create',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/customers');
    expect(fetchCalls[0]!.body).toBe('name=Acme%20Corp&email=billing%40acme.com');
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toMatch(/^[0-9a-f]{8}-/);
    expect(res.meta?.externalId).toBe('cus_99');

    // adapter parseResponse extracts the same Path A
    const parsed = stripeHandshakeAdapter.parseResponse(res.data, profile);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].fields._externalId).toBe('cus_99');
    expect(parsed[0].identity).toEqual({ externalId: 'cus_99' });
  });

  it('Customer:update — adapter output executes sparse POST + Path A', async () => {
    const { stripeHandshakeAdapter } = await import('@/lib/handshake/adapters/stripe');
    const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Customer' });
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    const params = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snap.serviceData,
      resolvedOutbound:      { name: 'Renamed' },
      identity:              { kind: 'externalId', value: 'cus_99', serviceField: 'id' },
      profile,
    });

    fetchQueue.push({ status: 200, body: { id: 'cus_99', name: 'Renamed' } });

    const res = await stripeExecutor.execute({
      resource: 'Customer', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('POST');
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/customers/cus_99');
    expect(fetchCalls[0]!.body).toBe('name=Renamed');
    expect(fetchCalls[0]!.headers['Idempotency-Key']).toBeTruthy();
    expect(res.meta?.externalId).toBe('cus_99');
  });

  it('Charge:list — adapter output executes GET + cursor round-trip', async () => {
    const { stripeHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/stripe');
    const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Charge' });
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'list');
    const params = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snap.serviceData,
      resolvedOutbound:      {},
      identity:              { kind: 'insertOnly' },
      profile,
      continuationToken:     encodeCursor({ c: 'ch_lastId', l: 25 }),
    });

    fetchQueue.push({
      status: 200,
      body: {
        object: 'list',
        data: Array.from({ length: 25 }, (_, i) => ({ id: `ch_${i + 1}` })),
        has_more: true,
      },
    });

    const res = await stripeExecutor.execute({
      resource: 'Charge', operation: 'list',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchCalls[0]!.method).toBe('GET');
    expect(fetchCalls[0]!.url).toBe('https://api.stripe.com/v1/charges?limit=25&starting_after=ch_lastId');
    expect(res.meta?.entity).toBe('Charge');
    expect(res.meta?.startingAfter).toBe('ch_lastId');

    // Adapter extractContinuationToken can encode next cursor (round-trip)
    const next = stripeHandshakeAdapter.extractContinuationToken!(res.data, profile);
    expect(next).not.toBeNull();
    const { decodeCursor } = await import('@/lib/handshake/adapters/stripe');
    const decoded = decodeCursor(next!);
    expect(decoded?.c).toBe('ch_25');  // last item's id
    expect(decoded?.s).toBe('stripe');
  });
});
