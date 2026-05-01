// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/googleBigQuery.test.ts — Fase 9.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/googleBigQuery/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/googleBigQuery/schema')
  >('@/lib/services/googleBigQuery/schema');
  return {
    ...actual,
    getTableSchema: vi.fn(),
  };
});

import {
  bigQueryTypeToNativeKey,
  googleBigQueryHandshakeAdapter,
  googleBigQueryIdentityKindFor,
} from './googleBigQuery';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  type BigQueryTableSchema,
} from '@/lib/services/googleBigQuery/schema';

const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = { accessToken: 'ya29.fake' };

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeRawSchema(): BigQueryTableSchema {
  return {
    projectId: 'proj-a',
    datasetId: 'analytics',
    tableId:   'events',
    type:      'TABLE',
    location:  'US',
    description: 'Event log',
    numRows:   '1234567',
    fields: [
      { name: 'id',         type: 'STRING',    mode: 'REQUIRED', nativeType: 'googlebigquery:string' },
      { name: 'amount',     type: 'NUMERIC',   mode: 'NULLABLE', nativeType: 'googlebigquery:numeric',
        description: 'Order total' },
      { name: 'created_at', type: 'TIMESTAMP', mode: 'REQUIRED', nativeType: 'googlebigquery:timestamp' },
      { name: 'tags',       type: 'STRING',    mode: 'REPEATED', nativeType: 'googlebigquery:array' },
      {
        name: 'address', type: 'RECORD', mode: 'NULLABLE', nativeType: 'googlebigquery:struct',
        fields: [
          { name: 'street', type: 'STRING', mode: 'REQUIRED', nativeType: 'googlebigquery:string' },
          { name: 'zip',    type: 'STRING', mode: 'NULLABLE', nativeType: 'googlebigquery:string' },
        ],
      },
    ],
  };
}

const SNAPSHOT_DATA = {
  project: { id: 'proj-a' },
  dataset: { id: 'analytics' },
  table:   { id: 'events', type: 'TABLE', description: 'Event log', numRows: '1234567' },
  location: 'US',
  fields: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('googleBigQueryHandshakeAdapter.actionProfile', () => {
  it('record:getAll: inbound + insertOnly + outbound + inbound + batch', () => {
    const p = googleBigQueryHandshakeAdapter.actionProfile('record', 'getAll');
    expect(p).toMatchObject({
      service:       'googlebigquery',
      resource:      'record',
      operation:     'getAll',
      contract:      'inbound',
      needsIdentity: false,
      identityKind:  'insertOnly',
      hasOutbound:   true,
      hasInbound:    true,
      batchInbound:  true,
    });
  });

  it('throws UnsupportedOperationError for unknown op', () => {
    expect(() => googleBigQueryHandshakeAdapter.actionProfile('record', 'create'))
      .toThrow(UnsupportedOperationError);
    expect(() => googleBigQueryHandshakeAdapter.actionProfile('record', 'upsert'))
      .toThrow(UnsupportedOperationError);
    expect(() => googleBigQueryHandshakeAdapter.actionProfile('record', 'get'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws for unknown resource', () => {
    expect(() => googleBigQueryHandshakeAdapter.actionProfile('item', 'getAll'))
      .toThrow(UnsupportedOperationError);
  });

  it('googleBigQueryIdentityKindFor returns insertOnly for getAll', () => {
    expect(googleBigQueryIdentityKindFor('getAll')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypeToCanonical / canonicalToNativeType / isWritable
// ════════════════════════════════════════════════════════════════════

describe('googleBigQueryHandshakeAdapter — type translation', () => {
  it('nativeTypeToCanonical: data-cell types', () => {
    const adapter = googleBigQueryHandshakeAdapter;
    expect(adapter.nativeTypeToCanonical('googlebigquery:string')).toBe('String');
    expect(adapter.nativeTypeToCanonical('googlebigquery:bytes')).toBe('Binary');
    expect(adapter.nativeTypeToCanonical('googlebigquery:int64')).toBe('Long');
    expect(adapter.nativeTypeToCanonical('googlebigquery:float64')).toBe('Double');
    expect(adapter.nativeTypeToCanonical('googlebigquery:numeric')).toBe('Decimal');
    expect(adapter.nativeTypeToCanonical('googlebigquery:bignumeric')).toBe('Decimal');
    expect(adapter.nativeTypeToCanonical('googlebigquery:bool')).toBe('Boolean');
    expect(adapter.nativeTypeToCanonical('googlebigquery:date')).toBe('Date');
    expect(adapter.nativeTypeToCanonical('googlebigquery:datetime')).toBe('Timestamp');
    expect(adapter.nativeTypeToCanonical('googlebigquery:time')).toBe('Time');
    expect(adapter.nativeTypeToCanonical('googlebigquery:timestamp')).toBe('Timestamp');
    expect(adapter.nativeTypeToCanonical('googlebigquery:geography')).toBe('String');
    expect(adapter.nativeTypeToCanonical('googlebigquery:json')).toBe('Object');
    expect(adapter.nativeTypeToCanonical('googlebigquery:struct')).toBe('Object');
    expect(adapter.nativeTypeToCanonical('googlebigquery:array')).toBe('Array');
  });

  it('nativeTypeToCanonical: endpoint-level system fields', () => {
    const adapter = googleBigQueryHandshakeAdapter;
    expect(adapter.nativeTypeToCanonical('googlebigquery:sqlQuery')).toBe('String');
    expect(adapter.nativeTypeToCanonical('googlebigquery:projectId')).toBe('String');
    expect(adapter.nativeTypeToCanonical('googlebigquery:location')).toBe('String');
    expect(adapter.nativeTypeToCanonical('googlebigquery:useLegacySql')).toBe('Boolean');
    expect(adapter.nativeTypeToCanonical('googlebigquery:returnAll')).toBe('Boolean');
    expect(adapter.nativeTypeToCanonical('googlebigquery:limit')).toBe('Integer');
    expect(adapter.nativeTypeToCanonical('googlebigquery:dryRun')).toBe('Boolean');
    expect(adapter.nativeTypeToCanonical('googlebigquery:timeoutMs')).toBe('Integer');
    expect(adapter.nativeTypeToCanonical('googlebigquery:maximumBytesBilled')).toBe('String');
  });

  it('nativeTypeToCanonical: unknown returns null', () => {
    expect(googleBigQueryHandshakeAdapter.nativeTypeToCanonical('googlebigquery:bogus')).toBeNull();
    expect(googleBigQueryHandshakeAdapter.nativeTypeToCanonical('foreign:thing')).toBeNull();
  });

  it('canonicalToNativeType: defaults are conservative', () => {
    const adapter = googleBigQueryHandshakeAdapter;
    expect(adapter.canonicalToNativeType('String')).toBe('googlebigquery:string');
    expect(adapter.canonicalToNativeType('Boolean')).toBe('googlebigquery:bool');
    expect(adapter.canonicalToNativeType('Integer')).toBe('googlebigquery:int64');
    expect(adapter.canonicalToNativeType('Long')).toBe('googlebigquery:int64');
    expect(adapter.canonicalToNativeType('Float')).toBe('googlebigquery:float64');
    expect(adapter.canonicalToNativeType('Double')).toBe('googlebigquery:float64');
    expect(adapter.canonicalToNativeType('Decimal')).toBe('googlebigquery:numeric');
    expect(adapter.canonicalToNativeType('Date')).toBe('googlebigquery:date');
    expect(adapter.canonicalToNativeType('Timestamp')).toBe('googlebigquery:timestamp');
    expect(adapter.canonicalToNativeType('Time')).toBe('googlebigquery:time');
    expect(adapter.canonicalToNativeType('Object')).toBe('googlebigquery:json');
    expect(adapter.canonicalToNativeType('Array')).toBe('googlebigquery:array');
    expect(adapter.canonicalToNativeType('Binary')).toBe('googlebigquery:bytes');
    expect(adapter.canonicalToNativeType('Email')).toBe('googlebigquery:string');
    expect(adapter.canonicalToNativeType('UUID')).toBe('googlebigquery:string');
  });

  it('canonicalToNativeType: unsupported canonicals return null', () => {
    const adapter = googleBigQueryHandshakeAdapter;
    expect(adapter.canonicalToNativeType('Vector')).toBeNull();
    expect(adapter.canonicalToNativeType('GeoPoint')).toBeNull();
    expect(adapter.canonicalToNativeType('Geometry')).toBeNull();
    expect(adapter.canonicalToNativeType('TimeSeries')).toBeNull();
    expect(adapter.canonicalToNativeType('Attachment')).toBeNull();
    expect(adapter.canonicalToNativeType('Media')).toBeNull();
  });

  it('isWritable: all data-cell types are writable; unknown false', () => {
    const adapter = googleBigQueryHandshakeAdapter;
    expect(adapter.isWritable('googlebigquery:string')).toBe(true);
    expect(adapter.isWritable('googlebigquery:struct')).toBe(true);
    expect(adapter.isWritable('googlebigquery:array')).toBe(true);
    expect(adapter.isWritable('googlebigquery:bogus')).toBe(false);
  });

  it('nativeTypes: catalog is defensive copy', () => {
    const a = googleBigQueryHandshakeAdapter.nativeTypes();
    const b = googleBigQueryHandshakeAdapter.nativeTypes();
    expect(a).toEqual(b);
    a[0].canonical = 'Vector'; // mutate
    expect(googleBigQueryHandshakeAdapter.nativeTypes()[0].canonical).not.toBe('Vector');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('googleBigQueryHandshakeAdapter.discoverSchema', () => {
  it('happy path: returns snapshot with project/dataset/table/location/fields', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeRawSchema());

    const snap = await googleBigQueryHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      projectId: 'proj-a', datasetId: 'analytics', tableId: 'events',
    });

    expect(snap.service).toBe('googlebigquery');
    expect(snap.version).toBe('v2');
    expect(typeof snap.discoveredAt).toBe('string');
    expect(snap.serviceData.project).toEqual({ id: 'proj-a' });
    expect(snap.serviceData.dataset).toEqual({ id: 'analytics' });
    expect(snap.serviceData.table).toEqual({
      id: 'events', type: 'TABLE', description: 'Event log', numRows: '1234567',
    });
    expect(snap.serviceData.location).toBe('US');
    expect(snap.serviceData.fields).toHaveLength(5);
    expect(snap.serviceData.fields[0]).toMatchObject({
      name: 'id', type: 'STRING', mode: 'REQUIRED', nativeType: 'googlebigquery:string',
    });
  });

  it('preserves nested STRUCT fields recursively', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeRawSchema());

    const snap = await googleBigQueryHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      projectId: 'p', datasetId: 'd', tableId: 't',
    });

    const addr = snap.serviceData.fields.find((f) => f.name === 'address');
    expect(addr).toBeDefined();
    expect(addr!.nativeType).toBe('googlebigquery:struct');
    expect(addr!.fields).toHaveLength(2);
    expect(addr!.fields![0]).toMatchObject({ name: 'street', mode: 'REQUIRED' });
  });

  it('throws SchemaDiscoveryError for missing required params', async () => {
    await expect(
      googleBigQueryHandshakeAdapter.discoverSchema(FAKE_CREDS, {}),
    ).rejects.toThrow(SchemaDiscoveryError);
    await expect(
      googleBigQueryHandshakeAdapter.discoverSchema(FAKE_CREDS, { projectId: 'p' }),
    ).rejects.toThrow(/missing datasetId/);
    await expect(
      googleBigQueryHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        projectId: 'p', datasetId: 'd',
      }),
    ).rejects.toThrow(/missing tableId/);
  });

  it('wraps upstream errors as SchemaDiscoveryError', async () => {
    mockGetTableSchema.mockRejectedValueOnce(new Error('Permission denied'));

    await expect(
      googleBigQueryHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        projectId: 'p', datasetId: 'd', tableId: 't',
      }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — getAll
// ════════════════════════════════════════════════════════════════════

const PROFILE_GET_ALL = googleBigQueryHandshakeAdapter.actionProfile('record', 'getAll');

describe('googleBigQueryHandshakeAdapter.assembleRequest', () => {
  it('builds projectId from snapshot + sqlQuery + singlePage flag', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { sqlQuery: 'SELECT * FROM `proj-a.analytics.events` LIMIT 10' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
    });

    expect(out).toEqual({
      projectId:  'proj-a',
      sqlQuery:   'SELECT * FROM `proj-a.analytics.events` LIMIT 10',
      singlePage: true,
    });
  });

  it('promotes endpoint params under options.{...}', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: {
        sqlQuery:           'SELECT 1',
        location:           'EU',
        defaultDataset:     'analytics',
        useLegacySql:       false,
        maximumBytesBilled: '1000000000',
        timeoutMs:          30000,
        dryRun:             false,
        includeSchema:      true,
      },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
    });

    expect(out.options).toEqual({
      location:           'EU',
      defaultDataset:     'analytics',
      useLegacySql:       false,
      maximumBytesBilled: '1000000000',
      timeoutMs:          30000,
      dryRun:             false,
      includeSchema:      true,
    });
  });

  it('coerces maximumBytesBilled number → string', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { sqlQuery: 'SELECT 1', maximumBytesBilled: 5_000_000_000 },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
    });
    expect((out.options as any).maximumBytesBilled).toBe('5000000000');
  });

  it('promotes returnAll + limit at top level (executor reads them there)', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { sqlQuery: 'SELECT 1', returnAll: false, limit: 100 },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
    });
    expect(out.returnAll).toBe(false);
    expect(out.limit).toBe(100);
  });

  it('projectId override in resolvedOutbound takes precedence over snapshot', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { sqlQuery: 'SELECT 1', projectId: 'billing-project' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
    });
    expect(out.projectId).toBe('billing-project');
  });

  it('continuationToken is materialized as options.pageToken', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { sqlQuery: 'SELECT 1' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
      continuationToken: 'tok_abc123',
    });
    expect((out.options as any).pageToken).toBe('tok_abc123');
  });

  it('omits options block when no endpoint params + no continuationToken', () => {
    const out = googleBigQueryHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_DATA,
      resolvedOutbound: { sqlQuery: 'SELECT 1' },
      identity: { kind: 'insertOnly' },
      profile: PROFILE_GET_ALL,
    });
    expect(out.options).toBeUndefined();
  });

  it('throws when snapshot missing project.id', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: { dataset: { id: 'd' }, table: { id: 't' }, fields: [] },
        resolvedOutbound: { sqlQuery: 'SELECT 1' },
        identity: { kind: 'insertOnly' },
        profile: PROFILE_GET_ALL,
      }),
    ).toThrow(/missing project.id/);
  });

  it('throws UnsupportedOperationError for non-getAll operation', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: {},
        identity: { kind: 'none' },
        profile: { ...PROFILE_GET_ALL, operation: 'create' },
      }),
    ).toThrow(UnsupportedOperationError);
  });

  it('rejects unsupported identity kinds (defensive)', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { sqlQuery: 'SELECT 1' },
        identity: { kind: 'externalId', value: 'X', serviceField: 'id' },
        profile: PROFILE_GET_ALL,
      }),
    ).toThrow(/identity.kind=insertOnly/);
  });

  it('accepts identity.kind=none (legacy callers)', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { sqlQuery: 'SELECT 1' },
        identity: { kind: 'none' },
        profile: PROFILE_GET_ALL,
      }),
    ).not.toThrow();
  });

  // ── Type-safety pass via outboundBindings ────────────────────────

  it('passes valid outboundBindings without throw', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { sqlQuery: 'SELECT 1' },
        outboundBindings: [
          { serviceField: 'sqlQuery', serviceNativeType: 'googlebigquery:sqlQuery', required: true },
        ],
        identity: { kind: 'insertOnly' },
        profile: PROFILE_GET_ALL,
      }),
    ).not.toThrow();
  });

  it('throws UnknownNativeTypeError when binding cites an unknown nativeType', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { sqlQuery: 'SELECT 1' },
        outboundBindings: [
          { serviceField: 'sqlQuery', serviceNativeType: 'googlebigquery:bogus', required: true },
        ],
        identity: { kind: 'insertOnly' },
        profile: PROFILE_GET_ALL,
      }),
    ).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError when text-class native gets object value', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { city_geo: { type: 'Point', coordinates: [1, 2] } },
        outboundBindings: [
          { serviceField: 'city_geo', serviceNativeType: 'googlebigquery:geography', required: false },
        ],
        identity: { kind: 'insertOnly' },
        profile: PROFILE_GET_ALL,
      }),
    ).toThrow(UnsafeSerializationError);
  });

  it('skips type-check for system fields (endpoint-level)', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { sqlQuery: 'SELECT 1', dryRun: true },
        outboundBindings: [
          { serviceField: 'sqlQuery', serviceNativeType: 'googlebigquery:sqlQuery', required: true },
          { serviceField: 'dryRun',   serviceNativeType: 'googlebigquery:dryRun',   required: false },
        ],
        identity: { kind: 'insertOnly' },
        profile: PROFILE_GET_ALL,
      }),
    ).not.toThrow();
  });

  it('skips type-check when value is null/undefined', () => {
    expect(() =>
      googleBigQueryHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: SNAPSHOT_DATA,
        resolvedOutbound: { sqlQuery: 'SELECT 1', notes: null },
        outboundBindings: [
          { serviceField: 'sqlQuery', serviceNativeType: 'googlebigquery:sqlQuery', required: true },
          { serviceField: 'notes',    serviceNativeType: 'googlebigquery:string',   required: false },
        ],
        identity: { kind: 'insertOnly' },
        profile: PROFILE_GET_ALL,
      }),
    ).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('googleBigQueryHandshakeAdapter.parseResponse', () => {
  it('strips { success, data } envelope and maps rows', () => {
    const items = googleBigQueryHandshakeAdapter.parseResponse(
      {
        success: true,
        data: [
          { id: '1', amount: '12.34', name: 'a' },
          { id: '2', amount: '56.78', name: 'b' },
        ],
      },
      PROFILE_GET_ALL,
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      fields:   { id: '1', amount: '12.34', name: 'a' },
      identity: null,
      raw:      { id: '1', amount: '12.34', name: 'a' },
    });
  });

  it('accepts raw array (no envelope) for retro-compat', () => {
    const items = googleBigQueryHandshakeAdapter.parseResponse(
      [{ id: '1' }, { id: '2' }],
      PROFILE_GET_ALL,
    );
    expect(items).toHaveLength(2);
    expect(items[1].fields).toEqual({ id: '2' });
  });

  it('returns [] when data missing/null/non-array', () => {
    expect(googleBigQueryHandshakeAdapter.parseResponse(null, PROFILE_GET_ALL)).toEqual([]);
    expect(googleBigQueryHandshakeAdapter.parseResponse(undefined, PROFILE_GET_ALL)).toEqual([]);
    expect(googleBigQueryHandshakeAdapter.parseResponse({ success: true }, PROFILE_GET_ALL)).toEqual([]);
    expect(googleBigQueryHandshakeAdapter.parseResponse({ success: true, data: null }, PROFILE_GET_ALL)).toEqual([]);
    // Dry-run shape (object, not array) → 0 items.
    expect(googleBigQueryHandshakeAdapter.parseResponse(
      { success: true, data: { totalBytesProcessed: '1234', cacheHit: false } },
      PROFILE_GET_ALL,
    )).toEqual([]);
  });

  it('identity is always null per row (BQ no asigna IDs server-side)', () => {
    const items = googleBigQueryHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 'a' }, { id: 'b' }] },
      PROFILE_GET_ALL,
    );
    expect(items.every((r) => r.identity === null)).toBe(true);
  });

  it('returns [] for non-getAll operation (defensive)', () => {
    const items = googleBigQueryHandshakeAdapter.parseResponse(
      { success: true, data: [{ x: 1 }] },
      { ...PROFILE_GET_ALL, operation: 'create' },
    );
    expect(items).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('googleBigQueryHandshakeAdapter.extractContinuationToken', () => {
  it('reads meta.pageToken when present', () => {
    const tok = googleBigQueryHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { pageToken: 'tok_xyz' } },
      PROFILE_GET_ALL,
    );
    expect(tok).toBe('tok_xyz');
  });

  it('returns null when meta.pageToken absent', () => {
    expect(googleBigQueryHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: {} },
      PROFILE_GET_ALL,
    )).toBeNull();
    expect(googleBigQueryHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [] },
      PROFILE_GET_ALL,
    )).toBeNull();
  });

  it('returns null when meta.pageToken is empty string', () => {
    expect(googleBigQueryHandshakeAdapter.extractContinuationToken!(
      { meta: { pageToken: '' } },
      PROFILE_GET_ALL,
    )).toBeNull();
  });

  it('returns null when profile is not batchInbound', () => {
    expect(googleBigQueryHandshakeAdapter.extractContinuationToken!(
      { meta: { pageToken: 'tok' } },
      { ...PROFILE_GET_ALL, batchInbound: false },
    )).toBeNull();
  });

  it('returns null on null/non-object responses', () => {
    expect(googleBigQueryHandshakeAdapter.extractContinuationToken!(
      null, PROFILE_GET_ALL,
    )).toBeNull();
    expect(googleBigQueryHandshakeAdapter.extractContinuationToken!(
      'whatever', PROFILE_GET_ALL,
    )).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// auto-registration sanity (importing this test registered the adapter)
// ════════════════════════════════════════════════════════════════════

describe('auto-registration', () => {
  it('adapter is registered under "googlebigquery" key', async () => {
    const { tryGetAdapter } = await import('./registry');
    expect(tryGetAdapter('googlebigquery')).toBe(googleBigQueryHandshakeAdapter);
  });
});

// ════════════════════════════════════════════════════════════════════
// re-exported helpers
// ════════════════════════════════════════════════════════════════════

describe('re-exports', () => {
  it('bigQueryTypeToNativeKey is re-exported correctly', () => {
    expect(bigQueryTypeToNativeKey('STRING')).toBe('googlebigquery:string');
    expect(bigQueryTypeToNativeKey('STRING', 'REPEATED')).toBe('googlebigquery:array');
  });
});
