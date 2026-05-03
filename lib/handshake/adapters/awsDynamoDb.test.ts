// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/awsDynamoDb.test.ts — Fase 7.2
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema antes del import del adapter — tests aislados.
vi.mock('@/lib/services/awsDynamoDb/schema', () => ({
  describeTable:    vi.fn(),
  sampleAttributes: vi.fn(),
}));

import { awsDynamoDbHandshakeAdapter, awsDynamoDbIdentityKindFor } from './awsDynamoDb';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  describeTable,
  sampleAttributes,
  type AwsDynamoDbFieldInfo,
  type AwsDynamoDbTableSchema,
} from '@/lib/services/awsDynamoDb/schema';

const mockDescribeTable    = describeTable    as ReturnType<typeof vi.fn>;
const mockSampleAttributes = sampleAttributes as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  accessKeyId: 'AKIA_X', secretAccessKey: 'SECRET_X', region: 'us-east-1',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeSchemaHashOnly(): AwsDynamoDbTableSchema {
  return {
    name: 'Customers',
    arn:  'arn:aws:dynamodb:us-east-1:123:table/Customers',
    itemCount: 1234,
    status: 'ACTIVE',
    keySchema: { hashKey: 'customerId', hashType: 'S' },
    indexes: [],
  };
}

function makeSchemaComposite(): AwsDynamoDbTableSchema {
  return {
    name: 'Events',
    arn:  'arn:aws:dynamodb:us-east-1:123:table/Events',
    status: 'ACTIVE',
    keySchema: { hashKey: 'pk', rangeKey: 'sk', hashType: 'S', rangeType: 'S' },
    indexes: [],
  };
}

function makeFields(): AwsDynamoDbFieldInfo[] {
  return [
    { name: 'customerId', type: 'S',    nativeType: 'awsdynamodb:string',  isKey: true,  occurrences: 50 },
    { name: 'email',      type: 'S',    nativeType: 'awsdynamodb:string',  isKey: false, occurrences: 50 },
    { name: 'age',        type: 'N',    nativeType: 'awsdynamodb:number',  isKey: false, occurrences: 48 },
    { name: 'active',     type: 'BOOL', nativeType: 'awsdynamodb:boolean', isKey: false, occurrences: 45 },
  ];
}

const SCHEMA_DATA = {
  region: 'us-east-1',
  table:  { name: 'Customers', arn: 'arn:test', itemCount: 1234, status: 'ACTIVE' },
  keySchema: { hashKey: 'customerId', hashType: 'S' as const },
  fields: makeFields(),
  indexes: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('awsDynamoDbHandshakeAdapter.actionProfile', () => {
  it('upsert: reciprocal + fieldMatch + outbound + inbound', () => {
    const p = awsDynamoDbHandshakeAdapter.actionProfile('item', 'upsert');
    expect(p).toMatchObject({
      service:       'awsdynamodb',
      contract:      'reciprocal',
      needsIdentity: true, identityKind: 'fieldMatch',
      hasOutbound:   true, hasInbound: true, batchInbound: false,
    });
  });

  it('get: inbound + fieldMatch, no outbound', () => {
    const p = awsDynamoDbHandshakeAdapter.actionProfile('item', 'get');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'fieldMatch',
      hasOutbound: false, hasInbound: true,
    });
  });

  it('getAll: inbound + insertOnly + batch', () => {
    const p = awsDynamoDbHandshakeAdapter.actionProfile('item', 'getAll');
    expect(p).toMatchObject({
      contract: 'inbound',
      identityKind: 'insertOnly',
      batchInbound: true,
    });
  });

  it('delete: outbound + fieldMatch, no inbound', () => {
    const p = awsDynamoDbHandshakeAdapter.actionProfile('item', 'delete');
    expect(p).toMatchObject({
      contract: 'outbound',
      identityKind: 'fieldMatch',
      hasOutbound: false, hasInbound: false,
    });
  });

  it('throws UnsupportedOperationError for unknown op', () => {
    expect(() => awsDynamoDbHandshakeAdapter.actionProfile('item', 'merge'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => awsDynamoDbHandshakeAdapter.actionProfile('table', 'create'))
      .toThrow(UnsupportedOperationError);
  });

  it('awsDynamoDbIdentityKindFor mirrors actionProfile.identityKind', () => {
    expect(awsDynamoDbIdentityKindFor('upsert')).toBe('fieldMatch');
    expect(awsDynamoDbIdentityKindFor('getAll')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypeToCanonical
// ════════════════════════════════════════════════════════════════════

describe('nativeTypeToCanonical', () => {
  it.each([
    ['awsdynamodb:string',    'String'],
    ['awsdynamodb:number',    'Double'],
    ['awsdynamodb:binary',    'Binary'],
    ['awsdynamodb:boolean',   'Boolean'],
    ['awsdynamodb:list',      'Array'],
    ['awsdynamodb:map',       'Object'],
    ['awsdynamodb:stringSet', 'Array'],
    ['awsdynamodb:numberSet', 'Array'],
    ['awsdynamodb:binarySet', 'Array'],
  ])('maps %s → %s', (nt, canonical) => {
    expect(awsDynamoDbHandshakeAdapter.nativeTypeToCanonical(nt)).toBe(canonical);
  });

  it('null for unknown native type', () => {
    expect(awsDynamoDbHandshakeAdapter.nativeTypeToCanonical('awsdynamodb:nope')).toBeNull();
    expect(awsDynamoDbHandshakeAdapter.nativeTypeToCanonical('airtable:singleLineText')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// canonicalToNativeType + gaps
// ════════════════════════════════════════════════════════════════════

describe('canonicalToNativeType', () => {
  it.each([
    ['String',    'awsdynamodb:string'],
    ['Email',     'awsdynamodb:string'],
    ['Phone',     'awsdynamodb:string'],
    ['Boolean',   'awsdynamodb:boolean'],
    ['Integer',   'awsdynamodb:number'],
    ['Double',    'awsdynamodb:number'],
    ['Decimal',   'awsdynamodb:number'],
    ['Date',      'awsdynamodb:string'],
    ['Timestamp', 'awsdynamodb:string'],
    ['Object',    'awsdynamodb:map'],
    ['Array',     'awsdynamodb:list'],
    ['Binary',    'awsdynamodb:binary'],
  ] as const)('maps %s → %s', (canonical, nt) => {
    expect(awsDynamoDbHandshakeAdapter.canonicalToNativeType(canonical)).toBe(nt);
  });

  it.each(['Vector', 'GeoPoint', 'Geohash', 'Geometry', 'Time', 'Attachment', 'Media', 'TimeSeries'] as const)(
    'returns null for canonical %s (no DynamoDB equivalent)',
    (canonical) => {
      expect(awsDynamoDbHandshakeAdapter.canonicalToNativeType(canonical)).toBeNull();
    },
  );
});

// ════════════════════════════════════════════════════════════════════
// isWritable + nativeTypes catalog
// ════════════════════════════════════════════════════════════════════

describe('isWritable', () => {
  it.each(['awsdynamodb:string', 'awsdynamodb:number', 'awsdynamodb:list', 'awsdynamodb:map'])(
    'true for data-cell type %s', (nt) => {
      expect(awsDynamoDbHandshakeAdapter.isWritable(nt)).toBe(true);
    },
  );

  it('false for unknown native type', () => {
    expect(awsDynamoDbHandshakeAdapter.isWritable('awsdynamodb:nope')).toBe(false);
  });
});

describe('nativeTypes catalog', () => {
  it('returns the catalog entries', () => {
    const types = awsDynamoDbHandshakeAdapter.nativeTypes();
    const keys = new Set(types.map((t) => t.nativeType));
    // 10 data-cell + 11 endpoint = 21 entries
    expect(types.length).toBeGreaterThanOrEqual(20);
    expect(keys.has('awsdynamodb:string')).toBe(true);
    expect(keys.has('awsdynamodb:tableName')).toBe(true);
    expect(keys.has('awsdynamodb:returnAll')).toBe(true);
  });

  it('marks endpoint-level types as systemField', () => {
    const types = awsDynamoDbHandshakeAdapter.nativeTypes();
    const tn = types.find((t) => t.nativeType === 'awsdynamodb:tableName');
    expect(tn?.systemField).toBe(true);
  });

  it('marks data-cell types as systemField=false', () => {
    const types = awsDynamoDbHandshakeAdapter.nativeTypes();
    const str = types.find((t) => t.nativeType === 'awsdynamodb:string');
    expect(str?.systemField).toBe(false);
  });

  it('returns a defensive copy', () => {
    const a = awsDynamoDbHandshakeAdapter.nativeTypes();
    a[0].nativeType = 'mutated';
    const b = awsDynamoDbHandshakeAdapter.nativeTypes();
    expect(b[0].nativeType).not.toBe('mutated');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('returns a complete snapshot for a known table', async () => {
    mockDescribeTable.mockResolvedValue(makeSchemaHashOnly());
    mockSampleAttributes.mockResolvedValue(makeFields());

    const snap = await awsDynamoDbHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      tableName: 'Customers',
    });

    expect(snap.service).toBe('awsdynamodb');
    expect(snap.serviceData.region).toBe('us-east-1');
    expect(snap.serviceData.table.name).toBe('Customers');
    expect(snap.serviceData.keySchema.hashKey).toBe('customerId');
    expect(snap.serviceData.fields).toHaveLength(4);
    expect(snap.discoveredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('uses region from creds when not provided', async () => {
    mockDescribeTable.mockResolvedValue(makeSchemaHashOnly());
    mockSampleAttributes.mockResolvedValue([]);
    const snap = await awsDynamoDbHandshakeAdapter.discoverSchema(
      { ...FAKE_CREDS, region: 'eu-central-1' },
      { tableName: 'Customers' },
    );
    expect(snap.serviceData.region).toBe('eu-central-1');
  });

  it('region param overrides creds region', async () => {
    mockDescribeTable.mockResolvedValue(makeSchemaHashOnly());
    mockSampleAttributes.mockResolvedValue([]);
    const snap = await awsDynamoDbHandshakeAdapter.discoverSchema(
      { ...FAKE_CREDS, region: 'us-east-1' },
      { tableName: 'Customers', region: 'ap-southeast-2' },
    );
    expect(snap.serviceData.region).toBe('ap-southeast-2');
  });

  it('throws SchemaDiscoveryError when tableName is missing', async () => {
    await expect(
      awsDynamoDbHandshakeAdapter.discoverSchema(FAKE_CREDS, {} as any),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('wraps describeTable errors as SchemaDiscoveryError', async () => {
    mockDescribeTable.mockRejectedValue(new Error('ResourceNotFoundException'));
    const promise = awsDynamoDbHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      tableName: 'NotThere',
    });
    await expect(promise).rejects.toBeInstanceOf(SchemaDiscoveryError);
    await expect(promise).rejects.toThrow(/ResourceNotFoundException/);
  });

  it('best-effort sample: continues if sampleAttributes fails', async () => {
    mockDescribeTable.mockResolvedValue(makeSchemaHashOnly());
    mockSampleAttributes.mockRejectedValue(new Error('AccessDenied'));

    const snap = await awsDynamoDbHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      tableName: 'Customers',
    });

    // Falls back to seeding the snapshot with just the key fields.
    expect(snap.serviceData.fields).toHaveLength(1);
    expect(snap.serviceData.fields[0].name).toBe('customerId');
    expect(snap.serviceData.fields[0].isKey).toBe(true);
  });

  it('seeds keys when sample-scan returns empty (table is empty)', async () => {
    mockDescribeTable.mockResolvedValue(makeSchemaComposite());
    mockSampleAttributes.mockResolvedValue([]);

    const snap = await awsDynamoDbHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      tableName: 'Events',
    });

    expect(snap.serviceData.fields).toHaveLength(2);
    expect(snap.serviceData.fields.map((f) => f.name)).toEqual(['pk', 'sk']);
    expect(snap.serviceData.fields.every((f) => f.isKey)).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — upsert
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — upsert', () => {
  const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'upsert');

  it('builds tableName + dataToSend + fieldsUi from outbound + identity', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { email: 'a@b.com', active: true, age: 42 },
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' } },
      profile,
    });

    expect(params).toMatchObject({
      tableName: 'Customers',
      dataToSend: 'defineBelow',
    });

    const fieldValues = (params.fieldsUi as { fieldValues: any[] }).fieldValues;
    expect(fieldValues).toHaveLength(4);
    const byField = Object.fromEntries(fieldValues.map((fv) => [fv.fieldId, fv.fieldValue]));
    expect(byField.customerId).toBe('cust_001');
    expect(byField.email).toBe('a@b.com');
    expect(byField.active).toBe(true);
    expect(byField.age).toBe(42);
  });

  it('throws when identity is not fieldMatch', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { email: 'a@b.com' },
      identity: { kind: 'externalId', value: 'x', serviceField: 'id' },
      profile,
    })).toThrow(/identity\.kind=fieldMatch/);
  });

  it('keys take precedence over outbound on collision (defensive)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { customerId: 'OUTBOUND', email: 'a@b.com' },
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'IDENTITY' } },
      profile,
    });
    const fieldValues = (params.fieldsUi as { fieldValues: any[] }).fieldValues;
    const byField = Object.fromEntries(fieldValues.map((fv) => [fv.fieldId, fv.fieldValue]));
    expect(byField.customerId).toBe('IDENTITY');
  });

  it('passes simple boolean through when present', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { simple: false, email: 'a@b' },
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    expect(params.simple).toBe(false);
  });

  // ─── Fase 8.3 — fieldsNativeTypes emission ────────────────────
  //
  // El adapter populates `fieldsNativeTypes` map cuando recibe
  // `outboundBindings` (Fase 6.1 contract). El executor lo usa para
  // marshalear stringSet/numberSet/binarySet correctamente en vez
  // del default L (Bug 3 del audit Fase 7.5).

  it('emits fieldsNativeTypes from outboundBindings (data-cell only)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { email: 'a@b', tags: ['vip', 'beta'], age: 30 },
      outboundBindings: [
        { serviceField: 'email', serviceNativeType: 'awsdynamodb:string',    required: false },
        { serviceField: 'tags',  serviceNativeType: 'awsdynamodb:stringSet', required: false },
        { serviceField: 'age',   serviceNativeType: 'awsdynamodb:number',    required: false },
      ],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' } },
      profile,
    });
    expect(params.fieldsNativeTypes).toEqual({
      email: 'awsdynamodb:string',
      tags:  'awsdynamodb:stringSet',
      age:   'awsdynamodb:number',
    });
  });

  it('skips system fields from fieldsNativeTypes (returnAll, limit, etc.)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { email: 'a@b' },
      outboundBindings: [
        { serviceField: 'email',  serviceNativeType: 'awsdynamodb:string',    required: false },
        { serviceField: 'simple', serviceNativeType: 'awsdynamodb:simple',    required: false }, // system
      ],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    expect(params.fieldsNativeTypes).toEqual({ email: 'awsdynamodb:string' });
    expect((params.fieldsNativeTypes as any)?.simple).toBeUndefined();
  });

  it('omits fieldsNativeTypes entirely when no data-cell bindings', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { simple: false },
      outboundBindings: [
        { serviceField: 'simple', serviceNativeType: 'awsdynamodb:simple', required: false },
      ],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    // Sin data-cell bindings → no map (avoid empty `{}`).
    expect(params.fieldsNativeTypes).toBeUndefined();
  });

  it('backwards-compat: no outboundBindings → no fieldsNativeTypes (legacy heuristic gana)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { tags: ['vip'] },
      // sin outboundBindings
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    expect(params.fieldsNativeTypes).toBeUndefined();
  });

  it('emits all 4 set/list discriminators correctly', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {
        regularList: ['a', 1, true],
        strSet:      ['vip', 'beta'],
        numSet:      [1, 2, 3],
        binSet:      [new Uint8Array([1])],
      },
      outboundBindings: [
        { serviceField: 'regularList', serviceNativeType: 'awsdynamodb:list',      required: false },
        { serviceField: 'strSet',      serviceNativeType: 'awsdynamodb:stringSet', required: false },
        { serviceField: 'numSet',      serviceNativeType: 'awsdynamodb:numberSet', required: false },
        { serviceField: 'binSet',      serviceNativeType: 'awsdynamodb:binarySet', required: false },
      ],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    expect(params.fieldsNativeTypes).toEqual({
      regularList: 'awsdynamodb:list',
      strSet:      'awsdynamodb:stringSet',
      numSet:      'awsdynamodb:numberSet',
      binSet:      'awsdynamodb:binarySet',
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — get / delete
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — get', () => {
  const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'get');

  it('builds keysUi from identity.mergeFields with type lookup from snapshot', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' } },
      profile,
    });
    expect(params).toMatchObject({
      tableName: 'Customers',
      keysUi: { keyValues: [{ key: 'customerId', value: 'cust_001', type: 'S' }] },
    });
  });

  it('handles composite-key get with HASH+RANGE', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        ...SCHEMA_DATA,
        table: { ...SCHEMA_DATA.table, name: 'Events' },
        keySchema: { hashKey: 'pk', rangeKey: 'sk', hashType: 'S', rangeType: 'N' },
      } as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { pk: 'EVENT', sk: 1700000000 } },
      profile,
    });
    const keyValues = (params.keysUi as { keyValues: any[] }).keyValues;
    expect(keyValues).toEqual([
      { key: 'pk', value: 'EVENT',      type: 'S' },
      { key: 'sk', value: '1700000000', type: 'N' },
    ]);
  });

  it('defaults type to "S" when key is not in the snapshot (drift)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { ghostKey: 'orphan' } },
      profile,
    });
    const keyValues = (params.keysUi as { keyValues: any[] }).keyValues;
    expect(keyValues[0].type).toBe('S');
  });

  it('passes select + additionalFields through', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { select: 'ALL_ATTRIBUTES', projectionExpression: 'email,age' },
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    });
    expect(params.select).toBe('ALL_ATTRIBUTES');
    expect(params.additionalFields).toEqual({ projectionExpression: 'email,age' });
  });
});

describe('assembleRequest — delete', () => {
  const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'delete');

  it('builds keysUi + returnValues=NONE', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' } },
      profile,
    });
    expect(params).toEqual({
      tableName: 'Customers',
      keysUi: { keyValues: [{ key: 'customerId', value: 'cust_001', type: 'S' }] },
      returnValues: 'NONE',
    });
  });

  it('throws when identity is not fieldMatch', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'none' },
      profile,
    })).toThrow(/identity\.kind=fieldMatch/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getAll
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — getAll', () => {
  const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'getAll');

  it('builds tableName + scan default true + singlePage:true (Fase 8.4)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params).toEqual({
      tableName:  'Customers',
      scan:       true,
      singlePage: true,
    });
  });

  it('passes filterExpression / returnAll / limit / simple', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {
        filterExpression: 'attribute_exists(active)',
        returnAll: true, limit: 200, simple: false,
      },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params).toMatchObject({
      tableName: 'Customers',
      scan: true,
      filterExpression: 'attribute_exists(active)',
      returnAll: true,
      limit: 200,
      simple: false,
    });
  });

  it('switches to Query when scan=false + keyConditionExpression', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {
        scan: false,
        keyConditionExpression: 'customerId = :cid',
      },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params).toMatchObject({
      scan: false,
      keyConditionExpression: 'customerId = :cid',
    });
  });

  it('puts indexName / projectionExpression under options', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {
        indexName: 'EmailIndex',
        projectionExpression: 'email',
      },
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params.options).toEqual({
      indexName: 'EmailIndex',
      projectionExpression: 'email',
    });
  });

  it('deserializes continuationToken to options.exclusiveStartKey', () => {
    const lastKey = { customerId: { S: 'cust_500' } };
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: JSON.stringify(lastKey),
    });
    expect((params.options as any).exclusiveStartKey).toEqual(lastKey);
  });

  it('handles corrupt continuationToken without crashing', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: 'not-valid-json{',
    })).not.toThrow();
  });

  // ─── Fase 8.4 — singlePage flag para handshake-driven pagination ──
  //
  // El adapter siempre setea `singlePage: true` para que el executor
  // devuelva una página por llamada y el pipeline external loopee
  // via continuationToken. Cierra Bug 4 + Gap 1 del audit Fase 7.5.

  it('always sets singlePage:true for getAll (handshake-driven pagination)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
    });
    expect(params.singlePage).toBe(true);
  });

  it('singlePage stays true even with continuationToken (subsequent pipeline iter)', () => {
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: JSON.stringify({ customerId: { S: 'x' } }),
    });
    expect(params.singlePage).toBe(true);
    expect((params.options as any).exclusiveStartKey).toEqual({ customerId: { S: 'x' } });
  });

  it('singlePage NOT applied to non-batch ops (defensive)', () => {
    // Fase 8.4 — singlePage es solo para getAll. Verificamos que no
    // se filtra a otras ops.
    const upsertProfile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'upsert');
    const upsertParams = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile: upsertProfile,
    });
    expect((upsertParams as any).singlePage).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken — Fase 8.4 reads from meta.lastEvaluatedKey
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken (Fase 8.4 — handshake-driven cursor)', () => {
  const profileGetAll = awsDynamoDbHandshakeAdapter.actionProfile('item', 'getAll');

  it('reads meta.lastEvaluatedKey from executor response and serializes', () => {
    const lastKey = { customerId: { S: 'cust_500' } };
    const token = awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { lastEvaluatedKey: lastKey } },
      profileGetAll,
    );
    expect(token).toBe(JSON.stringify(lastKey));
  });

  it('returns null when meta.lastEvaluatedKey is null (last page)', () => {
    const token = awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { lastEvaluatedKey: null } },
      profileGetAll,
    );
    expect(token).toBeNull();
  });

  it('roundtrip: assembleRequest with token decodes to options.exclusiveStartKey', () => {
    const lastKey = { pk: { S: 'EVENT' }, sk: { N: '1700' } };
    // Step 1: extractContinuationToken serializes from response
    const token = awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { lastEvaluatedKey: lastKey } },
      profileGetAll,
    );
    expect(token).toBe(JSON.stringify(lastKey));

    // Step 2: assembleRequest deserializes back
    const params = awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: profileGetAll,
      continuationToken: token!,
    });
    expect((params.options as any).exclusiveStartKey).toEqual(lastKey);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — type-safety pass (Fase 6.1 contract)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — type-safety (Fase 6.1)', () => {
  const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'upsert');

  it('throws UnknownNativeTypeError for binding with unknown nativeType', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { weird: 'value' },
      outboundBindings: [{
        serviceField: 'weird', serviceNativeType: 'awsdynamodb:nonexistent', required: false,
      }],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError for object → text-class', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { notes: { nested: 'object' } },
      outboundBindings: [{
        serviceField: 'notes', serviceNativeType: 'awsdynamodb:string', required: false,
      }],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).toThrow(UnsafeSerializationError);
  });

  it('does NOT throw when object → map (structured)', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { metadata: { tier: 'gold' } },
      outboundBindings: [{
        serviceField: 'metadata', serviceNativeType: 'awsdynamodb:map', required: false,
      }],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).not.toThrow();
  });

  it('does NOT throw when array → list', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { tags: ['vip', 'beta'] },
      outboundBindings: [{
        serviceField: 'tags', serviceNativeType: 'awsdynamodb:list', required: false,
      }],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).not.toThrow();
  });

  it('skips check for system fields (returnAll, limit, etc.)', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { email: 'a@b' },
      outboundBindings: [
        { serviceField: 'email',     serviceNativeType: 'awsdynamodb:string',     required: false },
        { serviceField: 'returnAll', serviceNativeType: 'awsdynamodb:returnAll',  required: false },
      ],
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).not.toThrow();
  });

  it('backwards-compat: no outboundBindings → no type-safety pass', () => {
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SCHEMA_DATA as any,
      resolvedOutbound: { weird: { nested: true } },
      // no outboundBindings
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — defensives
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — defensives', () => {
  it('throws when snapshot lacks table.name', () => {
    const profile = awsDynamoDbHandshakeAdapter.actionProfile('item', 'get');
    expect(() => awsDynamoDbHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {} as any,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: { customerId: 'x' } },
      profile,
    })).toThrow(/missing.*table\.name/);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse', () => {
  const profileGet    = awsDynamoDbHandshakeAdapter.actionProfile('item', 'get');
  const profileGetAll = awsDynamoDbHandshakeAdapter.actionProfile('item', 'getAll');
  const profileUpsert = awsDynamoDbHandshakeAdapter.actionProfile('item', 'upsert');
  const profileDelete = awsDynamoDbHandshakeAdapter.actionProfile('item', 'delete');

  it('get: returns [item] from simplified data', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      { success: true, data: { customerId: 'cust_001', email: 'a@b' } },
      profileGet,
    );
    expect(items).toHaveLength(1);
    expect(items[0].fields).toEqual({ customerId: 'cust_001', email: 'a@b' });
    expect(items[0].identity).toBeNull();
  });

  it('upsert: returns echoed item from data.item', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      { success: true, data: { item: { customerId: 'cust_001', email: 'a@b' } } },
      profileUpsert,
    );
    expect(items).toHaveLength(1);
    expect(items[0].fields).toMatchObject({ customerId: 'cust_001', email: 'a@b' });
  });

  it('upsert: tolerates legacy executor returning data directly', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      { success: true, data: { customerId: 'cust_001' } },
      profileUpsert,
    );
    expect(items[0].fields.customerId).toBe('cust_001');
  });

  it('getAll: returns multiple items from data array', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      {
        success: true,
        data: [
          { customerId: '1', email: 'a@b' },
          { customerId: '2', email: 'c@d' },
        ],
      },
      profileGetAll,
    );
    expect(items).toHaveLength(2);
    expect(items[0].fields).toEqual({ customerId: '1', email: 'a@b' });
    expect(items[1].fields).toEqual({ customerId: '2', email: 'c@d' });
  });

  it('delete: returns [] (no inbound bindings apply)', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      { success: true, data: { deleted: true } },
      profileDelete,
    );
    expect(items).toEqual([]);
  });

  it('null/undefined response → []', () => {
    expect(awsDynamoDbHandshakeAdapter.parseResponse(null, profileGet)).toEqual([]);
    expect(awsDynamoDbHandshakeAdapter.parseResponse(undefined, profileGet)).toEqual([]);
  });

  it('empty data field → []', () => {
    expect(awsDynamoDbHandshakeAdapter.parseResponse(
      { success: true, data: null },
      profileGet,
    )).toEqual([]);
  });

  it('strips legacy { success, data } envelope', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      { success: true, data: { customerId: 'cust_001' } },
      profileGet,
    );
    expect(items[0].fields.customerId).toBe('cust_001');
  });

  it('accepts response without envelope (raw)', () => {
    const items = awsDynamoDbHandshakeAdapter.parseResponse(
      { customerId: 'cust_001', email: 'a@b' },
      profileGet,
    );
    expect(items[0].fields).toMatchObject({ customerId: 'cust_001' });
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  const profileGetAll = awsDynamoDbHandshakeAdapter.actionProfile('item', 'getAll');
  const profileGet    = awsDynamoDbHandshakeAdapter.actionProfile('item', 'get');

  it('null for non-batch op', () => {
    expect(awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { meta: { lastEvaluatedKey: { customerId: { S: 'x' } } } },
      profileGet,
    )).toBeNull();
  });

  it('null when response has no lastEvaluatedKey', () => {
    expect(awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: {} },
      profileGetAll,
    )).toBeNull();
  });

  it('returns serialized JSON when lastEvaluatedKey is in data', () => {
    const lastKey = { customerId: { S: 'cust_500' } };
    const token = awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { items: [], lastEvaluatedKey: lastKey } },
      profileGetAll,
    );
    expect(token).toBe(JSON.stringify(lastKey));
  });

  it('returns serialized JSON when lastEvaluatedKey is in meta', () => {
    const lastKey = { pk: { S: 'EVENT' }, sk: { N: '1700' } };
    const token = awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { lastEvaluatedKey: lastKey } },
      profileGetAll,
    );
    expect(token).toBe(JSON.stringify(lastKey));
  });

  it('null for null/non-object response', () => {
    expect(awsDynamoDbHandshakeAdapter.extractContinuationToken!(null, profileGetAll)).toBeNull();
    expect(awsDynamoDbHandshakeAdapter.extractContinuationToken!('garbage', profileGetAll)).toBeNull();
  });

  it('null when lastEvaluatedKey is non-object (defensive)', () => {
    expect(awsDynamoDbHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { lastEvaluatedKey: 'not-an-object' } },
      profileGetAll,
    )).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Auto-registration in registry
// ════════════════════════════════════════════════════════════════════

describe('Auto-registration in registry', () => {
  it('the adapter registers under "awsdynamodb" service key', async () => {
    const { tryGetAdapter } = await import('./registry');
    expect(tryGetAdapter('awsdynamodb')).toBe(awsDynamoDbHandshakeAdapter);
  });
});
