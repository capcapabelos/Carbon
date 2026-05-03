// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/googleSheets.test.ts — Fase 10.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/googleSheets/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/googleSheets/schema')
  >('@/lib/services/googleSheets/schema');
  return {
    ...actual,
    getSheetSchema: vi.fn(),
  };
});

import {
  googleSheetsHandshakeAdapter,
  googleSheetsIdentityKindFor,
} from './googleSheets';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getSheetSchema,
  type GoogleSheetsSheetSchema,
} from '@/lib/services/googleSheets/schema';

const mockGetSheetSchema = getSheetSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = { accessToken: 'ya29.fake' };

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeRawSchema(): GoogleSheetsSheetSchema {
  return {
    spreadsheet: { id: 'sp-a', name: 'CRM Tracker' },
    sheet:       { id: 0, title: 'Customers', rowCount: 100, columnCount: 4 },
    headerRow:   1,
    fields: [
      { name: 'name',       position: 0, nativeType: 'googlesheets:string',  observedCount: 5 },
      { name: 'age',        position: 1, nativeType: 'googlesheets:number',  observedCount: 5 },
      { name: 'active',     position: 2, nativeType: 'googlesheets:boolean', observedCount: 5 },
      { name: 'created_at', position: 3, nativeType: 'googlesheets:date',    observedCount: 5 },
    ],
  };
}

const SNAPSHOT_DATA = {
  spreadsheet: { id: 'sp-a', name: 'CRM Tracker' },
  sheet:       { id: 0, title: 'Customers', rowCount: 100, columnCount: 4 },
  headerRow:   1,
  fields: [
    { name: 'name',       position: 0, nativeType: 'googlesheets:string',  observedCount: 5 },
    { name: 'age',        position: 1, nativeType: 'googlesheets:number',  observedCount: 5 },
    { name: 'active',     position: 2, nativeType: 'googlesheets:boolean', observedCount: 5 },
    { name: 'created_at', position: 3, nativeType: 'googlesheets:date',    observedCount: 5 },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('googleSheetsHandshakeAdapter.actionProfile', () => {
  it('sheet:read: inbound + insertOnly + outbound + inbound + batch', () => {
    const p = googleSheetsHandshakeAdapter.actionProfile('sheet', 'read');
    expect(p).toMatchObject({
      service: 'googlesheets', resource: 'sheet', operation: 'read',
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    });
  });

  it('sheet:append: outbound + none, no inbound, no batch', () => {
    const p = googleSheetsHandshakeAdapter.actionProfile('sheet', 'append');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    });
  });

  it('sheet:appendOrUpdate: reciprocal + fieldMatch + outbound + inbound', () => {
    const p = googleSheetsHandshakeAdapter.actionProfile('sheet', 'appendOrUpdate');
    expect(p).toMatchObject({
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
  });

  it('sheet:update: outbound + externalId, no inbound', () => {
    const p = googleSheetsHandshakeAdapter.actionProfile('sheet', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    });
  });

  it('throws UnsupportedOperationError for governed ops', () => {
    expect(() => googleSheetsHandshakeAdapter.actionProfile('sheet', 'clear'))
      .toThrow(UnsupportedOperationError);
    expect(() => googleSheetsHandshakeAdapter.actionProfile('sheet', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => googleSheetsHandshakeAdapter.actionProfile('document', 'create'))
      .toThrow(UnsupportedOperationError);
  });

  it('googleSheetsIdentityKindFor returns the right kind per op', () => {
    expect(googleSheetsIdentityKindFor('read')).toBe('insertOnly');
    expect(googleSheetsIdentityKindFor('append')).toBe('none');
    expect(googleSheetsIdentityKindFor('appendOrUpdate')).toBe('fieldMatch');
    expect(googleSheetsIdentityKindFor('update')).toBe('externalId');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type translation
// ════════════════════════════════════════════════════════════════════

describe('googleSheetsHandshakeAdapter — type translation', () => {
  it('nativeTypeToCanonical: data-cell types', () => {
    const a = googleSheetsHandshakeAdapter;
    expect(a.nativeTypeToCanonical('googlesheets:string')).toBe('String');
    expect(a.nativeTypeToCanonical('googlesheets:number')).toBe('Double');
    expect(a.nativeTypeToCanonical('googlesheets:boolean')).toBe('Boolean');
    expect(a.nativeTypeToCanonical('googlesheets:date')).toBe('Date');
    expect(a.nativeTypeToCanonical('googlesheets:formula')).toBe('String');
    expect(a.nativeTypeToCanonical('googlesheets:error')).toBe('String');
  });

  it('nativeTypeToCanonical: system fields', () => {
    const a = googleSheetsHandshakeAdapter;
    expect(a.nativeTypeToCanonical('googlesheets:spreadsheetId')).toBe('String');
    expect(a.nativeTypeToCanonical('googlesheets:sheetName')).toBe('String');
    expect(a.nativeTypeToCanonical('googlesheets:range')).toBe('String');
    expect(a.nativeTypeToCanonical('googlesheets:headerRow')).toBe('Integer');
    expect(a.nativeTypeToCanonical('googlesheets:matchColumn')).toBe('String');
  });

  it('nativeTypeToCanonical: unknown returns null', () => {
    expect(googleSheetsHandshakeAdapter.nativeTypeToCanonical('googlesheets:bogus')).toBeNull();
    expect(googleSheetsHandshakeAdapter.nativeTypeToCanonical('foreign:thing')).toBeNull();
  });

  it('canonicalToNativeType: defaults', () => {
    const a = googleSheetsHandshakeAdapter;
    expect(a.canonicalToNativeType('String')).toBe('googlesheets:string');
    expect(a.canonicalToNativeType('Boolean')).toBe('googlesheets:boolean');
    expect(a.canonicalToNativeType('Integer')).toBe('googlesheets:number');
    expect(a.canonicalToNativeType('Double')).toBe('googlesheets:number');
    expect(a.canonicalToNativeType('Decimal')).toBe('googlesheets:number');
    expect(a.canonicalToNativeType('Date')).toBe('googlesheets:date');
    expect(a.canonicalToNativeType('Timestamp')).toBe('googlesheets:date');
    expect(a.canonicalToNativeType('Time')).toBe('googlesheets:string');
    expect(a.canonicalToNativeType('Object')).toBe('googlesheets:string');
    expect(a.canonicalToNativeType('Array')).toBe('googlesheets:string');
    expect(a.canonicalToNativeType('Email')).toBe('googlesheets:string');
  });

  it('canonicalToNativeType: unsupported returns null', () => {
    const a = googleSheetsHandshakeAdapter;
    expect(a.canonicalToNativeType('Vector')).toBeNull();
    expect(a.canonicalToNativeType('GeoPoint')).toBeNull();
    expect(a.canonicalToNativeType('Geometry')).toBeNull();
    expect(a.canonicalToNativeType('Binary')).toBeNull();
    expect(a.canonicalToNativeType('Attachment')).toBeNull();
    expect(a.canonicalToNativeType('Media')).toBeNull();
    expect(a.canonicalToNativeType('TimeSeries')).toBeNull();
  });

  it('isWritable: data-cell types', () => {
    const a = googleSheetsHandshakeAdapter;
    expect(a.isWritable('googlesheets:string')).toBe(true);
    expect(a.isWritable('googlesheets:number')).toBe(true);
    expect(a.isWritable('googlesheets:boolean')).toBe(true);
    expect(a.isWritable('googlesheets:date')).toBe(true);
    // Read-only nativeTypes
    expect(a.isWritable('googlesheets:formula')).toBe(false);
    expect(a.isWritable('googlesheets:error')).toBe(false);
    // Unknown
    expect(a.isWritable('googlesheets:bogus')).toBe(false);
  });

  it('nativeTypes: defensive copy', () => {
    const a = googleSheetsHandshakeAdapter.nativeTypes();
    const b = googleSheetsHandshakeAdapter.nativeTypes();
    expect(a).toEqual(b);
    a[0].canonical = 'Vector';
    expect(googleSheetsHandshakeAdapter.nativeTypes()[0].canonical).not.toBe('Vector');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('googleSheetsHandshakeAdapter.discoverSchema', () => {
  it('happy path: snapshot includes spreadsheet/sheet/headerRow/fields', async () => {
    mockGetSheetSchema.mockResolvedValueOnce(makeRawSchema());

    const snap = await googleSheetsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      spreadsheetId: 'sp-a', sheetTitle: 'Customers',
      spreadsheetName: 'CRM Tracker',
    });

    expect(snap.service).toBe('googlesheets');
    expect(snap.version).toBe('v4');
    expect(typeof snap.discoveredAt).toBe('string');
    expect(snap.serviceData.spreadsheet).toEqual({ id: 'sp-a', name: 'CRM Tracker' });
    expect(snap.serviceData.sheet).toEqual({
      id: 0, title: 'Customers', rowCount: 100, columnCount: 4,
    });
    expect(snap.serviceData.headerRow).toBe(1);
    expect(snap.serviceData.fields).toHaveLength(4);
    expect(snap.serviceData.fields[0]).toMatchObject({
      name: 'name', position: 0, nativeType: 'googlesheets:string',
    });
  });

  it('forwards opts (headerRow, sampleRows) to schema service', async () => {
    mockGetSheetSchema.mockResolvedValueOnce(makeRawSchema());

    await googleSheetsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      spreadsheetId: 'sp-a', sheetTitle: 'Customers',
      headerRow: 3, sampleRows: 50,
    });

    expect(mockGetSheetSchema).toHaveBeenCalledWith(
      FAKE_CREDS, 'sp-a', 'Customers',
      expect.objectContaining({ headerRow: 3, sampleRows: 50 }),
    );
  });

  it('throws SchemaDiscoveryError for missing required params', async () => {
    await expect(
      googleSheetsHandshakeAdapter.discoverSchema(FAKE_CREDS, {}),
    ).rejects.toThrow(SchemaDiscoveryError);
    await expect(
      googleSheetsHandshakeAdapter.discoverSchema(FAKE_CREDS, { spreadsheetId: 'sp' }),
    ).rejects.toThrow(/missing sheetTitle/);
  });

  it('wraps upstream errors as SchemaDiscoveryError', async () => {
    mockGetSheetSchema.mockRejectedValueOnce(new Error('Permission denied'));
    await expect(
      googleSheetsHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        spreadsheetId: 'sp', sheetTitle: 'X',
      }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — read
// ════════════════════════════════════════════════════════════════════

const PROFILE_READ            = googleSheetsHandshakeAdapter.actionProfile('sheet', 'read');
const PROFILE_APPEND          = googleSheetsHandshakeAdapter.actionProfile('sheet', 'append');
const PROFILE_APPEND_OR_UPDATE = googleSheetsHandshakeAdapter.actionProfile('sheet', 'appendOrUpdate');
const PROFILE_UPDATE          = googleSheetsHandshakeAdapter.actionProfile('sheet', 'update');

describe('assembleRequest — read', () => {
  it('builds documentId/sheetName + singlePage + dataLocationOnSheet from snapshot', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile: PROFILE_READ,
    });
    expect(out).toEqual({
      documentId: 'sp-a',
      sheetName:  'Customers',
      singlePage: true,
      options: {
        valueRenderMode: 'UNFORMATTED_VALUE',
        dataLocationOnSheet: { values: { headerRow: 1, firstDataRow: 2 } },
      },
    });
  });

  it('respects headerRow / firstDataRow overrides from outbound', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { headerRow: 3, firstDataRow: 5 },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_READ,
    });
    expect((out.options as any).dataLocationOnSheet.values).toEqual({
      headerRow: 3, firstDataRow: 5,
    });
  });

  it('respects valueRenderOption override', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { valueRenderOption: 'FORMATTED_VALUE' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_READ,
    });
    expect((out.options as any).valueRenderMode).toBe('FORMATTED_VALUE');
  });

  it('range outbound binding applies to options.range', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { range: 'A1:D100' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_READ,
    });
    expect((out.options as any).range).toBe('A1:D100');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — append
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — append', () => {
  it('builds values[] in canonical column position order', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: {
        // Mixed insertion order — adapter must sort by snapshot.position
        active:     true,
        name:       'alice',
        age:        30,
        created_at: '2026-04-27',
      },
      identity: { kind: 'none' },
      profile: PROFILE_APPEND,
    });
    expect(out).toEqual({
      documentId:        'sp-a',
      sheetName:         'Customers',
      mappingColumnMode: 'raw',
      values:            [['alice', 30, true, '2026-04-27']],
      options:           { cellFormat: 'USER_ENTERED' },
    });
  });

  it('unbound columns get empty string ("") in values[]', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'bob', active: false },
      identity: { kind: 'none' },
      profile: PROFILE_APPEND,
    });
    expect(out.values).toEqual([['bob', '', false, '']]);
  });

  it('valueInputOption override applies to options.cellFormat', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'x', valueInputOption: 'RAW' },
      identity: { kind: 'none' },
      profile: PROFILE_APPEND,
    });
    expect((out.options as any).cellFormat).toBe('RAW');
  });

  it('rejects fieldMatch / externalId identities (defensive)', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: {},
        identity: { kind: 'externalId', value: 'A2', serviceField: 'rowId' },
        profile: PROFILE_APPEND,
      }),
    ).toThrow(/identity.kind=none/);
  });

  it('accepts identity.kind=insertOnly (legacy callers)', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        identity: { kind: 'insertOnly' },
        profile: PROFILE_APPEND,
      }),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — appendOrUpdate
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — appendOrUpdate', () => {
  it('extracts matchColumn + matchValue from identity.mergeFields', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'alice', age: 30 },
      identity: { kind: 'fieldMatch', mergeFields: { name: 'alice' } },
      profile: PROFILE_APPEND_OR_UPDATE,
    });
    expect(out).toMatchObject({
      documentId:        'sp-a',
      sheetName:         'Customers',
      mappingColumnMode: 'raw',
      matchColumn:       'name',
      matchValue:        'alice',
      values:            [['alice', 30, '', '']],
    });
  });

  it('matchColumn outbound binding overrides default (merge key name)', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: {
        name: 'alice',
        matchColumn: 'name', // explicit override (same as default here)
      },
      identity: { kind: 'fieldMatch', mergeFields: { name: 'alice' } },
      profile: PROFILE_APPEND_OR_UPDATE,
    });
    expect(out.matchColumn).toBe('name');
  });

  it('coerces non-string match values to string', () => {
    const out1 = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'x' },
      identity: { kind: 'fieldMatch', mergeFields: { age: 42 } },
      profile: PROFILE_APPEND_OR_UPDATE,
    });
    expect(out1.matchValue).toBe('42');

    const out2 = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'x' },
      identity: { kind: 'fieldMatch', mergeFields: { active: true } },
      profile: PROFILE_APPEND_OR_UPDATE,
    });
    expect(out2.matchValue).toBe('true');
  });

  it('throws when mergeFields has !== 1 key', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        identity: { kind: 'fieldMatch', mergeFields: {} },
        profile: PROFILE_APPEND_OR_UPDATE,
      }),
    ).toThrow(/exactly 1 merge key/);

    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        identity: { kind: 'fieldMatch', mergeFields: { name: 'a', age: 1 } },
        profile: PROFILE_APPEND_OR_UPDATE,
      }),
    ).toThrow(/exactly 1 merge key/);
  });

  it('throws on non-fieldMatch identity', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        identity: { kind: 'none' },
        profile: PROFILE_APPEND_OR_UPDATE,
      }),
    ).toThrow(/identity.kind=fieldMatch/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — update', () => {
  it('uses identity.value (A1 cell notation) as options.range', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'updated', age: 99 },
      identity: { kind: 'externalId', value: 'A2', serviceField: 'rowId' },
      profile: PROFILE_UPDATE,
    });
    expect(out).toMatchObject({
      documentId:        'sp-a',
      sheetName:         'Customers',
      mappingColumnMode: 'raw',
      values:            [['updated', 99, '', '']],
      options:           { cellFormat: 'USER_ENTERED', range: 'A2' },
    });
  });

  it('range from outbound is IGNORED for update (identity wins)', () => {
    const out = googleSheetsHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { name: 'x', range: 'B5:D5' /* should be ignored */ },
      identity: { kind: 'externalId', value: 'A2', serviceField: 'rowId' },
      profile: PROFILE_UPDATE,
    });
    expect((out.options as any).range).toBe('A2');
  });

  it('throws on non-externalId identity', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        identity: { kind: 'fieldMatch', mergeFields: { name: 'x' } },
        profile: PROFILE_UPDATE,
      }),
    ).toThrow(/identity.kind=externalId/);
  });

  // ── A1 cell notation regex check (runtime — Fase 10.5 movido aquí) ──

  it.each(['A2', 'a2', 'B47', 'AA100', 'ZZZ9999'])(
    'accepts valid A1 cell notation: %s',
    (cellRef) => {
      expect(() =>
        googleSheetsHandshakeAdapter.assembleRequest({
          serviceSchemaSnapshot: SNAPSHOT_DATA,
          resolvedOutbound: { name: 'x' },
          identity: { kind: 'externalId', value: cellRef, serviceField: 'A1ref' },
          profile: PROFILE_UPDATE,
        }),
      ).not.toThrow();
    },
  );

  it.each(['2', 'A', 'A2:B3', '!A2', '$A$2', 'A 2', 'foo bar'])(
    'rejects malformed A1 with clear error: %s',
    (bad) => {
      expect(() =>
        googleSheetsHandshakeAdapter.assembleRequest({
          serviceSchemaSnapshot: SNAPSHOT_DATA,
          resolvedOutbound: { name: 'x' },
          identity: { kind: 'externalId', value: bad, serviceField: 'A1ref' },
          profile: PROFILE_UPDATE,
        }),
      ).toThrow(/not A1 cell notation/);
    },
  );

  it('empty identity.value (resolved to empty) does NOT trigger A1 check', () => {
    // Si el OT property resuelve a "", el cellRef es "" — caemos en el
    // caso "no hay row a actualizar" pero el A1 check skipea (regex
    // solo se aplica si cellRef es non-empty). Sheets API will fail with
    // a clearer error than malformed range.
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        identity: { kind: 'externalId', value: '', serviceField: 'A1ref' },
        profile: PROFILE_UPDATE,
      }),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — common edge cases
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — common', () => {
  it('throws when snapshot missing spreadsheet.id', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: { sheet: { id: 0, title: 'X' }, headerRow: 1, fields: [] },
        resolvedOutbound: {},
        identity: { kind: 'insertOnly' },
        profile: PROFILE_READ,
      }),
    ).toThrow(/missing spreadsheet.id/);
  });

  it('throws when snapshot missing sheet.title', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: { spreadsheet: { id: 'sp' }, headerRow: 1, fields: [] },
        resolvedOutbound: {},
        identity: { kind: 'insertOnly' },
        profile: PROFILE_READ,
      }),
    ).toThrow(/missing sheet.title/);
  });

  it('throws UnsupportedOperationError for unknown operation', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: {},
        identity: { kind: 'none' },
        profile: { ...PROFILE_READ, operation: 'clear' },
      }),
    ).toThrow(UnsupportedOperationError);
  });

  // ── Type-safety pass via outboundBindings ────────────────────────

  it('valid bindings pass without throw', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'alice' },
        outboundBindings: [
          { serviceField: 'name', serviceNativeType: 'googlesheets:string', required: true },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_APPEND,
      }),
    ).not.toThrow();
  });

  it('throws UnknownNativeTypeError for unknown nativeType', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x' },
        outboundBindings: [
          { serviceField: 'name', serviceNativeType: 'googlesheets:bogus', required: true },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_APPEND,
      }),
    ).toThrow(UnknownNativeTypeError);
  });

  it('rejects read-only nativeType in outbound (formula/error)', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { computed: '=SUM(A1:A10)' },
        outboundBindings: [
          { serviceField: 'computed', serviceNativeType: 'googlesheets:formula', required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_APPEND,
      }),
    ).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError for object → :string', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: { nested: 'data' } },
        outboundBindings: [
          { serviceField: 'name', serviceNativeType: 'googlesheets:string', required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_APPEND,
      }),
    ).toThrow(UnsafeSerializationError);
  });

  it('skips type-check for system fields', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: 'x', range: 'A1:Z' },
        outboundBindings: [
          { serviceField: 'name',  serviceNativeType: 'googlesheets:string', required: false },
          { serviceField: 'range', serviceNativeType: 'googlesheets:range',  required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_APPEND,
      }),
    ).not.toThrow();
  });

  it('skips type-check when value is null/undefined', () => {
    expect(() =>
      googleSheetsHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { name: null },
        outboundBindings: [
          { serviceField: 'name', serviceNativeType: 'googlesheets:string', required: false },
        ],
        identity: { kind: 'none' },
        profile: PROFILE_APPEND,
      }),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse', () => {
  it('read: strip envelope, map array of header-keyed rows', () => {
    const items = googleSheetsHandshakeAdapter.parseResponse(
      {
        success: true,
        data: [
          { name: 'alice', age: 30 },
          { name: 'bob',   age: 25 },
        ],
      },
      PROFILE_READ,
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      fields:   { name: 'alice', age: 30 },
      identity: null,
      raw:      { name: 'alice', age: 30 },
    });
  });

  it('read: accepts raw array (no envelope)', () => {
    const items = googleSheetsHandshakeAdapter.parseResponse(
      [{ name: 'a' }, { name: 'b' }],
      PROFILE_READ,
    );
    expect(items).toHaveLength(2);
    expect(items[1].fields).toEqual({ name: 'b' });
  });

  it('read: identity is always null per row (Sheets no asigna IDs)', () => {
    const items = googleSheetsHandshakeAdapter.parseResponse(
      { success: true, data: [{ a: 1 }, { a: 2 }] },
      PROFILE_READ,
    );
    expect(items.every((r) => r.identity === null)).toBe(true);
  });

  it('read: returns [] when data missing/null/non-array', () => {
    expect(googleSheetsHandshakeAdapter.parseResponse(null, PROFILE_READ)).toEqual([]);
    expect(googleSheetsHandshakeAdapter.parseResponse(undefined, PROFILE_READ)).toEqual([]);
    expect(googleSheetsHandshakeAdapter.parseResponse({ success: true }, PROFILE_READ)).toEqual([]);
    expect(googleSheetsHandshakeAdapter.parseResponse({ success: true, data: null }, PROFILE_READ)).toEqual([]);
    expect(googleSheetsHandshakeAdapter.parseResponse({ success: true, data: 'not array' }, PROFILE_READ)).toEqual([]);
  });

  it('append: returns [] (hasInbound=false)', () => {
    const items = googleSheetsHandshakeAdapter.parseResponse(
      { success: true, data: { updates: { updatedRange: 'Sheet1!A2' } } },
      PROFILE_APPEND,
    );
    expect(items).toEqual([]);
  });

  it('update: returns [] (hasInbound=false)', () => {
    const items = googleSheetsHandshakeAdapter.parseResponse(
      { success: true, data: { updatedRange: 'Sheet1!A2:D2' } },
      PROFILE_UPDATE,
    );
    expect(items).toEqual([]);
  });

  it('appendOrUpdate: single ParsedResponseItem with identity=null (reciprocal)', () => {
    const items = googleSheetsHandshakeAdapter.parseResponse(
      { success: true, data: { updatedRange: 'Sheet1!A2:D2' } },
      PROFILE_APPEND_OR_UPDATE,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      fields:   {},
      identity: null,
      raw:      { updatedRange: 'Sheet1!A2:D2' },
    });
  });

  it('returns [] for null/undefined response', () => {
    expect(googleSheetsHandshakeAdapter.parseResponse(null, PROFILE_APPEND_OR_UPDATE)).toEqual([]);
    expect(googleSheetsHandshakeAdapter.parseResponse(undefined, PROFILE_READ)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('always returns null (Sheets is one-shot per range)', () => {
    expect(googleSheetsHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { pageToken: 'tok-xyz' } },
      PROFILE_READ,
    )).toBeNull();
    expect(googleSheetsHandshakeAdapter.extractContinuationToken!(null, PROFILE_READ)).toBeNull();
    expect(googleSheetsHandshakeAdapter.extractContinuationToken!(
      { meta: { somethingElse: 'foo' } }, PROFILE_READ,
    )).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// auto-registration
// ════════════════════════════════════════════════════════════════════

describe('auto-registration', () => {
  it('adapter is registered under "googlesheets" key', async () => {
    const { tryGetAdapter } = await import('./registry');
    expect(tryGetAdapter('googlesheets')).toBe(googleSheetsHandshakeAdapter);
  });
});
