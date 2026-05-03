// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/supabase.test.ts — Fase 22.2
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/supabase/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/supabase/schema')
  >('@/lib/services/supabase/schema');
  return {
    ...actual,
    getTableSchema: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  encodePostgrestFilter,
  supabaseHandshakeAdapter,
  supabaseIdentityKindFor,
} from './supabase';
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
  type SupabaseTableSchema,
} from '@/lib/services/supabase/schema';

const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  host:        'https://abcdproject.supabase.co',
  serviceRole: 'eyJhbGciOiJIUzI1NiJ9.fake.signature',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeUsersTableSchema(): SupabaseTableSchema {
  return {
    schema: 'public',
    table:  { name: 'users', schema: 'public', tableType: 'BASE TABLE' },
    columns: [
      { name: 'id', ordinalPosition: 1, dataType: 'bigint', nativeType: 'supabase:bigint',
        rawFormat: 'bigint', rawType: 'integer', nullable: false,
        isIdentity: true, isPrimaryKey: true, isForeignKey: false },
      { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'supabase:varchar',
        rawFormat: 'character varying', rawType: 'string', nullable: false,
        characterMaxLength: 255,
        isIdentity: false, isPrimaryKey: false, isForeignKey: false },
      { name: 'tags', ordinalPosition: 3, dataType: 'array', nativeType: 'supabase:array',
        rawFormat: '_text', rawType: 'array', nullable: true,
        arrayElementType: 'text',
        isIdentity: false, isPrimaryKey: false, isForeignKey: false },
      { name: 'created_at', ordinalPosition: 4, dataType: 'timestamptz', nativeType: 'supabase:timestamptz',
        rawFormat: 'timestamp with time zone', rawType: 'string', nullable: false,
        isIdentity: false, isPrimaryKey: false, isForeignKey: false },
    ],
    primaryKey: ['id'],
    identityColumn: 'id',
    host: 'abcdproject.supabase.co',
    postgresVersion: '12.0.0 (PG 15.1)',
  };
}

const SNAPSHOT_USERS: any = {
  resource: 'row',
  schema:   'public',
  table:    { name: 'users', schema: 'public', tableType: 'BASE TABLE' },
  columns: [
    { name: 'id', ordinalPosition: 1, dataType: 'bigint', nativeType: 'supabase:bigint',
      rawFormat: 'bigint', rawType: 'integer', nullable: false,
      isIdentity: true, isPrimaryKey: true, isForeignKey: false },
    { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'supabase:varchar',
      rawFormat: 'character varying', rawType: 'string', nullable: false,
      characterMaxLength: 255,
      isIdentity: false, isPrimaryKey: false, isForeignKey: false },
    { name: 'status', ordinalPosition: 3, dataType: 'text', nativeType: 'supabase:text',
      rawFormat: 'text', rawType: 'string', nullable: false,
      isIdentity: false, isPrimaryKey: false, isForeignKey: false },
  ],
  primaryKey: ['id'],
  identityColumn: 'id',
  host: 'abcdproject.supabase.co',
};

beforeEach(() => {
  mockGetTableSchema.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('supabaseHandshakeAdapter — metadata', () => {
  it('service key is "supabase"', () => {
    expect(supabaseHandshakeAdapter.service).toBe('supabase');
  });

  it('displayName is "Supabase"', () => {
    expect(supabaseHandshakeAdapter.displayName).toBe('Supabase');
  });

  it('exposes 35 native types in catalog (6 system + 29 data)', () => {
    const types = supabaseHandshakeAdapter.nativeTypes();
    expect(types.length).toBe(35);
  });

  it('all native types start with `supabase:` prefix', () => {
    for (const t of supabaseHandshakeAdapter.nativeTypes()) {
      expect(t.nativeType.startsWith('supabase:')).toBe(true);
    }
  });

  it('has 6 system fields and 29 data fields', () => {
    const types = supabaseHandshakeAdapter.nativeTypes();
    const sys = types.filter((t) => t.systemField);
    const data = types.filter((t) => !t.systemField);
    expect(sys.length).toBe(6);
    expect(data.length).toBe(29);
  });

  it('catalog is independent across calls (mutation-safe)', () => {
    const a = supabaseHandshakeAdapter.nativeTypes();
    const b = supabaseHandshakeAdapter.nativeTypes();
    expect(a).not.toBe(b);
    a[0]!.canonical = 'Geometry';
    expect(b[0]!.canonical).not.toBe('Geometry');
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypeToCanonical / canonicalToNativeType
// ════════════════════════════════════════════════════════════════════

describe('nativeTypeToCanonical', () => {
  it('maps integer types to canonical numeric', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:smallint')).toBe('Short');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:integer')).toBe('Integer');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:bigint')).toBe('Long');
  });
  it('maps text-family to String/Text', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:char')).toBe('String');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:varchar')).toBe('String');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:text')).toBe('Text');
  });
  it('maps datetime to Date/Time/Timestamp', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:date')).toBe('Date');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:time')).toBe('Time');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:timetz')).toBe('Time');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:timestamp')).toBe('Timestamp');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:timestamptz')).toBe('Timestamp');
  });
  it('maps uuid + jsonb + boolean + array + enum + vector', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:uuid')).toBe('UUID');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:jsonb')).toBe('Object');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:json')).toBe('Object');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:boolean')).toBe('Boolean');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:array')).toBe('Array');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:enum')).toBe('Enum');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:vector')).toBe('Vector');
  });
  it('maps numeric/decimal/real/double_precision/money', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:numeric')).toBe('Decimal');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:decimal')).toBe('Decimal');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:real')).toBe('Float');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:double_precision')).toBe('Double');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:money')).toBe('Decimal');
  });
  it('returns null for unknown native', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:unknown')).toBeNull();
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:does_not_exist')).toBeNull();
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('postgres:integer')).toBeNull();
  });
  it('system fields map to expected canonicals', () => {
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:schema')).toBe('String');
    expect(supabaseHandshakeAdapter.nativeTypeToCanonical('supabase:limit')).toBe('Integer');
  });
});

describe('canonicalToNativeType', () => {
  it('String → supabase:varchar', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('String')).toBe('supabase:varchar');
  });
  it('Text → supabase:text', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Text')).toBe('supabase:text');
  });
  it('UUID → supabase:uuid (native)', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('UUID')).toBe('supabase:uuid');
  });
  it('Object → supabase:jsonb (preferred over json)', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Object')).toBe('supabase:jsonb');
  });
  it('Timestamp → supabase:timestamptz (TZ-aware preferred)', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Timestamp')).toBe('supabase:timestamptz');
  });
  it('Decimal → supabase:numeric', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Decimal')).toBe('supabase:numeric');
  });
  it('Vector → supabase:vector (pgvector)', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Vector')).toBe('supabase:vector');
  });
  it('Geometry → null (not supported in MVP — pgvector but not PostGIS)', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Geometry')).toBeNull();
  });
  it('GeoPoint / Attachment / TimeSeries → null', () => {
    expect(supabaseHandshakeAdapter.canonicalToNativeType('GeoPoint')).toBeNull();
    expect(supabaseHandshakeAdapter.canonicalToNativeType('Attachment')).toBeNull();
    expect(supabaseHandshakeAdapter.canonicalToNativeType('TimeSeries')).toBeNull();
  });
});

describe('isWritable', () => {
  it('returns true for known data types', () => {
    expect(supabaseHandshakeAdapter.isWritable('supabase:varchar')).toBe(true);
    expect(supabaseHandshakeAdapter.isWritable('supabase:integer')).toBe(true);
    expect(supabaseHandshakeAdapter.isWritable('supabase:jsonb')).toBe(true);
  });
  it('returns true for system fields (writable=true)', () => {
    expect(supabaseHandshakeAdapter.isWritable('supabase:schema')).toBe(true);
    expect(supabaseHandshakeAdapter.isWritable('supabase:limit')).toBe(true);
  });
  it('returns false for unknown native type', () => {
    expect(supabaseHandshakeAdapter.isWritable('supabase:does_not_exist')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile', () => {
  it('row:create → reciprocal + identity Path A', () => {
    const p = supabaseHandshakeAdapter.actionProfile('row', 'create');
    expect(p).toMatchObject({
      service: 'supabase', resource: 'row', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
  });
  it('row:update → outbound + externalId required', () => {
    const p = supabaseHandshakeAdapter.actionProfile('row', 'update');
    expect(p.contract).toBe('outbound');
    expect(p.needsIdentity).toBe(true);
    expect(p.identityKind).toBe('externalId');
    expect(p.hasInbound).toBe(false);
  });
  it('row:upsert → outbound + fieldMatch identity', () => {
    const p = supabaseHandshakeAdapter.actionProfile('row', 'upsert');
    expect(p.contract).toBe('outbound');
    expect(p.identityKind).toBe('fieldMatch');
    expect(p.needsIdentity).toBe(false);
  });
  it('row:get → inbound single + externalId required', () => {
    const p = supabaseHandshakeAdapter.actionProfile('row', 'get');
    expect(p.contract).toBe('inbound');
    expect(p.needsIdentity).toBe(true);
    expect(p.batchInbound).toBe(false);
  });
  it('row:getAll → inbound batch + insertOnly', () => {
    const p = supabaseHandshakeAdapter.actionProfile('row', 'getAll');
    expect(p.contract).toBe('inbound');
    expect(p.batchInbound).toBe(true);
    expect(p.identityKind).toBe('insertOnly');
  });
  it('throws UnsupportedOperationError for unknown operation', () => {
    expect(() => supabaseHandshakeAdapter.actionProfile('row', 'delete'))
      .toThrow(UnsupportedOperationError);
  });
  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => supabaseHandshakeAdapter.actionProfile('table', 'create'))
      .toThrow(UnsupportedOperationError);
  });
  it('supabaseIdentityKindFor wraps actionProfile correctly', () => {
    expect(supabaseIdentityKindFor('row', 'create')).toBe('externalId');
    expect(supabaseIdentityKindFor('row', 'update')).toBe('externalId');
    expect(supabaseIdentityKindFor('row', 'getAll')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('returns SupabaseSchemaSnapshot with all descriptor fields populated', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeUsersTableSchema());

    const snap = await supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'public', table: 'users',
    });

    expect(snap.service).toBe('supabase');
    expect(snap.serviceData.schema).toBe('public');
    expect(snap.serviceData.table?.name).toBe('users');
    expect(snap.serviceData.columns).toHaveLength(4);
    expect(snap.serviceData.primaryKey).toEqual(['id']);
    expect(snap.serviceData.identityColumn).toBe('id');
    expect(snap.serviceData.host).toBe('abcdproject.supabase.co');
    expect(snap.serviceData.postgresVersion).toContain('PG');
  });

  it('defaults schema to "public" when omitted', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeUsersTableSchema());
    await supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', table: 'users',
    });
    expect(mockGetTableSchema).toHaveBeenCalledWith(FAKE_CREDS, 'public', 'users');
  });

  it('passes explicit schema to getTableSchema', async () => {
    mockGetTableSchema.mockResolvedValueOnce({
      ...makeUsersTableSchema(),
      schema: 'storage',
      table: { name: 'objects', schema: 'storage', tableType: 'BASE TABLE' },
    });
    await supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'storage', table: 'objects',
    });
    expect(mockGetTableSchema).toHaveBeenCalledWith(FAKE_CREDS, 'storage', 'objects');
  });

  it('captures discoveredAt as ISO string', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeUsersTableSchema());
    const snap = await supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'public', table: 'users',
    });
    expect(typeof snap.discoveredAt).toBe('string');
    expect(() => new Date(snap.discoveredAt)).not.toThrow();
  });

  it('throws SchemaDiscoveryError on missing resource', async () => {
    await expect(supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {} as any))
      .rejects.toThrow(SchemaDiscoveryError);
  });

  it('throws SchemaDiscoveryError on unsupported resource', async () => {
    await expect(supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', table: 'users',
    })).rejects.toThrow(/unsupported resource/);
  });

  it('throws SchemaDiscoveryError on missing table', async () => {
    await expect(supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'public',
    } as any)).rejects.toThrow(/missing table/);
  });

  it('throws SchemaDiscoveryError on invalid schema identifier', async () => {
    await expect(supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'bad name', table: 'users',
    })).rejects.toThrow(/invalid schema name/);
  });

  it('throws SchemaDiscoveryError on invalid table identifier', async () => {
    await expect(supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'public', table: 'bad name',
    })).rejects.toThrow(/invalid table name/);
  });

  it('wraps schema-layer errors in SchemaDiscoveryError', async () => {
    mockGetTableSchema.mockRejectedValueOnce(new Error('host mismatch'));
    await expect(supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'public', table: 'users',
    })).rejects.toThrow(SchemaDiscoveryError);
  });

  it('preserves original error as cause', async () => {
    const original = new Error('orig');
    mockGetTableSchema.mockRejectedValueOnce(original);
    const err = await supabaseHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'row', schema: 'public', table: 'users',
    }).catch((e) => e);
    expect((err as SchemaDiscoveryError).cause).toBe(original);
  });
});

// ════════════════════════════════════════════════════════════════════
// encodePostgrestFilter
// ════════════════════════════════════════════════════════════════════

describe('encodePostgrestFilter', () => {
  it('encodes simple eq predicate', () => {
    expect(encodePostgrestFilter('id', 'eq', 42)).toBe('id=eq.42');
  });
  it('url-encodes special chars in value', () => {
    expect(encodePostgrestFilter('email', 'eq', 'a@b.com')).toBe('email=eq.a%40b.com');
  });
  it('handles spaces and ampersands in value', () => {
    expect(encodePostgrestFilter('name', 'like', 'a&b c')).toBe('name=like.a%26b%20c');
  });
  it('rejects invalid column identifier', () => {
    expect(() => encodePostgrestFilter('bad name', 'eq', '1')).toThrow(/invalid column/);
    expect(() => encodePostgrestFilter('id;DROP', 'eq', '1')).toThrow(/invalid column/);
  });
  it('handles null/undefined value as empty string', () => {
    expect(encodePostgrestFilter('id', 'eq', null)).toBe('id=eq.');
    expect(encodePostgrestFilter('id', 'eq', undefined)).toBe('id=eq.');
  });
  it('supports all 10 operators', () => {
    const ops = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'like', 'ilike', 'is', 'in'] as const;
    for (const op of ops) {
      expect(encodePostgrestFilter('id', op, '1')).toBe(`id=${op}.1`);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// cursor encoding
// ════════════════════════════════════════════════════════════════════

describe('cursor encode/decode', () => {
  it('encodes offset cursor with service discriminator', () => {
    const c = encodeCursor({ k: 'offset', v: 100 });
    expect(JSON.parse(c)).toEqual({ k: 'offset', v: 100, s: 'supabase' });
  });
  it('roundtrips encode/decode', () => {
    const t = encodeCursor({ k: 'offset', v: 250 });
    const d = decodeCursor(t);
    expect(d).toEqual({ k: 'offset', v: 250, s: 'supabase' });
  });
  it('rejects null/empty/undefined token', () => {
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(undefined as any)).toBeNull();
  });
  it('rejects malformed JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
    expect(decodeCursor('{invalid')).toBeNull();
  });
  it('rejects cursor with wrong service discriminator (cross-service safety)', () => {
    const fake = JSON.stringify({ k: 'offset', v: 10, s: 'postgres' });
    expect(decodeCursor(fake)).toBeNull();
    const fake2 = JSON.stringify({ k: 'offset', v: 10, s: 'mysql' });
    expect(decodeCursor(fake2)).toBeNull();
  });
  it('rejects cursor with non-numeric or negative v', () => {
    expect(decodeCursor(JSON.stringify({ k: 'offset', v: -1, s: 'supabase' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ k: 'offset', v: 'x', s: 'supabase' }))).toBeNull();
    expect(decodeCursor(JSON.stringify({ k: 'offset', v: NaN, s: 'supabase' }))).toBeNull();
  });
  it('rejects cursor with unknown k field', () => {
    expect(decodeCursor(JSON.stringify({ k: 'page', v: 0, s: 'supabase' }))).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — row:create
// ════════════════════════════════════════════════════════════════════

function makeProfile(operation: string): ActionProfile {
  return supabaseHandshakeAdapter.actionProfile('row', operation);
}

describe('assembleRequest — row:create', () => {
  it('builds payload with body fields excluding identity column', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { id: 99, email: 'foo@bar.com', status: 'active' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });

    expect(result.resource).toBe('row');
    expect(result.operation).toBe('create');
    expect(result.schema).toBe('public');
    expect(result.tableId).toBe('users');
    expect(result.email).toBe('foo@bar.com');
    expect(result.status).toBe('active');
    expect(result.id).toBeUndefined(); // identity column excluded
  });

  it('passes identityColumn + primaryKey to executor for parser hint', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'foo@bar.com', status: 'active' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.identityColumn).toBe('id');
    expect(result.primaryKey).toBe('id');
  });

  it('uses dataToSend=autoMapInputData for legacy executor', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: 'x' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.dataToSend).toBe('autoMapInputData');
  });

  it('skips columns not in snapshot (schema drift safety)', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: 'x', removed_col: 'leak' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.removed_col).toBeUndefined();
  });

  it('skips undefined values', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: undefined },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.status).toBeUndefined();
    expect(result.email).toBe('a@b.com');
  });

  it('preserves null values explicitly (not undefined)', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: null },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.status).toBeNull();
  });

  it('throws when no valid bindings present', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { unknown: 'x' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).toThrow(/no valid column bindings/);
  });

  it('sets useCustomSchema=false for public', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.useCustomSchema).toBe(false);
  });

  it('sets useCustomSchema=true for non-public schema', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, schema: 'storage' },
      resolvedOutbound: { email: 'a@b.com' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.useCustomSchema).toBe(true);
  });

  it('sets useExactFieldNames=true (lección 15.6 B.1)', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    });
    expect(result.useExactFieldNames).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — row:update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — row:update', () => {
  it('builds PATCH payload with filterString eq predicate on PK', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'new@bar.com', status: 'updated' },
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    });
    expect(result.filterType).toBe('string');
    expect(result.filterString).toBe('id=eq.42');
    expect(result.email).toBe('new@bar.com');
    expect(result.status).toBe('updated');
    expect(result.primaryKey).toBe('id');
  });

  it('skips PK column from SET clause', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { id: 999, email: 'new@b.com', status: 'x' },
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    });
    expect(result.id).toBeUndefined();
    expect(result.email).toBe('new@b.com');
  });

  it('throws when identity is not externalId', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('update'),
    })).toThrow(/requires externalId identity/);
  });

  it('throws when identity.value is empty', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'externalId', value: '', serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    })).toThrow(/identity.value is empty/);
  });

  it('throws when no SET bindings present', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { id: 999 },  // only PK
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    })).toThrow(/no valid SET column bindings/);
  });

  it('throws when snapshot has no PK', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, primaryKey: [] },
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    })).toThrow(/no primary key/);
  });

  it('throws when composite PK', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, primaryKey: ['id', 'org_id'] },
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    })).toThrow(/composite primary key/);
  });

  it('url-encodes identity value with special chars', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'externalId', value: 'a@b.com', serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('update'),
    });
    expect(result.filterString).toBe('id=eq.a%40b.com');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — row:upsert
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — row:upsert', () => {
  it('builds POST payload with on_conflict from PK by default', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { id: 1, email: 'a@b.com', status: 'x' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    });
    expect(result.operation).toBe('upsert');
    expect(result.onConflict).toBe('id');
    expect(result.email).toBe('a@b.com');
    expect(result.status).toBe('x');
  });

  it('honors explicit on_conflict from system field', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: 'x', onConflict: 'email' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    });
    expect(result.onConflict).toBe('email');
  });

  it('accepts comma-separated on_conflict columns', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', status: 'x', onConflict: 'email,status' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    });
    expect(result.onConflict).toBe('email,status');
  });

  it('rejects on_conflict with invalid identifier', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', onConflict: 'bad name' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    })).toThrow(/invalid on_conflict identifier/);
  });

  it('omits onConflict when no PK + no explicit override', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, primaryKey: [] },
      resolvedOutbound: { email: 'a@b.com', status: 'x' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    });
    expect(result.onConflict).toBeUndefined();
  });

  it('omits onConflict for composite PK without explicit override', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, primaryKey: ['a', 'b'] },
      resolvedOutbound: { email: 'a@b.com' },
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    });
    expect(result.onConflict).toBeUndefined();
  });

  it('throws when no body bindings', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    })).toThrow(/no valid column bindings/);
  });

  it('snake_case on_conflict accepted as alternative key', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'a@b.com', on_conflict: 'email' } as any,
      identity: { kind: 'fieldMatch', mergeFields: {} } as ResolvedIdentity,
      profile: makeProfile('upsert'),
    });
    expect(result.onConflict).toBe('email');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — row:get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — row:get', () => {
  it('builds GET payload with filterString eq predicate on PK', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('get'),
    });
    expect(result.operation).toBe('get');
    expect(result.filterString).toBe('id=eq.42');
    expect(result.primaryKey).toBe('id');
  });

  it('throws when identity not externalId', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('get'),
    })).toThrow(/requires externalId identity/);
  });

  it('throws on empty identity value', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: '', serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('get'),
    })).toThrow(/identity.value is empty/);
  });

  it('throws when snapshot has no PK', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, primaryKey: [] },
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('get'),
    })).toThrow(/no primary key/);
  });

  it('throws on composite PK', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, primaryKey: ['a', 'b'] },
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: 42, serviceField: 'id' } as ResolvedIdentity,
      profile: makeProfile('get'),
    })).toThrow(/composite primary key/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — row:getAll
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — row:getAll', () => {
  it('builds payload with default offset=0, limit=100', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('getAll'),
    });
    expect(result.operation).toBe('getAll');
    expect(result.offset).toBe(0);
    expect(result.limit).toBe(100);
    expect(result.tableId).toBe('users');
  });

  it('respects continuation token offset', () => {
    const token = encodeCursor({ k: 'offset', v: 250 });
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('getAll'),
      continuationToken: token,
    });
    expect(result.offset).toBe(250);
  });

  it('honors custom limit from system bindings', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { limit: 500 },
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('getAll'),
    });
    expect(result.limit).toBe(500);
  });

  it('rejects invalid continuation token gracefully (back to offset=0)', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('getAll'),
      continuationToken: 'garbage',
    });
    expect(result.offset).toBe(0);
  });

  it('rejects cross-service cursor (postgres → ignored)', () => {
    const fake = JSON.stringify({ k: 'offset', v: 100, s: 'postgres' });
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('getAll'),
      continuationToken: fake,
    });
    expect(result.offset).toBe(0);
  });

  it('passes through filterString system field', () => {
    const result = supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { filterString: 'status=eq.active' },
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('getAll'),
    });
    expect(result.filterType).toBe('string');
    expect(result.filterString).toBe('status=eq.active');
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — outbound binding validation
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — outbound binding validation', () => {
  it('throws UnknownNativeTypeError for unmapped native type', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: 'x@y.com' },
      outboundBindings: [
        { serviceField: 'email', serviceNativeType: 'supabase:fictional', required: true },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError when object value goes to varchar', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: { foo: 'bar' } },
      outboundBindings: [
        { serviceField: 'email', serviceNativeType: 'supabase:varchar', required: true },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).toThrow(UnsafeSerializationError);
  });

  it('allows object value for jsonb native', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        ...SNAPSHOT_USERS,
        columns: [
          ...SNAPSHOT_USERS.columns,
          { name: 'metadata', ordinalPosition: 4, dataType: 'jsonb', nativeType: 'supabase:jsonb',
            rawFormat: 'jsonb', rawType: 'object', nullable: true,
            isIdentity: false, isPrimaryKey: false, isForeignKey: false },
        ],
      },
      resolvedOutbound: { email: 'a@b.com', metadata: { tier: 'gold' } },
      outboundBindings: [
        { serviceField: 'email', serviceNativeType: 'supabase:varchar', required: true },
        { serviceField: 'metadata', serviceNativeType: 'supabase:jsonb', required: false },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).not.toThrow();
  });

  it('allows array value for array native', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        ...SNAPSHOT_USERS,
        columns: [
          ...SNAPSHOT_USERS.columns,
          { name: 'tags', ordinalPosition: 4, dataType: 'array', nativeType: 'supabase:array',
            rawFormat: '_text', rawType: 'array', nullable: true,
            isIdentity: false, isPrimaryKey: false, isForeignKey: false },
        ],
      },
      resolvedOutbound: { email: 'a@b.com', tags: ['x', 'y'] },
      outboundBindings: [
        { serviceField: 'email', serviceNativeType: 'supabase:varchar', required: true },
        { serviceField: 'tags', serviceNativeType: 'supabase:array', required: false },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).not.toThrow();
  });

  it('skips validation when value is null', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_USERS,
      resolvedOutbound: { email: null },
      outboundBindings: [
        { serviceField: 'email', serviceNativeType: 'supabase:varchar', required: false },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).not.toThrow();
  });

  it('throws on missing snapshot', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: undefined as any,
      resolvedOutbound: {},
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).toThrow(/missing serviceSchemaSnapshot/);
  });

  it('throws on snapshot missing table', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, table: undefined },
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).toThrow(/missing table/);
  });

  it('throws on snapshot missing schema', () => {
    expect(() => supabaseHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { ...SNAPSHOT_USERS, schema: '' },
      resolvedOutbound: { email: 'x@y.com' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('create'),
    })).toThrow(/missing schema/);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — row:create', () => {
  it('extracts identity from response[0][identityColumn]', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 99, email: 'a@b.com' }], identityColumn: 'id' },
      makeProfile('create'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toEqual({ externalId: '99' });
    expect(items[0]!.fields._externalId).toBe('99');
    expect(items[0]!.fields.email).toBe('a@b.com');
  });

  it('handles single-object response (envelope unwrap)', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: { id: 99, email: 'a@b.com' }, identityColumn: 'id' },
      makeProfile('create'),
    );
    expect(items[0]!.identity).toEqual({ externalId: '99' });
  });

  it('falls back to primaryKey when no identityColumn surfaced', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ uid: 'x-1', label: 'x' }], primaryKey: 'uid' },
      makeProfile('create'),
    );
    expect(items[0]!.identity).toEqual({ externalId: 'x-1' });
  });

  it("falls back to 'id' field when no hint surfaced", () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 7, email: 'x@y.com' }] },
      makeProfile('create'),
    );
    expect(items[0]!.identity).toEqual({ externalId: '7' });
  });

  it('handles response without identity (no hint, no id) → null identity', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ name: 'foo' }] },
      makeProfile('create'),
    );
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields.name).toBe('foo');
  });

  it('parses numeric or string id values', () => {
    const items1 = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 'uuid-x' }], identityColumn: 'id' },
      makeProfile('create'),
    );
    expect(items1[0]!.identity).toEqual({ externalId: 'uuid-x' });

    const items2 = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 1234567890 }], identityColumn: 'id' },
      makeProfile('create'),
    );
    expect(items2[0]!.identity).toEqual({ externalId: '1234567890' });
  });

  it('handles empty array response', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [] },
      makeProfile('create'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields).toEqual({});
  });

  it('handles null inner data', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: null },
      makeProfile('create'),
    );
    expect(items).toEqual([]);
  });

  it('accepts raw response without envelope', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      [{ id: 5, email: 'x@y.com' }],
      makeProfile('create'),
    );
    expect(items[0]!.identity).toEqual({ externalId: '5' });
  });
});

describe('parseResponse — row:update / row:upsert', () => {
  it('returns single fields item with no identity for update', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 1, email: 'updated@x.com' }] },
      makeProfile('update'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields.email).toBe('updated@x.com');
  });

  it('handles upsert response same way as update', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 5, status: 'merged' }] },
      makeProfile('upsert'),
    );
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields.status).toBe('merged');
  });

  it('handles single-object response', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: { id: 7, status: 'x' } },
      makeProfile('update'),
    );
    expect(items[0]!.fields.status).toBe('x');
  });

  it('handles empty array gracefully', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [] },
      makeProfile('update'),
    );
    expect(items[0]!.fields).toEqual({});
  });
});

describe('parseResponse — row:get', () => {
  it('returns single item from object data', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: { id: 10, email: 'a@b.com' } },
      makeProfile('get'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.fields.id).toBe(10);
    expect(items[0]!.identity).toBeNull();  // inbound, no identity capture
  });

  it('returns empty array when data is null', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: null },
      makeProfile('get'),
    );
    expect(items).toEqual([]);
  });
});

describe('parseResponse — row:getAll', () => {
  it('returns N items from array data', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 1 }, { id: 2 }, { id: 3 }] },
      makeProfile('getAll'),
    );
    expect(items).toHaveLength(3);
    expect(items[0]!.fields.id).toBe(1);
    expect(items[2]!.fields.id).toBe(3);
  });

  it('all items have null identity (insertOnly batch)', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [{ id: 1 }, { id: 2 }] },
      makeProfile('getAll'),
    );
    for (const it of items) {
      expect(it.identity).toBeNull();
    }
  });

  it('returns empty array on empty response', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: [] },
      makeProfile('getAll'),
    );
    expect(items).toEqual([]);
  });

  it('returns empty array on non-array data', () => {
    const items = supabaseHandshakeAdapter.parseResponse(
      { success: true, data: { error: 'oops' } },
      makeProfile('getAll'),
    );
    expect(items).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('returns null for non-batch profile', () => {
    const t = supabaseHandshakeAdapter.extractContinuationToken!(
      { meta: { nextOffset: 100 } },
      makeProfile('create'),
    );
    expect(t).toBeNull();
  });

  it('uses meta.nextOffset directly when present', () => {
    const t = supabaseHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { nextOffset: 250 } },
      makeProfile('getAll'),
    );
    const decoded = JSON.parse(t!);
    expect(decoded).toEqual({ k: 'offset', v: 250, s: 'supabase' });
  });

  it('computes nextOffset from offset + rows.length when total unknown', () => {
    const t = supabaseHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [{ id: 1 }, { id: 2 }], meta: { offset: 100 } },
      makeProfile('getAll'),
    );
    const decoded = JSON.parse(t!);
    expect(decoded).toEqual({ k: 'offset', v: 102, s: 'supabase' });
  });

  it('returns null when end-of-dataset reached (next ≥ total)', () => {
    const t = supabaseHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [{ id: 1 }], meta: { offset: 99, total: 100 } },
      makeProfile('getAll'),
    );
    expect(t).toBeNull();
  });

  it('returns null when no rows returned (empty page)', () => {
    const t = supabaseHandshakeAdapter.extractContinuationToken!(
      { success: true, data: [], meta: { offset: 100 } },
      makeProfile('getAll'),
    );
    expect(t).toBeNull();
  });

  it('returns null when response is null/undefined', () => {
    expect(supabaseHandshakeAdapter.extractContinuationToken!(null, makeProfile('getAll'))).toBeNull();
    expect(supabaseHandshakeAdapter.extractContinuationToken!(undefined, makeProfile('getAll'))).toBeNull();
  });
});
