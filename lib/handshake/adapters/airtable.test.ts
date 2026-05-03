// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/airtable.test.ts — Fase 2
//
// Tests aislados del AirtableHandshakeAdapter. Cubre:
//   · actionProfile — matriz de las 7 operations soportadas
//   · nativeTypeToCanonical — sample exhaustivo
//   · canonicalToNativeType — incluyendo gaps (Vector, Geometry…)
//   · isWritable — read-only types
//   · nativeTypes — defensive copy
//   · discoverSchema — happy path + error paths con schema.ts mockeado
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del módulo de schema.ts ANTES de importar el adapter.
vi.mock('@/lib/services/airtable/schema', () => ({
  listTables:     vi.fn(),
  getTableSchema: vi.fn(),
}));

import {
  airtableHandshakeAdapter,
  airtableIdentityKindFor,
} from './airtable';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  listTables,
  type AirtableFieldInfo,
  type AirtableTableInfo,
} from '@/lib/services/airtable/schema';

const mockListTables     = listTables     as ReturnType<typeof vi.fn>;
const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = { apiKey: 'pat_test_xxx' };

beforeEach(() => {
  vi.clearAllMocks();
});

// ────────────────────────────────────────────────────────────────────
// actionProfile
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.actionProfile', () => {
  it('returns reciprocal profile for record:create', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(p).toMatchObject({
      service:       'airtable',
      contract:      'reciprocal',
      needsIdentity: false,
      identityKind:  'none',
      hasOutbound:   true,
      hasInbound:    true,
      batchInbound:  false,
    });
  });

  it('returns reciprocal + externalId for record:update', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'update');
    expect(p.contract).toBe('reciprocal');
    expect(p.identityKind).toBe('externalId');
    expect(p.needsIdentity).toBe(true);
  });

  it('returns reciprocal + fieldMatch for record:upsert', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'upsert');
    expect(p.contract).toBe('reciprocal');
    expect(p.identityKind).toBe('fieldMatch');
  });

  it('returns outbound + externalId for record:delete (no body, no response)', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'delete');
    expect(p.contract).toBe('outbound');
    expect(p.identityKind).toBe('externalId');
    expect(p.hasOutbound).toBe(false);
    expect(p.hasInbound).toBe(false);
  });

  it('returns inbound + externalId for record:get', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'get');
    expect(p.contract).toBe('inbound');
    expect(p.identityKind).toBe('externalId');
    expect(p.batchInbound).toBe(false);
  });

  it('returns inbound + insertOnly + batch for record:getMany', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'getMany');
    expect(p.contract).toBe('inbound');
    expect(p.identityKind).toBe('insertOnly');
    expect(p.batchInbound).toBe(true);
  });

  it('returns inbound + insertOnly + batch for record:search', () => {
    const p = airtableHandshakeAdapter.actionProfile('record', 'search');
    expect(p.contract).toBe('inbound');
    expect(p.identityKind).toBe('insertOnly');
    expect(p.batchInbound).toBe(true);
  });

  it('throws UnsupportedOperationError for unknown operation', () => {
    expect(() => airtableHandshakeAdapter.actionProfile('record', 'merge'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => airtableHandshakeAdapter.actionProfile('attachment', 'upload'))
      .toThrow(UnsupportedOperationError);
  });
});

// ────────────────────────────────────────────────────────────────────
// nativeTypeToCanonical
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.nativeTypeToCanonical', () => {
  it.each([
    ['airtable:singleLineText',     'String'],
    ['airtable:multilineText',      'Text'],
    ['airtable:richText',           'Text'],
    ['airtable:email',              'Email'],
    ['airtable:url',                'URL'],
    ['airtable:phoneNumber',        'Phone'],
    ['airtable:singleSelect',       'Enum'],
    ['airtable:multipleSelects',    'Array'],
    ['airtable:checkbox',           'Boolean'],
    ['airtable:number',             'Double'],
    ['airtable:percent',            'Double'],
    ['airtable:currency',           'Decimal'],
    ['airtable:date',               'Date'],
    ['airtable:dateTime',           'Timestamp'],
    ['airtable:duration',           'Integer'],
    ['airtable:rating',             'Integer'],
    ['airtable:attachment',         'Attachment'],
    ['airtable:autoNumber',         'Integer'],
    ['airtable:createdTime',        'Timestamp'],
    ['airtable:lastModifiedTime',   'Timestamp'],
    ['airtable:formula',            'String'],
  ])('maps %s → %s', (nt, canonical) => {
    expect(airtableHandshakeAdapter.nativeTypeToCanonical(nt)).toBe(canonical);
  });

  it('returns null for unknown native type', () => {
    expect(airtableHandshakeAdapter.nativeTypeToCanonical('airtable:foobar')).toBeNull();
    expect(airtableHandshakeAdapter.nativeTypeToCanonical('shopify:money')).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────
// canonicalToNativeType
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.canonicalToNativeType', () => {
  it.each([
    ['String',     'airtable:singleLineText'],
    ['Text',       'airtable:multilineText'],
    ['Enum',       'airtable:singleSelect'],
    ['Email',      'airtable:email'],
    ['URL',        'airtable:url'],
    ['Phone',      'airtable:phoneNumber'],
    ['Boolean',    'airtable:checkbox'],
    ['Integer',    'airtable:number'],
    ['Double',     'airtable:number'],
    ['Decimal',    'airtable:currency'],
    ['Date',       'airtable:date'],
    ['Timestamp',  'airtable:dateTime'],
    ['Attachment', 'airtable:attachment'],
    ['Media',      'airtable:attachment'],
  ] as const)('maps %s → %s', (canonical, nt) => {
    expect(airtableHandshakeAdapter.canonicalToNativeType(canonical)).toBe(nt);
  });

  it.each([
    'Time', 'GeoPoint', 'Geohash', 'Geometry', 'Vector', 'Binary', 'TimeSeries',
  ] as const)('returns null for canonical %s (no Airtable equivalent)', (canonical) => {
    expect(airtableHandshakeAdapter.canonicalToNativeType(canonical)).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────
// isWritable
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.isWritable', () => {
  it.each([
    'airtable:singleLineText', 'airtable:email', 'airtable:checkbox',
    'airtable:number', 'airtable:dateTime', 'airtable:multipleSelects',
  ])('writable: %s', (nt) => {
    expect(airtableHandshakeAdapter.isWritable(nt)).toBe(true);
  });

  it.each([
    'airtable:formula', 'airtable:rollup', 'airtable:count',
    'airtable:lookup', 'airtable:autoNumber', 'airtable:createdTime',
    'airtable:lastModifiedTime', 'airtable:createdBy', 'airtable:lastModifiedBy',
    'airtable:button', 'airtable:recordArray',
  ])('NOT writable: %s', (nt) => {
    expect(airtableHandshakeAdapter.isWritable(nt)).toBe(false);
  });

  it('returns false for unknown native type', () => {
    expect(airtableHandshakeAdapter.isWritable('airtable:nope')).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────
// nativeTypes (introspección)
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.nativeTypes', () => {
  it('returns the full catalog', () => {
    const types = airtableHandshakeAdapter.nativeTypes();
    expect(types.length).toBeGreaterThan(30);
    const keys = new Set(types.map((t) => t.nativeType));
    expect(keys.has('airtable:singleLineText')).toBe(true);
    expect(keys.has('airtable:formula')).toBe(true);
    expect(keys.has('airtable:recordId')).toBe(true);
  });

  it('returns a defensive copy (mutating result does not affect adapter)', () => {
    const a = airtableHandshakeAdapter.nativeTypes();
    a[0].nativeType = 'mutated';
    const b = airtableHandshakeAdapter.nativeTypes();
    expect(b[0].nativeType).not.toBe('mutated');
  });

  it('marks endpoint-level types as systemField', () => {
    const types = airtableHandshakeAdapter.nativeTypes();
    const recordId = types.find((t) => t.nativeType === 'airtable:recordId');
    expect(recordId?.systemField).toBe(true);
  });

  it('does not mark data-cell types as systemField', () => {
    const types = airtableHandshakeAdapter.nativeTypes();
    const email = types.find((t) => t.nativeType === 'airtable:email');
    expect(email?.systemField).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────
// discoverSchema
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.discoverSchema', () => {
  const SAMPLE_FIELDS: AirtableFieldInfo[] = [
    { id: 'fld001', name: 'Name',    type: 'singleLineText' },
    { id: 'fld002', name: 'Email',   type: 'email' },
    { id: 'fld003', name: 'Active',  type: 'checkbox' },
    { id: 'fld004', name: 'Total',   type: 'currency', options: { precision: 2, symbol: '$' } },
    { id: 'fld005', name: 'Created', type: 'createdTime' },
    { id: 'fld006', name: 'Mystery', type: 'futureType' },  // unknown → fallback
  ];

  const SAMPLE_TABLES: AirtableTableInfo[] = [
    { id: 'tblA', name: 'Customers' },
    { id: 'tblB', name: 'Orders' },
  ];

  it('returns a complete snapshot for a known base+table', async () => {
    mockListTables.mockResolvedValue(SAMPLE_TABLES);
    mockGetTableSchema.mockResolvedValue(SAMPLE_FIELDS);

    const snap = await airtableHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      baseId:  'appXYZ',
      tableId: 'tblA',
    });

    expect(snap.service).toBe('airtable');
    expect(snap.serviceData.base.id).toBe('appXYZ');
    expect(snap.serviceData.table.id).toBe('tblA');
    expect(snap.serviceData.table.name).toBe('Customers'); // resolved via listTables
    expect(snap.serviceData.fields).toHaveLength(6);
    expect(snap.discoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    // nativeType resolution
    const byName = Object.fromEntries(snap.serviceData.fields.map((f) => [f.name, f]));
    expect(byName.Name.nativeType).toBe('airtable:singleLineText');
    expect(byName.Email.nativeType).toBe('airtable:email');
    expect(byName.Active.nativeType).toBe('airtable:checkbox');
    expect(byName.Total.nativeType).toBe('airtable:currency');
    expect(byName.Total.options).toEqual({ precision: 2, symbol: '$' });
    expect(byName.Created.nativeType).toBe('airtable:createdTime');
    // unknown raw type falls back to singleLineText
    expect(byName.Mystery.nativeType).toBe('airtable:singleLineText');
  });

  it('uses provided baseName/tableName without listTables call', async () => {
    mockGetTableSchema.mockResolvedValue([]);

    const snap = await airtableHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      baseId:    'appXYZ',
      tableId:   'tblA',
      baseName:  'My Base',
      tableName: 'My Table',
    });

    expect(snap.serviceData.base.name).toBe('My Base');
    expect(snap.serviceData.table.name).toBe('My Table');
    expect(mockListTables).not.toHaveBeenCalled();
  });

  it('still succeeds if listTables throws (best-effort name resolution)', async () => {
    mockListTables.mockRejectedValue(new Error('rate limited'));
    mockGetTableSchema.mockResolvedValue([]);

    const snap = await airtableHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      baseId:  'appXYZ',
      tableId: 'tblA',
    });

    // Falls back to ids as display
    expect(snap.serviceData.table.name).toBe('tblA');
    expect(snap.serviceData.fields).toEqual([]);
  });

  it('throws SchemaDiscoveryError when baseId is missing', async () => {
    await expect(
      airtableHandshakeAdapter.discoverSchema(FAKE_CREDS, { tableId: 'tblA' }),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('throws SchemaDiscoveryError when tableId is missing', async () => {
    await expect(
      airtableHandshakeAdapter.discoverSchema(FAKE_CREDS, { baseId: 'appXYZ' }),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('wraps getTableSchema errors as SchemaDiscoveryError', async () => {
    mockListTables.mockResolvedValue(SAMPLE_TABLES);
    mockGetTableSchema.mockRejectedValue(new Error('Airtable Meta API: NOT_FOUND'));

    const promise = airtableHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      baseId:  'appXYZ',
      tableId: 'tblA',
    });

    await expect(promise).rejects.toBeInstanceOf(SchemaDiscoveryError);
    await expect(promise).rejects.toThrow(/NOT_FOUND/);
  });
});

// ────────────────────────────────────────────────────────────────────
// airtableIdentityKindFor (helper)
// ────────────────────────────────────────────────────────────────────

// ────────────────────────────────────────────────────────────────────
// assembleRequest
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.assembleRequest', () => {
  const SCHEMA = {
    base:  { id: 'appXYZ', name: 'My Base' },
    table: { id: 'tblA',   name: 'Customers' },
    fields: [],
  };

  it('builds create request with fields under fields:', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': 'Alice', 'fields.Email': 'a@b.com' },
      identity: { kind: 'none' },
      profile,
    });
    expect(params).toEqual({
      base: 'appXYZ',
      table: 'tblA',
      fields: { Name: 'Alice', Email: 'a@b.com' },
    });
  });

  it('promotes typecast under options.typecast (Fase 6.1 — alineado con airtableExecutor)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': 'A', typecast: true },
      identity: { kind: 'none' },
      profile,
    });
    expect(params).toEqual({
      base: 'appXYZ', table: 'tblA',
      fields: { Name: 'A' },
      options: { typecast: true },
    });
    // Defensive: NO escribir typecast a nivel top-level
    expect((params as { typecast?: boolean }).typecast).toBeUndefined();
  });

  it('typecast nests under options for update too', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'update');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': 'B', typecast: true },
      identity: { kind: 'externalId', value: 'recABC', serviceField: 'id' },
      profile,
    });
    expect(params).toMatchObject({ options: { typecast: true } });
    expect((params as { typecast?: boolean }).typecast).toBeUndefined();
  });

  it('typecast nests under options for upsert too', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'upsert');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Email': 'a@b.com', typecast: true },
      identity: { kind: 'fieldMatch', mergeFields: { Email: 'a@b.com' } },
      profile,
    });
    expect(params).toMatchObject({ options: { typecast: true } });
    expect((params as { typecast?: boolean }).typecast).toBeUndefined();
  });

  it('accepts unprefixed field names (without fields. prefix)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { Name: 'A', Email: 'a@b.com' },
      identity: { kind: 'none' },
      profile,
    });
    expect(params).toMatchObject({ fields: { Name: 'A', Email: 'a@b.com' } });
  });

  it('builds update request with recordId from externalId identity', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'update');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': 'Updated' },
      identity: { kind: 'externalId', value: 'recABC', serviceField: 'id' },
      profile,
    });
    expect(params).toEqual({
      base: 'appXYZ', table: 'tblA',
      recordId: 'recABC',
      fields: { Name: 'Updated' },
    });
  });

  it('builds upsert request with fieldsToMergeOn from fieldMatch identity', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'upsert');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Email': 'a@b.com', 'fields.Name': 'Alice' },
      identity: { kind: 'fieldMatch', mergeFields: { Email: 'a@b.com' } },
      profile,
    });
    expect(params).toEqual({
      base: 'appXYZ', table: 'tblA',
      fields: { Email: 'a@b.com', Name: 'Alice' },
      fieldsToMergeOn: ['Email'],
    });
  });

  it('builds delete request from externalId', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'delete');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 'recABC', serviceField: 'id' },
      profile,
    });
    expect(params).toEqual({ base: 'appXYZ', table: 'tblA', recordId: 'recABC' });
  });

  it('builds get request from externalId', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'get');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 'recABC', serviceField: 'id' },
      profile,
    });
    expect(params).toEqual({ base: 'appXYZ', table: 'tblA', recordId: 'recABC' });
  });

  it('builds getMany request with options (limit/view/filterByFormula)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { limit: 50, view: 'Active', filterByFormula: '{Status}="Open"' },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params).toEqual({
      base: 'appXYZ', table: 'tblA',
      options: { limit: 50, view: 'Active', filterByFormula: '{Status}="Open"' },
    });
  });

  it('builds search request like getMany', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'search');
    const params = airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { filterByFormula: '{Name}~"Alice"' },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params).toEqual({
      base: 'appXYZ', table: 'tblA',
      options: { filterByFormula: '{Name}~"Alice"' },
    });
  });

  it('throws if schema snapshot lacks base or table', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { base: { id: 'appXYZ' } } as any,
      resolvedOutbound: {},
      identity: { kind: 'none' },
      profile,
    })).toThrow(/missing.*table\.id/);
  });

  it('throws if update gets non-externalId identity', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'update');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: {} },
      profile,
    })).toThrow(/identity\.kind=externalId/);
  });

  it('throws if upsert gets non-fieldMatch identity', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'upsert');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 'recX', serviceField: 'id' },
      profile,
    })).toThrow(/identity\.kind=fieldMatch/);
  });
});

// ────────────────────────────────────────────────────────────────────
// assembleRequest — Fase 6.1 type-safety pass
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.assembleRequest — type-safety (Fase 6.1)', () => {
  const SCHEMA = {
    base:  { id: 'appXYZ', name: 'My Base' },
    table: { id: 'tblA',   name: 'Customers' },
    fields: [],
  };

  it('throws UnknownNativeTypeError when binding cites nativeType missing from catalog', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': 'A' },
      outboundBindings: [{
        serviceField: 'fields.Name',
        serviceNativeType: 'airtable:nonexistent',  // schema drift
        required: true,
      }],
      identity: { kind: 'none' },
      profile,
    })).toThrow(UnknownNativeTypeError);
  });

  it('UnknownNativeTypeError mentions the offending field + nativeType', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    try {
      airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { 'fields.X': 'val' },
        outboundBindings: [{
          serviceField: 'fields.X', serviceNativeType: 'airtable:vector', required: false,
        }],
        identity: { kind: 'none' },
        profile,
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UnknownNativeTypeError);
      expect((err as UnknownNativeTypeError).serviceField).toBe('fields.X');
      expect((err as UnknownNativeTypeError).serviceNativeType).toBe('airtable:vector');
      expect((err as Error).message).toMatch(/Re-discover|different field/);
    }
  });

  it('throws UnsafeSerializationError when object is sent to a text-class field', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Notes': { nested: 'object' } },
      outboundBindings: [{
        serviceField: 'fields.Notes', serviceNativeType: 'airtable:multilineText', required: false,
      }],
      identity: { kind: 'none' },
      profile,
    })).toThrow(UnsafeSerializationError);
  });

  it('throws UnsafeSerializationError when array goes to a text-class field', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    try {
      airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { 'fields.Bio': ['line1', 'line2'] },
        outboundBindings: [{
          serviceField: 'fields.Bio', serviceNativeType: 'airtable:singleLineText', required: false,
        }],
        identity: { kind: 'none' },
        profile,
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UnsafeSerializationError);
      expect((err as UnsafeSerializationError).receivedKind).toBe('array');
      expect((err as Error).message).toMatch(/json_stringify/);
    }
  });

  it('UnsafeSerializationError points at fix: json_stringify transform', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    try {
      airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { 'fields.Bio': { a: 1 } },
        outboundBindings: [{
          serviceField: 'fields.Bio', serviceNativeType: 'airtable:multilineText', required: false,
        }],
        identity: { kind: 'none' },
        profile,
      });
    } catch (err) {
      expect((err as Error).message).toMatch(/json_stringify/);
    }
  });

  it('does NOT throw when object goes to a structured native (multipleSelects)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Tags': ['a', 'b', 'c'] },
      outboundBindings: [{
        serviceField: 'fields.Tags', serviceNativeType: 'airtable:multipleSelects', required: false,
      }],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('does NOT throw when value goes to attachment field (object array is canonical)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Logo': [{ url: 'https://example.com/logo.png' }] },
      outboundBindings: [{
        serviceField: 'fields.Logo', serviceNativeType: 'airtable:attachment', required: false,
      }],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('skips primitive check for system fields (typecast, recordId, baseLocator…)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    // typecast is system field; even if value were complex, no throw.
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': 'A', typecast: true },
      outboundBindings: [
        { serviceField: 'fields.Name', serviceNativeType: 'airtable:singleLineText', required: false },
        { serviceField: 'typecast',    serviceNativeType: 'airtable:typecast',       required: false },
      ],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('null and undefined values bypass the check (no false alarms on optional bindings)', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Name': null },
      outboundBindings: [{
        serviceField: 'fields.Name', serviceNativeType: 'airtable:singleLineText', required: false,
      }],
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('backwards-compat: assembleRequest WITHOUT outboundBindings skips type-safety pass', () => {
    // Legacy callers (older tests) didn't pass outboundBindings; the
    // adapter should still accept them silently — fail-loud is opt-in.
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    expect(() => airtableHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA,
      resolvedOutbound: { 'fields.Notes': { nested: 'object' } },
      identity: { kind: 'none' },
      profile,
    })).not.toThrow();
  });

  it('reports the FIRST offending binding when multiple are invalid', () => {
    const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
    try {
      airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: {
          'fields.A': 'ok',
          'fields.B': { bad: true },
          'fields.C': 'ok',
        },
        outboundBindings: [
          { serviceField: 'fields.A', serviceNativeType: 'airtable:singleLineText', required: false },
          { serviceField: 'fields.B', serviceNativeType: 'airtable:singleLineText', required: false },
          { serviceField: 'fields.C', serviceNativeType: 'airtable:foobar',         required: false },
        ],
        identity: { kind: 'none' },
        profile,
      });
    } catch (err) {
      // First failure is fields.B (UnsafeSerializationError); fields.C
      // (unknown nativeType) never reached.
      expect(err).toBeInstanceOf(UnsafeSerializationError);
      expect((err as UnsafeSerializationError).serviceField).toBe('fields.B');
    }
  });
});

// ────────────────────────────────────────────────────────────────────
// Round-trip behavior — Integer↔Double tradeoff documented (Fase 6.1)
// ────────────────────────────────────────────────────────────────────

describe('Integer↔Double round-trip — accepted tradeoff', () => {
  // Airtable solo expone `number` como native numérico. Los 5 canonical
  // numerics (Short, Integer, Long, Float, Double) outbound apuntan al
  // mismo `airtable:number`, e inbound siempre devuelve `Double`. Esto
  // significa que un OT.Integer round-trip emerge como OT.Double — la
  // precisión declarada se aplana. Tradeoff aceptado en v1: Airtable no
  // tiene representación de scale, y forzar Integer en inbound rompería
  // los floats reales (currency, percent, rating).
  //
  // El test congela el comportamiento esperado para detectar regresiones.

  it('Integer canonical maps OUT to airtable:number', () => {
    expect(airtableHandshakeAdapter.canonicalToNativeType('Integer')).toBe('airtable:number');
  });

  it('Long / Short / Float / Double also collapse to airtable:number', () => {
    expect(airtableHandshakeAdapter.canonicalToNativeType('Long')).toBe('airtable:number');
    expect(airtableHandshakeAdapter.canonicalToNativeType('Short')).toBe('airtable:number');
    expect(airtableHandshakeAdapter.canonicalToNativeType('Float')).toBe('airtable:number');
    expect(airtableHandshakeAdapter.canonicalToNativeType('Double')).toBe('airtable:number');
  });

  it('airtable:number maps IN to Double — Integer declaration is lost', () => {
    expect(airtableHandshakeAdapter.nativeTypeToCanonical('airtable:number')).toBe('Double');
  });

  it('round-trip: Integer outbound → Double inbound (precision aplanada)', () => {
    const outNative = airtableHandshakeAdapter.canonicalToNativeType('Integer');
    expect(outNative).toBe('airtable:number');
    // Inbound del mismo native vuelve como Double, no Integer.
    const back = airtableHandshakeAdapter.nativeTypeToCanonical(outNative!);
    expect(back).toBe('Double');
    expect(back).not.toBe('Integer');
  });

  it('Decimal (currency) preserves through round-trip', () => {
    const outNative = airtableHandshakeAdapter.canonicalToNativeType('Decimal');
    expect(outNative).toBe('airtable:currency');
    expect(airtableHandshakeAdapter.nativeTypeToCanonical(outNative!)).toBe('Decimal');
  });
});

// ────────────────────────────────────────────────────────────────────
// Pagination — Fase 6.2
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter — pagination (Fase 6.2)', () => {
  const SCHEMA = {
    base:  { id: 'appXYZ', name: 'My Base' },
    table: { id: 'tblA',   name: 'Customers' },
    fields: [],
  };

  describe('extractContinuationToken', () => {
    it('returns null when profile is single-item (no batch)', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
      const token = airtableHandshakeAdapter.extractContinuationToken!(
        { id: 'rec1', fields: {}, offset: 'should-be-ignored' },
        profile,
      );
      expect(token).toBeNull();
    });

    it('returns offset string for batch op when present', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const token = airtableHandshakeAdapter.extractContinuationToken!(
        { records: [], offset: 'opaque-offset-token' },
        profile,
      );
      expect(token).toBe('opaque-offset-token');
    });

    it('returns null when offset is absent (last page)', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const token = airtableHandshakeAdapter.extractContinuationToken!(
        { records: [] },
        profile,
      );
      expect(token).toBeNull();
    });

    it('returns null when offset is empty string', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const token = airtableHandshakeAdapter.extractContinuationToken!(
        { records: [], offset: '' },
        profile,
      );
      expect(token).toBeNull();
    });

    it('strips legacy { success, data } envelope before reading offset', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const token = airtableHandshakeAdapter.extractContinuationToken!(
        { success: true, data: { records: [], offset: 'token-X' } },
        profile,
      );
      expect(token).toBe('token-X');
    });

    it('returns null for null/non-object response', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      expect(airtableHandshakeAdapter.extractContinuationToken!(null, profile)).toBeNull();
      expect(airtableHandshakeAdapter.extractContinuationToken!('garbage', profile)).toBeNull();
      expect(airtableHandshakeAdapter.extractContinuationToken!(42, profile)).toBeNull();
    });

    it('returns null for non-string offset (defensive)', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      expect(airtableHandshakeAdapter.extractContinuationToken!(
        { records: [], offset: 123 }, profile,
      )).toBeNull();
    });
  });

  describe('assembleRequest with continuationToken', () => {
    it('writes offset to options.offset for getMany', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const params = airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { limit: 100 },
        identity: { kind: 'insertOnly' },
        profile,
        continuationToken: 'page-2-token',
      });
      expect(params).toEqual({
        base: 'appXYZ', table: 'tblA',
        options: { limit: 100, offset: 'page-2-token' },
      });
    });

    it('writes offset to options.offset for search', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'search');
      const params = airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { filterByFormula: '{Active}=TRUE()' },
        identity: { kind: 'insertOnly' },
        profile,
        continuationToken: 'srch-cursor-9',
      });
      expect(params).toEqual({
        base: 'appXYZ', table: 'tblA',
        options: { filterByFormula: '{Active}=TRUE()', offset: 'srch-cursor-9' },
      });
    });

    it('omits offset when continuationToken is undefined (first page)', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const params = airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { limit: 50 },
        identity: { kind: 'insertOnly' },
        profile,
      });
      expect(params).toEqual({
        base: 'appXYZ', table: 'tblA',
        options: { limit: 50 },
      });
      expect((params.options as { offset?: unknown }).offset).toBeUndefined();
    });

    it('omits offset when continuationToken is empty string', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'getMany');
      const params = airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: {},
        identity: { kind: 'insertOnly' },
        profile,
        continuationToken: '',
      });
      expect((params.options as { offset?: unknown }).offset).toBeUndefined();
    });

    it('continuationToken is ignored for non-batch ops (defense)', () => {
      const profile = airtableHandshakeAdapter.actionProfile('record', 'create');
      const params = airtableHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SCHEMA,
        resolvedOutbound: { 'fields.Name': 'Alice' },
        identity: { kind: 'none' },
        profile,
        continuationToken: 'ignored',
      });
      // Create doesn't have an `options` bucket; offset doesn't leak
      // anywhere.
      expect((params as { options?: unknown }).options).toBeUndefined();
      expect(JSON.stringify(params)).not.toContain('ignored');
    });
  });
});

// ────────────────────────────────────────────────────────────────────
// parseResponse
// ────────────────────────────────────────────────────────────────────

describe('airtableHandshakeAdapter.parseResponse', () => {
  const profileSingle = airtableHandshakeAdapter.actionProfile('record', 'create');
  const profileBatch  = airtableHandshakeAdapter.actionProfile('record', 'getMany');

  it('returns [item] for single-item op (create-like response)', () => {
    const resp = { id: 'rec1', fields: { Name: 'Alice' }, createdTime: '2026-04-27T00:00:00Z' };
    const items = airtableHandshakeAdapter.parseResponse(resp, profileSingle);
    expect(items).toHaveLength(1);
    expect(items[0].fields).toEqual({
      Name: 'Alice',
      id: 'rec1',
      createdTime: '2026-04-27T00:00:00Z',
    });
    expect(items[0].identity).toEqual({ externalId: 'rec1' });
  });

  it('strips legacy { success, data } envelope', () => {
    const resp = { success: true, data: { id: 'rec1', fields: { Name: 'A' } } };
    const items = airtableHandshakeAdapter.parseResponse(resp, profileSingle);
    expect(items).toHaveLength(1);
    expect(items[0].fields.Name).toBe('A');
  });

  it('returns [] for null/undefined response', () => {
    expect(airtableHandshakeAdapter.parseResponse(null, profileSingle)).toEqual([]);
    expect(airtableHandshakeAdapter.parseResponse(undefined, profileSingle)).toEqual([]);
  });

  it('returns [] for { success: true, data: null }', () => {
    expect(airtableHandshakeAdapter.parseResponse({ success: true, data: null }, profileSingle)).toEqual([]);
  });

  it('returns N items for batch op (records array)', () => {
    const resp = {
      records: [
        { id: 'rec1', fields: { Name: 'A' } },
        { id: 'rec2', fields: { Name: 'B' } },
      ],
    };
    const items = airtableHandshakeAdapter.parseResponse(resp, profileBatch);
    expect(items).toHaveLength(2);
    expect(items[0].identity?.externalId).toBe('rec1');
    expect(items[1].identity?.externalId).toBe('rec2');
  });

  it('returns [] for batch op with empty records', () => {
    expect(airtableHandshakeAdapter.parseResponse({ records: [] }, profileBatch)).toEqual([]);
  });

  it('returns [] for batch op with non-array records', () => {
    expect(airtableHandshakeAdapter.parseResponse({ records: 'oops' as any }, profileBatch)).toEqual([]);
  });

  it('handles single-item response wrapped as { records: [single] }', () => {
    const resp = { records: [{ id: 'rec1', fields: { Name: 'A' } }] };
    const items = airtableHandshakeAdapter.parseResponse(resp, profileSingle);
    expect(items).toHaveLength(1);
    expect(items[0].fields.Name).toBe('A');
  });

  it('handles record without id (no identity captured)', () => {
    const resp = { fields: { Name: 'Anon' } };
    const items = airtableHandshakeAdapter.parseResponse(resp, profileSingle);
    expect(items[0].identity).toBeNull();
    expect(items[0].fields.Name).toBe('Anon');
  });

  it('preserves raw record for audit', () => {
    const resp = { id: 'rec1', fields: { Name: 'A' }, createdTime: 'tX' };
    const items = airtableHandshakeAdapter.parseResponse(resp, profileSingle);
    expect(items[0].raw).toEqual(resp);
  });
});

describe('airtableIdentityKindFor', () => {
  it('returns identity kind for each operation', () => {
    expect(airtableIdentityKindFor('create')).toBe('none');
    expect(airtableIdentityKindFor('update')).toBe('externalId');
    expect(airtableIdentityKindFor('upsert')).toBe('fieldMatch');
    expect(airtableIdentityKindFor('delete')).toBe('externalId');
    expect(airtableIdentityKindFor('get')).toBe('externalId');
    expect(airtableIdentityKindFor('getMany')).toBe('insertOnly');
    expect(airtableIdentityKindFor('search')).toBe('insertOnly');
  });

  it('throws for unknown operation', () => {
    expect(() => airtableIdentityKindFor('merge')).toThrow(UnsupportedOperationError);
  });
});
