// ═══════════════════════════════════════════════════════════════════
// lib/services/woocommerce/schema.test.ts — Fase 29.1
//
// Test suite covers:
//   · Operation catalog enumeration (12 CRUD + 1 trigger = 13 ops)
//   · Field descriptors per op (required/optional, enum values, max lengths)
//   · Native types catalog (35 entries)
//   · Format validation helpers (storeUrl, wcEntityId, email, sku,
//     consumerKey/secret, status enums per kind)
//   · normalizeStoreUrl (lowercase scheme+host, strip trailing slash)
//   · 12 webhook topic discriminators + parseWebhookTopic
//   · getStoreInfo preflight + spoof detection (5to spoof guard)
//   · Auth helpers (Basic auth + query string fallback)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CUSTOMER_ROLES, ORDER_STATUSES, PRODUCT_STATUSES, WEBHOOK_TOPICS,
  WOOCOMMERCE_API_VERSION,
  WooCommerceApiError, WooCommerceStoreUrlMismatchError,
  buildAuthHeaders, buildUrl,
  discriminateWebhookTopic,
  getApiVersion, getConsumerKey, getConsumerSecret, getOperationSchema, getStoreInfo, getStoreUrl, getUpdateSchema,
  isValidConsumerKey, isValidConsumerSecret, isValidEmail, isValidSku, isValidStoreUrl,
  isValidWcEntityId, isValidWcStatus, isValidWooCommerceOperation,
  listNativeTypes, listOperations, maybeAppendQueryAuth, normalizeStoreUrl, parseWebhookTopic,
  type WooCommerceOperationName,
} from './schema';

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
  consumerKey:    'ck_abcd1234567890abcd1234567890abcd',
  consumerSecret: 'cs_abcd1234567890abcd1234567890abcd',
  url:            'https://shop.example.com',
};

const FAKE_STORE_INFO = {
  environment: {
    version:    '8.3.1',
    wp_version: '6.4.2',
    home_url:   'https://shop.example.com',
    php_version: '8.1.0',
  },
  theme: { name: 'Storefront', version: '4.5.0' },
  active_plugins: [{ name: 'WooCommerce' }, { name: 'Elementor' }],
};

// ════════════════════════════════════════════════════════════════════
// Operation catalog
// ════════════════════════════════════════════════════════════════════

describe('listOperations', () => {
  it('returns 13 operations (12 CRUD + 1 trigger)', () => {
    const ops = listOperations();
    expect(ops).toHaveLength(13);
    const names = ops.map((o) => o.name).sort();
    expect(names).toEqual([
      'customer:create', 'customer:get', 'customer:getAll', 'customer:update',
      'order:create', 'order:get', 'order:getAll', 'order:update',
      'product:create', 'product:get', 'product:getAll', 'product:update',
      'trigger:webhook',
    ]);
  });

  it('every op has resource + operation + contract + httpMethod + identityCapture', () => {
    for (const op of listOperations()) {
      expect(op.resource).toBeTruthy();
      expect(op.operation).toBeTruthy();
      expect(['reciprocal', 'inbound', 'outbound']).toContain(op.contract);
      expect(['POST', 'GET', 'PUT', 'DELETE']).toContain(op.httpMethod);
      expect(['response.id', 'composite.update', 'none']).toContain(op.identityCapture);
    }
  });

  it.each([
    'customer:create', 'customer:update',
    'product:create', 'product:update',
    'order:create', 'order:update',
  ])('%s captures identity via response.id', (op) => {
    const schema = getOperationSchema(op);
    expect(schema.contract).toBe('reciprocal');
    expect(schema.identityCapture).toBe('response.id');
    expect(schema.hasInbound).toBe(true);
    expect(schema.hasOutbound).toBe(true);
  });

  it.each([
    'customer:get', 'customer:getAll',
    'product:get', 'product:getAll',
    'order:get', 'order:getAll',
  ])('%s is inbound (no identity capture, no outbound)', (op) => {
    const schema = getOperationSchema(op);
    expect(schema.contract).toBe('inbound');
    expect(schema.identityCapture).toBe('none');
    expect(schema.hasInbound).toBe(true);
    expect(schema.hasOutbound).toBe(false);
  });

  it('trigger:webhook is inbound batch with composite identity', () => {
    const schema = getOperationSchema('trigger:webhook');
    expect(schema.contract).toBe('inbound');
    expect(schema.identityCapture).toBe('composite.update');
    expect(schema.hasInbound).toBe(true);
    expect(schema.hasOutbound).toBe(false);
  });

  it('endpoint paths use {id} substitution for entity-specific ops', () => {
    expect(getOperationSchema('customer:create').endpointPath).toBe('/customers');
    expect(getOperationSchema('customer:get').endpointPath).toBe('/customers/{id}');
    expect(getOperationSchema('product:update').endpointPath).toBe('/products/{id}');
    expect(getOperationSchema('order:getAll').endpointPath).toBe('/orders');
  });
});

describe('getOperationSchema', () => {
  it('returns deep-cloned schema (mutation-safe)', () => {
    const a = getOperationSchema('customer:create');
    const b = getOperationSchema('customer:create');
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });

  it('throws on unknown op', () => {
    expect(() => getOperationSchema('subscription:create')).toThrow(/unknown operation/);
  });
});

describe('isValidWooCommerceOperation', () => {
  it.each([
    'customer:create', 'customer:update', 'customer:get', 'customer:getAll',
    'product:create', 'order:update', 'trigger:webhook',
  ])('accepts canonical op "%s"', (op) => {
    expect(isValidWooCommerceOperation(op)).toBe(true);
  });

  it.each([
    '', 'customer:delete', 'order:cancel', 'subscription:create', 'unknown:foo',
  ])('rejects "%s"', (op) => {
    expect(isValidWooCommerceOperation(op)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Field descriptors per op
// ════════════════════════════════════════════════════════════════════

describe('customer:create fields', () => {
  it('email is required', () => {
    const schema = getOperationSchema('customer:create');
    const email = schema.fields.find((f) => f.name === 'email');
    expect(email?.required).toBe(true);
    expect(email?.maxLength).toBe(320);
  });

  it('role is enum of customer roles', () => {
    const schema = getOperationSchema('customer:create');
    const role = schema.fields.find((f) => f.name === 'role');
    expect(role?.enumValues).toEqual(CUSTOMER_ROLES);
  });

  it('billing + shipping use MetaData (composite object) native type', () => {
    const schema = getOperationSchema('customer:create');
    expect(schema.fields.find((f) => f.name === 'billing')?.nativeType).toBe('MetaData');
    expect(schema.fields.find((f) => f.name === 'shipping')?.nativeType).toBe('MetaData');
  });
});

describe('customer:update fields', () => {
  it('id is the only required field (email optional on update)', () => {
    const schema = getOperationSchema('customer:update');
    const required = schema.fields.filter((f) => f.required);
    expect(required.map((f) => f.name)).toEqual(['id']);
  });
});

describe('product:create fields', () => {
  it('name is the only required field', () => {
    const schema = getOperationSchema('product:create');
    const required = schema.fields.filter((f) => f.required);
    expect(required.map((f) => f.name)).toEqual(['name']);
  });

  it('status enum is product publication statuses', () => {
    const schema = getOperationSchema('product:create');
    const status = schema.fields.find((f) => f.name === 'status');
    expect(status?.enumValues).toEqual(PRODUCT_STATUSES);
  });

  it('type is enum of product types', () => {
    const schema = getOperationSchema('product:create');
    const type = schema.fields.find((f) => f.name === 'type');
    expect(type?.enumValues).toEqual(['simple', 'grouped', 'external', 'variable']);
  });

  it('sku has 100 char max length', () => {
    const schema = getOperationSchema('product:create');
    expect(schema.fields.find((f) => f.name === 'sku')?.maxLength).toBe(100);
  });

  it('categories/tags/images use array-shape composite types', () => {
    const schema = getOperationSchema('product:create');
    expect(schema.fields.find((f) => f.name === 'categories')?.nativeType).toBe('Category');
    expect(schema.fields.find((f) => f.name === 'tags')?.nativeType).toBe('Tag');
    expect(schema.fields.find((f) => f.name === 'images')?.nativeType).toBe('Image');
  });
});

describe('order:create fields', () => {
  it('line_items is required (orders must reference products)', () => {
    const schema = getOperationSchema('order:create');
    const lineItems = schema.fields.find((f) => f.name === 'line_items');
    expect(lineItems?.required).toBe(true);
    expect(lineItems?.nativeType).toBe('LineItem');
  });

  it('status enum is order lifecycle statuses (8 values)', () => {
    const schema = getOperationSchema('order:create');
    const status = schema.fields.find((f) => f.name === 'status');
    expect(status?.enumValues).toEqual(ORDER_STATUSES);
    expect(ORDER_STATUSES).toHaveLength(8);
  });

  it('shipping_lines / fee_lines / coupon_lines optional', () => {
    const schema = getOperationSchema('order:create');
    const sl = schema.fields.find((f) => f.name === 'shipping_lines');
    const fl = schema.fields.find((f) => f.name === 'fee_lines');
    const cl = schema.fields.find((f) => f.name === 'coupon_lines');
    expect(sl?.required).toBe(false);
    expect(fl?.required).toBe(false);
    expect(cl?.required).toBe(false);
    expect(sl?.nativeType).toBe('ShippingLine');
    expect(fl?.nativeType).toBe('FeeLine');
    expect(cl?.nativeType).toBe('Coupon');
  });
});

describe('order:update fields', () => {
  it('id required, line_items optional (status changes typical)', () => {
    const schema = getOperationSchema('order:update');
    const id = schema.fields.find((f) => f.name === 'id');
    const li = schema.fields.find((f) => f.name === 'line_items');
    expect(id?.required).toBe(true);
    expect(li?.required).toBe(false);
  });
});

describe('getAll fields (pagination)', () => {
  it.each(['customer:getAll', 'product:getAll', 'order:getAll'])(
    '%s declares per_page + page + orderby + order',
    (op) => {
      const schema = getOperationSchema(op);
      const names = schema.fields.map((f) => f.name);
      expect(names).toContain('per_page');
      expect(names).toContain('page');
      expect(names).toContain('orderby');
      expect(names).toContain('order');
    },
  );
});

// ════════════════════════════════════════════════════════════════════
// Native types catalog
// ════════════════════════════════════════════════════════════════════

describe('listNativeTypes', () => {
  it('returns 35 entries namespaced woocommerce:', () => {
    const types = listNativeTypes();
    expect(types).toHaveLength(35);
    expect(types.every((t) => t.nativeType.startsWith('woocommerce:'))).toBe(true);
  });

  it('every type has a canonical resolution', () => {
    const validCanonical = ['String', 'Integer', 'Long', 'Boolean', 'Text', 'Enum', 'URL', 'Object'];
    for (const t of listNativeTypes()) {
      expect(validCanonical).toContain(t.canonical);
    }
  });

  it('includes all 6 identifier types', () => {
    const names = listNativeTypes().map((t) => t.nativeType);
    expect(names).toContain('woocommerce:CustomerId');
    expect(names).toContain('woocommerce:ProductId');
    expect(names).toContain('woocommerce:OrderId');
    expect(names).toContain('woocommerce:VariationId');
    expect(names).toContain('woocommerce:WCEntityId');
    expect(names).toContain('woocommerce:MetaId');
  });

  it('Money types resolve to String (decimal-as-string per WC convention)', () => {
    const types = listNativeTypes();
    expect(types.find((t) => t.nativeType === 'woocommerce:Price')?.canonical).toBe('String');
    expect(types.find((t) => t.nativeType === 'woocommerce:Tax')?.canonical).toBe('String');
    expect(types.find((t) => t.nativeType === 'woocommerce:Currency')?.canonical).toBe('String');
  });

  it('Status types resolve to Enum', () => {
    const types = listNativeTypes();
    expect(types.find((t) => t.nativeType === 'woocommerce:CustomerRole')?.canonical).toBe('Enum');
    expect(types.find((t) => t.nativeType === 'woocommerce:ProductStatus')?.canonical).toBe('Enum');
    expect(types.find((t) => t.nativeType === 'woocommerce:OrderStatus')?.canonical).toBe('Enum');
  });

  it('StoreUrl resolves to URL', () => {
    const types = listNativeTypes();
    expect(types.find((t) => t.nativeType === 'woocommerce:StoreUrl')?.canonical).toBe('URL');
  });
});

// ════════════════════════════════════════════════════════════════════
// Format validation helpers
// ════════════════════════════════════════════════════════════════════

describe('isValidStoreUrl', () => {
  it.each([
    'https://shop.example.com',
    'http://localhost:8080',
    'https://staging.shop.example.com:8443/wp',
    'http://192.168.1.10/wordpress',
  ])('accepts "%s"', (url) => {
    expect(isValidStoreUrl(url)).toBe(true);
  });

  it.each([
    '',
    'shop.example.com',           // missing scheme
    'ftp://shop.example.com',     // wrong scheme
    'https://',                   // missing host
    'not a url',
    'https://shop example.com',   // space in host
    'a'.repeat(513),              // too long
  ])('rejects "%s"', (url) => {
    expect(isValidStoreUrl(url)).toBe(false);
  });

  it('rejects non-string inputs', () => {
    expect(isValidStoreUrl(null)).toBe(false);
    expect(isValidStoreUrl(undefined)).toBe(false);
    expect(isValidStoreUrl(123)).toBe(false);
  });
});

describe('normalizeStoreUrl', () => {
  it('strips trailing slashes', () => {
    expect(normalizeStoreUrl('https://shop.example.com/')).toBe('https://shop.example.com');
    expect(normalizeStoreUrl('https://shop.example.com////')).toBe('https://shop.example.com');
  });

  it('lowercases scheme + host (path case preserved)', () => {
    expect(normalizeStoreUrl('HTTPS://Shop.Example.COM/Path/Ok')).toBe('https://shop.example.com/Path/Ok');
  });

  it('preserves port', () => {
    expect(normalizeStoreUrl('https://shop.example.com:8443/wp')).toBe('https://shop.example.com:8443/wp');
  });

  it('returns empty string for non-string', () => {
    expect(normalizeStoreUrl(null)).toBe('');
    expect(normalizeStoreUrl(undefined)).toBe('');
  });

  it('empty string for empty input', () => {
    expect(normalizeStoreUrl('')).toBe('');
    expect(normalizeStoreUrl('   ')).toBe('');
  });
});

describe('isValidWcEntityId', () => {
  it.each([1, 100, 999999999, '1', '100', '999999'])('accepts "%s"', (id) => {
    expect(isValidWcEntityId(id)).toBe(true);
  });

  it.each([0, -1, 1.5, '0', '-1', 'abc', '', null, undefined, {}])('rejects "%s"', (id) => {
    expect(isValidWcEntityId(id)).toBe(false);
  });
});

describe('isValidEmail', () => {
  it.each([
    'jane@example.com', 'a@b.co', 'user.name+tag@sub.domain.example.com',
  ])('accepts "%s"', (email) => {
    expect(isValidEmail(email)).toBe(true);
  });

  it.each([
    '', 'plain', '@example.com', 'jane@', 'jane@example', 'jane@.com',
    'a'.repeat(321) + '@example.com',  // too long
  ])('rejects "%s"', (email) => {
    expect(isValidEmail(email)).toBe(false);
  });
});

describe('isValidSku', () => {
  it.each(['ABC-123', 'sku_001', 'WIDGET-1.5', '12345', 'A'.repeat(100)])('accepts "%s"', (sku) => {
    expect(isValidSku(sku)).toBe(true);
  });

  it.each(['', 'sku with space', 'A'.repeat(101), 'sku!special', 'sku@email'])('rejects "%s"', (sku) => {
    expect(isValidSku(sku)).toBe(false);
  });
});

describe('isValidConsumerKey', () => {
  it.each([
    'ck_abcd1234567890ab',
    'ck_' + 'a'.repeat(32),
    'CK_ABCD1234567890AB',
  ])('accepts "%s"', (key) => {
    expect(isValidConsumerKey(key)).toBe(true);
  });

  it.each([
    '', 'cs_abcd1234567890ab', 'ck_short', 'ck_xyz!', 'ck_' + 'a'.repeat(129),
  ])('rejects "%s"', (key) => {
    expect(isValidConsumerKey(key)).toBe(false);
  });
});

describe('isValidConsumerSecret', () => {
  it.each(['cs_abcd1234567890ab', 'cs_' + 'f'.repeat(64)])('accepts "%s"', (s) => {
    expect(isValidConsumerSecret(s)).toBe(true);
  });

  it.each(['ck_abcd1234567890ab', 'cs_short', '', 'plain'])('rejects "%s"', (s) => {
    expect(isValidConsumerSecret(s)).toBe(false);
  });
});

describe('isValidWcStatus', () => {
  it('accepts customer roles', () => {
    expect(isValidWcStatus('customer', 'customer')).toBe(true);
    expect(isValidWcStatus('shop_manager', 'customer')).toBe(true);
    expect(isValidWcStatus('CUSTOMER', 'customer')).toBe(true); // case-insensitive
  });

  it('accepts product statuses', () => {
    expect(isValidWcStatus('publish', 'product')).toBe(true);
    expect(isValidWcStatus('draft', 'product')).toBe(true);
    expect(isValidWcStatus('pending', 'product')).toBe(true);
  });

  it('accepts order statuses', () => {
    for (const status of ORDER_STATUSES) {
      expect(isValidWcStatus(status, 'order')).toBe(true);
    }
  });

  it('rejects cross-kind values', () => {
    expect(isValidWcStatus('publish', 'order')).toBe(false);
    expect(isValidWcStatus('completed', 'product')).toBe(false);
    expect(isValidWcStatus('customer', 'order')).toBe(false);
  });

  it('rejects unknown values', () => {
    expect(isValidWcStatus('archived', 'product')).toBe(false);
    expect(isValidWcStatus('', 'order')).toBe(false);
    expect(isValidWcStatus(null, 'customer')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Webhook topic discrimination
// ════════════════════════════════════════════════════════════════════

describe('discriminateWebhookTopic', () => {
  it.each([...WEBHOOK_TOPICS])('discriminates topic "%s"', (topic) => {
    expect(discriminateWebhookTopic(topic)).toBe(topic);
  });

  it('case-insensitive', () => {
    expect(discriminateWebhookTopic('ORDER.UPDATED')).toBe('order.updated');
    expect(discriminateWebhookTopic('Customer.Created')).toBe('customer.created');
  });

  it('returns "unknown" for unrecognized topics', () => {
    expect(discriminateWebhookTopic('subscription.created')).toBe('unknown');
    expect(discriminateWebhookTopic('order.refunded')).toBe('unknown');
    expect(discriminateWebhookTopic('')).toBe('unknown');
  });

  it('returns "unknown" for non-string', () => {
    expect(discriminateWebhookTopic(null)).toBe('unknown');
    expect(discriminateWebhookTopic(undefined)).toBe('unknown');
    expect(discriminateWebhookTopic(123)).toBe('unknown');
  });
});

describe('parseWebhookTopic', () => {
  it('parses canonical topics', () => {
    expect(parseWebhookTopic('order.updated')).toEqual({ entity: 'order', action: 'updated' });
    expect(parseWebhookTopic('customer.created')).toEqual({ entity: 'customer', action: 'created' });
    expect(parseWebhookTopic('coupon.deleted')).toEqual({ entity: 'coupon', action: 'deleted' });
  });

  it('returns null for unknown topics', () => {
    expect(parseWebhookTopic('subscription.renewed')).toBeNull();
    expect(parseWebhookTopic('')).toBeNull();
    expect(parseWebhookTopic(null)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Update schema
// ════════════════════════════════════════════════════════════════════

describe('getUpdateSchema', () => {
  it('declares 12 webhook topics', () => {
    const s = getUpdateSchema();
    expect(s.topics).toHaveLength(12);
    expect(s.topics).toContain('order.created');
    expect(s.topics).toContain('coupon.deleted');
  });

  it('declares 4 entities + 3 actions', () => {
    const s = getUpdateSchema();
    expect([...s.entities].sort()).toEqual(['coupon', 'customer', 'order', 'product']);
    expect([...s.actions].sort()).toEqual(['created', 'deleted', 'updated']);
  });

  it('exposes flatFields including topic + entity + action + id + signature', () => {
    const s = getUpdateSchema();
    const names = s.flatFields.map((f) => f.name);
    expect(names).toContain('topic');
    expect(names).toContain('entity');
    expect(names).toContain('action');
    expect(names).toContain('id');
    expect(names).toContain('signature');
    expect(names).toContain('source');
    expect(names).toContain('delivery_id');
  });
});

// ════════════════════════════════════════════════════════════════════
// Auth helpers
// ════════════════════════════════════════════════════════════════════

describe('auth helpers', () => {
  it('getStoreUrl strips trailing slash', () => {
    expect(getStoreUrl({ url: 'https://shop.example.com/' })).toBe('https://shop.example.com');
    expect(getStoreUrl({ url: 'https://shop.example.com////' })).toBe('https://shop.example.com');
  });

  it('getStoreUrl falls back to creds.siteUrl', () => {
    expect(getStoreUrl({ siteUrl: 'https://alt.example.com' })).toBe('https://alt.example.com');
    expect(getStoreUrl({})).toBe('');
  });

  it('getApiVersion defaults wc/v3', () => {
    expect(getApiVersion({})).toBe('wc/v3');
    expect(WOOCOMMERCE_API_VERSION).toBe('wc/v3');
  });

  it('getApiVersion respects valid override', () => {
    expect(getApiVersion({ apiVersion: 'wc/v2' })).toBe('wc/v2');
  });

  it('getApiVersion rejects invalid format → fallback default', () => {
    expect(getApiVersion({ apiVersion: 'v3' })).toBe('wc/v3');
    expect(getApiVersion({ apiVersion: 'invalid' })).toBe('wc/v3');
  });

  it('buildUrl constructs full URL', () => {
    expect(buildUrl(FAKE_CREDS, '/customers')).toBe('https://shop.example.com/wp-json/wc/v3/customers');
    expect(buildUrl(FAKE_CREDS, 'customers')).toBe('https://shop.example.com/wp-json/wc/v3/customers');
  });

  it('buildAuthHeaders adds Basic auth when includeCredentialsInQuery=false (default)', () => {
    const headers = buildAuthHeaders(FAKE_CREDS);
    expect(headers.Authorization).toMatch(/^Basic /);
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('buildAuthHeaders OMITS Authorization when includeCredentialsInQuery=true', () => {
    const headers = buildAuthHeaders({ ...FAKE_CREDS, includeCredentialsInQuery: true });
    expect(headers.Authorization).toBeUndefined();
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('maybeAppendQueryAuth appends consumer_key+consumer_secret when flag set', () => {
    const url = maybeAppendQueryAuth(
      { ...FAKE_CREDS, includeCredentialsInQuery: true },
      'https://shop.example.com/wp-json/wc/v3/customers',
    );
    expect(url).toContain('consumer_key=');
    expect(url).toContain('consumer_secret=');
  });

  it('maybeAppendQueryAuth respects existing query string', () => {
    const url = maybeAppendQueryAuth(
      { ...FAKE_CREDS, includeCredentialsInQuery: true },
      'https://shop.example.com/wp-json/wc/v3/customers?per_page=10',
    );
    expect(url).toMatch(/per_page=10&consumer_key=/);
  });

  it('maybeAppendQueryAuth no-op when flag is false', () => {
    const original = 'https://shop.example.com/wp-json/wc/v3/customers';
    expect(maybeAppendQueryAuth(FAKE_CREDS, original)).toBe(original);
  });
});

// ════════════════════════════════════════════════════════════════════
// getStoreInfo — preflight + spoof detection
// ════════════════════════════════════════════════════════════════════

describe('getStoreInfo — happy path', () => {
  it('GETs /system_status with Basic auth', async () => {
    let calledUrl = '';
    let authHeader = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl  = String(input);
      authHeader = init?.headers?.Authorization;
      return makeRes({ status: 200, body: FAKE_STORE_INFO });
    }) as any;

    const out = await getStoreInfo(FAKE_CREDS);
    expect(out.environment.version).toBe('8.3.1');
    expect(out.environment.home_url).toBe('https://shop.example.com');
    expect(calledUrl).toContain('/wp-json/wc/v3/system_status');
    expect(authHeader).toMatch(/^Basic /);
  });

  it('uses query auth when includeCredentialsInQuery=true', async () => {
    let calledUrl = '';
    let authHeader: string | undefined;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl  = String(input);
      authHeader = init?.headers?.Authorization;
      return makeRes({ status: 200, body: FAKE_STORE_INFO });
    }) as any;

    await getStoreInfo({ ...FAKE_CREDS, includeCredentialsInQuery: true });
    expect(calledUrl).toContain('consumer_key=');
    expect(calledUrl).toContain('consumer_secret=');
    expect(authHeader).toBeUndefined();
  });

  it('returns full store info shape', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_STORE_INFO })) as any;
    const out = await getStoreInfo(FAKE_CREDS);
    expect(out.environment.wp_version).toBe('6.4.2');
    expect(out.theme?.name).toBe('Storefront');
    expect(out.active_plugins).toHaveLength(2);
  });
});

describe('getStoreInfo — credential validation', () => {
  it('throws when store URL missing', async () => {
    await expect(getStoreInfo({ consumerKey: 'ck_x', consumerSecret: 'cs_x' })).rejects.toThrow(
      /store URL is required/,
    );
  });

  it('throws when store URL format invalid', async () => {
    await expect(getStoreInfo({ ...FAKE_CREDS, url: 'not a url' })).rejects.toThrow(
      /store URL format invalid/,
    );
  });

  it('throws when consumerKey missing', async () => {
    await expect(getStoreInfo({ url: FAKE_CREDS.url, consumerSecret: 'cs_x' })).rejects.toThrow(
      /consumerKey and consumerSecret are required/,
    );
  });

  it('throws when consumerSecret missing', async () => {
    await expect(getStoreInfo({ url: FAKE_CREDS.url, consumerKey: 'ck_x' })).rejects.toThrow(
      /consumerKey and consumerSecret are required/,
    );
  });
});

describe('getStoreInfo — error handling', () => {
  it('throws WooCommerceApiError on 401', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { code: 'woocommerce_rest_authentication_error', message: 'Invalid signature' },
    })) as any;

    await expect(getStoreInfo(FAKE_CREDS)).rejects.toMatchObject({
      name: 'WooCommerceApiError',
      status: 401,
      message: expect.stringMatching(/Invalid signature/),
      errorCode: 'woocommerce_rest_authentication_error',
    });
  });

  it('throws WooCommerceApiError on 5xx without error body', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 503, body: {} })) as any;
    await expect(getStoreInfo(FAKE_CREDS)).rejects.toMatchObject({
      name: 'WooCommerceApiError',
      status: 503,
    });
  });

  it('throws WooCommerceApiError on JSON parse failure', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false, status: 502,
      headers: { get: () => null },
      json: async () => { throw new Error('Unexpected token <'); },
      text: async () => '<html>...</html>',
    } as unknown as Response)) as any;

    await expect(getStoreInfo(FAKE_CREDS)).rejects.toThrow(/invalid JSON response/);
  });

  it('throws WooCommerceApiError when 200 but missing environment.home_url', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: { environment: { version: '8.0.0' /* no home_url */ } },
    })) as any;
    await expect(getStoreInfo(FAKE_CREDS)).rejects.toThrow(/missing environment\.home_url/);
  });
});

describe('getStoreInfo — spoof detection (5to spoof guard del paradigm)', () => {
  it('throws WooCommerceStoreUrlMismatchError when home_url differs from creds.url', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        environment: {
          version: '8.0.0', wp_version: '6.4',
          home_url: 'https://malicious.example.com',  // ≠ creds.url
        },
      },
    })) as any;

    await expect(getStoreInfo(FAKE_CREDS)).rejects.toMatchObject({
      name: 'WooCommerceStoreUrlMismatchError',
      credsUrl:    'https://shop.example.com',
      responseUrl: 'https://malicious.example.com',
    });
  });

  it('passes when home_url matches creds.url exactly', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_STORE_INFO })) as any;
    const out = await getStoreInfo(FAKE_CREDS);
    expect(out.environment.home_url).toBe('https://shop.example.com');
  });

  it('passes when home_url matches with trailing-slash variation (normalized)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        environment: {
          version: '8.0.0', wp_version: '6.4',
          home_url: 'https://shop.example.com/',  // trailing slash, but normalized matches
        },
      },
    })) as any;
    const out = await getStoreInfo(FAKE_CREDS);
    expect(out.environment.home_url).toBe('https://shop.example.com/');
  });

  it('passes when home_url has different case (normalized lowercase)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        environment: {
          version: '8.0.0', wp_version: '6.4',
          home_url: 'https://SHOP.EXAMPLE.COM',
        },
      },
    })) as any;
    const out = await getStoreInfo(FAKE_CREDS);
    expect(out.environment.home_url).toBe('https://SHOP.EXAMPLE.COM');
  });

  it('mismatch error message includes both URLs for forensic trace', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        environment: {
          version: '8.0.0', wp_version: '6.4',
          home_url: 'https://malicious.example.com',
        },
      },
    })) as any;

    try {
      await getStoreInfo(FAKE_CREDS);
      expect.fail('expected throw');
    } catch (err) {
      expect((err as Error).message).toMatch(/shop\.example\.com/);
      expect((err as Error).message).toMatch(/malicious\.example\.com/);
      expect((err as Error).message).toMatch(/cross-tenant/);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// Error classes
// ════════════════════════════════════════════════════════════════════

describe('error classes', () => {
  it('WooCommerceStoreUrlMismatchError carries both URLs as fields', () => {
    const e = new WooCommerceStoreUrlMismatchError('https://creds.example.com', 'https://resp.example.com');
    expect(e.name).toBe('WooCommerceStoreUrlMismatchError');
    expect(e.credsUrl).toBe('https://creds.example.com');
    expect(e.responseUrl).toBe('https://resp.example.com');
    expect(e.message).toMatch(/creds\.example\.com/);
    expect(e.message).toMatch(/resp\.example\.com/);
  });

  it('WooCommerceApiError preserves all error fields', () => {
    const e = new WooCommerceApiError(401, 'Invalid signature', 'woocommerce_rest_authentication_error', { details: 'x' });
    expect(e.name).toBe('WooCommerceApiError');
    expect(e.status).toBe(401);
    expect(e.message).toMatch(/Invalid signature/);
    expect(e.errorCode).toBe('woocommerce_rest_authentication_error');
    expect(e.errorData).toEqual({ details: 'x' });
  });

  it('WooCommerceApiError optional fields default to undefined', () => {
    const e = new WooCommerceApiError(500, 'Server error');
    expect(e.errorCode).toBeUndefined();
    expect(e.errorData).toBeUndefined();
  });
});
