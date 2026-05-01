// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/woocommerce.executor.test.ts — Fase 29.4
//
// Test suite covers (cumulative Fase 29.0 + 29.4):
//   · supportedOperations declaration (sealed Fase 29.0 scope)
//   · supportedContracts + defaultContractPerOperation map
//   · Switch dispatch (3 entities × 5 ops + trigger)
//   · Handshake-mode handler (single dispatcher consuming adapter envelope)
//   · Legacy n8n shape preservation (createEntity/updateEntity/getAllEntities)
//   · Auth: Basic auth + query string fallback
//   · Cursor: X-WP-Total / X-WP-TotalPages headers surfaced en meta
//   · Trigger:webhook (pre-Fase 29 parser preserved)
//   · WC API error envelope parsing
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { woocommerceExecutor, META_KEYS, isHandshakeMode } from './woocommerce.executor';

const realFetch = globalThis.fetch;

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

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

const FAKE_CREDS = {
  consumerKey:    'ck_test_abcd1234',
  consumerSecret: 'cs_test_xyz9876',
  url:            'https://shop.example.com',
};

const ENTITY_RESPONSE = { id: 100, email: 'jane@example.com', first_name: 'Jane' };

// ════════════════════════════════════════════════════════════════════
// supportedOperations + META_KEYS + isHandshakeMode
// ════════════════════════════════════════════════════════════════════

describe('woocommerceExecutor — Fase 29.0 surface declaration', () => {
  it('declares 13 handshake (12 CRUD + 1 trigger) + 3 governed = 16 ops', () => {
    const ops = (woocommerceExecutor as any).supportedOperations as string[];
    expect(ops).toHaveLength(16);
    expect(ops.sort()).toEqual([
      'customer:create', 'customer:delete', 'customer:get', 'customer:getAll', 'customer:update',
      'order:create',    'order:delete',    'order:get',    'order:getAll',    'order:update',
      'product:create',  'product:delete',  'product:get',  'product:getAll',  'product:update',
      'trigger:webhook',
    ]);
  });

  it('supportedContracts includes governed/reciprocal/inbound/outbound', () => {
    const contracts = (woocommerceExecutor as any).supportedContracts as string[];
    expect(contracts.sort()).toEqual(['governed', 'inbound', 'outbound', 'reciprocal']);
  });

  it('defaultContractPerOperation routes correctly', () => {
    const map = (woocommerceExecutor as any).defaultContractPerOperation as Record<string, string>;
    expect(map['customer:create']).toBe('reciprocal');
    expect(map['customer:get']).toBe('inbound');
    expect(map['customer:delete']).toBe('governed');
    expect(map['trigger:webhook']).toBe('inbound');
  });

  it('META_KEYS contains adapter envelope + handshake flag + URL routing keys', () => {
    expect(META_KEYS.has('resource')).toBe(true);
    expect(META_KEYS.has('operation')).toBe(true);
    expect(META_KEYS.has('useExactFieldNames')).toBe(true);
    expect(META_KEYS.has('endpoint')).toBe(true);
    expect(META_KEYS.has('httpMethod')).toBe(true);
    expect(META_KEYS.has('entityId')).toBe(true);
    expect(META_KEYS.has('body')).toBe(true);
    expect(META_KEYS.has('queryParams')).toBe(true);
  });

  it('isHandshakeMode triggers only on useExactFieldNames=true (strict)', () => {
    expect(isHandshakeMode({ useExactFieldNames: true })).toBe(true);
    expect(isHandshakeMode({ useExactFieldNames: 'true' })).toBe(false);
    expect(isHandshakeMode({})).toBe(false);
  });

  it('executor name = "WooCommerce"', () => {
    expect(woocommerceExecutor.name).toBe('WooCommerce');
  });
});

// ════════════════════════════════════════════════════════════════════
// HANDSHAKE MODE — adapter-assembled envelope
// ════════════════════════════════════════════════════════════════════

describe('handshake mode — customer:create', () => {
  it('POSTs adapter-assembled body to endpoint', async () => {
    let calledUrl = '';
    let calledInit: any = null;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl = String(input);
      calledInit = init;
      return makeRes({ status: 201, body: ENTITY_RESPONSE });
    }) as any;

    const out = await woocommerceExecutor.execute({
      resource:   'customer',
      operation:  'create',
      parameters: {
        useExactFieldNames: true,
        endpoint:           '/customers',
        httpMethod:         'POST',
        body:               { email: 'jane@example.com', first_name: 'Jane' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect(calledUrl).toBe('https://shop.example.com/wp-json/wc/v3/customers');
    expect(calledInit?.method).toBe('POST');
    expect(JSON.parse(String(calledInit?.body))).toEqual({ email: 'jane@example.com', first_name: 'Jane' });
    expect((out.data as any).id).toBe(100);
  });

  it('errors when body missing for POST', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'customer',
      operation:   'create',
      parameters:  { useExactFieldNames: true, endpoint: '/customers', httpMethod: 'POST' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/body.*required/);
  });

  it('errors when endpoint missing', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'customer',
      operation:   'create',
      parameters:  { useExactFieldNames: true, httpMethod: 'POST', body: {} },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/endpoint is required/);
  });

  it('errors when httpMethod missing', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'customer',
      operation:   'create',
      parameters:  { useExactFieldNames: true, endpoint: '/customers', body: {} },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/httpMethod is required/);
  });
});

describe('handshake mode — customer:update', () => {
  it('PUTs to /customers/{id} with assembled body', async () => {
    let calledUrl = '';
    let method = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl = String(input);
      method = String(init?.method);
      return makeRes({ status: 200, body: { id: 100, first_name: 'Janet' } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'customer',
      operation:  'update',
      parameters: {
        useExactFieldNames: true,
        endpoint:           '/customers/100',
        httpMethod:         'PUT',
        entityId:           '100',
        body:               { first_name: 'Janet' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(method).toBe('PUT');
    expect(calledUrl).toBe('https://shop.example.com/wp-json/wc/v3/customers/100');
  });
});

describe('handshake mode — customer:get', () => {
  it('GETs /customers/{id}', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: ENTITY_RESPONSE });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'customer',
      operation:  'get',
      parameters: {
        useExactFieldNames: true,
        endpoint:           '/customers/100',
        httpMethod:         'GET',
        entityId:           '100',
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(calledUrl).toBe('https://shop.example.com/wp-json/wc/v3/customers/100');
  });
});

describe('handshake mode — customer:getAll (pagination + cursor headers)', () => {
  it('builds query string from queryParams + surfaces X-WP-Total/X-WP-TotalPages headers', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({
        status: 200,
        body: [{ id: 1 }, { id: 2 }],
        headers: { 'x-wp-total': '247', 'x-wp-totalpages': '5' },
      });
    }) as any;

    const out = await woocommerceExecutor.execute({
      resource:   'customer',
      operation:  'getAll',
      parameters: {
        useExactFieldNames: true,
        endpoint:           '/customers',
        httpMethod:         'GET',
        queryParams:        { per_page: 50, page: 1, role: 'customer' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect(calledUrl).toContain('per_page=50');
    expect(calledUrl).toContain('page=1');
    expect(calledUrl).toContain('role=customer');
    expect((out.meta as any).headers['x-wp-total']).toBe('247');
    expect((out.meta as any).headers['x-wp-totalpages']).toBe('5');
    expect((out.meta as any).page).toBe(1);
    expect((out.meta as any).per_page).toBe(50);
  });

  it('echoes default page=1 when queryParams.page absent', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: [], headers: { 'x-wp-totalpages': '1' },
    })) as any;

    const out = await woocommerceExecutor.execute({
      resource:    'customer', operation: 'getAll',
      parameters:  {
        useExactFieldNames: true,
        endpoint:           '/customers',
        httpMethod:         'GET',
        queryParams:        { per_page: 50 },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect((out.meta as any).page).toBe(1);
  });

  it('drops empty/undefined queryParam values', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: [] });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'getAll',
      parameters:  {
        useExactFieldNames: true,
        endpoint:           '/customers',
        httpMethod:         'GET',
        queryParams:        { per_page: 50, search: '', email: undefined, role: 'customer' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(calledUrl).not.toContain('search=');
    expect(calledUrl).not.toContain('email=');
    expect(calledUrl).toContain('role=customer');
  });

  it('handshake getAll without X-WP headers (no meta.headers)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: [] })) as any;

    const out = await woocommerceExecutor.execute({
      resource:    'customer', operation: 'getAll',
      parameters:  {
        useExactFieldNames: true,
        endpoint:           '/customers',
        httpMethod:         'GET',
        queryParams:        { per_page: 50 },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
    // meta still has page/per_page echo even without headers
    expect((out.meta as any).page).toBe(1);
  });
});

describe('handshake mode — product:create + order:create', () => {
  it('product:create POSTs to /products', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 201, body: { id: 5, name: 'Widget' } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'product', operation: 'create',
      parameters:  {
        useExactFieldNames: true,
        endpoint:           '/products',
        httpMethod:         'POST',
        body:               { name: 'Widget', regular_price: '19.99', categories: [{ id: 10 }] },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(calledUrl).toBe('https://shop.example.com/wp-json/wc/v3/products');
  });

  it('order:create POSTs to /orders with line_items', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 201, body: { id: 999, status: 'pending' } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'order', operation: 'create',
      parameters: {
        useExactFieldNames: true,
        endpoint:           '/orders',
        httpMethod:         'POST',
        body:               { line_items: [{ product_id: 5, quantity: 2 }], status: 'pending' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(bodySent.line_items).toHaveLength(1);
    expect(bodySent.status).toBe('pending');
  });

  it('order:update PUTs to /orders/{id}', async () => {
    let method = '';
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      method = String(init?.method);
      calledUrl = String(input);
      return makeRes({ status: 200, body: { id: 999, status: 'completed' } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'order', operation: 'update',
      parameters: {
        useExactFieldNames: true,
        endpoint:           '/orders/999',
        httpMethod:         'PUT',
        entityId:           '999',
        body:               { status: 'completed' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(method).toBe('PUT');
    expect(calledUrl).toContain('/orders/999');
  });
});

// ════════════════════════════════════════════════════════════════════
// LEGACY MODE — preserves pre-Fase 29 behavior
// ════════════════════════════════════════════════════════════════════

describe('legacy mode — customer:create + update + delete', () => {
  it('customer:create with email + additionalFields', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 201, body: ENTITY_RESPONSE });
    }) as any;

    const out = await woocommerceExecutor.execute({
      resource:   'customer', operation: 'create',
      parameters: {
        email:            'jane@example.com',
        additionalFields: { first_name: 'Jane' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect(bodySent.email).toBe('jane@example.com');
    expect(bodySent.first_name).toBe('Jane');
  });

  it('customer:create errors when email missing', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'customer', operation: 'create',
      parameters:  {},
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/email is required/);
  });

  it('customer:update PUTs /customers/{id}', async () => {
    let calledUrl = '';
    let method = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl = String(input);
      method = String(init?.method);
      return makeRes({ status: 200, body: { id: 100 } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'customer', operation: 'update',
      parameters: { customerId: 100, updateFields: { first_name: 'Janet' } },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(method).toBe('PUT');
    expect(calledUrl).toContain('/customers/100');
  });

  it('customer:delete DELETEs /customers/{id}?force=true', async () => {
    let method = '';
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      method = String(init?.method);
      calledUrl = String(input);
      return makeRes({ status: 200, body: { id: 100 } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'delete',
      parameters:  { customerId: 100 },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(method).toBe('DELETE');
    expect(calledUrl).toMatch(/\/customers\/100\?force=true/);
  });
});

describe('legacy mode — product:create + order:create', () => {
  it('product:create transforms categories array', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 201, body: { id: 5 } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'product', operation: 'create',
      parameters: {
        name: 'Widget',
        additionalFields: { categories: ['10', '11'] },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(bodySent.categories).toEqual([{ id: 10 }, { id: 11 }]);
  });

  it('product:create errors when name missing', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'product', operation: 'create',
      parameters:  {},
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/name is required/);
  });

  it('order:create with line_items + additionalFields', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 201, body: { id: 999 } });
    }) as any;

    await woocommerceExecutor.execute({
      resource:   'order', operation: 'create',
      parameters: {
        line_items: [{ product_id: 5, quantity: 2 }],
        additionalFields: { customer_id: 100, status: 'pending' },
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(bodySent.line_items).toEqual([{ product_id: 5, quantity: 2 }]);
    expect(bodySent.customer_id).toBe(100);
  });
});

describe('legacy mode — customer:getAll pagination', () => {
  it('returnAll=true loops pages until items.length < 100', async () => {
    let pageNum = 0;
    globalThis.fetch = vi.fn(async () => {
      pageNum++;
      const items = pageNum === 1 ? Array(100).fill({ id: pageNum }) : Array(50).fill({ id: pageNum });
      return makeRes({ status: 200, body: items });
    }) as any;

    const out = await woocommerceExecutor.execute({
      resource:   'product', operation: 'getAll',
      parameters: { returnAll: true },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect((out.data as any[]).length).toBe(150);
  });

  it('returnAll=false single page', async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      return makeRes({ status: 200, body: Array(50).fill({ id: 1 }) });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'product', operation: 'getAll',
      parameters:  { limit: 50 },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(callCount).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// AUTH — Basic + query string fallback
// ════════════════════════════════════════════════════════════════════

describe('auth + transport', () => {
  it('uses Basic auth (base64 of consumerKey:consumerSecret) by default', async () => {
    let authHeader = '';
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      authHeader = init?.headers?.Authorization;
      return makeRes({ status: 200, body: {} });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'get',
      parameters:  { customerId: 1 },
      credentials: FAKE_CREDS, userId: 'u',
    });
    const expected = Buffer.from('ck_test_abcd1234:cs_test_xyz9876').toString('base64');
    expect(authHeader).toBe(`Basic ${expected}`);
  });

  it('omits Auth header + appends query auth when includeCredentialsInQuery=true', async () => {
    let calledUrl = '';
    let authHeader: string | undefined;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl  = String(input);
      authHeader = init?.headers?.Authorization;
      return makeRes({ status: 200, body: {} });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'get',
      parameters:  { customerId: 1 },
      credentials: { ...FAKE_CREDS, includeCredentialsInQuery: true }, userId: 'u',
    });
    expect(authHeader).toBeUndefined();
    expect(calledUrl).toContain('consumer_key=');
    expect(calledUrl).toContain('consumer_secret=');
  });

  it('handshake getAll with query auth appends consumer_key after queryParams', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: [] });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'getAll',
      parameters:  {
        useExactFieldNames: true,
        endpoint:           '/customers',
        httpMethod:         'GET',
        queryParams:        { per_page: 50 },
      },
      credentials: { ...FAKE_CREDS, includeCredentialsInQuery: true }, userId: 'u',
    });
    expect(calledUrl).toMatch(/per_page=50&consumer_key=/);
  });

  it('strips trailing slash from creds.url', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: {} });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'get',
      parameters:  { customerId: 1 },
      credentials: { ...FAKE_CREDS, url: 'https://shop.example.com////' },
      userId:      'u',
    });
    expect(calledUrl).toBe('https://shop.example.com/wp-json/wc/v3/customers/1');
  });

  it('parses WC error envelope (code + message)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { code: 'woocommerce_rest_authentication_error', message: 'Sorry, you are not allowed' },
    })) as any;

    const out = await woocommerceExecutor.execute({
      resource:    'customer', operation: 'get',
      parameters:  { customerId: 1 },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/WC API 401/);
    expect(out.error).toMatch(/Sorry, you are not allowed/);
  });
});

// ════════════════════════════════════════════════════════════════════
// TRIGGER WEBHOOK
// ════════════════════════════════════════════════════════════════════

describe('trigger:webhook (legacy parser preserved)', () => {
  it('reads x-wc-webhook-topic from headers', async () => {
    const out = await woocommerceExecutor.execute({
      resource:   'trigger', operation: 'webhook',
      parameters: {
        body:    { id: 999, status: 'completed' },
        headers: { 'x-wc-webhook-topic': 'order.updated', 'x-wc-webhook-source': 'shop.example.com' },
      },
      credentials: {}, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect(out.meta?.event).toBe('order.updated');
    expect(out.meta?.source).toBe('shop.example.com');
  });

  it('falls back to params.event when header missing', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'trigger', operation: 'webhook',
      parameters:  { body: { id: 1 }, event: 'product.created' },
      credentials: {}, userId: 'u',
    });
    expect(out.meta?.event).toBe('product.created');
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('hits GET /system_status', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: { environment: { version: '8.0.0' } } });
    }) as any;

    const out = await woocommerceExecutor.testConnection!(FAKE_CREDS);
    expect(out.success).toBe(true);
    expect(calledUrl).toContain('/wp-json/wc/v3/system_status');
  });
});

// ════════════════════════════════════════════════════════════════════
// Switch dispatch — entity routing + unsupported
// ════════════════════════════════════════════════════════════════════

describe('switch dispatch', () => {
  it('unsupported resource → error', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'subscription', operation: 'get',
      parameters:  {}, credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/unsupported resource/);
  });

  it('unsupported operation → error', async () => {
    const out = await woocommerceExecutor.execute({
      resource:    'customer', operation: 'archive',
      parameters:  { customerId: 1 }, credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/unsupported operation/);
  });

  it('handshake-mode delete still dispatches via legacy path (delete is governed)', async () => {
    let method = '';
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      method = String(init?.method);
      return makeRes({ status: 200, body: {} });
    }) as any;

    await woocommerceExecutor.execute({
      resource:    'customer', operation: 'delete',
      parameters:  { useExactFieldNames: true, customerId: 100 },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(method).toBe('DELETE');
  });
});
