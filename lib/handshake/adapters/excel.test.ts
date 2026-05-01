// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/excel.test.ts — Fase 14.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/excel/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/excel/schema')
  >('@/lib/services/excel/schema');
  return {
    ...actual,
    getTableSchema: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  excelHandshakeAdapter,
  excelIdentityKindFor,
} from './excel';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AssembleRequestInput,
  type ResolvedIdentity,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  type ExcelTableSchema,
} from '@/lib/services/excel/schema';

const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = { accessToken: 'oauth-token-x' };

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeCustomersTableSchema(): ExcelTableSchema {
  return {
    workbook: { id: 'wb-1' },
    table: {
      id:          'tbl-1',
      name:        'Customers',
      showHeaders: true,
      showTotals:  false,
    },
    rangeAddress: 'Sheet1!A1:D100',
    rowCount:     100,
    columns: [
      { id: 'c1', name: 'Email',       index: 0,
        inferredType: 'string',  nativeType: 'excel:string',  observedCount: 50 },
      { id: 'c2', name: 'FirstName',   index: 1,
        inferredType: 'string',  nativeType: 'excel:string',  observedCount: 50 },
      { id: 'c3', name: 'AnnualValue', index: 2,
        inferredType: 'currency', nativeType: 'excel:currency', observedCount: 48 },
      { id: 'c4', name: 'CreatedAt',   index: 3,
        inferredType: 'date',    nativeType: 'excel:date',    observedCount: 50 },
    ],
  };
}

const SNAPSHOT_CUSTOMERS: any = {
  resource:    'table',
  workbookId:  'wb-1',
  driveId:     undefined,
  table: {
    id:          'tbl-1',
    name:        'Customers',
    showHeaders: true,
    showTotals:  false,
  },
  rangeAddress: 'Sheet1!A1:D100',
  rowCount:     100,
  columns: [
    { id: 'c1', name: 'Email',       index: 0, inferredType: 'string',
      nativeType: 'excel:string',  observedCount: 50 },
    { id: 'c2', name: 'FirstName',   index: 1, inferredType: 'string',
      nativeType: 'excel:string',  observedCount: 50 },
    { id: 'c3', name: 'AnnualValue', index: 2, inferredType: 'currency',
      nativeType: 'excel:currency', observedCount: 48 },
    { id: 'c4', name: 'CreatedAt',   index: 3, inferredType: 'date',
      nativeType: 'excel:date',    observedCount: 50 },
  ],
};

beforeEach(() => {
  mockGetTableSchema.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('excelHandshakeAdapter — metadata', () => {
  it('service key is "excel"', () => {
    expect(excelHandshakeAdapter.service).toBe('excel');
  });

  it('displayName is human-friendly', () => {
    expect(excelHandshakeAdapter.displayName).toBe('Microsoft Excel 365');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile — 3 mappable ops', () => {
  it.each([
    ['addRow',  'outbound', 'none',       false, false, true,  false],
    ['getRows', 'inbound',  'insertOnly', true,  true,  true,  false],
    ['lookup',  'inbound',  'externalId', false, true,  true,  true],
  ])('table:%s → contract=%s identity=%s batch=%s hasInbound=%s hasOutbound=%s needsIdentity=%s',
    (op, contract, identity, batch, hasInbound, hasOutbound, needsIdentity) => {
      const p = excelHandshakeAdapter.actionProfile('table', op);
      expect(p.contract).toBe(contract);
      expect(p.identityKind).toBe(identity);
      expect(p.batchInbound).toBe(batch);
      expect(p.hasInbound).toBe(hasInbound);
      expect(p.hasOutbound).toBe(hasOutbound);
      expect(p.needsIdentity).toBe(needsIdentity);
    });

  it('table:addRow has hasInbound:false (outbound only)', () => {
    expect(excelHandshakeAdapter.actionProfile('table', 'addRow').hasInbound).toBe(false);
  });

  it('throws for governed ops (delete, getColumns, etc.)', () => {
    expect(() => excelHandshakeAdapter.actionProfile('table', 'deleteRow'))
      .toThrow(UnsupportedOperationError);
    expect(() => excelHandshakeAdapter.actionProfile('table', 'getColumns'))
      .toThrow(UnsupportedOperationError);
    expect(() => excelHandshakeAdapter.actionProfile('table', 'getAll'))
      .toThrow(UnsupportedOperationError);
    expect(() => excelHandshakeAdapter.actionProfile('table', 'convertToRange'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws for worksheet/workbook resources (Fase 15+)', () => {
    expect(() => excelHandshakeAdapter.actionProfile('worksheet', 'append'))
      .toThrow(UnsupportedOperationError);
    expect(() => excelHandshakeAdapter.actionProfile('worksheet', 'readRows'))
      .toThrow(UnsupportedOperationError);
    expect(() => excelHandshakeAdapter.actionProfile('workbook', 'addWorksheet'))
      .toThrow(UnsupportedOperationError);
  });

  it('excelIdentityKindFor mirrors actionProfile.identityKind', () => {
    expect(excelIdentityKindFor('table', 'addRow')).toBe('none');
    expect(excelIdentityKindFor('table', 'getRows')).toBe('insertOnly');
    expect(excelIdentityKindFor('table', 'lookup')).toBe('externalId');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type catalog
// ════════════════════════════════════════════════════════════════════

describe('native type catalog', () => {
  it('exposes 6 systemFields + 9 data-cell types', () => {
    const types = excelHandshakeAdapter.nativeTypes();
    const systemFields = types.filter((t) => t.systemField);
    const dataCells    = types.filter((t) => !t.systemField);
    expect(systemFields).toHaveLength(6);
    expect(dataCells).toHaveLength(9);
  });

  it('formula and error are NOT writable (read-only)', () => {
    expect(excelHandshakeAdapter.isWritable('excel:formula')).toBe(false);
    expect(excelHandshakeAdapter.isWritable('excel:error')).toBe(false);
  });

  it('all data-cell types except formula/error are writable', () => {
    expect(excelHandshakeAdapter.isWritable('excel:string')).toBe(true);
    expect(excelHandshakeAdapter.isWritable('excel:number')).toBe(true);
    expect(excelHandshakeAdapter.isWritable('excel:boolean')).toBe(true);
    expect(excelHandshakeAdapter.isWritable('excel:date')).toBe(true);
    expect(excelHandshakeAdapter.isWritable('excel:datetime')).toBe(true);
    expect(excelHandshakeAdapter.isWritable('excel:currency')).toBe(true);
    expect(excelHandshakeAdapter.isWritable('excel:percent')).toBe(true);
  });

  it('isWritable returns false for unknown native', () => {
    expect(excelHandshakeAdapter.isWritable('excel:phantom')).toBe(false);
  });

  it('nativeTypeToCanonical mappings', () => {
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:string')).toBe('String');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:number')).toBe('Double');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:boolean')).toBe('Boolean');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:date')).toBe('Date');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:datetime')).toBe('Timestamp');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:currency')).toBe('Decimal');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:percent')).toBe('Decimal');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:formula')).toBe('String');
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:error')).toBe('String');
  });

  it('nativeTypeToCanonical returns null for unknown', () => {
    expect(excelHandshakeAdapter.nativeTypeToCanonical('excel:phantom')).toBeNull();
  });

  it('canonicalToNativeType — full coverage', () => {
    expect(excelHandshakeAdapter.canonicalToNativeType('String')).toBe('excel:string');
    expect(excelHandshakeAdapter.canonicalToNativeType('Text')).toBe('excel:string');
    expect(excelHandshakeAdapter.canonicalToNativeType('Email')).toBe('excel:string');
    expect(excelHandshakeAdapter.canonicalToNativeType('UUID')).toBe('excel:string');
    expect(excelHandshakeAdapter.canonicalToNativeType('Boolean')).toBe('excel:boolean');
    expect(excelHandshakeAdapter.canonicalToNativeType('Integer')).toBe('excel:number');
    expect(excelHandshakeAdapter.canonicalToNativeType('Double')).toBe('excel:number');
    expect(excelHandshakeAdapter.canonicalToNativeType('Decimal')).toBe('excel:currency');
    expect(excelHandshakeAdapter.canonicalToNativeType('Date')).toBe('excel:date');
    expect(excelHandshakeAdapter.canonicalToNativeType('Timestamp')).toBe('excel:datetime');
    expect(excelHandshakeAdapter.canonicalToNativeType('Object')).toBe('excel:string');
    expect(excelHandshakeAdapter.canonicalToNativeType('Array')).toBe('excel:string');
  });

  it('canonicalToNativeType returns null for non-expressable', () => {
    expect(excelHandshakeAdapter.canonicalToNativeType('Time')).toBeNull();
    expect(excelHandshakeAdapter.canonicalToNativeType('Enum')).toBeNull();
    expect(excelHandshakeAdapter.canonicalToNativeType('GeoPoint')).toBeNull();
    expect(excelHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
    expect(excelHandshakeAdapter.canonicalToNativeType('Binary')).toBeNull();
    expect(excelHandshakeAdapter.canonicalToNativeType('TimeSeries')).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('builds snapshot from getTableSchema (default /me/drive)', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    const snap = await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource:      'table',
      workbookId:    'wb-1',
      tableNameOrId: 'Customers',
    });

    expect(mockGetTableSchema).toHaveBeenCalledWith(
      FAKE_CREDS, 'wb-1', 'Customers', expect.objectContaining({}),
    );
    expect(snap.service).toBe('excel');
    expect(snap.serviceData.workbookId).toBe('wb-1');
    expect(snap.serviceData.table.name).toBe('Customers');
    expect(snap.serviceData.columns).toHaveLength(4);
    expect(snap.serviceData.driveId).toBeUndefined();
  });

  it('propagates driveId override', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    const snap = await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource:      'table',
      workbookId:    'wb-1',
      tableNameOrId: 'Customers',
      driveId:       'drive-sp',
    });
    expect(mockGetTableSchema).toHaveBeenCalledWith(
      FAKE_CREDS, 'wb-1', 'Customers',
      expect.objectContaining({ driveId: 'drive-sp' }),
    );
    expect(snap.serviceData.driveId).toBe('drive-sp');
  });

  it('propagates worksheetId metadata (informational)', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    const snap = await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource:      'table',
      workbookId:    'wb-1',
      tableNameOrId: 'Customers',
      worksheetId:   '{ws-abc}',
    });
    expect(snap.serviceData.worksheetId).toBe('{ws-abc}');
  });

  it('propagates sampleSize to schema layer', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource:      'table',
      workbookId:    'wb-1',
      tableNameOrId: 'Customers',
      sampleSize:    50,
    });
    expect(mockGetTableSchema).toHaveBeenCalledWith(
      FAKE_CREDS, 'wb-1', 'Customers',
      expect.objectContaining({ sampleSize: 50 }),
    );
  });

  it('exposes columns with nativeType + observedCount', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    const snap = await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', workbookId: 'wb-1', tableNameOrId: 'Customers',
    });
    const annualValue = snap.serviceData.columns.find((c) => c.name === 'AnnualValue')!;
    expect(annualValue.nativeType).toBe('excel:currency');
    expect(annualValue.observedCount).toBe(48);
  });

  it('preserves rangeAddress and rowCount when present', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    const snap = await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', workbookId: 'wb-1', tableNameOrId: 'Customers',
    });
    expect(snap.serviceData.rangeAddress).toBe('Sheet1!A1:D100');
    expect(snap.serviceData.rowCount).toBe(100);
  });

  it('throws SchemaDiscoveryError on missing resource/workbookId/tableNameOrId', async () => {
    await expect(excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {} as any))
      .rejects.toThrow(SchemaDiscoveryError);
    await expect(excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table',
    } as any)).rejects.toThrow(/missing workbookId/);
    await expect(excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', workbookId: 'wb',
    } as any)).rejects.toThrow(/missing tableNameOrId/);
  });

  it('wraps schema layer error in SchemaDiscoveryError', async () => {
    mockGetTableSchema.mockRejectedValue(new Error('Excel API: Auth failed'));
    await expect(excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', workbookId: 'wb', tableNameOrId: 'X',
    })).rejects.toThrow(SchemaDiscoveryError);
  });

  it('snapshot version is the Graph API version', async () => {
    mockGetTableSchema.mockResolvedValue(makeCustomersTableSchema());
    const snap = await excelHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', workbookId: 'wb-1', tableNameOrId: 'Customers',
    });
    expect(snap.version).toBe('v1.0');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — addRow
// ════════════════════════════════════════════════════════════════════

const PROFILE_ADDROW: ActionProfile = {
  service: 'excel', resource: 'table', operation: 'addRow', contract: 'outbound',
  needsIdentity: false, identityKind: 'none',
  hasOutbound: true, hasInbound: false, batchInbound: false,
};

const PROFILE_GETROWS: ActionProfile = {
  service: 'excel', resource: 'table', operation: 'getRows', contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: true, hasInbound: true, batchInbound: true,
};

const PROFILE_LOOKUP: ActionProfile = {
  service: 'excel', resource: 'table', operation: 'lookup', contract: 'inbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
};

const NONE_IDENTITY: ResolvedIdentity = { kind: 'none' };
const INSERT_ONLY_IDENTITY: ResolvedIdentity = { kind: 'insertOnly' };

function baseInput(overrides: Partial<AssembleRequestInput> = {}): AssembleRequestInput {
  return {
    serviceSchemaSnapshot: SNAPSHOT_CUSTOMERS,
    resolvedOutbound: {},
    identity: NONE_IDENTITY,
    profile: PROFILE_ADDROW,
    ...overrides,
  };
}

describe('assembleRequest — addRow', () => {
  it('builds values array IN COLUMN ORDER from snapshot.columns', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        Email:       'a@b.com',
        FirstName:   'Alice',
        AnnualValue: 5000,
        CreatedAt:   '2026-04-15',
      },
    }));

    expect(out.workbookId).toBe('wb-1');
    expect(out.tableName).toBe('Customers');
    expect(out.useExactFieldNames).toBe(true);
    expect(out.body).toEqual({
      values: [['a@b.com', 'Alice', 5000, '2026-04-15']],
    });
  });

  it('preserves order when columns come out-of-natural-order in snapshot', () => {
    // Reverse snapshot.columns array but keep `index` field correct.
    // Adapter must order by `index`, not array position.
    const reversedSnap = {
      ...SNAPSHOT_CUSTOMERS,
      columns: [...SNAPSHOT_CUSTOMERS.columns].reverse(),
    };
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      serviceSchemaSnapshot: reversedSnap,
      resolvedOutbound: { Email: 'a@b.com', FirstName: 'Alice' },
    }));
    const body = out.body as { values: unknown[][] };
    // First col (index=0) is Email
    expect(body.values[0]![0]).toBe('a@b.com');
    expect(body.values[0]![1]).toBe('Alice');
  });

  it('fills missing columns with null (cell empty)', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: { Email: 'a@b.com' },  // FirstName/AnnualValue/CreatedAt missing
    }));
    const body = out.body as { values: unknown[][] };
    expect(body.values[0]).toEqual(['a@b.com', null, null, null]);
  });

  it('strips system fields from body', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      resolvedOutbound: {
        Email: 'a@b.com',
        workbookId: 'should-not-appear',  // system field
        limit: 100,                        // system field
      },
    }));
    const body = out.body as { values: unknown[][] };
    expect(body.values[0]).toEqual(['a@b.com', null, null, null]);
  });

  it('includes driveId when present in snapshot', () => {
    const snap = { ...SNAPSHOT_CUSTOMERS, driveId: 'drive-sp' };
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { Email: 'a@b.com' },
    }));
    expect(out.driveId).toBe('drive-sp');
  });

  it('throws when serviceSchemaSnapshot is undefined', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest({
        ...baseInput({ resolvedOutbound: { Email: 'x' } }),
        serviceSchemaSnapshot: undefined as any,
      }),
    ).toThrow(/missing serviceSchemaSnapshot/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getRows
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — getRows', () => {
  it('produces shape with default limit=100 + singlePage', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_GETROWS,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: {},
    }));
    expect(out.workbookId).toBe('wb-1');
    expect(out.tableName).toBe('Customers');
    expect(out.limit).toBe(100);
    expect(out.singlePage).toBe(true);
    expect(out.nextLink).toBeUndefined();
  });

  it('respects custom limit', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_GETROWS,
      identity: INSERT_ONLY_IDENTITY,
      resolvedOutbound: { limit: 50 },
    }));
    expect(out.limit).toBe(50);
  });

  it('continuation cursor bypasses query (uses nextLink absolute)', () => {
    const cursor = encodeCursor({ n: 'https://graph.microsoft.com/v1.0/.../rows?$skip=100' });
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      profile:           PROFILE_GETROWS,
      identity:          INSERT_ONLY_IDENTITY,
      resolvedOutbound:  { limit: 5000 },  // ignored when cursor present
      continuationToken: cursor,
    }));
    expect(out.nextLink).toBe('https://graph.microsoft.com/v1.0/.../rows?$skip=100');
    expect(out.limit).toBeUndefined();
    expect(out.singlePage).toBe(true);
  });

  it('invalid cursor falls through to fresh query', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      profile:           PROFILE_GETROWS,
      identity:          INSERT_ONLY_IDENTITY,
      resolvedOutbound:  {},
      continuationToken: 'not-json',
    }));
    expect(out.nextLink).toBeUndefined();
    expect(out.limit).toBe(100);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — lookup
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — lookup', () => {
  it('produces shape with lookupColumn + lookupValue from system fields', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LOOKUP,
      identity: { kind: 'externalId', value: 'a@b.com', serviceField: 'Email' },
      resolvedOutbound: {
        lookupColumn: 'Email',
        lookupValue:  'a@b.com',
      },
    }));
    expect(out.workbookId).toBe('wb-1');
    expect(out.tableName).toBe('Customers');
    expect(out.lookupColumn).toBe('Email');
    expect(out.lookupValue).toBe('a@b.com');
  });

  it('derives lookupColumn from identity.serviceField when system field absent', () => {
    const out = excelHandshakeAdapter.assembleRequest(baseInput({
      profile:  PROFILE_LOOKUP,
      identity: { kind: 'externalId', value: 'a@b.com', serviceField: 'Email' },
      resolvedOutbound: {},
    }));
    expect(out.lookupColumn).toBe('Email');
    expect(out.lookupValue).toBe('a@b.com');
  });

  it('throws when lookupColumn cannot be resolved', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LOOKUP,
        identity: { kind: 'none' } as ResolvedIdentity,  // no serviceField
        resolvedOutbound: { lookupValue: 'a@b.com' },     // no column
      })),
    ).toThrow(/'lookupColumn'/);
  });

  it('throws when lookupValue is empty/null', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LOOKUP,
        identity: { kind: 'externalId', value: '', serviceField: 'Email' },
        resolvedOutbound: { lookupColumn: 'Email', lookupValue: '' },
      })),
    ).toThrow(/'lookupValue'/);
  });

  it('throws when lookupColumn does not exist in snapshot', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        profile:  PROFILE_LOOKUP,
        identity: { kind: 'externalId', value: 'x', serviceField: 'Phantom' },
        resolvedOutbound: { lookupColumn: 'Phantom', lookupValue: 'x' },
      })),
    ).toThrow(/'Phantom' not found/);
  });

  it('skips snapshot column existence check when columns empty (test stubs)', () => {
    const stubSnap = { ...SNAPSHOT_CUSTOMERS, columns: [] };
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        serviceSchemaSnapshot: stubSnap,
        profile:  PROFILE_LOOKUP,
        identity: { kind: 'externalId', value: 'x', serviceField: 'Email' },
        resolvedOutbound: { lookupColumn: 'Email', lookupValue: 'x' },
      })),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// outboundBindings type-safety pass
// ════════════════════════════════════════════════════════════════════

describe('outboundBindings validation', () => {
  it('unknown nativeType → UnknownNativeTypeError', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Email: 'a@b.com' },
        outboundBindings: [
          { serviceField: 'Email', serviceNativeType: 'excel:phantom', required: true },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('object value to text-class native → UnsafeSerializationError', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Email: { complex: true } },
        outboundBindings: [
          { serviceField: 'Email', serviceNativeType: 'excel:string', required: true },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('null/undefined value bypasses validation', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { Email: null, FirstName: undefined },
        outboundBindings: [
          { serviceField: 'Email',     serviceNativeType: 'excel:string', required: false },
          { serviceField: 'FirstName', serviceNativeType: 'excel:string', required: false },
        ],
      })),
    ).not.toThrow();
  });

  it('systemField nativeTypes skip object-shape check', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: { workbookId: 'wb-1' },
        outboundBindings: [
          { serviceField: 'workbookId', serviceNativeType: 'excel:workbookId', required: false },
        ],
      })),
    ).not.toThrow();
  });

  it('boolean/number/date data types accept primitives', () => {
    expect(() =>
      excelHandshakeAdapter.assembleRequest(baseInput({
        resolvedOutbound: {
          AnnualValue: 1000,
          CreatedAt:   '2026-04-15',
          IsActive:    true,
        },
        outboundBindings: [
          { serviceField: 'AnnualValue', serviceNativeType: 'excel:currency', required: false },
          { serviceField: 'CreatedAt',   serviceNativeType: 'excel:date',     required: false },
          { serviceField: 'IsActive',    serviceNativeType: 'excel:boolean',  required: false },
        ],
      })),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — addRow
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — addRow', () => {
  it('preserves index + values for audit (no identity capture)', () => {
    const out = excelHandshakeAdapter.parseResponse(
      { success: true, data: { values: [['a@b.com', 'Alice', 5000, '2026-04-15']], index: 12 } },
      PROFILE_ADDROW,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.identity).toBeNull();
    expect(out[0]!.fields.index).toBe(12);
    expect(out[0]!.fields.values).toEqual([['a@b.com', 'Alice', 5000, '2026-04-15']]);
  });

  it('handles unwrapped response (no envelope)', () => {
    const out = excelHandshakeAdapter.parseResponse(
      { values: [['x']], index: 0 },
      PROFILE_ADDROW,
    );
    expect(out[0]!.fields.index).toBe(0);
  });

  it('null response → empty array', () => {
    expect(excelHandshakeAdapter.parseResponse(null, PROFILE_ADDROW)).toEqual([]);
    expect(excelHandshakeAdapter.parseResponse(undefined, PROFILE_ADDROW)).toEqual([]);
  });

  it('non-object data → empty fields', () => {
    const out = excelHandshakeAdapter.parseResponse(
      { success: true, data: 'string-not-object' },
      PROFILE_ADDROW,
    );
    expect(out[0]!.fields).toEqual({});
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — getRows (batch with snapshot.columns mapping)
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — getRows', () => {
  it('parses each row using snapshot.columns mapping (via meta)', () => {
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          value: [
            { values: [['a@b.com', 'Alice',   5000, '2026-04-15']], index: 0 },
            { values: [['c@d.com', 'Bob',     3000, '2026-04-16']], index: 1 },
            { values: [['e@f.com', 'Charlie', 7000, '2026-04-17']], index: 2 },
          ],
        },
        meta: { columns: SNAPSHOT_CUSTOMERS.columns },
      },
      PROFILE_GETROWS,
    );

    expect(out).toHaveLength(3);
    expect(out[0]!.fields).toMatchObject({
      Email:       'a@b.com',
      FirstName:   'Alice',
      AnnualValue: 5000,
      CreatedAt:   '2026-04-15',
      rowIndex:    0,
    });
    expect(out[1]!.fields.FirstName).toBe('Bob');
    expect(out[2]!.fields.AnnualValue).toBe(7000);
  });

  it('falls back to numeric col_N keys when columns meta absent', () => {
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          value: [
            { values: [['x', 'y', 'z']], index: 0 },
          ],
        },
      },
      PROFILE_GETROWS,
    );
    expect(out[0]!.fields).toMatchObject({
      col_0:    'x',
      col_1:    'y',
      col_2:    'z',
      rowIndex: 0,
    });
  });

  it('handles plain array (legacy executor format)', () => {
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: [
          { values: [['a', 'b']], index: 0 },
          { values: [['c', 'd']], index: 1 },
        ],
        meta: { columns: SNAPSHOT_CUSTOMERS.columns },
      },
      PROFILE_GETROWS,
    );
    expect(out).toHaveLength(2);
  });

  it('empty value array → empty result', () => {
    const out = excelHandshakeAdapter.parseResponse(
      { success: true, data: { value: [] } },
      PROFILE_GETROWS,
    );
    expect(out).toEqual([]);
  });

  it('flattens [[row]] inner array correctly (Excel single-row matrix shape)', () => {
    // Excel returns row.values as `[[col1, col2]]` (single inner row in 2D)
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: { value: [{ values: [['v1', 'v2']], index: 5 }] },
        meta: { columns: SNAPSHOT_CUSTOMERS.columns.slice(0, 2) },
      },
      PROFILE_GETROWS,
    );
    expect(out[0]!.fields.Email).toBe('v1');
    expect(out[0]!.fields.FirstName).toBe('v2');
  });

  it('all-row-identity null (insertOnly batch — no identity capture)', () => {
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: { value: [{ values: [['a@b.com', 'Alice']], index: 0 }] },
        meta: { columns: SNAPSHOT_CUSTOMERS.columns },
      },
      PROFILE_GETROWS,
    );
    expect(out[0]!.identity).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — lookup (single row + identity capture)
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — lookup', () => {
  it('parses single row + captures identity from rowIndex', () => {
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: { values: [['a@b.com', 'Alice', 5000, '2026-04-15']], index: 7 },
        meta: { columns: SNAPSHOT_CUSTOMERS.columns },
      },
      PROFILE_LOOKUP,
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.fields.Email).toBe('a@b.com');
    expect(out[0]!.fields.FirstName).toBe('Alice');
    expect(out[0]!.fields.rowIndex).toBe(7);
    expect(out[0]!.identity).toEqual({ externalId: '7' });
  });

  it('identity null when rowIndex missing', () => {
    const out = excelHandshakeAdapter.parseResponse(
      {
        success: true,
        data: { values: [['a@b.com']] },  // no index
        meta: { columns: [SNAPSHOT_CUSTOMERS.columns[0]] },
      },
      PROFILE_LOOKUP,
    );
    expect(out[0]!.identity).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('extracts @odata.nextLink when present', () => {
    const token = excelHandshakeAdapter.extractContinuationToken!(
      {
        success: true,
        data: {
          value: [{ values: [['a']], index: 0 }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/.../rows?$skip=100',
        },
      },
      PROFILE_GETROWS,
    );
    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.v).toBe('graph');
    expect(decoded?.n).toBe('https://graph.microsoft.com/v1.0/.../rows?$skip=100');
  });

  it('returns null when no nextLink', () => {
    const token = excelHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { value: [] } },
      PROFILE_GETROWS,
    );
    expect(token).toBeNull();
  });

  it('returns null for non-batch profiles', () => {
    const token = excelHandshakeAdapter.extractContinuationToken!(
      { success: true, data: { values: [['x']], index: 0 } },
      PROFILE_ADDROW,
    );
    expect(token).toBeNull();
  });

  it('returns null on null/non-object response', () => {
    expect(excelHandshakeAdapter.extractContinuationToken!(null, PROFILE_GETROWS)).toBeNull();
    expect(excelHandshakeAdapter.extractContinuationToken!('str', PROFILE_GETROWS)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Cursor encoding
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trip with nextLink', () => {
    const c = { n: 'https://graph.microsoft.com/v1.0/.../rows?$skip=100' };
    const encoded = encodeCursor(c);
    const decoded = decodeCursor(encoded);
    expect(decoded?.v).toBe('graph');
    expect(decoded?.n).toBe(c.n);
  });

  it('decodeCursor returns null on invalid JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });

  it('decodeCursor rejects unknown version', () => {
    expect(decodeCursor(JSON.stringify({ v: 'soql' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'odata' }))).toBeNull();
  });

  it('decodeCursor preserves only string n', () => {
    const decoded = decodeCursor(JSON.stringify({ v: 'graph', n: 42, s: 'excel' }));
    expect(decoded?.n).toBeUndefined();
  });

  // Fase 25 — cross-service cursor reuse defense
  it('roundtrip includes service tag s: "excel"', () => {
    const decoded = decodeCursor(encodeCursor({ n: 'https://x' }));
    expect(decoded?.s).toBe('excel');
  });

  it('decodeCursor: REJECTS cursor without service tag (legacy/cross-service)', () => {
    expect(decodeCursor(JSON.stringify({ v: 'graph', n: 'x' }))).toBeNull();
  });

  it('decodeCursor: REJECTS cursor with foreign service tag', () => {
    expect(decodeCursor(JSON.stringify({ v: 'graph', n: 'x', s: 'sharepoint' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'graph', n: 'x', s: 'hubspot' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'graph', n: 'x', s: 'salesforce' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ v: 'graph', n: 'x', s: 'dynamics' }))).toBeNull();
  });
});
