// ═══════════════════════════════════════════════════════════════════
// lib/services/stripe/schema.test.ts — Fase 21.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro) para cubrir capabilities + type translation + auth helpers.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STRIPE_VERSION,
  getBalance,
  getEntitySchema,
  getSecretKey,
  getStripeAccount,
  getStripeVersion,
  inferEnvironmentFromKey,
  isValidSecretKey,
  isValidStripeAccount,
  isValidStripeEntity,
  isValidStripeField,
  isValidStripeVersion,
  listEntities,
  listResources,
  STRIPE_API_BASE,
  stripeAuthHeaders,
  stripeTypeToNativeKey,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_LIVE: ServiceCredentials = {
  secretKey: 'sk_live_abcdef0123456789',
};
const FAKE_TEST: ServiceCredentials = {
  secretKey: 'sk_test_abcdef0123456789',
};
const FAKE_CONNECT: ServiceCredentials = {
  secretKey:       'sk_test_abcdef0123456789',
  stripeAccountId: 'acct_1ABCdefGHIjklMNO',
};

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

// ════════════════════════════════════════════════════════════════════
// listEntities / listResources — static catalog
// ════════════════════════════════════════════════════════════════════

describe('listEntities', () => {
  it('returns the 5 supported entities', () => {
    const ents = listEntities();
    expect(ents).toHaveLength(5);
    expect(ents.map((e) => e.name).sort()).toEqual([
      'Charge', 'Coupon', 'Customer', 'MeterEvent', 'Token',
    ]);
  });

  it('every entry has name + pathSegment + idPrefix + label + supports* flags', () => {
    for (const e of listEntities()) {
      expect(e.name).toBeTruthy();
      expect(e.pathSegment).toBeTruthy();
      expect(typeof e.idPrefix).toBe('string');
      expect(e.label).toBeTruthy();
      expect(typeof e.supportsCreate).toBe('boolean');
      expect(typeof e.supportsUpdate).toBe('boolean');
      expect(typeof e.supportsDelete).toBe('boolean');
      expect(typeof e.supportsList).toBe('boolean');
    }
  });

  it('Customer / Charge / Coupon all support create+update+list', () => {
    for (const name of ['Customer', 'Charge', 'Coupon']) {
      const e = listEntities().find((x) => x.name === name)!;
      expect(e.supportsCreate).toBe(true);
      expect(e.supportsUpdate).toBe(true);
      expect(e.supportsList).toBe(true);
    }
  });

  it('MeterEvent and Token are write-only (no list, no update)', () => {
    const me = listEntities().find((x) => x.name === 'MeterEvent')!;
    const tk = listEntities().find((x) => x.name === 'Token')!;
    expect(me.supportsCreate).toBe(true);
    expect(me.supportsUpdate).toBe(false);
    expect(me.supportsList).toBe(false);
    expect(tk.supportsCreate).toBe(true);
    expect(tk.supportsUpdate).toBe(false);
    expect(tk.supportsList).toBe(false);
  });

  it('only Customer and Coupon support delete (Charge, MeterEvent, Token do not)', () => {
    const ents = listEntities();
    expect(ents.find((e) => e.name === 'Customer')!.supportsDelete).toBe(true);
    expect(ents.find((e) => e.name === 'Coupon')!.supportsDelete).toBe(true);
    expect(ents.find((e) => e.name === 'Charge')!.supportsDelete).toBe(false);
    expect(ents.find((e) => e.name === 'MeterEvent')!.supportsDelete).toBe(false);
    expect(ents.find((e) => e.name === 'Token')!.supportsDelete).toBe(false);
  });

  it('idPrefix follows Stripe convention', () => {
    const ents = listEntities();
    expect(ents.find((e) => e.name === 'Customer')!.idPrefix).toBe('cus_');
    expect(ents.find((e) => e.name === 'Charge')!.idPrefix).toBe('ch_');
    expect(ents.find((e) => e.name === 'Token')!.idPrefix).toBe('tok_');
    expect(ents.find((e) => e.name === 'MeterEvent')!.idPrefix).toBe('mtr_');
    // Coupon: id is user-provided string, no prefix
    expect(ents.find((e) => e.name === 'Coupon')!.idPrefix).toBe('');
  });

  it('returns defensive copy (mutations no afectan futuras llamadas)', () => {
    const a = listEntities();
    a[0].label = 'Mutated';
    const b = listEntities();
    expect(b[0].label).not.toBe('Mutated');
  });

  it('listResources is alias of listEntities', () => {
    const a = listEntities();
    const b = listResources();
    expect(a.map((e) => e.name)).toEqual(b.map((e) => e.name));
  });
});

// ════════════════════════════════════════════════════════════════════
// getEntitySchema
// ════════════════════════════════════════════════════════════════════

describe('getEntitySchema', () => {
  it('returns schema with entity + fields + identityField + requiredFields', () => {
    const s = getEntitySchema('Customer');
    expect(s.entity.name).toBe('Customer');
    expect(s.identityField).toBe('id');
    expect(s.requiredFields).toEqual([]);  // Customer has no required fields
    expect(s.fields.length).toBeGreaterThan(15);
  });

  it('throws on unknown entity', () => {
    expect(() => getEntitySchema('PaymentIntent')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('Subscription')).toThrow(/unknown entity/);
  });

  it('throws on case mismatch (case-sensitive)', () => {
    expect(() => getEntitySchema('customer')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('CUSTOMER')).toThrow(/unknown entity/);
    expect(() => getEntitySchema('Charge ')).toThrow(/unknown entity/);
  });

  it('Charge requires amount + currency', () => {
    const s = getEntitySchema('Charge');
    expect(s.requiredFields).toEqual(['amount', 'currency']);
    expect(s.fields.find((f) => f.name === 'amount')!.required).toBe(true);
    expect(s.fields.find((f) => f.name === 'currency')!.required).toBe(true);
  });

  it('Coupon requires duration', () => {
    const s = getEntitySchema('Coupon');
    expect(s.requiredFields).toEqual(['duration']);
    expect(s.fields.find((f) => f.name === 'duration')!.required).toBe(true);
  });

  it('MeterEvent requires event_name + payload', () => {
    const s = getEntitySchema('MeterEvent');
    expect(s.requiredFields).toEqual(['event_name', 'payload']);
  });

  it('Customer has NO required fields (all optional, recommended only)', () => {
    const s = getEntitySchema('Customer');
    expect(s.requiredFields).toEqual([]);
  });

  it('Token has no required field array (validates via mutual exclusion at adapter)', () => {
    const s = getEntitySchema('Token');
    expect(s.requiredFields).toEqual([]);
    expect(s.fields.find((f) => f.name === 'card')).toBeDefined();
    expect(s.fields.find((f) => f.name === 'bank_account')).toBeDefined();
  });

  it('Charge.amount is Money type', () => {
    const s = getEntitySchema('Charge');
    expect(s.fields.find((f) => f.name === 'amount')!.type).toBe('Money');
  });

  it('Charge.currency is String maxLength 3 (ISO 4217)', () => {
    const s = getEntitySchema('Charge');
    const c = s.fields.find((f) => f.name === 'currency')!;
    expect(c.type).toBe('String');
    expect(c.maxLength).toBe(3);
  });

  it('Customer.metadata is MetadataDict type', () => {
    const s = getEntitySchema('Customer');
    expect(s.fields.find((f) => f.name === 'metadata')!.type).toBe('MetadataDict');
  });

  it('Customer.address is Address composite type', () => {
    const s = getEntitySchema('Customer');
    expect(s.fields.find((f) => f.name === 'address')!.type).toBe('Address');
  });

  it('Customer.email is Email type', () => {
    const s = getEntitySchema('Customer');
    expect(s.fields.find((f) => f.name === 'email')!.type).toBe('Email');
  });

  it('Charge.balance_transaction is StripeIdRef with computed flag', () => {
    const s = getEntitySchema('Charge');
    const bt = s.fields.find((f) => f.name === 'balance_transaction')!;
    expect(bt.type).toBe('StripeIdRef');
    expect(bt.computed).toBe(true);
  });

  it('Charge.customer references Customer entity', () => {
    const s = getEntitySchema('Charge');
    const ref = s.fields.find((f) => f.name === 'customer')!;
    expect(ref.type).toBe('StripeIdRef');
    expect(ref.referenceTarget).toBe('Customer');
  });

  it('Charge.on_behalf_of references Account (Connect)', () => {
    const s = getEntitySchema('Charge');
    const ref = s.fields.find((f) => f.name === 'on_behalf_of')!;
    expect(ref.referenceTarget).toBe('Account');
  });

  it('Charge.status enum has succeeded/pending/failed', () => {
    const s = getEntitySchema('Charge');
    const st = s.fields.find((f) => f.name === 'status')!;
    expect(st.enumValues).toEqual(['succeeded', 'pending', 'failed']);
    expect(st.computed).toBe(true);
  });

  it('Coupon.duration enum has forever/once/repeating', () => {
    const s = getEntitySchema('Coupon');
    const d = s.fields.find((f) => f.name === 'duration')!;
    expect(d.enumValues).toEqual(['forever', 'once', 'repeating']);
    expect(d.type).toBe('CouponDuration');
  });

  it('Customer.tax_exempt enum has none/exempt/reverse', () => {
    const s = getEntitySchema('Customer');
    const t = s.fields.find((f) => f.name === 'tax_exempt')!;
    expect(t.enumValues).toEqual(['none', 'exempt', 'reverse']);
  });

  it('Customer.preferred_locales is StringList array', () => {
    const s = getEntitySchema('Customer');
    const pl = s.fields.find((f) => f.name === 'preferred_locales')!;
    expect(pl.type).toBe('StringList');
    expect(pl.array).toBe(true);
  });

  it('every schema includes id + object + created + livemode system fields', () => {
    for (const ent of ['Customer', 'Charge', 'Coupon', 'MeterEvent', 'Token']) {
      const s = getEntitySchema(ent);
      const id = s.fields.find((f) => f.name === 'id');
      expect(id).toBeDefined();
      expect(id!.systemManaged).toBe(true);
      expect(s.fields.find((f) => f.name === 'object')).toBeDefined();
      expect(s.fields.find((f) => f.name === 'created')).toBeDefined();
      expect(s.fields.find((f) => f.name === 'livemode')).toBeDefined();
    }
  });

  it('returns deep-copy fields (mutations no afectan catalog)', () => {
    const a = getEntitySchema('Customer');
    a.fields[0].label = 'Mutated';
    a.requiredFields.push('Hacked');
    const b = getEntitySchema('Customer');
    expect(b.fields[0].label).not.toBe('Mutated');
    expect(b.requiredFields).not.toContain('Hacked');
  });

  it('every field has nativeType prefixed with `stripe:`', () => {
    for (const ent of ['Customer', 'Charge', 'Coupon', 'MeterEvent', 'Token']) {
      const s = getEntitySchema(ent);
      for (const f of s.fields) {
        expect(f.nativeType).toMatch(/^stripe:/);
      }
    }
  });

  it('Charge has computed fields (computed flag)', () => {
    const s = getEntitySchema('Charge');
    const computed = s.fields.filter((f) => f.computed === true);
    expect(computed.length).toBeGreaterThan(8);
    expect(computed.find((f) => f.name === 'paid')).toBeDefined();
    expect(computed.find((f) => f.name === 'refunded')).toBeDefined();
    expect(computed.find((f) => f.name === 'captured')).toBeDefined();
  });

  it('Coupon.times_redeemed and valid are computed', () => {
    const s = getEntitySchema('Coupon');
    expect(s.fields.find((f) => f.name === 'times_redeemed')!.computed).toBe(true);
    expect(s.fields.find((f) => f.name === 'valid')!.computed).toBe(true);
  });

  it('Token.used and type are computed', () => {
    const s = getEntitySchema('Token');
    expect(s.fields.find((f) => f.name === 'used')!.computed).toBe(true);
    expect(s.fields.find((f) => f.name === 'type')!.computed).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// stripeTypeToNativeKey
// ════════════════════════════════════════════════════════════════════

describe('stripeTypeToNativeKey', () => {
  it.each([
    ['ID',              'stripe:ID'],
    ['Object',          'stripe:Object'],
    ['Created',         'stripe:Created'],
    ['Livemode',        'stripe:Livemode'],
    ['String',          'stripe:String'],
    ['MaxLengthString', 'stripe:MaxLengthString'],
    ['Numeric',         'stripe:Numeric'],
    ['PositiveNumeric', 'stripe:PositiveNumeric'],
    ['Boolean',         'stripe:Boolean'],
    ['Email',           'stripe:Email'],
    ['URL',             'stripe:URL'],
    ['Enum',            'stripe:Enum'],
    ['Money',           'stripe:Money'],
    ['Timestamp',       'stripe:Timestamp'],
    ['StripeIdRef',     'stripe:StripeIdRef'],
    ['Address',         'stripe:Address'],
    ['BillingDetails',  'stripe:BillingDetails'],
    ['ShippingDetails', 'stripe:ShippingDetails'],
    ['MetadataDict',    'stripe:MetadataDict'],
    ['StringList',      'stripe:StringList'],
    ['IDList',          'stripe:IDList'],
    ['Source',          'stripe:Source'],
    ['PaymentMethod',   'stripe:PaymentMethod'],
    ['CouponDuration',  'stripe:CouponDuration'],
  ])('%s → %s', (type, key) => {
    expect(stripeTypeToNativeKey(type)).toBe(key);
  });

  it('returns null for unknown types', () => {
    expect(stripeTypeToNativeKey('VARCHAR')).toBeNull();
    expect(stripeTypeToNativeKey('integer')).toBeNull();
    expect(stripeTypeToNativeKey('')).toBeNull();
    expect(stripeTypeToNativeKey('quickbooks:String')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(stripeTypeToNativeKey(undefined as any)).toBeNull();
    expect(stripeTypeToNativeKey(null as any)).toBeNull();
    expect(stripeTypeToNativeKey(42 as any)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// isValidStripeEntity / isValidStripeField / isValidSecretKey / etc.
// ════════════════════════════════════════════════════════════════════

describe('isValidStripeEntity', () => {
  it.each(['Customer', 'Charge', 'Coupon', 'MeterEvent', 'Token'])(
    '%s is valid', (name) => { expect(isValidStripeEntity(name)).toBe(true); },
  );

  it.each(['PaymentIntent', 'Invoice', 'Subscription', 'customer', 'CUSTOMER', '', 'Customer; DROP'])(
    '%s is invalid', (name) => { expect(isValidStripeEntity(name)).toBe(false); },
  );

  it('returns false for non-string', () => {
    expect(isValidStripeEntity(undefined as any)).toBe(false);
    expect(isValidStripeEntity(null as any)).toBe(false);
    expect(isValidStripeEntity(42 as any)).toBe(false);
  });
});

describe('isValidStripeField', () => {
  it.each(['name', 'email', 'metadata.order_id', 'address.line1', 'address.postal_code', 'amount', 'A_b_c'])(
    '%s is valid', (n) => { expect(isValidStripeField(n.toLowerCase())).toBe(true); },
  );

  it.each([
    '',
    'Name',                // uppercase first
    '_leading_underscore',
    '1startWithDigit',
    'has space',
    'has;semicolon',
    "has'quote",
    'has-dash',
    'has[bracket]',
    'has(paren)',
    'a'.repeat(101),
  ])('%s is invalid', (n) => { expect(isValidStripeField(n)).toBe(false); });

  it('returns false for non-string', () => {
    expect(isValidStripeField(undefined as any)).toBe(false);
    expect(isValidStripeField(null as any)).toBe(false);
  });
});

describe('isValidSecretKey', () => {
  it.each([
    'sk_live_abcdef0123456789',
    'sk_test_abcdef0123456789',
    'rk_live_restricted0123456',
    'rk_test_restricted0123456',
  ])('%s is valid', (k) => { expect(isValidSecretKey(k)).toBe(true); });

  it.each([
    '',
    'sk_live_',                          // empty suffix
    'pk_live_abc123',                    // publishable key (not allowed)
    'pk_test_abc123',
    'sk_LIVE_abc123',                    // wrong case
    'sk_prod_abc123',                    // unknown env
    'sk_live abc123',                    // space
    'sk_live_abc;DROP',                  // injection
    'a'.repeat(201),                     // too long
  ])('%s is invalid', (k) => { expect(isValidSecretKey(k)).toBe(false); });

  it('returns false for non-string', () => {
    expect(isValidSecretKey(undefined as any)).toBe(false);
    expect(isValidSecretKey(null as any)).toBe(false);
    expect(isValidSecretKey(123 as any)).toBe(false);
  });
});

describe('isValidStripeAccount', () => {
  it.each(['acct_1ABCdefGHIjkl', 'acct_abc123'])(
    '%s is valid', (a) => { expect(isValidStripeAccount(a)).toBe(true); },
  );

  it.each([
    '',
    'cus_1ABC',                          // wrong prefix
    'acct_',                             // empty suffix
    'acct_with;injection',
    'a'.repeat(65),                      // too long
  ])('%s is invalid', (a) => { expect(isValidStripeAccount(a)).toBe(false); });
});

describe('inferEnvironmentFromKey', () => {
  it('sk_live_* → live', () => {
    expect(inferEnvironmentFromKey('sk_live_abc123')).toBe('live');
  });
  it('sk_test_* → test', () => {
    expect(inferEnvironmentFromKey('sk_test_abc123')).toBe('test');
  });
  it('rk_live_* → live', () => {
    expect(inferEnvironmentFromKey('rk_live_abc123')).toBe('live');
  });
  it('rk_test_* → test', () => {
    expect(inferEnvironmentFromKey('rk_test_abc123')).toBe('test');
  });
  it('invalid key → null', () => {
    expect(inferEnvironmentFromKey('pk_live_abc')).toBeNull();
    expect(inferEnvironmentFromKey('')).toBeNull();
    expect(inferEnvironmentFromKey('garbage')).toBeNull();
  });
});

describe('isValidStripeVersion', () => {
  it.each(['2024-04-10', '2023-08-16', '2025-01-01'])(
    '%s is valid', (v) => { expect(isValidStripeVersion(v)).toBe(true); },
  );
  it.each([
    '',
    '2024',
    '2024-4-10',                         // missing zero pad
    'v2024-04-10',
    '24-04-10',
    'latest',
  ])('%s is invalid', (v) => { expect(isValidStripeVersion(v)).toBe(false); });
});

// ════════════════════════════════════════════════════════════════════
// Auth helpers
// ════════════════════════════════════════════════════════════════════

describe('getSecretKey', () => {
  it('returns creds.secretKey cuando presente', () => {
    expect(getSecretKey({ secretKey: 'sk_test_x' })).toBe('sk_test_x');
  });
  it('falls back a creds.apiKey', () => {
    expect(getSecretKey({ apiKey: 'sk_test_y' })).toBe('sk_test_y');
  });
  it('falls back a creds.token', () => {
    expect(getSecretKey({ token: 'sk_test_z' })).toBe('sk_test_z');
  });
  it('prefers secretKey > apiKey > token', () => {
    expect(getSecretKey({ secretKey: 'A', apiKey: 'B', token: 'C' })).toBe('A');
    expect(getSecretKey({ apiKey: 'B', token: 'C' })).toBe('B');
  });
  it('returns empty string cuando ninguno presente', () => {
    expect(getSecretKey({})).toBe('');
  });
});

describe('getStripeAccount', () => {
  it('returns creds.stripeAccountId cuando presente', () => {
    expect(getStripeAccount({ stripeAccountId: 'acct_1' })).toBe('acct_1');
  });
  it('falls back a creds.accountId', () => {
    expect(getStripeAccount({ accountId: 'acct_2' })).toBe('acct_2');
  });
  it('returns empty string cuando ninguno presente', () => {
    expect(getStripeAccount({})).toBe('');
  });
});

describe('getStripeVersion', () => {
  it('returns custom apiVersion if valid', () => {
    expect(getStripeVersion({ apiVersion: '2023-08-16' })).toBe('2023-08-16');
  });
  it('falls back a creds.stripeVersion', () => {
    expect(getStripeVersion({ stripeVersion: '2023-10-16' })).toBe('2023-10-16');
  });
  it('uses DEFAULT_STRIPE_VERSION when none set', () => {
    expect(getStripeVersion({})).toBe(DEFAULT_STRIPE_VERSION);
    expect(DEFAULT_STRIPE_VERSION).toBe('2024-04-10');
  });
  it('rejects malformed apiVersion (falls to default)', () => {
    expect(getStripeVersion({ apiVersion: 'latest' })).toBe(DEFAULT_STRIPE_VERSION);
    expect(getStripeVersion({ apiVersion: '24-04' })).toBe(DEFAULT_STRIPE_VERSION);
  });
});

describe('stripeAuthHeaders', () => {
  it('builds Bearer + Stripe-Version + Accept', () => {
    const h = stripeAuthHeaders(FAKE_LIVE);
    expect(h.Authorization).toBe('Bearer sk_live_abcdef0123456789');
    expect(h['Stripe-Version']).toBe(DEFAULT_STRIPE_VERSION);
    expect(h.Accept).toBe('application/json');
  });

  it('omits Stripe-Account when not Connect', () => {
    const h = stripeAuthHeaders(FAKE_LIVE);
    expect(h['Stripe-Account']).toBeUndefined();
  });

  it('includes Stripe-Account header when stripeAccountId set', () => {
    const h = stripeAuthHeaders(FAKE_CONNECT);
    expect(h['Stripe-Account']).toBe('acct_1ABCdefGHIjklMNO');
  });

  it('includes Idempotency-Key when arg passed', () => {
    const h = stripeAuthHeaders(FAKE_LIVE, 'idem-key-123');
    expect(h['Idempotency-Key']).toBe('idem-key-123');
  });

  it('omits Idempotency-Key when arg not passed', () => {
    const h = stripeAuthHeaders(FAKE_LIVE);
    expect(h['Idempotency-Key']).toBeUndefined();
  });

  it('uses custom apiVersion when set in creds', () => {
    const h = stripeAuthHeaders({ ...FAKE_LIVE, apiVersion: '2023-08-16' });
    expect(h['Stripe-Version']).toBe('2023-08-16');
  });
});

// ════════════════════════════════════════════════════════════════════
// getBalance — preflight HTTP
// ════════════════════════════════════════════════════════════════════

describe('getBalance', () => {
  it('returns parsed BalanceInfo on 200 (live mode)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        object: 'balance',
        livemode: true,
        available: [{ amount: 12345, currency: 'usd', source_types: {} }],
        pending:   [{ amount: 100,   currency: 'usd', source_types: {} }],
      },
    })) as any;

    const info = await getBalance(FAKE_LIVE);
    expect(info.livemode).toBe(true);
    expect(info.environment).toBe('live');
    expect(info.available).toEqual([{ amount: 12345, currency: 'usd' }]);
    expect(info.pending).toEqual([{ amount: 100, currency: 'usd' }]);
  });

  it('returns test environment when sk_test_* + livemode=false', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { object: 'balance', livemode: false, available: [], pending: [] },
    })) as any;

    const info = await getBalance(FAKE_TEST);
    expect(info.livemode).toBe(false);
    expect(info.environment).toBe('test');
  });

  it('uses Stripe API base URL', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { livemode: true, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;
    await getBalance(FAKE_LIVE);
    const url = fetchSpy.mock.calls[0]![0];
    expect(String(url)).toBe(`${STRIPE_API_BASE}/balance`);
  });

  it('includes Authorization Bearer header + Stripe-Version', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { livemode: true, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;
    await getBalance(FAKE_LIVE);
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer sk_live_abcdef0123456789');
    expect(h['Stripe-Version']).toBe(DEFAULT_STRIPE_VERSION);
  });

  it('includes Stripe-Account header when Connect', async () => {
    const fetchSpy = vi.fn<typeof fetch>(async () => makeRes({
      status: 200,
      body: { livemode: false, available: [], pending: [] },
    }));
    globalThis.fetch = fetchSpy as any;
    await getBalance(FAKE_CONNECT);
    const init = fetchSpy.mock.calls[0]![1] as RequestInit;
    const h = init.headers as Record<string, string>;
    expect(h['Stripe-Account']).toBe('acct_1ABCdefGHIjklMNO');
  });

  it('throws on Stripe error envelope (401)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { error: { type: 'invalid_request_error', message: 'Invalid API Key provided' } },
    })) as any;
    await expect(getBalance(FAKE_LIVE)).rejects.toThrow(/Invalid API Key/);
  });

  it('throws on 403 with code fallback', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403,
      body: { error: { type: 'insufficient_scope_error', code: 'insufficient_scope' } },
    })) as any;
    await expect(getBalance(FAKE_LIVE)).rejects.toThrow(/insufficient_scope/);
  });

  it('throws on invalid secret key (defensive — pre-HTTP)', async () => {
    await expect(getBalance({ secretKey: 'pk_live_abc' })).rejects.toThrow(/secret key/);
    await expect(getBalance({})).rejects.toThrow(/secret key/);
  });

  it('throws on invalid Stripe-Account (defensive — pre-HTTP)', async () => {
    await expect(getBalance({
      secretKey: 'sk_live_abc123',
      stripeAccountId: 'invalid_format',
    })).rejects.toThrow(/Stripe-Account/);
  });

  it('throws on livemode mismatch (key prefix vs response — spoof detection)', async () => {
    // sk_test_* but server returns livemode=true — fail-loud
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { livemode: true, available: [], pending: [] },
    })) as any;
    await expect(getBalance(FAKE_TEST)).rejects.toThrow(/livemode mismatch/);
  });

  it('handles malformed balance response (missing available/pending)', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { livemode: true },
    })) as any;
    const info = await getBalance(FAKE_LIVE);
    expect(info.available).toEqual([]);
    expect(info.pending).toEqual([]);
  });

  it('filters non-conformant balance lines', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        livemode: true,
        available: [
          { amount: 100, currency: 'usd' },
          { amount: 'not-a-number', currency: 'eur' },  // skipped
          { currency: 'gbp' },                            // skipped
          { amount: 200 },                                // skipped
        ],
        pending: 'not-an-array',  // → []
      },
    })) as any;
    const info = await getBalance(FAKE_LIVE);
    expect(info.available).toEqual([{ amount: 100, currency: 'usd' }]);
    expect(info.pending).toEqual([]);
  });

  it('lowercases currency codes', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        livemode: true,
        available: [{ amount: 100, currency: 'USD' }],
        pending:   [],
      },
    })) as any;
    const info = await getBalance(FAKE_LIVE);
    expect(info.available[0]!.currency).toBe('usd');
  });

  it('handles network/HTTP errors generically', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 500,
      body: {},
    })) as any;
    await expect(getBalance(FAKE_LIVE)).rejects.toThrow(/HTTP 500/);
  });
});
