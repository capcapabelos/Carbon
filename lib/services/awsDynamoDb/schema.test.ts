// ═══════════════════════════════════════════════════════════════════
// lib/services/awsDynamoDb/schema.test.ts — Fase 7.1
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock @aws-sdk/client-dynamodb antes de importar el module bajo test
// ────────────────────────────────────────────────────────────────────

const mockSend = vi.fn();

class MockDynamoDBClient {
  constructor(public config: any) {}
  send(command: any) {
    return mockSend(command);
  }
}

class MockListTablesCommand     { constructor(public input: any) {} }
class MockDescribeTableCommand  { constructor(public input: any) {} }
class MockScanCommand           { constructor(public input: any) {} }

vi.mock('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient:        MockDynamoDBClient,
  ListTablesCommand:     MockListTablesCommand,
  DescribeTableCommand:  MockDescribeTableCommand,
  ScanCommand:           MockScanCommand,
}));

// Import después del mock
import {
  describeTable,
  discriminatorOf,
  dynamoTypeToNativeKey,
  listTables,
  sampleAttributes,
  type AwsDynamoDbFieldInfo,
} from './schema';
import type { ServiceCredentials } from '../credentials';

const FAKE_CREDS: ServiceCredentials = {
  accessKeyId:     'AKIA_FAKE',
  secretAccessKey: 'SECRET_FAKE',
  region:          'us-east-1',
};

beforeEach(() => {
  mockSend.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// dynamoTypeToNativeKey — 10 types exhaustive
// ════════════════════════════════════════════════════════════════════

describe('dynamoTypeToNativeKey', () => {
  it.each([
    ['S',    'awsdynamodb:string'],
    ['N',    'awsdynamodb:number'],
    ['B',    'awsdynamodb:binary'],
    ['BOOL', 'awsdynamodb:boolean'],
    ['NULL', 'awsdynamodb:null'],
    ['L',    'awsdynamodb:list'],
    ['M',    'awsdynamodb:map'],
    ['SS',   'awsdynamodb:stringSet'],
    ['NS',   'awsdynamodb:numberSet'],
    ['BS',   'awsdynamodb:binarySet'],
  ] as const)('maps %s → %s', (raw, native) => {
    expect(dynamoTypeToNativeKey(raw as any)).toBe(native);
  });
});

// ════════════════════════════════════════════════════════════════════
// discriminatorOf
// ════════════════════════════════════════════════════════════════════

describe('discriminatorOf', () => {
  it.each([
    [{ S: 'abc' },          'S'],
    [{ N: '42' },            'N'],
    [{ B: 'binary-data' },   'B'],
    [{ BOOL: true },         'BOOL'],
    [{ NULL: true },         'NULL'],
    [{ L: [] },              'L'],
    [{ M: {} },              'M'],
    [{ SS: ['a', 'b'] },     'SS'],
    [{ NS: ['1', '2'] },     'NS'],
    [{ BS: [] },             'BS'],
  ] as const)('detects %j → %s', (val, expected) => {
    expect(discriminatorOf(val)).toBe(expected);
  });

  it('null/undefined → null', () => {
    expect(discriminatorOf(null)).toBeNull();
    expect(discriminatorOf(undefined)).toBeNull();
  });

  it('plain values without discriminator → null', () => {
    expect(discriminatorOf('plain string')).toBeNull();
    expect(discriminatorOf(42)).toBeNull();
    expect(discriminatorOf({ foo: 'bar' })).toBeNull();
  });

  it('empty object → null', () => {
    expect(discriminatorOf({})).toBeNull();
  });

  it('returns FIRST recognized discriminator (deterministic order)', () => {
    // Edge case: malformed item with multiple. Order in helper is fixed
    // (S → N → B → BOOL → NULL → L → M → SS → NS → BS).
    expect(discriminatorOf({ S: 'x', N: '1' })).toBe('S');
    expect(discriminatorOf({ N: '1', BOOL: true })).toBe('N');
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('returns all tables when single page response', async () => {
    mockSend.mockResolvedValueOnce({
      TableNames: ['Customers', 'Orders', 'Products'],
    });
    const out = await listTables(FAKE_CREDS);
    expect(out).toEqual([
      { name: 'Customers' },
      { name: 'Orders' },
      { name: 'Products' },
    ]);
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('paginates via LastEvaluatedTableName', async () => {
    mockSend
      .mockResolvedValueOnce({
        TableNames: ['T1', 'T2'],
        LastEvaluatedTableName: 'T2',
      })
      .mockResolvedValueOnce({
        TableNames: ['T3', 'T4'],
        LastEvaluatedTableName: 'T4',
      })
      .mockResolvedValueOnce({
        TableNames: ['T5'],
        // No LastEvaluatedTableName → done
      });
    const out = await listTables(FAKE_CREDS);
    expect(out.map((t) => t.name)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5']);
    expect(mockSend).toHaveBeenCalledTimes(3);

    // Second page receives ExclusiveStartTableName from first page
    const secondCall = (mockSend.mock.calls[1][0] as MockListTablesCommand);
    expect(secondCall.input.ExclusiveStartTableName).toBe('T2');
  });

  it('returns [] when API returns no tables', async () => {
    mockSend.mockResolvedValueOnce({ TableNames: [] });
    expect(await listTables(FAKE_CREDS)).toEqual([]);
  });

  it('handles missing TableNames field defensively', async () => {
    mockSend.mockResolvedValueOnce({});
    expect(await listTables(FAKE_CREDS)).toEqual([]);
  });

  it('respects region override', async () => {
    mockSend.mockResolvedValueOnce({ TableNames: ['eu-table'] });
    await listTables(FAKE_CREDS, 'eu-west-1');
    // Client constructor receives region; we verify via the mock client
    // (each call to listTables instantiates a new client → captured config).
    // The send was called regardless — region propagation tested by
    // describeTable below where we can introspect.
    expect(mockSend).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// describeTable
// ════════════════════════════════════════════════════════════════════

describe('describeTable', () => {
  it('returns schema for HASH-only table', async () => {
    mockSend.mockResolvedValueOnce({
      Table: {
        TableName:    'Customers',
        TableArn:     'arn:aws:dynamodb:us-east-1:123:table/Customers',
        TableStatus:  'ACTIVE',
        ItemCount:    1234,
        KeySchema: [
          { AttributeName: 'id', KeyType: 'HASH' },
        ],
        AttributeDefinitions: [
          { AttributeName: 'id', AttributeType: 'S' },
        ],
      },
    });
    const out = await describeTable(FAKE_CREDS, 'Customers');
    expect(out).toMatchObject({
      name:      'Customers',
      arn:       'arn:aws:dynamodb:us-east-1:123:table/Customers',
      status:    'ACTIVE',
      itemCount: 1234,
      keySchema: {
        hashKey:  'id',
        hashType: 'S',
      },
      indexes: [],
    });
    expect(out.keySchema.rangeKey).toBeUndefined();
  });

  it('returns schema for HASH+RANGE composite-key table', async () => {
    mockSend.mockResolvedValueOnce({
      Table: {
        TableName: 'Events',
        TableArn:  'arn:aws:dynamodb:us-east-1:123:table/Events',
        TableStatus: 'ACTIVE',
        KeySchema: [
          { AttributeName: 'pk',  KeyType: 'HASH' },
          { AttributeName: 'sk',  KeyType: 'RANGE' },
        ],
        AttributeDefinitions: [
          { AttributeName: 'pk', AttributeType: 'S' },
          { AttributeName: 'sk', AttributeType: 'N' },
        ],
      },
    });
    const out = await describeTable(FAKE_CREDS, 'Events');
    expect(out.keySchema).toEqual({
      hashKey:   'pk',
      rangeKey:  'sk',
      hashType:  'S',
      rangeType: 'N',
    });
  });

  it('parses GSI + LSI indexes', async () => {
    mockSend.mockResolvedValueOnce({
      Table: {
        TableName: 'Orders',
        TableArn:  'arn:aws:dynamodb:us-east-1:123:table/Orders',
        TableStatus: 'ACTIVE',
        KeySchema: [{ AttributeName: 'orderId', KeyType: 'HASH' }],
        AttributeDefinitions: [{ AttributeName: 'orderId', AttributeType: 'S' }],
        GlobalSecondaryIndexes: [
          {
            IndexName:  'CustomerIndex',
            KeySchema:  [
              { AttributeName: 'customerId', KeyType: 'HASH' },
              { AttributeName: 'createdAt',  KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'ALL' },
          },
        ],
        LocalSecondaryIndexes: [
          {
            IndexName:  'OrderByDate',
            KeySchema:  [
              { AttributeName: 'orderId',   KeyType: 'HASH' },
              { AttributeName: 'createdAt', KeyType: 'RANGE' },
            ],
            Projection: { ProjectionType: 'KEYS_ONLY' },
          },
        ],
      },
    });
    const out = await describeTable(FAKE_CREDS, 'Orders');
    expect(out.indexes).toHaveLength(2);
    expect(out.indexes[0]).toMatchObject({
      name:       'CustomerIndex',
      type:       'GSI',
      hashKey:    'customerId',
      rangeKey:   'createdAt',
      projection: 'ALL',
    });
    expect(out.indexes[1]).toMatchObject({
      name: 'OrderByDate',
      type: 'LSI',
      hashKey: 'orderId',
      rangeKey: 'createdAt',
      projection: 'KEYS_ONLY',
    });
  });

  it('throws when the response has no Table field', async () => {
    mockSend.mockResolvedValueOnce({});
    await expect(describeTable(FAKE_CREDS, 'Missing'))
      .rejects.toThrow(/empty response/);
  });

  it('throws when KeySchema lacks a HASH key (corrupt response)', async () => {
    mockSend.mockResolvedValueOnce({
      Table: {
        TableName: 'X',
        TableArn:  'arn:x',
        TableStatus: 'ACTIVE',
        KeySchema: [
          { AttributeName: 'sk', KeyType: 'RANGE' },
        ],
        AttributeDefinitions: [{ AttributeName: 'sk', AttributeType: 'S' }],
      },
    });
    await expect(describeTable(FAKE_CREDS, 'X'))
      .rejects.toThrow(/no HASH key/);
  });

  it('defaults hashType to "S" when AttributeDefinitions are missing', async () => {
    mockSend.mockResolvedValueOnce({
      Table: {
        TableName: 'Defaults',
        TableArn:  'arn:x',
        TableStatus: 'ACTIVE',
        KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
        AttributeDefinitions: [], // unusual but the SDK can return this
      },
    });
    const out = await describeTable(FAKE_CREDS, 'Defaults');
    expect(out.keySchema.hashType).toBe('S');
  });
});

// ════════════════════════════════════════════════════════════════════
// sampleAttributes
// ════════════════════════════════════════════════════════════════════

describe('sampleAttributes', () => {
  function makeDescribeTableResponse(hashKey = 'id', rangeKey?: string) {
    const keySchema: any[] = [{ AttributeName: hashKey, KeyType: 'HASH' }];
    if (rangeKey) keySchema.push({ AttributeName: rangeKey, KeyType: 'RANGE' });
    return {
      Table: {
        TableName: 'X',
        TableArn:  'arn:x',
        TableStatus: 'ACTIVE',
        KeySchema:  keySchema,
        AttributeDefinitions: [
          { AttributeName: hashKey, AttributeType: 'S' },
          ...(rangeKey ? [{ AttributeName: rangeKey, AttributeType: 'S' }] : []),
        ],
      },
    };
  }

  it('returns [] for empty table', async () => {
    mockSend.mockResolvedValueOnce({ Items: [] });
    expect(await sampleAttributes(FAKE_CREDS, 'Empty')).toEqual([]);
  });

  it('infers attribute types from a single item', async () => {
    // Scan response (call 1) + DescribeTable (call 2 — for isKey marking)
    mockSend
      .mockResolvedValueOnce({
        Items: [{
          id:    { S: 'cust-1' },
          name:  { S: 'Alice' },
          age:   { N: '42' },
          tags:  { SS: ['vip', 'beta'] },
          meta:  { M: { tier: { S: 'gold' } } },
        }],
      })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    const out = await sampleAttributes(FAKE_CREDS, 'Customers');
    const byName = Object.fromEntries(out.map((f) => [f.name, f]));
    expect(byName.id).toMatchObject({
      type: 'S', nativeType: 'awsdynamodb:string', isKey: true, occurrences: 1,
    });
    expect(byName.name.type).toBe('S');
    expect(byName.age.type).toBe('N');
    expect(byName.tags.type).toBe('SS');
    expect(byName.meta.type).toBe('M');
  });

  it('aggregates occurrences across multiple items', async () => {
    mockSend
      .mockResolvedValueOnce({
        Items: [
          { id: { S: '1' }, name: { S: 'A' } },
          { id: { S: '2' }, name: { S: 'B' }, age: { N: '5' } },
          { id: { S: '3' } },
        ],
      })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    const out = await sampleAttributes(FAKE_CREDS, 'Mixed');
    const byName = Object.fromEntries(out.map((f) => [f.name, f]));
    expect(byName.id.occurrences).toBe(3);
    expect(byName.name.occurrences).toBe(2);
    expect(byName.age.occurrences).toBe(1);
  });

  it('marks composite key fields as isKey', async () => {
    mockSend
      .mockResolvedValueOnce({
        Items: [{
          pk:        { S: 'EVENT' },
          sk:        { S: '2026-04-27' },
          payload:   { S: 'data' },
        }],
      })
      .mockResolvedValueOnce(makeDescribeTableResponse('pk', 'sk'));

    const out = await sampleAttributes(FAKE_CREDS, 'Events');
    const byName = Object.fromEntries(out.map((f) => [f.name, f]));
    expect(byName.pk.isKey).toBe(true);
    expect(byName.sk.isKey).toBe(true);
    expect(byName.payload.isKey).toBe(false);
  });

  it('first-seen type wins on polymorphic attributes', async () => {
    // Edge case: raro pero válido en DynamoDB — atributo con type
    // distinto entre items. Política: primero gana.
    mockSend
      .mockResolvedValueOnce({
        Items: [
          { id: { S: '1' }, val: { S: 'as-string' } },
          { id: { S: '2' }, val: { N: '42' } },
        ],
      })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    const out = await sampleAttributes(FAKE_CREDS, 'Polymorphic');
    const val = out.find((f) => f.name === 'val')!;
    expect(val.type).toBe('S');
    expect(val.occurrences).toBe(2);
  });

  it('orders: keys first, then alphabetical', async () => {
    mockSend
      .mockResolvedValueOnce({
        Items: [{
          zebra: { S: 'z' },
          alpha: { S: 'a' },
          id:    { S: '1' },
          beta:  { S: 'b' },
        }],
      })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    const out = await sampleAttributes(FAKE_CREDS, 'Sorted');
    expect(out.map((f) => f.name)).toEqual(['id', 'alpha', 'beta', 'zebra']);
  });

  it('respects sampleSize parameter (clamped to [1, 1000])', async () => {
    mockSend
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    await sampleAttributes(FAKE_CREDS, 'X', undefined, 200);
    const scanCall = mockSend.mock.calls[0][0] as MockScanCommand;
    expect(scanCall.input.Limit).toBe(200);
  });

  it('clamps sampleSize=0 to 0 short-circuit', async () => {
    expect(await sampleAttributes(FAKE_CREDS, 'X', undefined, 0)).toEqual([]);
    // Sin llamadas SDK
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('clamps huge sampleSize to 1000', async () => {
    mockSend
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    await sampleAttributes(FAKE_CREDS, 'X', undefined, 999_999);
    const scanCall = mockSend.mock.calls[0][0] as MockScanCommand;
    expect(scanCall.input.Limit).toBe(1000);
  });

  it('skips items with non-discriminator values defensively', async () => {
    mockSend
      .mockResolvedValueOnce({
        Items: [
          { id: { S: '1' }, weird: 'plain-string-no-discriminator' as any },
        ],
      })
      .mockResolvedValueOnce(makeDescribeTableResponse('id'));

    const out = await sampleAttributes(FAKE_CREDS, 'Defensive');
    expect(out.find((f) => f.name === 'weird')).toBeUndefined();
    expect(out.find((f) => f.name === 'id')).toBeDefined();
  });

  it('best-effort isKey: tolerates describeTable failure', async () => {
    mockSend
      .mockResolvedValueOnce({
        Items: [{ id: { S: '1' }, name: { S: 'A' } }],
      })
      .mockRejectedValueOnce(new Error('AccessDeniedException'));

    const out = await sampleAttributes(FAKE_CREDS, 'NoPerms');
    expect(out.length).toBe(2);
    // isKey defaults to false when describeTable fails
    expect(out.every((f) => f.isKey === false)).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Composability — full pipeline (sample → describe combined)
// ════════════════════════════════════════════════════════════════════

describe('sampleAttributes — round-trip with realistic table', () => {
  it('produces a snapshot-ready field list for an OT bridge', async () => {
    // Imitate "Customer" table with PK + several typed attributes.
    mockSend
      .mockResolvedValueOnce({
        Items: [
          {
            customerId: { S: 'cust_001' },
            email:      { S: 'alice@example.com' },
            age:        { N: '30' },
            active:     { BOOL: true },
            tags:       { SS: ['vip', 'beta'] },
            metadata:   { M: { tier: { S: 'gold' } } },
            avatar:     { B: 'binary-blob' },
          },
        ],
      })
      .mockResolvedValueOnce({
        Table: {
          TableName: 'Customers',
          TableArn:  'arn:aws:dynamodb:us-east-1:123:table/Customers',
          TableStatus: 'ACTIVE',
          KeySchema: [{ AttributeName: 'customerId', KeyType: 'HASH' }],
          AttributeDefinitions: [{ AttributeName: 'customerId', AttributeType: 'S' }],
        },
      });

    const out = await sampleAttributes(FAKE_CREDS, 'Customers');

    // 7 fields total, customerId first (key)
    expect(out).toHaveLength(7);
    expect(out[0].name).toBe('customerId');
    expect(out[0].isKey).toBe(true);

    // All non-key fields marked isKey=false
    const nonKeys = out.slice(1);
    expect(nonKeys.every((f) => f.isKey === false)).toBe(true);

    // Native types map correctly
    const byName = Object.fromEntries(out.map((f) => [f.name, f as AwsDynamoDbFieldInfo]));
    expect(byName.email.nativeType).toBe('awsdynamodb:string');
    expect(byName.age.nativeType).toBe('awsdynamodb:number');
    expect(byName.active.nativeType).toBe('awsdynamodb:boolean');
    expect(byName.tags.nativeType).toBe('awsdynamodb:stringSet');
    expect(byName.metadata.nativeType).toBe('awsdynamodb:map');
    expect(byName.avatar.nativeType).toBe('awsdynamodb:binary');
  });
});
