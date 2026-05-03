// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/woocommerce.test.ts — Fase 29.2
//
// Test suite covers:
//   · discoverSchema happy path (12 CRUD + trigger) + store URL spoof
//     detection delegated
//   · actionProfile dispatch (13 keys; throws on unknown)
//   · nativeTypeToCanonical / canonicalToNativeType / isWritable / nativeTypes
//   · assembleRequest per-op:
//       - customer/product/order create (required field validation)
//       - update (identity locator)
//       - get (identity locator)
//       - getAll (queryParams + cursor service-tag pagination)
//       - trigger:webhook (sentinel)
//   · Identity capture per-op (response.id numeric → externalId String)
//   · parseEntityList for getAll
//   · parseWebhookUpdate (topic header + body + signature surface)
//   · extractContinuationToken (WC X-WP-TotalPages header pagination)
//   · validateOutboundBinding (UnknownNativeTypeError + UnsafeSerialization)
//   · verifyWooCommerceSignature thin wrapper
//   · Auto-registration in barrel
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHmac } from 'crypto';
import {
  parseWebhookUpdate,
  verifyWooCommerceSignature,
  woocommerceHandshakeAdapter,
  woocommerceIdentityKindFor,
} from './woocommerce';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AssembleRequestInput,
} from './types';
import type { WooCommerceSchemaData } from '../types';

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
    version: '8.3.1', wp_version: '6.4.2',
    home_url: 'https://shop.example.com', php_version: '8.1.0',
  },
  theme: { name: 'Storefront', version: '4.5.0' },
  active_plugins: [],
};

async function discover(opName: string): Promise<WooCommerceSchemaData> {
  const [resource, operation] = opName.split(':');
  globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_STORE_INFO })) as any;
  const snapshot = await woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
    resource: resource!, operation: operation!,
  } as any);
  return snapshot.serviceData!;
}

function profileFor(opName: string): ActionProfile {
  const [resource, operation] = opName.split(':');
  return woocommerceHandshakeAdapter.actionProfile(resource!, operation!);
}

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema — happy path', () => {
  it.each([
    'customer:create', 'customer:update', 'customer:get', 'customer:getAll',
    'product:create', 'product:update', 'product:get', 'product:getAll',
    'order:create', 'order:update', 'order:get', 'order:getAll',
    'trigger:webhook',
  ])('returns schema snapshot for "%s"', async (op) => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_STORE_INFO })) as any;
    const [resource, operation] = op.split(':');
    const snap = await woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: resource!, operation: operation!,
    } as any);
    expect(snap.service).toBe('woocommerce');
    expect(snap.version).toBe('wc-rest-v3');
    expect(snap.serviceData?.resource).toBe(resource);
    expect(snap.serviceData?.operation).toBe(operation);
    expect(snap.serviceData?.fields?.length).toBeGreaterThan(0);
  });

  it('attaches storeInfo from getStoreInfo preflight', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 200, body: FAKE_STORE_INFO })) as any;
    const snap = await woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'order', operation: 'create',
    } as any);
    expect(snap.serviceData?.storeInfo).toMatchObject({
      version:    '8.3.1',
      wp_version: '6.4.2',
      home_url:   'https://shop.example.com',
    });
  });

  it('field descriptors carry nativeType + dataType + maxLength', async () => {
    const data = await discover('product:create');
    const name = data.fields!.find((f) => f.name === 'name');
    expect(name?.nativeType).toBe('woocommerce:Text');
    expect(name?.dataType).toBe('Text');
    expect(name?.maxLength).toBe(200);
  });
});

describe('discoverSchema — failure modes', () => {
  it('throws on missing resource', async () => {
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: '', operation: 'create' } as any),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('throws on missing operation', async () => {
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customer', operation: '' } as any),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('throws on unsupported op (delete is governed)', async () => {
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customer', operation: 'delete' } as any),
    ).rejects.toThrow(/unsupported operation/);
  });

  it('throws on missing url', async () => {
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(
        { consumerKey: 'ck_x', consumerSecret: 'cs_x' },
        { resource: 'customer', operation: 'create' } as any,
      ),
    ).rejects.toThrow(/store URL credential is required/);
  });

  it('throws on invalid url format', async () => {
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(
        { ...FAKE_CREDS, url: 'not a url' },
        { resource: 'customer', operation: 'create' } as any,
      ),
    ).rejects.toThrow(/store URL format invalid/);
  });

  it('wraps store URL spoof mismatch in SchemaDiscoveryError', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { environment: { version: '8.0.0', wp_version: '6.4', home_url: 'https://malicious.example.com' } },
    })) as any;
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customer', operation: 'create' } as any),
    ).rejects.toMatchObject({
      name: 'SchemaDiscoveryError',
      message: expect.stringMatching(/cross-tenant|mismatch/i),
    });
  });

  it('wraps WC API error in SchemaDiscoveryError', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { code: 'woocommerce_rest_authentication_error', message: 'Invalid signature' },
    })) as any;
    await expect(
      woocommerceHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customer', operation: 'create' } as any),
    ).rejects.toThrow(/Invalid signature/);
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile', () => {
  it.each([
    ['customer', 'create',  'reciprocal', false, 'externalId', false],
    ['customer', 'update',  'reciprocal', true,  'externalId', false],
    ['customer', 'get',     'inbound',    true,  'externalId', false],
    ['customer', 'getAll',  'inbound',    false, 'insertOnly', true ],
    ['product',  'create',  'reciprocal', false, 'externalId', false],
    ['product',  'update',  'reciprocal', true,  'externalId', false],
    ['order',    'create',  'reciprocal', false, 'externalId', false],
    ['order',    'getAll',  'inbound',    false, 'insertOnly', true ],
    ['trigger',  'webhook', 'inbound',    false, 'insertOnly', true ],
  ])('%s:%s → contract=%s needs=%s id=%s batch=%s',
    (resource, operation, contract, needsIdentity, identityKind, batchInbound) => {
      const profile = woocommerceHandshakeAdapter.actionProfile(resource, operation);
      expect(profile.service).toBe('woocommerce');
      expect(profile.contract).toBe(contract);
      expect(profile.needsIdentity).toBe(needsIdentity);
      expect(profile.identityKind).toBe(identityKind);
      expect(profile.batchInbound).toBe(batchInbound);
    });

  it('throws UnsupportedOperationError on unknown op', () => {
    expect(() => woocommerceHandshakeAdapter.actionProfile('foo', 'bar'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws on customer:delete (governed)', () => {
    expect(() => woocommerceHandshakeAdapter.actionProfile('customer', 'delete'))
      .toThrow(UnsupportedOperationError);
  });

  it('woocommerceIdentityKindFor exposes the kind', () => {
    expect(woocommerceIdentityKindFor('customer', 'create')).toBe('externalId');
    expect(woocommerceIdentityKindFor('customer', 'getAll')).toBe('insertOnly');
    expect(woocommerceIdentityKindFor('trigger', 'webhook')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type catalog
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes', () => {
  it('returns 35 entries', () => {
    expect(woocommerceHandshakeAdapter.nativeTypes()).toHaveLength(35);
  });

  it('every entry has writable + systemField flags', () => {
    for (const m of woocommerceHandshakeAdapter.nativeTypes()) {
      expect(m.writable).toBe(true);
      expect(typeof m.systemField).toBe('boolean');
    }
  });

  it('System types are flagged systemField=true', () => {
    const types = woocommerceHandshakeAdapter.nativeTypes();
    expect(types.find((t) => t.nativeType === 'woocommerce:Method')?.systemField).toBe(true);
    expect(types.find((t) => t.nativeType === 'woocommerce:StoreUrl')?.systemField).toBe(true);
    expect(types.find((t) => t.nativeType === 'woocommerce:Limit')?.systemField).toBe(true);
  });

  it('non-system types are systemField=false', () => {
    const types = woocommerceHandshakeAdapter.nativeTypes();
    expect(types.find((t) => t.nativeType === 'woocommerce:Email')?.systemField).toBe(false);
    expect(types.find((t) => t.nativeType === 'woocommerce:LineItem')?.systemField).toBe(false);
  });

  it('nativeTypeToCanonical resolves correctly', () => {
    expect(woocommerceHandshakeAdapter.nativeTypeToCanonical('woocommerce:Email')).toBe('String');
    expect(woocommerceHandshakeAdapter.nativeTypeToCanonical('woocommerce:Price')).toBe('String');  // decimal-as-string
    expect(woocommerceHandshakeAdapter.nativeTypeToCanonical('woocommerce:Bool')).toBe('Boolean');
    expect(woocommerceHandshakeAdapter.nativeTypeToCanonical('woocommerce:OrderStatus')).toBe('Enum');
    expect(woocommerceHandshakeAdapter.nativeTypeToCanonical('woocommerce:LineItem')).toBe('Object');
  });

  it('returns null for unknown', () => {
    expect(woocommerceHandshakeAdapter.nativeTypeToCanonical('unknown:type')).toBeNull();
  });

  it('canonicalToNativeType preferences', () => {
    expect(woocommerceHandshakeAdapter.canonicalToNativeType('Text')).toBe('woocommerce:Text');
    expect(woocommerceHandshakeAdapter.canonicalToNativeType('Long')).toBe('woocommerce:WCEntityId');
    expect(woocommerceHandshakeAdapter.canonicalToNativeType('URL')).toBe('woocommerce:StoreUrl');
  });

  it('isWritable flips on/off correctly', () => {
    expect(woocommerceHandshakeAdapter.isWritable('woocommerce:Email')).toBe(true);
    expect(woocommerceHandshakeAdapter.isWritable('unknown:type')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateOutboundBinding (via assembleRequest)
// ════════════════════════════════════════════════════════════════════

describe('outbound binding validation', () => {
  it('throws UnknownNativeTypeError on unknown native type', async () => {
    const data = await discover('customer:create');
    const profile = profileFor('customer:create');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { email: 'x@y.com' },
      outboundBindings:      [{ serviceField: 'email', serviceNativeType: 'woocommerce:Bogus', required: true }],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError when array given to text-class type', async () => {
    const data = await discover('customer:create');
    const profile = profileFor('customer:create');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { email: ['array', 'value'] },
      outboundBindings:      [{ serviceField: 'email', serviceNativeType: 'woocommerce:Email', required: true }],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(UnsafeSerializationError);
  });

  it('allows objects on Composite types (LineItem, Image, MetaData)', async () => {
    const data = await discover('product:create');
    const profile = profileFor('product:create');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        name: 'Widget',
        images: [{ src: 'https://x', alt: 'alt' }],
      },
      outboundBindings: [
        { serviceField: 'images', serviceNativeType: 'woocommerce:Image', required: false },
      ],
      identity: { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — customer:create / update / get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — customer:create', () => {
  it('builds POST /customers with email + body', async () => {
    const data = await discover('customer:create');
    const profile = profileFor('customer:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { email: 'jane@example.com', first_name: 'Jane' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.resource).toBe('customer');
    expect(out.operation).toBe('create');
    expect(out.endpoint).toBe('/customers');
    expect(out.httpMethod).toBe('POST');
    expect((out.body as any).email).toBe('jane@example.com');
    expect((out.body as any).first_name).toBe('Jane');
    expect(out.useExactFieldNames).toBe(true);
  });

  it('throws when email missing', async () => {
    const data = await discover('customer:create');
    const profile = profileFor('customer:create');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { first_name: 'Jane' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/email is required/);
  });

  it('strips system keys (resource/operation/useExactFieldNames) from body', async () => {
    const data = await discover('customer:create');
    const profile = profileFor('customer:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        email: 'x@y.com', first_name: 'X',
        resource: 'foo', operation: 'bar', useExactFieldNames: 'evil',
      },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.body).not.toHaveProperty('resource');
    expect(out.body).not.toHaveProperty('operation');
    expect(out.body).not.toHaveProperty('useExactFieldNames');
  });

  it('drops fields not in schema (drift safety)', async () => {
    const data = await discover('customer:create');
    const profile = profileFor('customer:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { email: 'x@y.com', not_in_schema: 'leak' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.body).not.toHaveProperty('not_in_schema');
  });
});

describe('assembleRequest — customer:update', () => {
  it('builds PUT /customers/{id} with identity locator', async () => {
    const data = await discover('customer:update');
    const profile = profileFor('customer:update');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { first_name: 'Janet' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '100' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.endpoint).toBe('/customers/100');
    expect(out.httpMethod).toBe('PUT');
    expect(out.entityId).toBe('100');
    expect((out.body as any).first_name).toBe('Janet');
  });

  it('throws on non-externalId identity', async () => {
    const data = await discover('customer:update');
    const profile = profileFor('customer:update');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { first_name: 'Janet' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/requires externalId identity/);
  });

  it('throws on empty identity value', async () => {
    const data = await discover('customer:update');
    const profile = profileFor('customer:update');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { first_name: 'Janet' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/identity\.value.*empty/);
  });
});

describe('assembleRequest — customer:get', () => {
  it('builds GET /customers/{id} with identity locator', async () => {
    const data = await discover('customer:get');
    const profile = profileFor('customer:get');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {},
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '100' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.endpoint).toBe('/customers/100');
    expect(out.httpMethod).toBe('GET');
    expect(out.entityId).toBe('100');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — product
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — product:create', () => {
  it('throws when name missing', async () => {
    const data = await discover('product:create');
    const profile = profileFor('product:create');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { regular_price: '19.99' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/name is required/);
  });

  it('transforms categories array of stringIds → array of {id: number}', async () => {
    const data = await discover('product:create');
    const profile = profileFor('product:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        name: 'Widget',
        categories: ['10', '11'],
      },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.body as any).categories).toEqual([{ id: 10 }, { id: 11 }]);
  });

  it('preserves categories already in {id} object shape', async () => {
    const data = await discover('product:create');
    const profile = profileFor('product:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        name: 'Widget',
        categories: [{ id: 5 }, { id: 6 }],
      },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.body as any).categories).toEqual([{ id: 5 }, { id: 6 }]);
  });

  it('preserves images + meta_data + tags arrays', async () => {
    const data = await discover('product:create');
    const profile = profileFor('product:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        name: 'Widget',
        images: [{ src: 'https://x', alt: 'A' }],
        tags: [{ id: 1 }],
        meta_data: [{ key: 'custom', value: 'v' }],
      },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.body as any).images).toHaveLength(1);
    expect((out.body as any).meta_data).toHaveLength(1);
    expect((out.body as any).tags).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — order
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — order:create', () => {
  it('throws when line_items missing or empty', async () => {
    const data = await discover('order:create');
    const profile = profileFor('order:create');
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { customer_id: 100 },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/line_items array is required/);

    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { customer_id: 100, line_items: [] },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/non-empty/);
  });

  it('builds order with line_items + status + shipping/billing', async () => {
    const data = await discover('order:create');
    const profile = profileFor('order:create');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        customer_id: 100,
        status: 'pending',
        line_items: [{ product_id: 5, quantity: 2 }],
        billing:  { first_name: 'Jane', country: 'US' },
        shipping: { first_name: 'Jane', country: 'US' },
      },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.endpoint).toBe('/orders');
    expect(out.httpMethod).toBe('POST');
    expect((out.body as any).line_items).toHaveLength(1);
    expect((out.body as any).status).toBe('pending');
    expect((out.body as any).billing.country).toBe('US');
  });
});

describe('assembleRequest — order:update', () => {
  it('PUT /orders/{id} for status change (no line_items needed)', async () => {
    const data = await discover('order:update');
    const profile = profileFor('order:update');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { status: 'completed' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '999' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.endpoint).toBe('/orders/999');
    expect(out.httpMethod).toBe('PUT');
    expect((out.body as any).status).toBe('completed');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getAll (cursor service-tag pagination)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — getAll', () => {
  it('product:getAll builds GET /products with queryParams from filters', async () => {
    const data = await discover('product:getAll');
    const profile = profileFor('product:getAll');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { search: 'widget', status: 'publish', per_page: 25 },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.endpoint).toBe('/products');
    expect(out.httpMethod).toBe('GET');
    expect((out.queryParams as any).search).toBe('widget');
    expect((out.queryParams as any).status).toBe('publish');
    expect((out.queryParams as any).per_page).toBe(25);
  });

  it('cursor service-tag drives page+per_page (paridad Fase 15.6 M.4)', async () => {
    const data = await discover('order:getAll');
    const profile = profileFor('order:getAll');
    const cursor = JSON.stringify({ p: 3, l: 50, s: 'woocommerce' });
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { cursor, status: 'completed' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.queryParams as any).page).toBe(3);
    expect((out.queryParams as any).per_page).toBe(50);
    expect((out.queryParams as any).status).toBe('completed');
  });

  it('rejects cursor with wrong service-tag', async () => {
    const data = await discover('order:getAll');
    const profile = profileFor('order:getAll');
    const cursor = JSON.stringify({ p: 1, l: 50, s: 'shopify' });  // wrong service
    expect(() => woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { cursor },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/cursor service-tag mismatch/);
  });

  it('falls back to legacy page+per_page params when no cursor', async () => {
    const data = await discover('customer:getAll');
    const profile = profileFor('customer:getAll');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { page: 2, per_page: 25 },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.queryParams as any).page).toBe(2);
    expect((out.queryParams as any).per_page).toBe(25);
  });

  it('legacy `limit` param maps to per_page when per_page absent', async () => {
    const data = await discover('customer:getAll');
    const profile = profileFor('customer:getAll');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { limit: 30 },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.queryParams as any).per_page).toBe(30);
  });

  it('drops empty/undefined queryParams', async () => {
    const data = await discover('customer:getAll');
    const profile = profileFor('customer:getAll');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { search: '', email: undefined, role: 'customer' },
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.queryParams as any)).not.toHaveProperty('search');
    expect((out.queryParams as any)).not.toHaveProperty('email');
    expect((out.queryParams as any).role).toBe('customer');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — trigger:webhook (sentinel)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — trigger:webhook', () => {
  it('emits sentinel envelope', async () => {
    const data = await discover('trigger:webhook');
    const profile = profileFor('trigger:webhook');
    const out = woocommerceHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {},
      outboundBindings:      [],
      identity:              { kind: 'none' } as any,
      profile,
    } as unknown as AssembleRequestInput);
    expect(out).toEqual({
      resource: 'trigger',
      operation: 'webhook',
      useExactFieldNames: true,
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — single entity (create/update/get)
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — single entity', () => {
  const ENTITY_RESPONSE = {
    id: 100,
    email: 'jane@example.com',
    first_name: 'Jane',
    date_created: '2026-04-30T10:00:00',
  };

  it.each(['customer:create', 'customer:update', 'customer:get'])(
    'captures identity via response.id (numeric → String) for %s',
    (op) => {
      const profile = profileFor(op);
      const items = woocommerceHandshakeAdapter.parseResponse(ENTITY_RESPONSE, profile);
      expect(items).toHaveLength(1);
      expect(items[0].identity).toEqual({ externalId: '100' });
      expect(items[0].fields._externalId).toBe('100');
      expect(items[0].fields.email).toBe('jane@example.com');
    },
  );

  it('handles ExecuteResponse envelope wrapping', () => {
    const profile = profileFor('customer:create');
    const items = woocommerceHandshakeAdapter.parseResponse({ success: true, data: ENTITY_RESPONSE }, profile);
    expect(items[0].identity).toEqual({ externalId: '100' });
  });

  it('returns null identity when id missing', () => {
    const profile = profileFor('customer:get');
    const items = woocommerceHandshakeAdapter.parseResponse({ email: 'no-id@example.com' }, profile);
    expect(items[0].identity).toBeNull();
  });

  it('returns empty list for null/undefined response', () => {
    const profile = profileFor('customer:create');
    expect(woocommerceHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
    expect(woocommerceHandshakeAdapter.parseResponse(undefined, profile)).toEqual([]);
  });
});

describe('parseResponse — getAll (entity list)', () => {
  it('parses array of entities each with identity', () => {
    const profile = profileFor('customer:getAll');
    const items = woocommerceHandshakeAdapter.parseResponse(
      [{ id: 1, email: 'a@x' }, { id: 2, email: 'b@x' }],
      profile,
    );
    expect(items).toHaveLength(2);
    expect(items[0].identity).toEqual({ externalId: '1' });
    expect(items[1].identity).toEqual({ externalId: '2' });
  });

  it('handles envelope wrapping', () => {
    const profile = profileFor('product:getAll');
    const items = woocommerceHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 5, name: 'A' }, { id: 6, name: 'B' }] },
      profile,
    );
    expect(items).toHaveLength(2);
    expect(items[0].fields.name).toBe('A');
  });

  it('returns [] for non-array data', () => {
    const profile = profileFor('order:getAll');
    expect(woocommerceHandshakeAdapter.parseResponse({ id: 1 }, profile)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseWebhookUpdate
// ════════════════════════════════════════════════════════════════════

describe('parseWebhookUpdate', () => {
  it('flattens order.updated webhook with header topic + body', () => {
    const items = parseWebhookUpdate({
      headers: {
        'x-wc-webhook-topic':       'order.updated',
        'x-wc-webhook-source':      'https://shop.example.com',
        'x-wc-webhook-signature':   'abc123==',
        'x-wc-webhook-delivery-id': 'd-uuid-1',
      },
      body: {
        id: 999,
        status: 'completed',
        total: '49.99',
      },
    });
    expect(items).toHaveLength(1);
    const f = items[0].fields;
    expect(f.topic).toBe('order.updated');
    expect(f.entity).toBe('order');
    expect(f.action).toBe('updated');
    expect(f.id).toBe(999);
    expect(f.source).toBe('https://shop.example.com');
    expect(f.signature).toBe('abc123==');
    expect(f.delivery_id).toBe('d-uuid-1');
    expect(f.status).toBe('completed');
    expect(f.total).toBe('49.99');
    expect(f._topic).toBe('order.updated');
  });

  it('handles unknown topic defensively', () => {
    const items = parseWebhookUpdate({
      headers: { 'x-wc-webhook-topic': 'subscription.renewed' },
      body: { id: 5 },
    });
    expect(items[0].fields._topic).toBe('unknown');
    expect(items[0].fields.entity).toBe('');
    expect(items[0].fields.action).toBe('');
  });

  it('falls back to params.topic when header missing', () => {
    const items = parseWebhookUpdate({
      topic: 'product.created',
      body: { id: 5, name: 'Widget' },
    });
    expect(items[0].fields.entity).toBe('product');
    expect(items[0].fields.action).toBe('created');
  });

  it('returns [] for null/non-object', () => {
    expect(parseWebhookUpdate(null)).toEqual([]);
    expect(parseWebhookUpdate(undefined)).toEqual([]);
    expect(parseWebhookUpdate('string')).toEqual([]);
  });

  it('reads body directly when no .body envelope (alt shape)', () => {
    const items = parseWebhookUpdate({
      headers: { 'x-wc-webhook-topic': 'customer.created' },
      id: 100,
      email: 'jane@example.com',
    });
    expect(items[0].fields.entity).toBe('customer');
    expect(items[0].fields.id).toBe(100);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken (X-WP-TotalPages cursor)
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('returns next-page cursor when currentPage < totalPages', () => {
    const profile = profileFor('product:getAll');
    const cursor = woocommerceHandshakeAdapter.extractContinuationToken!(
      {
        meta: {
          page: 1,
          per_page: 50,
          headers: { 'x-wp-totalpages': '5', 'x-wp-total': '247' },
        },
      },
      profile,
    );
    expect(cursor).not.toBeNull();
    const parsed = JSON.parse(cursor!);
    expect(parsed).toEqual({ p: 2, l: 50, s: 'woocommerce' });
  });

  it('returns null when last page reached', () => {
    const profile = profileFor('product:getAll');
    const cursor = woocommerceHandshakeAdapter.extractContinuationToken!(
      {
        meta: {
          page: 5, per_page: 50,
          headers: { 'x-wp-totalpages': '5' },
        },
      },
      profile,
    );
    expect(cursor).toBeNull();
  });

  it('returns null for non-batch ops', () => {
    const profile = profileFor('customer:create');
    expect(woocommerceHandshakeAdapter.extractContinuationToken!(
      { meta: { headers: { 'x-wp-totalpages': '5' } } },
      profile,
    )).toBeNull();
  });

  it('returns null for trigger:webhook', () => {
    const profile = profileFor('trigger:webhook');
    expect(woocommerceHandshakeAdapter.extractContinuationToken!(
      { meta: { headers: { 'x-wp-totalpages': '5' } } },
      profile,
    )).toBeNull();
  });

  it('returns null when meta absent (legacy executor flow)', () => {
    const profile = profileFor('product:getAll');
    expect(woocommerceHandshakeAdapter.extractContinuationToken!(
      [{ id: 1 }, { id: 2 }],
      profile,
    )).toBeNull();
  });

  it('handles uppercase header variant', () => {
    const profile = profileFor('order:getAll');
    const cursor = woocommerceHandshakeAdapter.extractContinuationToken!(
      {
        meta: {
          page: 2, per_page: 100,
          headers: { 'X-WP-TotalPages': '10' },
        },
      },
      profile,
    );
    const parsed = JSON.parse(cursor!);
    expect(parsed).toEqual({ p: 3, l: 100, s: 'woocommerce' });
  });
});

// ════════════════════════════════════════════════════════════════════
// verifyWooCommerceSignature thin wrapper
// ════════════════════════════════════════════════════════════════════

describe('verifyWooCommerceSignature', () => {
  const SECRET = 'wc-webhook-secret-xyz';
  const BODY = JSON.stringify({ id: 999, status: 'completed' });

  it('valid base64 sha256 signature → ok', () => {
    const sig = createHmac('sha256', SECRET).update(BODY).digest('base64');
    expect(verifyWooCommerceSignature(BODY, sig, SECRET).valid).toBe(true);
  });

  it('digest mismatch on tampered body', () => {
    const sig = createHmac('sha256', SECRET).update(BODY).digest('base64');
    expect(verifyWooCommerceSignature(BODY.replace('completed', 'cancelled'), sig, SECRET).valid).toBe(false);
  });

  it('rejects missing signature', () => {
    expect(verifyWooCommerceSignature(BODY, undefined, SECRET).reason).toBe('missing_signature_header');
  });

  it('rejects missing secret', () => {
    const sig = createHmac('sha256', SECRET).update(BODY).digest('base64');
    expect(verifyWooCommerceSignature(BODY, sig, undefined).reason).toBe('missing_secret');
  });

  it('rejects malformed signature (wrong format)', () => {
    expect(verifyWooCommerceSignature(BODY, 'not-base64!@#', SECRET).reason).toBe('malformed_signature_header');
  });
});

// ════════════════════════════════════════════════════════════════════
// Auto-registration in barrel
// ════════════════════════════════════════════════════════════════════

describe('module exports + barrel registration', () => {
  it('adapter is registered in barrel registry', async () => {
    const { getAdapter } = await import('./registry');
    await import('./index');
    const reg = getAdapter('woocommerce');
    expect(reg).toBeDefined();
    expect(reg?.service).toBe('woocommerce');
    expect(reg?.displayName).toBe('WooCommerce');
  });
});
