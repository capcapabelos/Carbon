// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/quickbooks.test.ts — Fase 20.2
//
// Cobertura del HandshakeServiceAdapter QuickBooks Online:
//   · discoverSchema (validation + snapshot projection)
//   · actionProfile (3 ops × 9 entities, gated por supports* flags)
//   · nativeTypes (catalog completeness)
//   · canonical mapping (24 native types)
//   · assembleRequest (create/update/list assembly)
//   · parseResponse (mutation + list shapes)
//   · cursor encode/decode + extractContinuationToken
//   · QBQL injection guard integration
//   · auto-registration en registry
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decodeCursor,
  encodeCursor,
  escapeQbqlString,
  quickbooksHandshakeAdapter,
  quickbooksIdentityKindFor,
  validateQbqlSelectShape,
} from './quickbooks';
import { getAdapter, tryGetAdapter } from './registry';
import type { ServiceCredentials } from '@/lib/services/credentials';
import type {
  AssembleRequestInput,
  ActionProfile,
} from './types';
import type { QuickBooksSchemaData } from '../types';

const FAKE_CREDS: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  realmId:     '1234567890',
  environment: 'production',
};

// Build a snapshot for a given entity using the real adapter (DRY across tests)
async function makeSnapshot(entity: string): Promise<QuickBooksSchemaData> {
  const snap = await quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: entity });
  return snap.serviceData;
}

const realFetch = globalThis.fetch;
beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// adapter shape + auto-registration
// ════════════════════════════════════════════════════════════════════

describe('quickbooksHandshakeAdapter — shape', () => {
  it('has service key "quickbooks"', () => {
    expect(quickbooksHandshakeAdapter.service).toBe('quickbooks');
  });
  it('has displayName', () => {
    expect(quickbooksHandshakeAdapter.displayName).toBe('QuickBooks Online');
  });
  it('exposes core HandshakeServiceAdapter methods', () => {
    expect(typeof quickbooksHandshakeAdapter.discoverSchema).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.actionProfile).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.assembleRequest).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.parseResponse).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.nativeTypes).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.nativeTypeToCanonical).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.canonicalToNativeType).toBe('function');
    expect(typeof quickbooksHandshakeAdapter.isWritable).toBe('function');
  });

  it('auto-registered via side-effect import', () => {
    expect(tryGetAdapter('quickbooks')).toBe(quickbooksHandshakeAdapter);
    expect(getAdapter('quickbooks')).toBe(quickbooksHandshakeAdapter);
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('returns snapshot for valid Customer entity', async () => {
    const snap = await quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Customer' });
    expect(snap.service).toBe('quickbooks');
    expect(snap.version).toBe('qbo-accounting-v3');
    expect(snap.discoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(snap.serviceData.resource).toBe('Customer');
    expect(snap.serviceData.realmId).toBe('1234567890');
    expect(snap.serviceData.environment).toBe('production');
    expect(snap.serviceData.entity?.name).toBe('Customer');
    expect(snap.serviceData.fields?.length).toBeGreaterThan(20);
    expect(snap.serviceData.identityField).toBe('Id');
    expect(snap.serviceData.syncTokenField).toBe('SyncToken');
    expect(snap.serviceData.requiredFields).toContain('DisplayName');
  });

  it('returns sandbox environment when creds set', async () => {
    const snap = await quickbooksHandshakeAdapter.discoverSchema(
      { ...FAKE_CREDS, environment: 'sandbox' },
      { resource: 'Invoice' },
    );
    expect(snap.serviceData.environment).toBe('sandbox');
  });

  it.each([
    'Bill', 'Customer', 'Employee', 'Estimate', 'Invoice',
    'Item', 'Payment', 'Purchase', 'Vendor',
  ])('discovers %s entity', async (entity) => {
    const snap = await quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: entity });
    expect(snap.serviceData.entity?.name).toBe(entity);
  });

  it('throws on missing resource', async () => {
    await expect(quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, {})).rejects.toThrow(/missing resource/);
  });

  it('throws on unknown entity', async () => {
    await expect(quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'Account' }))
      .rejects.toThrow(/unknown entity/);
    await expect(quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'JournalEntry' }))
      .rejects.toThrow(/unknown entity/);
  });

  it('throws on case mismatch (case-sensitive)', async () => {
    await expect(quickbooksHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'customer' }))
      .rejects.toThrow(/unknown entity/);
  });

  it('throws on missing realmId', async () => {
    await expect(quickbooksHandshakeAdapter.discoverSchema({ accessToken: 'x' }, { resource: 'Customer' }))
      .rejects.toThrow(/realmId/);
  });

  it('throws on invalid realmId (non-numeric)', async () => {
    await expect(quickbooksHandshakeAdapter.discoverSchema(
      { accessToken: 'x', realmId: 'abc' },
      { resource: 'Customer' },
    )).rejects.toThrow(/realmId/);
  });

  it('falls back companyId → realmId', async () => {
    const snap = await quickbooksHandshakeAdapter.discoverSchema(
      { accessToken: 'x', companyId: '999888' },
      { resource: 'Customer' },
    );
    expect(snap.serviceData.realmId).toBe('999888');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile — 3 ops × 9 entities, gated por supports* flags
// ════════════════════════════════════════════════════════════════════

describe('actionProfile', () => {
  it('Customer:create returns reciprocal', () => {
    const p = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(p.contract).toBe('reciprocal');
    expect(p.needsIdentity).toBe(false);
    expect(p.identityKind).toBe('externalId');
    expect(p.hasOutbound).toBe(true);
    expect(p.hasInbound).toBe(true);
    expect(p.batchInbound).toBe(false);
    expect(p.service).toBe('quickbooks');
  });

  it('Customer:update returns outbound + needsIdentity', () => {
    const p = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    expect(p.contract).toBe('outbound');
    expect(p.needsIdentity).toBe(true);
    expect(p.identityKind).toBe('externalId');
    expect(p.hasOutbound).toBe(true);
    expect(p.hasInbound).toBe(false);
  });

  it('Customer:list returns inbound batch insertOnly', () => {
    const p = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    expect(p.contract).toBe('inbound');
    expect(p.needsIdentity).toBe(false);
    expect(p.identityKind).toBe('insertOnly');
    expect(p.hasInbound).toBe(true);
    expect(p.batchInbound).toBe(true);
  });

  it.each(['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Payment', 'Vendor'])(
    '%s supports create + update', (entity) => {
      expect(() => quickbooksHandshakeAdapter.actionProfile(entity, 'create')).not.toThrow();
      expect(() => quickbooksHandshakeAdapter.actionProfile(entity, 'update')).not.toThrow();
    },
  );

  it.each(['Item', 'Purchase'])('%s rejects create + update (read-only)', (entity) => {
    expect(() => quickbooksHandshakeAdapter.actionProfile(entity, 'create')).toThrow();
    expect(() => quickbooksHandshakeAdapter.actionProfile(entity, 'update')).toThrow();
  });

  it.each(['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Item', 'Payment', 'Purchase', 'Vendor'])(
    '%s supports list', (entity) => {
      expect(() => quickbooksHandshakeAdapter.actionProfile(entity, 'list')).not.toThrow();
    },
  );

  it('throws on unknown entity', () => {
    expect(() => quickbooksHandshakeAdapter.actionProfile('Account', 'create')).toThrow();
    expect(() => quickbooksHandshakeAdapter.actionProfile('JournalEntry', 'list')).toThrow();
  });

  it('throws on unknown operation', () => {
    expect(() => quickbooksHandshakeAdapter.actionProfile('Customer', 'delete')).toThrow();
    expect(() => quickbooksHandshakeAdapter.actionProfile('Customer', 'upsert')).toThrow();
    expect(() => quickbooksHandshakeAdapter.actionProfile('Invoice', 'send')).toThrow();
  });
});

describe('quickbooksIdentityKindFor', () => {
  it('create → externalId', () => {
    expect(quickbooksIdentityKindFor('Customer', 'create')).toBe('externalId');
  });
  it('update → externalId', () => {
    expect(quickbooksIdentityKindFor('Customer', 'update')).toBe('externalId');
  });
  it('list → insertOnly', () => {
    expect(quickbooksIdentityKindFor('Customer', 'list')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypes catalog
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes', () => {
  it('returns 25 native types (4 system-flagged + 21 user-facing)', () => {
    const types = quickbooksHandshakeAdapter.nativeTypes();
    expect(types).toHaveLength(25);
    // 4 systemField=true: IDType, SyncToken, MetaData, Domain
    // CustomField is writable user data, not system-flagged
    expect(types.filter((t) => t.systemField)).toHaveLength(4);
    expect(types.filter((t) => !t.systemField)).toHaveLength(21);
  });

  it('all entries namespaced quickbooks:', () => {
    for (const t of quickbooksHandshakeAdapter.nativeTypes()) {
      expect(t.nativeType).toMatch(/^quickbooks:/);
    }
  });

  it('IDType + SyncToken + MetaData + Domain are non-writable system fields', () => {
    const types = quickbooksHandshakeAdapter.nativeTypes();
    expect(types.find((t) => t.nativeType === 'quickbooks:IDType')!.writable).toBe(false);
    expect(types.find((t) => t.nativeType === 'quickbooks:SyncToken')!.writable).toBe(false);
    expect(types.find((t) => t.nativeType === 'quickbooks:MetaData')!.writable).toBe(false);
    expect(types.find((t) => t.nativeType === 'quickbooks:Domain')!.writable).toBe(false);
  });

  it('CustomField is writable (only writable system field)', () => {
    const cf = quickbooksHandshakeAdapter.nativeTypes()
      .find((t) => t.nativeType === 'quickbooks:CustomField')!;
    expect(cf.writable).toBe(true);
    expect(cf.systemField).toBe(false);
  });

  it('returns deep-copy (mutations no afectan futuras llamadas)', () => {
    const a = quickbooksHandshakeAdapter.nativeTypes();
    a[0].canonical = 'Vector';
    const b = quickbooksHandshakeAdapter.nativeTypes();
    expect(b[0].canonical).not.toBe('Vector');
  });
});

describe('nativeTypeToCanonical', () => {
  it.each([
    ['quickbooks:String',          'String'],
    ['quickbooks:MaxLengthString', 'String'],
    ['quickbooks:Numeric',         'Decimal'],
    ['quickbooks:PositiveNumeric', 'Decimal'],
    ['quickbooks:Boolean',         'Boolean'],
    ['quickbooks:Date',            'Date'],
    ['quickbooks:DateTime',        'Timestamp'],
    ['quickbooks:URI',             'URL'],
    ['quickbooks:EmailAddress',    'Email'],
    ['quickbooks:PhoneNumber',     'Phone'],
    ['quickbooks:PhysicalAddress', 'Object'],
    ['quickbooks:Line',            'Array'],
    ['quickbooks:LinkedTxn',       'Array'],
    ['quickbooks:CustomField',     'Array'],
    ['quickbooks:Enum',            'Enum'],
    ['quickbooks:ReferenceType',   'String'],
    ['quickbooks:IDType',          'String'],
  ])('%s → %s', (nt, c) => {
    expect(quickbooksHandshakeAdapter.nativeTypeToCanonical(nt)).toBe(c);
  });

  it('unknown type → null', () => {
    expect(quickbooksHandshakeAdapter.nativeTypeToCanonical('foo')).toBeNull();
    expect(quickbooksHandshakeAdapter.nativeTypeToCanonical('postgres:varchar')).toBeNull();
    expect(quickbooksHandshakeAdapter.nativeTypeToCanonical('')).toBeNull();
  });
});

describe('canonicalToNativeType', () => {
  it.each([
    ['String',    'quickbooks:String'],
    ['Email',     'quickbooks:EmailAddress'],
    ['URL',       'quickbooks:URI'],
    ['Phone',     'quickbooks:PhoneNumber'],
    ['Boolean',   'quickbooks:Boolean'],
    ['Decimal',   'quickbooks:Numeric'],
    ['Integer',   'quickbooks:Numeric'],
    ['Date',      'quickbooks:Date'],
    ['Timestamp', 'quickbooks:DateTime'],
    ['Enum',      'quickbooks:Enum'],
    ['Array',     'quickbooks:Line'],
  ])('%s → %s', (c, nt) => {
    expect(quickbooksHandshakeAdapter.canonicalToNativeType(c as any)).toBe(nt);
  });

  it.each(['Time', 'Geometry', 'GeoPoint', 'Vector', 'Binary', 'Attachment', 'Media', 'TimeSeries'])(
    '%s → null (no native equivalent)', (c) => {
      expect(quickbooksHandshakeAdapter.canonicalToNativeType(c as any)).toBeNull();
    },
  );
});

describe('isWritable', () => {
  it('user data types are writable', () => {
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:String')).toBe(true);
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:ReferenceType')).toBe(true);
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:Line')).toBe(true);
  });
  it('system fields (Id, SyncToken, MetaData, Domain) are non-writable', () => {
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:IDType')).toBe(false);
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:SyncToken')).toBe(false);
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:MetaData')).toBe(false);
    expect(quickbooksHandshakeAdapter.isWritable('quickbooks:Domain')).toBe(false);
  });
  it('unknown type → false', () => {
    expect(quickbooksHandshakeAdapter.isWritable('foo')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — create
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — Customer:create', () => {
  it('builds POST /customer with required field', async () => {
    const data = await makeSnapshot('Customer');
    const profile: ActionProfile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const input: AssembleRequestInput = {
      serviceSchemaSnapshot: data,
      resolvedOutbound: { DisplayName: 'Acme Corp' },
      identity: { kind: 'none' },
      profile,
    };
    const req = quickbooksHandshakeAdapter.assembleRequest(input);
    expect(req.resource).toBe('Customer');
    expect(req.operation).toBe('create');
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/customer');
    expect(req.realmId).toBe('1234567890');
    expect(req.useExactFieldNames).toBe(true);
    expect((req.body as any).DisplayName).toBe('Acme Corp');
  });

  it('throws when missing required field DisplayName', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { GivenName: 'John' },
      identity: { kind: 'none' },
      profile,
    })).toThrow(/missing required fields.*DisplayName/);
  });

  it('strips system-managed fields from body', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        DisplayName: 'X',
        Id:          'should-be-stripped',
        SyncToken:   '0',
        MetaData:    { CreateTime: 'x' },
        Balance:     999,    // computed
      },
      identity: { kind: 'none' },
      profile,
    });
    const body = req.body as any;
    expect(body.Id).toBeUndefined();
    expect(body.SyncToken).toBeUndefined();
    expect(body.MetaData).toBeUndefined();
    expect(body.Balance).toBeUndefined();
    expect(body.DisplayName).toBe('X');
  });

  it('strips unknown fields silently', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { DisplayName: 'X', UnknownField: 'y' },
      identity: { kind: 'none' },
      profile,
    });
    expect((req.body as any).UnknownField).toBeUndefined();
  });

  it('throws on Item:create (read-only entity)', async () => {
    const data = await makeSnapshot('Item');
    expect(() => quickbooksHandshakeAdapter.actionProfile('Item', 'create')).toThrow();
    void data;
  });

  it('Bill:create requires VendorRef + Line', async () => {
    const data = await makeSnapshot('Bill');
    const profile = quickbooksHandshakeAdapter.actionProfile('Bill', 'create');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { VendorRef: { value: '1' } },  // Line missing
      identity: { kind: 'none' },
      profile,
    })).toThrow(/Line/);
  });

  it('Invoice:create requires CustomerRef + Line', async () => {
    const data = await makeSnapshot('Invoice');
    const profile = quickbooksHandshakeAdapter.actionProfile('Invoice', 'create');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        CustomerRef: { value: '1' },
        Line: [{ Amount: 100, DetailType: 'SalesItemLineDetail' }],
      },
      identity: { kind: 'none' },
      profile,
    });
    expect(req.path).toBe('/invoice');
    expect((req.body as any).CustomerRef).toEqual({ value: '1' });
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — Customer:update', () => {
  it('builds POST /customer?operation=update with sparse=true + Id + SyncToken', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { SyncToken: '5', DisplayName: 'New Name' },
      identity: { kind: 'externalId', value: '99', serviceField: 'Id' },
      profile,
    });
    const body = req.body as any;
    expect(req.method).toBe('POST');
    expect(req.path).toBe('/customer');
    expect(req.qs).toBe('operation=update');
    expect(req.sparse).toBe(true);
    expect(body.Id).toBe('99');
    expect(body.SyncToken).toBe('5');
    expect(body.sparse).toBe(true);
    expect(body.DisplayName).toBe('New Name');
  });

  it('throws when identity kind is not externalId', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { SyncToken: '5', DisplayName: 'X' },
      identity: { kind: 'none' },
      profile,
    })).toThrow(/externalId identity/);
  });

  it('throws when identity.value is empty', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { SyncToken: '5', DisplayName: 'X' },
      identity: { kind: 'externalId', value: '', serviceField: 'Id' },
      profile,
    })).toThrow(/Id.*empty/);
  });

  it('throws when SyncToken is missing', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { DisplayName: 'X' },
      identity: { kind: 'externalId', value: '99', serviceField: 'Id' },
      profile,
    })).toThrow(/SyncToken/);
  });

  it('throws when no user fields beyond Id/SyncToken/sparse', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { SyncToken: '5' },
      identity: { kind: 'externalId', value: '99', serviceField: 'Id' },
      profile,
    })).toThrow(/at least one writable field/);
  });

  it('strips system + computed fields from update body', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'update');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        SyncToken: '5',
        DisplayName: 'New',
        Balance: 999,    // computed
        MetaData: { x: 1 },  // system
      },
      identity: { kind: 'externalId', value: '99', serviceField: 'Id' },
      profile,
    });
    const body = req.body as any;
    expect(body.Balance).toBeUndefined();
    expect(body.MetaData).toBeUndefined();
    expect(body.DisplayName).toBe('New');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — list
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — Customer:list', () => {
  it('builds GET /query with QBQL', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(req.method).toBe('GET');
    expect(req.path).toBe('/query');
    expect(req.qbql).toBe('SELECT * FROM Customer STARTPOSITION 1 MAXRESULTS 100');
    expect(req.startPosition).toBe(1);
    expect(req.maxResults).toBe(100);
    expect(req.qs).toContain('query=');
    expect(req.qs).toContain(encodeURIComponent('SELECT'));
  });

  it('honors user-provided limit', async () => {
    const data = await makeSnapshot('Invoice');
    const profile = quickbooksHandshakeAdapter.actionProfile('Invoice', 'list');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { limit: 50 },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(req.maxResults).toBe(50);
    expect(req.qbql).toContain('MAXRESULTS 50');
  });

  it('caps limit at MAX_PAGE_SIZE (1000)', async () => {
    const data = await makeSnapshot('Invoice');
    const profile = quickbooksHandshakeAdapter.actionProfile('Invoice', 'list');
    // limit 5000 too high — keeps default 100 (cap rejects)
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { limit: 5000 },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(req.maxResults).toBe(100);
  });

  it('uses cursor token for pagination', async () => {
    const data = await makeSnapshot('Bill');
    const profile = quickbooksHandshakeAdapter.actionProfile('Bill', 'list');
    const cursor = encodeCursor({ p: 51, l: 50 });
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: cursor,
    });
    expect(req.startPosition).toBe(51);
    expect(req.maxResults).toBe(50);
    expect(req.qbql).toBe('SELECT * FROM Bill STARTPOSITION 51 MAXRESULTS 50');
  });

  it('ignores invalid cursor (resets to defaults)', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: 'not-a-cursor',
    });
    expect(req.startPosition).toBe(1);
    expect(req.maxResults).toBe(100);
  });

  it('ignores cursor with wrong service discriminator', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    const req = quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: JSON.stringify({ p: 51, l: 50, s: 'postgres' }),
    });
    expect(req.startPosition).toBe(1);
  });

  it('assembles list for all 9 entities', async () => {
    for (const entity of ['Bill', 'Customer', 'Employee', 'Estimate', 'Invoice', 'Item', 'Payment', 'Purchase', 'Vendor']) {
      const data = await makeSnapshot(entity);
      const profile = quickbooksHandshakeAdapter.actionProfile(entity, 'list');
      const req = quickbooksHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: data,
        resolvedOutbound: {},
        identity: { kind: 'insertOnly' },
        profile,
      });
      expect(req.qbql).toContain(`FROM ${entity}`);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — outbound binding validation
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — outbound validation', () => {
  it('throws UnknownNativeTypeError on unknown native type', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { DisplayName: 'X' },
      outboundBindings: [
        { serviceField: 'DisplayName', serviceNativeType: 'unknown:type', required: true },
      ],
      identity: { kind: 'none' },
      profile,
    })).toThrow(/unknown nativeType/);
  });

  it('throws UnsafeSerializationError on object passed to text-class field', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { DisplayName: { name: 'object', not: 'string' } },
      outboundBindings: [
        { serviceField: 'DisplayName', serviceNativeType: 'quickbooks:String', required: true },
      ],
      identity: { kind: 'none' },
      profile,
    })).toThrow(/expects a primitive value/);
  });

  it('accepts object on PhysicalAddress (composite type)', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: {
        DisplayName: 'X',
        BillAddr: { Line1: '123 Main St', City: 'NYC' },
      },
      outboundBindings: [
        { serviceField: 'DisplayName', serviceNativeType: 'quickbooks:String', required: true },
        { serviceField: 'BillAddr',    serviceNativeType: 'quickbooks:PhysicalAddress', required: false },
      ],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('skips system-managed bindings from validation', async () => {
    const data = await makeSnapshot('Customer');
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(() => quickbooksHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data,
      resolvedOutbound: { DisplayName: 'X', Id: 'sys-managed' },
      outboundBindings: [
        { serviceField: 'DisplayName', serviceNativeType: 'quickbooks:String', required: true },
        { serviceField: 'Id',          serviceNativeType: 'quickbooks:IDType', required: false },
      ],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — create/update mutation', () => {
  it('parses Customer create response', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const items = quickbooksHandshakeAdapter.parseResponse({
      Customer: { Id: '99', SyncToken: '0', DisplayName: 'Acme' },
      time: '2026-04-29T10:00:00.000Z',
    }, profile);
    expect(items).toHaveLength(1);
    expect(items[0].fields._externalId).toBe('99');
    expect(items[0].fields.Id).toBe('99');
    expect(items[0].fields.DisplayName).toBe('Acme');
    expect(items[0].fields._serverTime).toBe('2026-04-29T10:00:00.000Z');
    expect(items[0].identity).toEqual({ externalId: '99' });
  });

  it('parses Invoice update response with SyncToken bumped', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Invoice', 'update');
    const items = quickbooksHandshakeAdapter.parseResponse({
      Invoice: { Id: '101', SyncToken: '6', DocNumber: '1001' },
    }, profile);
    expect(items[0].fields._externalId).toBe('101');
    expect(items[0].fields.SyncToken).toBe('6');
  });

  it('handles ServiceExecutor envelope { success, data }', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const items = quickbooksHandshakeAdapter.parseResponse({
      success: true,
      data: { Customer: { Id: '99', DisplayName: 'X' } },
    }, profile);
    expect(items[0].fields._externalId).toBe('99');
  });

  it('handles numeric Id', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const items = quickbooksHandshakeAdapter.parseResponse({
      Customer: { Id: 99, DisplayName: 'X' },
    }, profile);
    expect(items[0].fields._externalId).toBe('99');
  });

  it('returns empty fields when entity object missing', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    const items = quickbooksHandshakeAdapter.parseResponse({}, profile);
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0].fields)).toHaveLength(0);
    expect(items[0].identity).toBeNull();
  });

  it('returns [] for null response', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(quickbooksHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
    expect(quickbooksHandshakeAdapter.parseResponse(undefined, profile)).toEqual([]);
  });
});

describe('parseResponse — list', () => {
  it('parses Customer list QueryResponse', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    const items = quickbooksHandshakeAdapter.parseResponse({
      QueryResponse: {
        Customer: [
          { Id: '1', DisplayName: 'A' },
          { Id: '2', DisplayName: 'B' },
          { Id: '3', DisplayName: 'C' },
        ],
        startPosition: 1,
        maxResults:    3,
      },
      time: '2026-04-29T10:00:00.000Z',
    }, profile);
    expect(items).toHaveLength(3);
    expect(items[0].fields.DisplayName).toBe('A');
    expect(items[1].fields.DisplayName).toBe('B');
    expect(items[2].fields.DisplayName).toBe('C');
    // No identity capture on insertOnly batch
    expect(items[0].identity).toBeNull();
  });

  it('returns [] when QueryResponse missing entity array', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Invoice', 'list');
    expect(quickbooksHandshakeAdapter.parseResponse({ QueryResponse: {} }, profile)).toEqual([]);
  });

  it('returns [] when QueryResponse missing', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    expect(quickbooksHandshakeAdapter.parseResponse({}, profile)).toEqual([]);
  });

  it('handles ServiceExecutor envelope', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Bill', 'list');
    const items = quickbooksHandshakeAdapter.parseResponse({
      success: true,
      data: { QueryResponse: { Bill: [{ Id: '1' }] } },
    }, profile);
    expect(items).toHaveLength(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('returns next cursor when full page', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    const token = quickbooksHandshakeAdapter.extractContinuationToken!({
      QueryResponse: {
        Customer: new Array(100).fill(0).map((_, i) => ({ Id: String(i + 1) })),
        startPosition: 1,
        maxResults:    100,
      },
    }, profile);
    expect(token).toBeTruthy();
    const decoded = decodeCursor(token!)!;
    expect(decoded.p).toBe(101);
    expect(decoded.l).toBe(100);
    expect(decoded.s).toBe('qbo');
  });

  it('returns null on partial page (last page)', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    const token = quickbooksHandshakeAdapter.extractContinuationToken!({
      QueryResponse: {
        Customer: [{ Id: '1' }, { Id: '2' }, { Id: '3' }],
        startPosition: 1,
        maxResults:    100,
      },
    }, profile);
    expect(token).toBeNull();
  });

  it('returns null when not batchInbound profile', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'create');
    expect(quickbooksHandshakeAdapter.extractContinuationToken!({
      Customer: { Id: '1' },
    }, profile)).toBeNull();
  });

  it('returns null on null response', () => {
    const profile = quickbooksHandshakeAdapter.actionProfile('Customer', 'list');
    expect(quickbooksHandshakeAdapter.extractContinuationToken!(null, profile)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// cursor encode/decode
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trip preserves p, l, s', () => {
    const enc = encodeCursor({ p: 51, l: 50 });
    const dec = decodeCursor(enc);
    expect(dec).toEqual({ p: 51, l: 50, s: 'qbo' });
  });

  it('decodeCursor returns null on invalid JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
  });

  it('decodeCursor returns null on missing service discriminator', () => {
    expect(decodeCursor(JSON.stringify({ p: 1, l: 100 }))).toBeNull();
  });

  it('decodeCursor returns null on wrong service discriminator', () => {
    expect(decodeCursor(JSON.stringify({ p: 1, l: 100, s: 'postgres' }))).toBeNull();
  });

  it('decodeCursor returns null on invalid p', () => {
    expect(decodeCursor(JSON.stringify({ p: 0, l: 100, s: 'qbo' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ p: -1, l: 100, s: 'qbo' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ p: 'x', l: 100, s: 'qbo' }))).toBeNull();
  });

  it('decodeCursor returns null on invalid l', () => {
    expect(decodeCursor(JSON.stringify({ p: 1, l: 0, s: 'qbo' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ p: 1, l: 1001, s: 'qbo' }))).toBeNull();
  });

  it('decodeCursor returns null on non-string input', () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// QBQL guard re-exports work
// ════════════════════════════════════════════════════════════════════

describe('QBQL guard re-exports', () => {
  it('escapeQbqlString re-exported correctly', () => {
    expect(escapeQbqlString('foo')).toBe("'foo'");
    expect(escapeQbqlString("O'Reilly")).toBe("'O''Reilly'");
  });
  it('validateQbqlSelectShape re-exported correctly', () => {
    expect(() => validateQbqlSelectShape('SELECT * FROM Customer')).not.toThrow();
    expect(() => validateQbqlSelectShape('DROP TABLE Customer')).toThrow();
  });
});
