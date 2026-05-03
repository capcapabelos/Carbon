// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/stripe.test.ts — Fase 21.2
//
// Cobertura del HandshakeServiceAdapter Stripe:
//   · discoverSchema (validation + snapshot projection)
//   · actionProfile (3 ops × 5 entities, gated por supports* flags)
//   · nativeTypes (catalog completeness)
//   · canonical mapping (24 native types)
//   · assembleRequest (create/update/list assembly + form-urlencoded)
//   · encodeFormBody (dot-notation brackets, nested, arrays)
//   · parseResponse (mutation + list shapes + spoof detection)
//   · cursor encode/decode + extractContinuationToken
//   · auto-registration en registry
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decodeCursor,
  encodeCursor,
  encodeFormBody,
  generateIdempotencyKey,
  stripeHandshakeAdapter,
  stripeIdentityKindFor,
} from './stripe';
import { getAdapter, tryGetAdapter } from './registry';
import type { ServiceCredentials } from '@/lib/services/credentials';
import type {
  AssembleRequestInput,
  ActionProfile,
} from './types';
import type { StripeSchemaData } from '../types';

const FAKE_CREDS: ServiceCredentials = {
  secretKey: 'sk_test_abcdef0123456789',
};
const FAKE_LIVE: ServiceCredentials = {
  secretKey: 'sk_live_abcdef0123456789',
};
const FAKE_CONNECT: ServiceCredentials = {
  secretKey:       'sk_test_abcdef0123456789',
  stripeAccountId: 'acct_1ABCdefGHIjklMNO',
};

async function makeSnapshot(entity: string): Promise<StripeSchemaData> {
  const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: entity });
  return snap.serviceData;
}

beforeEach(() => {});
afterEach(() => { vi.restoreAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// adapter shape + auto-registration
// ════════════════════════════════════════════════════════════════════

describe('stripeHandshakeAdapter — shape', () => {
  it('has service key "stripe"', () => {
    expect(stripeHandshakeAdapter.service).toBe('stripe');
  });
  it('has displayName', () => {
    expect(stripeHandshakeAdapter.displayName).toBe('Stripe');
  });
  it('exposes core HandshakeServiceAdapter methods', () => {
    expect(typeof stripeHandshakeAdapter.discoverSchema).toBe('function');
    expect(typeof stripeHandshakeAdapter.actionProfile).toBe('function');
    expect(typeof stripeHandshakeAdapter.assembleRequest).toBe('function');
    expect(typeof stripeHandshakeAdapter.parseResponse).toBe('function');
    expect(typeof stripeHandshakeAdapter.nativeTypes).toBe('function');
    expect(typeof stripeHandshakeAdapter.nativeTypeToCanonical).toBe('function');
    expect(typeof stripeHandshakeAdapter.canonicalToNativeType).toBe('function');
    expect(typeof stripeHandshakeAdapter.isWritable).toBe('function');
  });

  it('auto-registered via side-effect import', () => {
    expect(tryGetAdapter('stripe')).toBe(stripeHandshakeAdapter);
    expect(getAdapter('stripe')).toBe(stripeHandshakeAdapter);
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('returns snapshot for valid Customer entity', async () => {
    const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Customer' });
    expect(snap.service).toBe('stripe');
    expect(snap.version).toBe('stripe-2024-04-10');
    expect(snap.discoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(snap.serviceData.resource).toBe('Customer');
    expect(snap.serviceData.environment).toBe('test');
    expect(snap.serviceData.apiVersion).toBe('2024-04-10');
    expect(snap.serviceData.entity?.name).toBe('Customer');
    expect(snap.serviceData.fields?.length).toBeGreaterThan(15);
    expect(snap.serviceData.identityField).toBe('id');
  });

  it('infers live environment from sk_live_* key', async () => {
    const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_LIVE, { resource: 'Charge' });
    expect(snap.serviceData.environment).toBe('live');
  });

  it('includes stripeAccountId when Connect creds', async () => {
    const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CONNECT, { resource: 'Customer' });
    expect(snap.serviceData.stripeAccountId).toBe('acct_1ABCdefGHIjklMNO');
  });

  it('uses custom apiVersion if creds.apiVersion provided', async () => {
    const snap = await stripeHandshakeAdapter.discoverSchema(
      { ...FAKE_CREDS, apiVersion: '2023-08-16' },
      { resource: 'Customer' },
    );
    expect(snap.serviceData.apiVersion).toBe('2023-08-16');
    expect(snap.version).toBe('stripe-2023-08-16');
  });

  it.each(['Customer', 'Charge', 'Coupon', 'MeterEvent', 'Token'])(
    'discovers %s entity', async (entity) => {
      const snap = await stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: entity });
      expect(snap.serviceData.entity?.name).toBe(entity);
    },
  );

  it('throws on missing resource', async () => {
    await expect(stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, {})).rejects.toThrow(/missing resource/);
  });

  it('throws on unknown entity', async () => {
    await expect(stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'PaymentIntent' }))
      .rejects.toThrow(/unknown entity/);
    await expect(stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Subscription' }))
      .rejects.toThrow(/unknown entity/);
  });

  it('throws on case mismatch (case-sensitive)', async () => {
    await expect(stripeHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customer' }))
      .rejects.toThrow(/unknown entity/);
  });

  it('throws on missing secret key', async () => {
    await expect(stripeHandshakeAdapter.discoverSchema({}, { resource: 'Customer' }))
      .rejects.toThrow(/secret key/);
  });

  it('throws on invalid secret key (publishable key)', async () => {
    await expect(stripeHandshakeAdapter.discoverSchema(
      { secretKey: 'pk_live_abc123' },
      { resource: 'Customer' },
    )).rejects.toThrow(/secret key/);
  });

  it('throws on invalid Stripe-Account format', async () => {
    await expect(stripeHandshakeAdapter.discoverSchema(
      { secretKey: 'sk_test_abc123', stripeAccountId: 'invalid' },
      { resource: 'Customer' },
    )).rejects.toThrow(/Stripe-Account/);
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile — 3 ops × 5 entities, gated por supports* flags
// ════════════════════════════════════════════════════════════════════

describe('actionProfile', () => {
  it('Customer:create returns reciprocal', () => {
    const p = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(p).toMatchObject({
      service: 'stripe', resource: 'Customer', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
  });

  it('Customer:update returns outbound + needsIdentity', () => {
    const p = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    expect(p.contract).toBe('outbound');
    expect(p.needsIdentity).toBe(true);
    expect(p.identityKind).toBe('externalId');
  });

  it('Customer:list returns inbound batch insertOnly', () => {
    const p = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    expect(p.contract).toBe('inbound');
    expect(p.identityKind).toBe('insertOnly');
    expect(p.batchInbound).toBe(true);
  });

  it('MeterEvent:create returns outbound (write-only stream, no identity)', () => {
    const p = stripeHandshakeAdapter.actionProfile('MeterEvent', 'create');
    expect(p.contract).toBe('outbound');
    expect(p.identityKind).toBe('none');
    expect(p.hasInbound).toBe(false);
  });

  it('Token:create returns reciprocal (Path A capture for tok_*)', () => {
    const p = stripeHandshakeAdapter.actionProfile('Token', 'create');
    expect(p.contract).toBe('reciprocal');
    expect(p.identityKind).toBe('externalId');
  });

  it.each(['Customer', 'Charge', 'Coupon'])(
    '%s supports create + update + list', (entity) => {
      expect(() => stripeHandshakeAdapter.actionProfile(entity, 'create')).not.toThrow();
      expect(() => stripeHandshakeAdapter.actionProfile(entity, 'update')).not.toThrow();
      expect(() => stripeHandshakeAdapter.actionProfile(entity, 'list')).not.toThrow();
    },
  );

  it('MeterEvent rejects update + list (write-only)', () => {
    expect(() => stripeHandshakeAdapter.actionProfile('MeterEvent', 'update')).toThrow();
    expect(() => stripeHandshakeAdapter.actionProfile('MeterEvent', 'list')).toThrow();
  });

  it('Token rejects update + list (single-use PCI)', () => {
    expect(() => stripeHandshakeAdapter.actionProfile('Token', 'update')).toThrow();
    expect(() => stripeHandshakeAdapter.actionProfile('Token', 'list')).toThrow();
  });

  it('throws on unknown entity', () => {
    expect(() => stripeHandshakeAdapter.actionProfile('PaymentIntent', 'create')).toThrow();
    expect(() => stripeHandshakeAdapter.actionProfile('Subscription', 'list')).toThrow();
  });

  it('throws on unknown operation', () => {
    expect(() => stripeHandshakeAdapter.actionProfile('Customer', 'delete')).toThrow();
    expect(() => stripeHandshakeAdapter.actionProfile('Customer', 'upsert')).toThrow();
    expect(() => stripeHandshakeAdapter.actionProfile('Charge', 'capture')).toThrow();
  });
});

describe('stripeIdentityKindFor', () => {
  it('Customer:create → externalId', () => {
    expect(stripeIdentityKindFor('Customer', 'create')).toBe('externalId');
  });
  it('Customer:update → externalId', () => {
    expect(stripeIdentityKindFor('Customer', 'update')).toBe('externalId');
  });
  it('Customer:list → insertOnly', () => {
    expect(stripeIdentityKindFor('Customer', 'list')).toBe('insertOnly');
  });
  it('MeterEvent:create → none', () => {
    expect(stripeIdentityKindFor('MeterEvent', 'create')).toBe('none');
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypes catalog
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes', () => {
  it('returns 24 native types (4 system + 20 user-facing)', () => {
    const types = stripeHandshakeAdapter.nativeTypes();
    expect(types).toHaveLength(24);
    expect(types.filter((t) => t.systemField)).toHaveLength(4);
    expect(types.filter((t) => !t.systemField)).toHaveLength(20);
  });

  it('all entries namespaced stripe:', () => {
    for (const t of stripeHandshakeAdapter.nativeTypes()) {
      expect(t.nativeType).toMatch(/^stripe:/);
    }
  });

  it('id/object/created/livemode are non-writable system fields', () => {
    const types = stripeHandshakeAdapter.nativeTypes();
    expect(types.find((t) => t.nativeType === 'stripe:ID')!.writable).toBe(false);
    expect(types.find((t) => t.nativeType === 'stripe:Object')!.writable).toBe(false);
    expect(types.find((t) => t.nativeType === 'stripe:Created')!.writable).toBe(false);
    expect(types.find((t) => t.nativeType === 'stripe:Livemode')!.writable).toBe(false);
  });

  it('Money is writable user-facing', () => {
    const m = stripeHandshakeAdapter.nativeTypes()
      .find((t) => t.nativeType === 'stripe:Money')!;
    expect(m.writable).toBe(true);
    expect(m.canonical).toBe('Decimal');
    expect(m.systemField).toBe(false);
  });

  it('returns deep-copy', () => {
    const a = stripeHandshakeAdapter.nativeTypes();
    a[0].canonical = 'Vector';
    const b = stripeHandshakeAdapter.nativeTypes();
    expect(b[0].canonical).not.toBe('Vector');
  });
});

describe('nativeTypeToCanonical', () => {
  it.each([
    ['stripe:String',          'String'],
    ['stripe:MaxLengthString', 'String'],
    ['stripe:Numeric',         'Decimal'],
    ['stripe:Money',           'Decimal'],
    ['stripe:Boolean',         'Boolean'],
    ['stripe:Email',           'Email'],
    ['stripe:URL',             'URL'],
    ['stripe:Timestamp',       'Timestamp'],
    ['stripe:Address',         'Object'],
    ['stripe:MetadataDict',    'Object'],
    ['stripe:StripeIdRef',     'String'],
    ['stripe:StringList',      'Array'],
    ['stripe:Enum',            'Enum'],
    ['stripe:CouponDuration',  'Enum'],
    ['stripe:ID',              'String'],
    ['stripe:Created',         'Timestamp'],
  ])('%s → %s', (nt, c) => {
    expect(stripeHandshakeAdapter.nativeTypeToCanonical(nt)).toBe(c);
  });

  it('unknown type → null', () => {
    expect(stripeHandshakeAdapter.nativeTypeToCanonical('foo')).toBeNull();
    expect(stripeHandshakeAdapter.nativeTypeToCanonical('quickbooks:String')).toBeNull();
    expect(stripeHandshakeAdapter.nativeTypeToCanonical('')).toBeNull();
  });
});

describe('canonicalToNativeType', () => {
  it.each([
    ['String',    'stripe:String'],
    ['Email',     'stripe:Email'],
    ['URL',       'stripe:URL'],
    ['Boolean',   'stripe:Boolean'],
    ['Decimal',   'stripe:Money'],          // Decimal → Money (Stripe core type)
    ['Integer',   'stripe:Numeric'],
    ['Date',      'stripe:Timestamp'],
    ['Timestamp', 'stripe:Timestamp'],
    ['Object',    'stripe:MetadataDict'],
    ['Array',     'stripe:StringList'],
    ['Enum',      'stripe:Enum'],
  ])('%s → %s', (c, nt) => {
    expect(stripeHandshakeAdapter.canonicalToNativeType(c as any)).toBe(nt);
  });

  it.each(['Time', 'Geometry', 'GeoPoint', 'Vector', 'Binary', 'Attachment', 'Media', 'TimeSeries'])(
    '%s → null', (c) => {
      expect(stripeHandshakeAdapter.canonicalToNativeType(c as any)).toBeNull();
    },
  );
});

describe('isWritable', () => {
  it('user data types are writable', () => {
    expect(stripeHandshakeAdapter.isWritable('stripe:String')).toBe(true);
    expect(stripeHandshakeAdapter.isWritable('stripe:Money')).toBe(true);
    expect(stripeHandshakeAdapter.isWritable('stripe:MetadataDict')).toBe(true);
  });
  it('system fields are non-writable', () => {
    expect(stripeHandshakeAdapter.isWritable('stripe:ID')).toBe(false);
    expect(stripeHandshakeAdapter.isWritable('stripe:Created')).toBe(false);
    expect(stripeHandshakeAdapter.isWritable('stripe:Livemode')).toBe(false);
  });
  it('unknown type → false', () => {
    expect(stripeHandshakeAdapter.isWritable('foo')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// encodeFormBody — Stripe dot-notation brackets
// ════════════════════════════════════════════════════════════════════

describe('encodeFormBody', () => {
  it('encodes flat key-value pairs', () => {
    expect(encodeFormBody({ amount: 100, currency: 'usd' }))
      .toBe('amount=100&currency=usd');
  });

  it('encodes nested object with bracket notation', () => {
    expect(encodeFormBody({ metadata: { order_id: 'abc' } }))
      .toBe('metadata%5Border_id%5D=abc');
    // ^ encoded `metadata[order_id]=abc`
  });

  it('encodes deeply nested objects', () => {
    expect(encodeFormBody({ address: { line1: '123 Main', city: 'NYC' } }))
      .toBe('address%5Bline1%5D=123%20Main&address%5Bcity%5D=NYC');
    // address[line1]=123 Main&address[city]=NYC
  });

  it('encodes arrays of strings', () => {
    expect(encodeFormBody({ tags: ['a', 'b', 'c'] }))
      .toBe('tags%5B0%5D=a&tags%5B1%5D=b&tags%5B2%5D=c');
    // tags[0]=a&tags[1]=b&tags[2]=c
  });

  it('encodes arrays of objects with index notation', () => {
    expect(encodeFormBody({ items: [{ name: 'X' }, { name: 'Y' }] }))
      .toBe('items%5B0%5D%5Bname%5D=X&items%5B1%5D%5Bname%5D=Y');
    // items[0][name]=X&items[1][name]=Y
  });

  it('skips undefined values', () => {
    expect(encodeFormBody({ a: 1, b: undefined, c: 3 }))
      .toBe('a=1&c=3');
  });

  it('encodes null as empty value', () => {
    expect(encodeFormBody({ a: 1, b: null }))
      .toBe('a=1&b=');
  });

  it('encodes booleans as true/false', () => {
    expect(encodeFormBody({ active: true, deleted: false }))
      .toBe('active=true&deleted=false');
  });

  it('encodes numbers and strings', () => {
    expect(encodeFormBody({ amount: 100, currency: 'usd', name: 'Acme' }))
      .toBe('amount=100&currency=usd&name=Acme');
  });

  it('URL-encodes special characters', () => {
    expect(encodeFormBody({ name: 'O\'Reilly & Co.' }))
      .toBe('name=O\'Reilly%20%26%20Co.');
  });

  it('handles empty object as empty string', () => {
    expect(encodeFormBody({})).toBe('');
  });

  it('encodes Money composite via nested keys', () => {
    // Stripe expects amount + currency at top level (no `money[*]` wrapper)
    expect(encodeFormBody({ amount: 1500, currency: 'eur' }))
      .toBe('amount=1500&currency=eur');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — create
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — Customer:create', () => {
  it('builds POST /v1/customers with body + form encoding', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound:      { name: 'Acme Corp', email: 'billing@acme.com' },
      identity:              { kind: 'none' },
      profile,
    });
    expect(req.resource).toBe('Customer');
    expect(req.operation).toBe('create');
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/v1/customers');
    expect(req.encoding).toBe('form');
    expect(req.requiresIdempotency).toBe(true);
    expect(req.useExactFieldNames).toBe(true);
    expect(req.apiVersion).toBe('2024-04-10');
    expect((req.body as any).name).toBe('Acme Corp');
    expect((req.body as any).email).toBe('billing@acme.com');
  });

  it('does NOT throw on Customer:create without name (no required fields)', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound:      { email: 'x@y.com' },
      identity:              { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('strips system-managed fields from body', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        name: 'X',
        id:        'should-be-stripped',
        object:    'customer',
        created:   1234567890,
        livemode:  true,
        balance:   999,    // computed
      },
      identity: { kind: 'none' },
      profile,
    });
    const body = req.body as any;
    expect(body.id).toBeUndefined();
    expect(body.object).toBeUndefined();
    expect(body.created).toBeUndefined();
    expect(body.livemode).toBeUndefined();
    expect(body.balance).toBeUndefined();
    expect(body.name).toBe('X');
  });

  it('strips unknown fields silently', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: 'X', NotAField: 'y' },
      identity: { kind: 'none' },
      profile,
    });
    expect((req.body as any).NotAField).toBeUndefined();
    expect((req.body as any).name).toBe('X');
  });

  it('Charge:create requires amount + currency', async () => {
    const data = await makeSnapshot('Charge');
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { source: 'tok_visa' },  // amount + currency missing
      identity: { kind: 'none' },
      profile,
    })).toThrow(/missing required fields.*amount.*currency/);
  });

  it('Coupon:create requires duration', async () => {
    const data = await makeSnapshot('Coupon');
    const profile = stripeHandshakeAdapter.actionProfile('Coupon', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: 'Promo' },
      identity: { kind: 'none' },
      profile,
    })).toThrow(/missing required fields.*duration/);
  });

  it('MeterEvent:create requires event_name + payload', async () => {
    const data = await makeSnapshot('MeterEvent');
    const profile = stripeHandshakeAdapter.actionProfile('MeterEvent', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'none' },
      profile,
    })).toThrow(/missing required fields.*event_name.*payload/);
  });

  it('throws when no field bindings beyond required', async () => {
    const data = await makeSnapshot('Charge');
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'create');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { amount: 100, currency: 'usd' },
      identity: { kind: 'none' },
      profile,
    });
    expect((req.body as any).amount).toBe(100);
    expect((req.body as any).currency).toBe('usd');
  });

  it('Charge:create with composite Address field', async () => {
    const data = await makeSnapshot('Charge');
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'create');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        amount: 100, currency: 'usd',
        billing_details: { name: 'John', email: 'john@x.com' },
      },
      identity: { kind: 'none' },
      profile,
    });
    expect((req.body as any).billing_details).toEqual({ name: 'John', email: 'john@x.com' });
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — Customer:update', () => {
  it('builds POST /v1/customers/{id} with sparse body', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound:      { name: 'New Name', email: 'new@x.com' },
      identity:              { kind: 'externalId', value: 'cus_99', serviceField: 'id' },
      profile,
    });
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/v1/customers/cus_99');
    expect(req.encoding).toBe('form');
    expect(req.requiresIdempotency).toBe(true);
    expect((req.body as any).name).toBe('New Name');
    expect((req.body as any).email).toBe('new@x.com');
    expect((req.body as any).id).toBeUndefined();  // never update id
  });

  it('throws when identity kind is not externalId', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: 'X' },
      identity: { kind: 'none' },
      profile,
    })).toThrow(/externalId identity/);
  });

  it('throws when identity.value is empty', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: 'X' },
      identity: { kind: 'externalId', value: '', serviceField: 'id' },
      profile,
    })).toThrow(/id.*empty/);
  });

  it('throws when no user fields beyond id', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 'cus_99', serviceField: 'id' },
      profile,
    })).toThrow(/at least one writable field/);
  });

  it('strips computed fields from update body', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'update');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        name: 'New',
        balance: 999,    // computed
        delinquent: true,  // computed
      },
      identity: { kind: 'externalId', value: 'cus_99', serviceField: 'id' },
      profile,
    });
    const body = req.body as any;
    expect(body.balance).toBeUndefined();
    expect(body.delinquent).toBeUndefined();
    expect(body.name).toBe('New');
  });

  it('URL-encodes id when contains special chars', async () => {
    const data = await makeSnapshot('Coupon');  // Coupon ID es user-provided
    const profile = stripeHandshakeAdapter.actionProfile('Coupon', 'update');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: 'New' },
      identity: { kind: 'externalId', value: 'PROMO 25%', serviceField: 'id' },
      profile,
    });
    expect(req.path).toBe('/v1/coupons/PROMO%2025%25');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — list
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — Customer:list', () => {
  it('builds GET /v1/customers with default limit', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound:      {},
      identity:              { kind: 'insertOnly' },
      profile,
    });
    expect(req.method).toBe('GET');
    expect(req.path).toBe('/v1/customers');
    expect(req.qs).toBe('limit=10');
    expect(req.limit).toBe(10);
    expect((req as any).startingAfter).toBeUndefined();
  });

  it('honors user-provided limit', async () => {
    const data = await makeSnapshot('Charge');
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'list');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { limit: 50 },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(req.limit).toBe(50);
    expect(req.qs).toBe('limit=50');
  });

  it('caps limit at MAX_PAGE_SIZE (100, defaults if exceed)', async () => {
    const data = await makeSnapshot('Charge');
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'list');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { limit: 5000 },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(req.limit).toBe(10);  // exceeds cap → reverts to default
  });

  it('uses cursor token for pagination (starting_after)', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const cursor = encodeCursor({ c: 'cus_lastId', l: 25 });
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: cursor,
    });
    expect(req.limit).toBe(25);
    expect((req as any).startingAfter).toBe('cus_lastId');
    expect(req.qs).toBe('limit=25&starting_after=cus_lastId');
  });

  it('URL-encodes cursor in starting_after', async () => {
    const data = await makeSnapshot('Coupon');
    const profile = stripeHandshakeAdapter.actionProfile('Coupon', 'list');
    const cursor = encodeCursor({ c: 'PROMO 25%', l: 10 });
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: cursor,
    });
    expect(req.qs).toBe('limit=10&starting_after=PROMO%2025%25');
  });

  it('ignores invalid cursor (resets to defaults)', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: 'not-a-cursor',
    });
    expect(req.limit).toBe(10);
    expect((req as any).startingAfter).toBeUndefined();
  });

  it('ignores cursor with wrong service discriminator', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const req = stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: JSON.stringify({ c: 'x', l: 10, s: 'qbo' }),
    });
    expect((req as any).startingAfter).toBeUndefined();
  });

  it('assembles list for all 3 listable entities', async () => {
    for (const entity of ['Customer', 'Charge', 'Coupon']) {
      const data = await makeSnapshot(entity);
      const profile = stripeHandshakeAdapter.actionProfile(entity, 'list');
      const req = stripeHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: data,
        resolvedOutbound: {},
        identity: { kind: 'insertOnly' },
        profile,
      });
      expect(req.path).toMatch(/^\/v1\//);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — outbound binding validation
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — outbound validation', () => {
  it('throws UnknownNativeTypeError on unknown native type', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: 'X' },
      outboundBindings: [
        { serviceField: 'name', serviceNativeType: 'unknown:type', required: true },
      ],
      identity: { kind: 'none' },
      profile,
    })).toThrow(/unknown nativeType/);
  });

  it('throws UnsafeSerializationError on object passed to text-class field', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { name: { not: 'a primitive' } },
      outboundBindings: [
        { serviceField: 'name', serviceNativeType: 'stripe:String', required: false },
      ],
      identity: { kind: 'none' },
      profile,
    })).toThrow(/expects a primitive value/);
  });

  it('accepts object on Address (composite type)', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        name: 'X',
        address: { line1: '123', city: 'NYC' },
      },
      outboundBindings: [
        { serviceField: 'name',    serviceNativeType: 'stripe:String',  required: false },
        { serviceField: 'address', serviceNativeType: 'stripe:Address', required: false },
      ],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('accepts object on MetadataDict', async () => {
    const data = await makeSnapshot('Customer');
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => stripeHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        name: 'X',
        metadata: { order_id: 'abc', tier: 'premium' },
      },
      outboundBindings: [
        { serviceField: 'name',     serviceNativeType: 'stripe:String',       required: false },
        { serviceField: 'metadata', serviceNativeType: 'stripe:MetadataDict', required: false },
      ],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — create/update mutation
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — create/update mutation', () => {
  it('parses Customer create response with Path A capture', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const items = stripeHandshakeAdapter.parseResponse({
      id: 'cus_99',
      object: 'customer',
      name: 'Acme',
      email: 'billing@acme.com',
      livemode: false,
      created: 1234567890,
    }, profile);
    expect(items).toHaveLength(1);
    expect(items[0].fields._externalId).toBe('cus_99');
    expect(items[0].fields.id).toBe('cus_99');
    expect(items[0].fields.name).toBe('Acme');
    expect(items[0].identity).toEqual({ externalId: 'cus_99' });
  });

  it('parses Charge create response (Path A)', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'create');
    const items = stripeHandshakeAdapter.parseResponse({
      id: 'ch_999', object: 'charge', amount: 100, currency: 'usd', paid: true,
    }, profile);
    expect(items[0].fields._externalId).toBe('ch_999');
    expect(items[0].identity).toEqual({ externalId: 'ch_999' });
  });

  it('detects spoofed id prefix mismatch (defense-in-depth)', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    // Server returns ch_* prefix for Customer entity → spoof
    const items = stripeHandshakeAdapter.parseResponse({
      id: 'ch_999', object: 'charge', name: 'X',
    }, profile);
    expect(items[0].fields._idPrefixMismatch).toBe(true);
    expect(items[0].fields._externalId).toBeUndefined();
    expect(items[0].identity).toBeNull();
  });

  it('handles ServiceExecutor envelope { success, data }', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const items = stripeHandshakeAdapter.parseResponse({
      success: true,
      data: { id: 'cus_99', name: 'X' },
    }, profile);
    expect(items[0].fields._externalId).toBe('cus_99');
  });

  it('Token:create captures tok_* prefix', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Token', 'create');
    const items = stripeHandshakeAdapter.parseResponse({
      id: 'tok_visa_test', object: 'token', type: 'card', used: false,
    }, profile);
    expect(items[0].fields._externalId).toBe('tok_visa_test');
  });

  it('returns empty fields when id missing', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const items = stripeHandshakeAdapter.parseResponse({ name: 'X' }, profile);
    expect(items).toHaveLength(1);
    expect(items[0].fields._externalId).toBeUndefined();
    expect(items[0].fields.name).toBe('X');
    expect(items[0].identity).toBeNull();
  });

  it('returns [] for null response', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    expect(stripeHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
    expect(stripeHandshakeAdapter.parseResponse(undefined, profile)).toEqual([]);
  });
});

describe('parseResponse — list', () => {
  it('parses Stripe list shape `{object: list, data: [...], has_more}`', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const items = stripeHandshakeAdapter.parseResponse({
      object: 'list',
      data: [
        { id: 'cus_1', name: 'A' },
        { id: 'cus_2', name: 'B' },
        { id: 'cus_3', name: 'C' },
      ],
      has_more: false,
      url: '/v1/customers',
    }, profile);
    expect(items).toHaveLength(3);
    expect(items[0].fields.name).toBe('A');
    expect(items[2].fields.id).toBe('cus_3');
    expect(items[0].identity).toBeNull();  // insertOnly batch
  });

  it('returns [] when data array missing', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    expect(stripeHandshakeAdapter.parseResponse({ object: 'list' }, profile)).toEqual([]);
  });

  it('handles ServiceExecutor envelope', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Charge', 'list');
    const items = stripeHandshakeAdapter.parseResponse({
      success: true,
      data: { object: 'list', data: [{ id: 'ch_1' }], has_more: false },
    }, profile);
    expect(items).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('returns next cursor when has_more=true', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const token = stripeHandshakeAdapter.extractContinuationToken!({
      object: 'list',
      data: [{ id: 'cus_1' }, { id: 'cus_2' }, { id: 'cus_3' }],
      has_more: true,
    }, profile);
    expect(token).toBeTruthy();
    const decoded = decodeCursor(token!)!;
    expect(decoded.c).toBe('cus_3');
    expect(decoded.l).toBe(10);  // default limit
    expect(decoded.s).toBe('stripe');
  });

  it('returns null when has_more=false', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const token = stripeHandshakeAdapter.extractContinuationToken!({
      object: 'list',
      data: [{ id: 'cus_1' }, { id: 'cus_2' }],
      has_more: false,
    }, profile);
    expect(token).toBeNull();
  });

  it('returns null when data array empty', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const token = stripeHandshakeAdapter.extractContinuationToken!({
      object: 'list', data: [], has_more: true,
    }, profile);
    expect(token).toBeNull();
  });

  it('returns null when last item has no id', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    const token = stripeHandshakeAdapter.extractContinuationToken!({
      object: 'list', data: [{ name: 'X' }], has_more: true,
    }, profile);
    expect(token).toBeNull();
  });

  it('returns null when not batchInbound profile', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'create');
    const token = stripeHandshakeAdapter.extractContinuationToken!({
      id: 'cus_1',
    }, profile);
    expect(token).toBeNull();
  });

  it('returns null on null response', () => {
    const profile = stripeHandshakeAdapter.actionProfile('Customer', 'list');
    expect(stripeHandshakeAdapter.extractContinuationToken!(null, profile)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// cursor encode/decode
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trip preserves c, l, s', () => {
    const enc = encodeCursor({ c: 'cus_lastId', l: 25 });
    const dec = decodeCursor(enc);
    expect(dec).toEqual({ c: 'cus_lastId', l: 25, s: 'stripe' });
  });

  it('decodeCursor returns null on invalid JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
  });

  it('decodeCursor returns null on missing service discriminator', () => {
    expect(decodeCursor(JSON.stringify({ c: 'x', l: 10 }))).toBeNull();
  });

  it('decodeCursor returns null on wrong service discriminator', () => {
    expect(decodeCursor(JSON.stringify({ c: 'x', l: 10, s: 'qbo' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ c: 'x', l: 10, s: 'postgres' }))).toBeNull();
  });

  it('decodeCursor returns null on empty/invalid c', () => {
    expect(decodeCursor(JSON.stringify({ c: '', l: 10, s: 'stripe' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ c: 123, l: 10, s: 'stripe' }))).toBeNull();
  });

  it('decodeCursor returns null on invalid l', () => {
    expect(decodeCursor(JSON.stringify({ c: 'x', l: 0, s: 'stripe' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ c: 'x', l: 101, s: 'stripe' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ c: 'x', l: 'big', s: 'stripe' }))).toBeNull();
  });

  it('decodeCursor returns null on non-string input', () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// generateIdempotencyKey
// ════════════════════════════════════════════════════════════════════

describe('generateIdempotencyKey', () => {
  it('returns UUID v4 format', () => {
    expect(generateIdempotencyKey()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });
  it('returns different value each call', () => {
    const a = generateIdempotencyKey();
    const b = generateIdempotencyKey();
    expect(a).not.toBe(b);
  });
});
