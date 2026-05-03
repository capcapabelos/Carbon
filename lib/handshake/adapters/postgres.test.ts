// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/postgres.test.ts — Fase 19.2
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/postgres/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/postgres/schema')
  >('@/lib/services/postgres/schema');
  return {
    ...actual,
    getTableSchema: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  postgresHandshakeAdapter,
  postgresIdentityKindFor,
} from './postgres';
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
  type PostgresTableSchema,
} from '@/lib/services/postgres/schema';

const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  host: 'pg.example.com',
  database: 'app_db',
  user: 'app',
  password: 'secret',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeUsersTableSchema(): PostgresTableSchema {
  return {
    database: 'app_db',
    schema: 'public',
    table: { name: 'users', schema: 'public', database: 'app_db', tableType: 'BASE TABLE', estimatedRows: 500 },
    columns: [
      { name: 'id', ordinalPosition: 1, dataType: 'integer', nativeType: 'postgres:integer',
        rawDataType: 'integer', udtName: 'int4', nullable: false,
        numericPrecision: 32, numericScale: 0,
        isIdentity: true, isSerial: false, isPrimaryKey: true },
      { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'postgres:varchar',
        rawDataType: 'character varying', udtName: 'varchar', nullable: false,
        characterMaxLength: 255,
        isIdentity: false, isSerial: false, isPrimaryKey: false },
      { name: 'tags', ordinalPosition: 3, dataType: 'array', nativeType: 'postgres:array',
        rawDataType: 'ARRAY', udtName: '_text', nullable: true,
        arrayElementType: 'text',
        isIdentity: false, isSerial: false, isPrimaryKey: false },
      { name: 'created_at', ordinalPosition: 4, dataType: 'timestamptz', nativeType: 'postgres:timestamptz',
        rawDataType: 'timestamp with time zone', udtName: 'timestamptz', nullable: false,
        isIdentity: false, isSerial: false, isPrimaryKey: false },
    ],
    primaryKey: ['id'],
    identityColumn: 'id',
  };
}

const SNAPSHOT_TABLE: any = {
  resource: 'table',
  database: 'app_db',
  schema: 'public',
  table: { name: 'users', schema: 'public', database: 'app_db', tableType: 'BASE TABLE', estimatedRows: 500 },
  columns: [
    { name: 'id', ordinalPosition: 1, dataType: 'integer', nativeType: 'postgres:integer',
      rawDataType: 'integer', udtName: 'int4', nullable: false,
      isIdentity: true, isSerial: false, isPrimaryKey: true },
    { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'postgres:varchar',
      rawDataType: 'character varying', udtName: 'varchar', nullable: false,
      characterMaxLength: 255,
      isIdentity: false, isSerial: false, isPrimaryKey: false },
    { name: 'status', ordinalPosition: 3, dataType: 'varchar', nativeType: 'postgres:varchar',
      rawDataType: 'character varying', udtName: 'varchar', nullable: false,
      characterMaxLength: 20,
      isIdentity: false, isSerial: false, isPrimaryKey: false },
  ],
  primaryKey: ['id'],
  identityColumn: 'id',
};

const SNAPSHOT_QUERY: any = {
  resource: 'query',
  database: 'app_db',
  schema: 'public',
};

beforeEach(() => {
  mockGetTableSchema.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('postgresHandshakeAdapter — metadata', () => {
  it('service key is "postgres"', () => {
    expect(postgresHandshakeAdapter.service).toBe('postgres');
  });

  it('displayName is "PostgreSQL"', () => {
    expect(postgresHandshakeAdapter.displayName).toBe('PostgreSQL');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile — 4 mappable ops
// ════════════════════════════════════════════════════════════════════

describe('actionProfile — 4 mappable ops', () => {
  it.each([
    ['table', 'insert',  'reciprocal', 'externalId', false, true,  true,  false],
    ['table', 'update',  'outbound',   'externalId', true,  true,  false, false],
    ['table', 'select',  'inbound',    'insertOnly', false, false, true,  true ],
    ['query', 'execute', 'inbound',    'insertOnly', false, true,  true,  true ],
  ] as const)('%s:%s → contract=%s, identityKind=%s', (
    resource, operation, contract, identityKind,
    needsIdentity, hasOutbound, hasInbound, batchInbound,
  ) => {
    const p = postgresHandshakeAdapter.actionProfile(resource, operation);
    expect(p.service).toBe('postgres');
    expect(p.contract).toBe(contract);
    expect(p.identityKind).toBe(identityKind);
    expect(p.needsIdentity).toBe(needsIdentity);
    expect(p.hasOutbound).toBe(hasOutbound);
    expect(p.hasInbound).toBe(hasInbound);
    expect(p.batchInbound).toBe(batchInbound);
  });

  it('throws UnsupportedOperationError for unknown op', () => {
    expect(() => postgresHandshakeAdapter.actionProfile('table', 'merge'))
      .toThrow(UnsupportedOperationError);
    expect(() => postgresHandshakeAdapter.actionProfile('table', 'delete'))
      .toThrow(UnsupportedOperationError);
    expect(() => postgresHandshakeAdapter.actionProfile('table', 'upsert'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => postgresHandshakeAdapter.actionProfile('extension', 'install'))
      .toThrow(UnsupportedOperationError);
  });

  it('helper postgresIdentityKindFor matches profile', () => {
    expect(postgresIdentityKindFor('table', 'insert')).toBe('externalId');
    expect(postgresIdentityKindFor('table', 'select')).toBe('insertOnly');
    expect(postgresIdentityKindFor('query', 'execute')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native types catalog (46 = 6 system + 40 data)
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes catalog', () => {
  it('exposes 6 system + 42 data = 48 types', () => {
    const types = postgresHandshakeAdapter.nativeTypes();
    expect(types).toHaveLength(48);
    const system = types.filter((t) => t.systemField);
    const data   = types.filter((t) => !t.systemField);
    expect(system).toHaveLength(6);
    expect(data).toHaveLength(42);
  });

  it('returns deep clones (mutation-safe)', () => {
    const a = postgresHandshakeAdapter.nativeTypes();
    a[0]!.canonical = 'Boolean';
    const b = postgresHandshakeAdapter.nativeTypes();
    expect(b[0]!.canonical).not.toBe('Boolean');
  });

  it('all data types have canonical mapping (no null)', () => {
    const data = postgresHandshakeAdapter.nativeTypes().filter((t) => !t.systemField);
    for (const t of data) {
      expect(t.canonical).not.toBeNull();
    }
  });

  it('all types are writable (Fase 19 baseline)', () => {
    for (const t of postgresHandshakeAdapter.nativeTypes()) {
      expect(t.writable).toBe(true);
    }
  });
});

describe('nativeTypeToCanonical / canonicalToNativeType / isWritable', () => {
  it.each([
    ['postgres:smallint',         'Short'],
    ['postgres:integer',          'Integer'],
    ['postgres:bigint',           'Long'],
    ['postgres:decimal',          'Decimal'],
    ['postgres:numeric',          'Decimal'],
    ['postgres:real',             'Float'],
    ['postgres:double_precision', 'Double'],
    ['postgres:smallserial',      'Short'],
    ['postgres:serial',           'Integer'],
    ['postgres:bigserial',        'Long'],
    ['postgres:money',            'Decimal'],
    ['postgres:char',             'String'],
    ['postgres:varchar',          'String'],
    ['postgres:text',             'Text'],
    ['postgres:bytea',            'Binary'],
    ['postgres:date',             'Date'],
    ['postgres:time',             'Time'],
    ['postgres:timetz',           'Time'],
    ['postgres:timestamp',        'Timestamp'],
    ['postgres:timestamptz',      'Timestamp'],
    ['postgres:interval',         'String'],
    ['postgres:boolean',          'Boolean'],
    ['postgres:inet',             'String'],
    ['postgres:cidr',             'String'],
    ['postgres:macaddr',          'String'],
    ['postgres:macaddr8',         'String'],
    ['postgres:uuid',             'UUID'],
    ['postgres:json',             'Object'],
    ['postgres:jsonb',            'Object'],
    ['postgres:xml',              'Text'],
    ['postgres:bit',              'Binary'],
    ['postgres:varbit',           'Binary'],
    ['postgres:range',            'String'],
    ['postgres:multirange',       'String'],
    ['postgres:tsvector',         'Text'],
    ['postgres:tsquery',          'Text'],
    ['postgres:geometric',        'Geometry'],
    ['postgres:array',            'Array'],
    ['postgres:enum',             'Enum'],
    ['postgres:composite',        'Object'],
    ['postgres:geometry',         'Geometry'],
    ['postgres:vector',           'Vector'],
  ] as const)('%s → %s', (nativeType, expected) => {
    expect(postgresHandshakeAdapter.nativeTypeToCanonical(nativeType)).toBe(expected);
  });

  it('unknown native → null', () => {
    expect(postgresHandshakeAdapter.nativeTypeToCanonical('postgres:unknown')).toBeNull();
  });

  it.each([
    ['String',    'postgres:varchar'],
    ['Text',      'postgres:text'],
    ['Boolean',   'postgres:boolean'],
    ['Short',     'postgres:smallint'],
    ['Integer',   'postgres:integer'],
    ['Long',      'postgres:bigint'],
    ['Float',     'postgres:real'],
    ['Double',    'postgres:double_precision'],
    ['Decimal',   'postgres:numeric'],
    ['Date',      'postgres:date'],
    ['Time',      'postgres:time'],
    ['Timestamp', 'postgres:timestamptz'],     // prefer TZ-aware
    ['Object',    'postgres:jsonb'],            // prefer JSONB
    ['Array',     'postgres:array'],
    ['Enum',      'postgres:enum'],
    ['Binary',    'postgres:bytea'],
    ['UUID',      'postgres:uuid'],             // native UUID! not varchar
    ['Email',     'postgres:varchar'],
    ['URL',       'postgres:text'],
    ['Phone',     'postgres:varchar'],
    ['Vector',    'postgres:vector'],
    ['Geometry',  'postgres:geometry'],
  ] as const)('canonical %s → %s', (canonical, expected) => {
    expect(postgresHandshakeAdapter.canonicalToNativeType(canonical)).toBe(expected);
  });

  it.each([
    'GeoPoint', 'Geohash', 'Attachment', 'Media', 'TimeSeries',
  ] as const)('canonical %s → null (no Postgres equivalent)', (canonical) => {
    expect(postgresHandshakeAdapter.canonicalToNativeType(canonical)).toBeNull();
  });

  it('isWritable: known true, unknown false', () => {
    expect(postgresHandshakeAdapter.isWritable('postgres:varchar')).toBe(true);
    expect(postgresHandshakeAdapter.isWritable('postgres:jsonb')).toBe(true);
    expect(postgresHandshakeAdapter.isWritable('postgres:uuid')).toBe(true);
    expect(postgresHandshakeAdapter.isWritable('postgres:nope')).toBeFalsy();
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema — resource=table happy path (3-level chain)
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema — resource=table', () => {
  it('calls getTableSchema and produces serviceData with descriptors (3-level)', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeUsersTableSchema());

    const snap = await postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table',
      database: 'app_db',
      schema:   'public',
      table:    'users',
    });

    expect(snap.service).toBe('postgres');
    expect(snap.version).toBe('postgres15+');
    const data = snap.serviceData;
    expect(data.resource).toBe('table');
    expect(data.database).toBe('app_db');
    expect(data.schema).toBe('public');
    expect(data.table?.name).toBe('users');
    expect(data.table?.tableType).toBe('BASE TABLE');
    expect(data.table?.estimatedRows).toBe(500);
    expect(data.columns).toHaveLength(4);
    expect(data.primaryKey).toEqual(['id']);
    expect(data.identityColumn).toBe('id');

    // IDENTITY + ARRAY element type propagated
    expect(data.columns![0]!.isIdentity).toBe(true);
    expect(data.columns![2]!.dataType).toBe('array');
    expect(data.columns![2]!.arrayElementType).toBe('text');
  });

  it('omits identityColumn when no IDENTITY/SERIAL', async () => {
    mockGetTableSchema.mockResolvedValueOnce({
      ...makeUsersTableSchema(),
      identityColumn: undefined,
    } as any);

    const snap = await postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', database: 'app_db', schema: 'public', table: 'users',
    });
    expect(snap.serviceData.identityColumn).toBeUndefined();
  });

  it('throws SchemaDiscoveryError when getTableSchema fails', async () => {
    mockGetTableSchema.mockRejectedValueOnce(new Error('relation "ghost" does not exist'));

    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db', schema: 'public', table: 'ghost',
      }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('preserves underlying error in cause chain', async () => {
    const inner = new Error('28000: invalid_password');
    mockGetTableSchema.mockRejectedValueOnce(inner);

    try {
      await postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db', schema: 'public', table: 'users',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaDiscoveryError);
      expect((e as SchemaDiscoveryError).cause).toBe(inner);
    }
  });

  it('throws when missing schema for resource=table', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db', table: 'users',
      } as any),
    ).rejects.toThrow(/missing schema/);
  });

  it('throws when missing table for resource=table', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db', schema: 'public',
      } as any),
    ).rejects.toThrow(/missing table/);
  });

  it('rejects malicious schema name', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table',
        database: 'app_db',
        schema:   "schema'; DROP TABLE x; --",
        table:    'users',
      }),
    ).rejects.toThrow(/invalid schema name/);
  });
});

describe('discoverSchema — resource=query', () => {
  it('does not call getTableSchema and stores database + schema only', async () => {
    const snap = await postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'query', database: 'app_db', schema: 'public',
    });

    expect(mockGetTableSchema).not.toHaveBeenCalled();
    expect(snap.serviceData.resource).toBe('query');
    expect(snap.serviceData.database).toBe('app_db');
    expect(snap.serviceData.schema).toBe('public');
    expect(snap.serviceData.table).toBeUndefined();
    expect(snap.serviceData.columns).toBeUndefined();
  });

  it('schema is optional for query resource', async () => {
    const snap = await postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'query', database: 'app_db',
    });
    expect(snap.serviceData.schema).toBeUndefined();
  });
});

describe('discoverSchema — error handling', () => {
  it('throws when missing resource', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, { database: 'x' } as any),
    ).rejects.toThrow(/missing resource/);
  });

  it('throws when missing database', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'query' } as any),
    ).rejects.toThrow(/missing database/);
  });

  it('rejects malicious database name (injection guard)', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'query',
        database: "db'; DROP TABLE x; --",
      }),
    ).rejects.toThrow(/invalid database name/);
  });

  it('throws on unsupported resource', async () => {
    await expect(
      postgresHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'extension',
        database: 'app_db',
      }),
    ).rejects.toThrow(/unsupported resource/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:insert (RETURNING + $N numbered binds)
// ════════════════════════════════════════════════════════════════════

function buildInput(
  partial: Partial<AssembleRequestInput> & { profile: ActionProfile },
): AssembleRequestInput {
  return {
    serviceSchemaSnapshot: SNAPSHOT_TABLE,
    resolvedOutbound:      {},
    identity:              { kind: 'none' } as ResolvedIdentity,
    ...partial,
  };
}

describe('assembleRequest — table:insert', () => {
  const profile = postgresHandshakeAdapter.actionProfile('table', 'insert');

  it('builds parametrized INSERT with $N binds + RETURNING clause', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { email: 'alice@x.com', status: 'active' },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.database).toBe('app_db');
    expect(out.schema).toBe('public');
    expect(out.table).toBe('users');
    expect(out.identityColumn).toBe('id');
    expect(out.returningColumn).toBe('id');
    expect(out.primaryKey).toBe('id');

    expect(out.sql).toBe(
      'INSERT INTO "public"."users" ("email", "status") VALUES ($1, $2) RETURNING "id"',
    );
    expect(out.parameters).toEqual(['alice@x.com', 'active']);
  });

  it('excludes IDENTITY column even when user binds it', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { id: 999, email: 'a@b.com' },
    }));

    expect(out.parameters).toEqual(['a@b.com']);
    expect(out.sql).toBe(
      'INSERT INTO "public"."users" ("email") VALUES ($1) RETURNING "id"',
    );
  });

  it('excludes SERIAL column (legacy) just like IDENTITY', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: 'id',  // SERIAL counts as identity in adapter
      columns: [
        { name: 'id', ordinalPosition: 1, dataType: 'integer', nativeType: 'postgres:integer',
          rawDataType: 'integer', udtName: 'int4', nullable: false,
          isIdentity: true, isSerial: true, isPrimaryKey: true },  // SERIAL legacy
        { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'postgres:varchar',
          rawDataType: 'character varying', udtName: 'varchar', nullable: false,
          isIdentity: false, isSerial: false, isPrimaryKey: false },
      ],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { id: 999, email: 'a@b.com' },
    }));
    expect(out.parameters).toEqual(['a@b.com']);
    expect(out.sql).toContain('RETURNING "id"');
  });

  it('uses single-PK as RETURNING fallback when no IDENTITY', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey: ['sku'],
      columns: [
        { name: 'sku', ordinalPosition: 1, dataType: 'varchar', nativeType: 'postgres:varchar',
          rawDataType: 'character varying', udtName: 'varchar', nullable: false,
          characterMaxLength: 50, isIdentity: false, isSerial: false, isPrimaryKey: true },
        { name: 'title', ordinalPosition: 2, dataType: 'varchar', nativeType: 'postgres:varchar',
          rawDataType: 'character varying', udtName: 'varchar', nullable: false,
          characterMaxLength: 255, isIdentity: false, isSerial: false, isPrimaryKey: false },
      ],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { sku: 'ABC-123', title: 'Widget' },
    }));

    expect(out.identityColumn).toBeUndefined();
    expect(out.returningColumn).toBe('sku');
    expect(out.primaryKey).toBe('sku');
    expect(out.sql).toContain('RETURNING "sku"');
    expect(out.parameters).toEqual(['ABC-123', 'Widget']);
  });

  it('omits RETURNING when no IDENTITY and no single-PK', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey: [],
      columns: [{
        name: 'name', ordinalPosition: 1, dataType: 'varchar', nativeType: 'postgres:varchar',
        rawDataType: 'character varying', udtName: 'varchar', nullable: false,
        characterMaxLength: 100, isIdentity: false, isSerial: false, isPrimaryKey: false,
      }],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { name: 'Foo' },
    }));

    expect(out.returningColumn).toBeUndefined();
    expect(out.sql).not.toContain('RETURNING');
    expect(out.sql).toBe('INSERT INTO "public"."users" ("name") VALUES ($1)');
  });

  it('omits RETURNING for composite PK', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey: ['order_id', 'line_no'],
      columns: [
        { name: 'order_id', ordinalPosition: 1, dataType: 'integer', nativeType: 'postgres:integer',
          rawDataType: 'integer', udtName: 'int4', nullable: false,
          isIdentity: false, isSerial: false, isPrimaryKey: true },
        { name: 'line_no', ordinalPosition: 2, dataType: 'integer', nativeType: 'postgres:integer',
          rawDataType: 'integer', udtName: 'int4', nullable: false,
          isIdentity: false, isSerial: false, isPrimaryKey: true },
        { name: 'qty', ordinalPosition: 3, dataType: 'numeric', nativeType: 'postgres:numeric',
          rawDataType: 'numeric', udtName: 'numeric', nullable: false,
          isIdentity: false, isSerial: false, isPrimaryKey: false },
      ],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { order_id: 1, line_no: 1, qty: 5 },
    }));
    expect(out.returningColumn).toBeUndefined();
    expect(out.sql).not.toContain('RETURNING');
  });

  it('filters body to columns in snapshot (drift safety)', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { email: 'a@b.com', GHOST_COL: 'should-drop', status: 'active' },
    }));

    expect(out.parameters).toEqual(['a@b.com', 'active']);
    expect(out.sql).toContain('("email", "status")');
    expect(out.sql).not.toContain('GHOST_COL');
  });

  it('strips system fields from body (database, schema, table, query, cursor, limit, offset)', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: {
        email: 'X', database: 'override', schema: 'override', table: 'override',
        cursor: 'over', limit: 50, offset: 10,
      },
    }));

    expect(out.database).toBe('app_db');
    expect(out.schema).toBe('public');
    expect(out.table).toBe('users');
    expect(out.parameters).toEqual(['X']);
  });

  it('escapes column names with double-quotes (case-preserved)', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey: [],
      columns: [{
        name: 'MyColumn"name', ordinalPosition: 1, dataType: 'varchar', nativeType: 'postgres:varchar',
        rawDataType: 'character varying', udtName: 'varchar', nullable: false,
        characterMaxLength: 50, isIdentity: false, isSerial: false, isPrimaryKey: false,
      }],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { 'MyColumn"name': 'X' },
    }));

    // Case preserved + double-quote escaped with `""` doubling
    expect(out.sql).toContain('"MyColumn""name"');
  });

  it('throws when no valid column bindings', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { GHOST_A: 1, GHOST_B: 2 },
      })),
    ).toThrow(/no valid column bindings/);
  });

  it('throws when snapshot missing table', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { resource: 'table', database: 'x', schema: 's' },
      })),
    ).toThrow(/missing table/);
  });

  it('throws when snapshot missing schema', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { resource: 'table', database: 'x', table: { name: 'y', schema: 'z', database: 'x', tableType: 'BASE TABLE' } },
      })),
    ).toThrow(/missing schema/);
  });

  it('rejects unknown nativeType binding', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { email: 'X' },
        outboundBindings: [
          { serviceField: 'email', serviceNativeType: 'postgres:imaginary', required: false },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('rejects object value for text-class native (varchar/text/xml)', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { email: { foo: 'bar' } },
        outboundBindings: [
          { serviceField: 'email', serviceNativeType: 'postgres:varchar', required: false },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });

  it('allows object value for jsonb (non-text, native)', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey: [],
      columns: [{
        name: 'payload', ordinalPosition: 1, dataType: 'jsonb', nativeType: 'postgres:jsonb',
        rawDataType: 'jsonb', udtName: 'jsonb', nullable: true,
        isIdentity: false, isSerial: false, isPrimaryKey: false,
      }],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { payload: { foo: 'bar' } },
      outboundBindings: [
        { serviceField: 'payload', serviceNativeType: 'postgres:jsonb', required: false },
      ],
    }));
    expect(out.parameters).toEqual([{ foo: 'bar' }]);
  });

  it('allows array value for postgres:array native', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey: [],
      columns: [{
        name: 'tags', ordinalPosition: 1, dataType: 'array', nativeType: 'postgres:array',
        rawDataType: 'ARRAY', udtName: '_text', nullable: true,
        arrayElementType: 'text',
        isIdentity: false, isSerial: false, isPrimaryKey: false,
      }],
    };
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { tags: ['a', 'b', 'c'] },
      outboundBindings: [
        { serviceField: 'tags', serviceNativeType: 'postgres:array', required: false },
      ],
    }));
    expect(out.parameters).toEqual([['a', 'b', 'c']]);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — table:update', () => {
  const profile = postgresHandshakeAdapter.actionProfile('table', 'update');

  it('builds parametrized UPDATE SET ... WHERE pk = $N', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '42', serviceField: 'id' },
      resolvedOutbound: { email: 'new@x.com', status: 'closed' },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.primaryKey).toBe('id');
    expect(out.sql).toBe(
      'UPDATE "public"."users" SET "email" = $1, "status" = $2 WHERE "id" = $3',
    );
    expect(out.parameters).toEqual(['new@x.com', 'closed', '42']);
  });

  it('coerces numeric pk identity', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: 42, serviceField: 'id' },
      resolvedOutbound: { email: 'X' },
    }));
    expect((out.parameters as unknown[])[1]).toBe(42);
  });

  it('excludes PK column from SET clause', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '1', serviceField: 'id' },
      resolvedOutbound: { id: 'should-be-ignored', email: 'X' },
    }));
    expect(out.sql).toContain('SET "email" = $1');
    expect(out.sql).not.toContain('SET "id"');
    expect(out.parameters).toEqual(['X', '1']);
  });

  it('throws when identity is not externalId', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'insertOnly' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/requires externalId identity/);
  });

  it('throws when identity.value is empty', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '', serviceField: 'id' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/identity.value is empty/);
  });

  it('throws when no SET column bindings', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '1', serviceField: 'id' },
        resolvedOutbound: {},
      })),
    ).toThrow(/no valid SET column bindings/);
  });

  it('throws when snapshot has no PK', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { ...SNAPSHOT_TABLE, primaryKey: [] },
        identity: { kind: 'externalId', value: '1', serviceField: 'id' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/no primary key/);
  });

  it('throws when composite PK (Fase 19 limitation)', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { ...SNAPSHOT_TABLE, primaryKey: ['order_id', 'line_no'] },
        identity: { kind: 'externalId', value: '1', serviceField: 'order_id' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/composite primary key/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:select (LIMIT/OFFSET pagination)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — table:select', () => {
  const profile = postgresHandshakeAdapter.actionProfile('table', 'select');

  it('builds SELECT * FROM table LIMIT $1 OFFSET $2 default offset=0, limit=100', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({ profile }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.sql).toBe('SELECT * FROM "public"."users" LIMIT $1 OFFSET $2');
    expect(out.parameters).toEqual([100, 0]);
    expect(out.limit).toBe(100);
    expect(out.offset).toBe(0);
    expect(out.singlePage).toBe(true);
  });

  it('respects user-provided limit', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { limit: 500 },
    }));
    expect(out.limit).toBe(500);
    expect(out.parameters).toEqual([500, 0]);
  });

  it('decodes cursor and applies offset', () => {
    const cursor = encodeCursor({ k: 'offset', v: 200 });
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: cursor,
    }));
    expect(out.offset).toBe(200);
    expect(out.parameters).toEqual([100, 200]);
  });

  it('ignores invalid cursor (offset stays 0)', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: 'not-json',
    }));
    expect(out.offset).toBe(0);
  });

  it('ignores cross-service cursor (s != postgres)', () => {
    const oracleCursor = JSON.stringify({ k: 'offset', v: 100, s: 'oracle' });
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: oracleCursor,
    }));
    expect(out.offset).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — query:execute
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — query:execute', () => {
  const profile = postgresHandshakeAdapter.actionProfile('query', 'execute');

  it('builds parametrized query with $N from outbound bindings', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: {
        query: 'SELECT * FROM users WHERE active = $1 AND created_at > $2',
        active: true,
        since:  '2026-01-01',
      },
      outboundBindings: [
        { serviceField: 'query',  serviceNativeType: 'postgres:query',       required: true },
        { serviceField: 'active', serviceNativeType: 'postgres:boolean',     required: true },
        { serviceField: 'since',  serviceNativeType: 'postgres:timestamptz', required: true },
      ],
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.singlePage).toBe(true);
    expect(out.sql).toBe('SELECT * FROM users WHERE active = $1 AND created_at > $2');
    expect(out.parameters).toEqual([true, '2026-01-01']);
  });

  it('falls back to insertion order when outboundBindings absent', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: {
        query: 'SELECT 1 WHERE a = $1 AND b = $2',
        a: 'first',
        b: 'second',
      },
    }));
    expect(out.parameters).toEqual(['first', 'second']);
  });

  it('runs SQL injection guard — rejects DROP', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'DROP TABLE users' },
      })),
    ).toThrow(/blocked .+ keyword/);
  });

  it('runs guard — rejects multi-statement `;` (CRITICAL — pg allows by default)', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'SELECT 1; SELECT 2' },
      })),
    ).toThrow(/separator/);
  });

  it('runs guard — rejects COPY ... FROM PROGRAM (RCE — Postgres-unique)', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: "COPY t FROM PROGRAM 'whoami'" },
      })),
    ).toThrow(/COPY FROM PROGRAM/);
  });

  it('runs guard — rejects CREATE EXTENSION', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'CREATE EXTENSION plpython3u' },
      })),
    ).toThrow(/CREATE EXTENSION|CREATE/);
  });

  it('runs guard — rejects pg_read_file', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: "SELECT pg_read_file('/etc/passwd')" },
      })),
    ).toThrow(/pg_read_file/);
  });

  it('runs guard — rejects dblink', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: "SELECT * FROM dblink('host=evil', 'SELECT 1') AS t(x int)" },
      })),
    ).toThrow(/dblink/);
  });

  it('runs guard — rejects line comment `--`', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'SELECT 1 -- evil' },
      })),
    ).toThrow(/comment markers/);
  });

  it('runs guard — rejects DO anonymous PL/pgSQL block', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'DO $$ BEGIN PERFORM 1 END $$' },
      })),
    ).toThrow(/DO anonymous block/);
  });

  it('throws when query missing', () => {
    expect(() =>
      postgresHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: {},
      })),
    ).toThrow(/'query' system field is required/);
  });

  it('does NOT auto-inject limit/offset (raw query owners pagination)', () => {
    const out = postgresHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: { query: 'SELECT 1' },
    }));
    expect(out.parameters).toEqual([]);
    expect((out as any).limit).toBeUndefined();
    expect((out as any).offset).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — table:insert (Path A via rows[0][returningCol])
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — table:insert', () => {
  const profile = postgresHandshakeAdapter.actionProfile('table', 'insert');

  it('captures externalId from rows[0][returningColumn] (cleaner than Oracle outBinds)', () => {
    const raw = {
      rows: [{ id: 42, email: 'alice@x.com' }],
      rowCount: 1,
      returningColumn: 'id',
    };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toEqual({ externalId: '42' });
    expect(items[0]!.fields._externalId).toBe('42');
    expect(items[0]!.fields._rowsAffected).toBe(1);
    // ALL RETURNING columns surfaced
    expect(items[0]!.fields.id).toBe(42);
    expect(items[0]!.fields.email).toBe('alice@x.com');
  });

  it('handles envelope shape {success, data}', () => {
    const raw = {
      success: true,
      data: { rows: [{ id: 5 }], rowCount: 1, returningColumn: 'id' },
    };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toEqual({ externalId: '5' });
  });

  it('handles BigInt-as-string externalId (BIGSERIAL beyond MAX_SAFE_INTEGER)', () => {
    const raw = {
      rows: [{ id: '9007199254740993' }],
      rowCount: 1,
      returningColumn: 'id',
    };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toEqual({ externalId: '9007199254740993' });
  });

  it('falls back to first row key when returningColumn missing', () => {
    const raw = {
      rows: [{ sku: 'ABC-123' }],
      rowCount: 1,
      // no returningColumn
    };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    // first key fallback: id (try) → not present → first key
    expect(items[0]!.identity).toEqual({ externalId: 'ABC-123' });
  });

  it('returns null identity when no rows returned (no IDENTITY/PK table)', () => {
    const raw = { rowCount: 1 };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields._rowsAffected).toBe(1);
  });

  it('returns null identity when rows[0] has null returningColumn value', () => {
    const raw = {
      rows: [{ id: null }],
      rowCount: 1,
      returningColumn: 'id',
    };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toBeNull();
  });

  it('returns empty when rawResponse null', () => {
    expect(postgresHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
  });
});

describe('parseResponse — table:update', () => {
  const profile = postgresHandshakeAdapter.actionProfile('table', 'update');

  it('surfaces rowCount from pg', () => {
    const raw = { rowCount: 3 };
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields._rowsAffected).toBe(3);
    expect(items[0]!.identity).toBeNull();
  });

  it('handles missing rowCount (defensive)', () => {
    const raw = {};
    const items = postgresHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.fields._rowsAffected).toBeUndefined();
  });
});

describe('parseResponse — table:select / query:execute', () => {
  const selectProfile = postgresHandshakeAdapter.actionProfile('table', 'select');
  const execProfile   = postgresHandshakeAdapter.actionProfile('query', 'execute');

  it('flattens rows from inner.rows (pg native shape)', () => {
    const raw = {
      rows: [
        { id: 1, email: 'a@x.com' },
        { id: 2, email: 'b@x.com' },
      ],
    };
    const items = postgresHandshakeAdapter.parseResponse(raw, selectProfile);

    expect(items).toHaveLength(2);
    expect(items[0]!.fields).toEqual({ id: 1, email: 'a@x.com' });
    expect(items[0]!.identity).toBeNull();
  });

  it('handles direct array (no envelope)', () => {
    const raw = [{ id: 1, email: 'a@x.com' }];
    const items = postgresHandshakeAdapter.parseResponse(raw, execProfile);
    expect(items).toHaveLength(1);
  });

  it('handles {success, data: {rows}} envelope', () => {
    const raw = { success: true, data: { rows: [{ id: 1 }] } };
    const items = postgresHandshakeAdapter.parseResponse(raw, selectProfile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields.id).toBe(1);
  });

  it('falls back to recordset key (legacy executor shape compat)', () => {
    const raw = { recordset: [{ id: 1 }] };
    const items = postgresHandshakeAdapter.parseResponse(raw, execProfile);
    expect(items).toHaveLength(1);
  });

  it('returns empty when rows missing', () => {
    expect(postgresHandshakeAdapter.parseResponse({ rows: undefined }, execProfile)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  const batchProfile  = postgresHandshakeAdapter.actionProfile('table', 'select');
  const singleProfile = postgresHandshakeAdapter.actionProfile('table', 'insert');

  it('encodes meta.nextOffset as cursor (s: postgres)', () => {
    const raw = {
      data: { rows: [], rowCount: 100 },
      meta: { nextOffset: 100 },
    };
    const token = postgresHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.k).toBe('offset');
    expect(decoded?.v).toBe(100);
    expect(decoded?.s).toBe('postgres');
  });

  it('falls back to inner.nextOffset when meta absent', () => {
    const raw = { rows: [], nextOffset: 50 };
    const token = postgresHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(decodeCursor(token!)?.v).toBe(50);
  });

  it('returns null when no nextOffset', () => {
    expect(postgresHandshakeAdapter.extractContinuationToken!({ rows: [] }, batchProfile)).toBeNull();
  });

  it('returns null for non-batch profile (insert)', () => {
    const raw = { meta: { nextOffset: 100 } };
    expect(postgresHandshakeAdapter.extractContinuationToken!(raw, singleProfile)).toBeNull();
  });

  it('rejects negative nextOffset', () => {
    const raw = { meta: { nextOffset: -1 } };
    expect(postgresHandshakeAdapter.extractContinuationToken!(raw, batchProfile)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// cursor encoding (service discriminator)
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trips offset', () => {
    const enc = encodeCursor({ k: 'offset', v: 500 });
    const dec = decodeCursor(enc);
    expect(dec?.k).toBe('offset');
    expect(dec?.v).toBe(500);
    expect(dec?.s).toBe('postgres');
  });

  it('hardcodes s="postgres" inside encode', () => {
    const enc = encodeCursor({ k: 'offset', v: 0 });
    const obj = JSON.parse(enc);
    expect(obj.s).toBe('postgres');
  });

  it('rejects non-postgres cursors (cross-service replay defense)', () => {
    const oracleCursor = JSON.stringify({ k: 'offset', v: 100, s: 'oracle' });
    expect(decodeCursor(oracleCursor)).toBeNull();

    const mysqlCursor = JSON.stringify({ k: 'offset', v: 100, s: 'mysql' });
    expect(decodeCursor(mysqlCursor)).toBeNull();

    const mssqlCursor = JSON.stringify({ k: 'offset', v: 100, s: 'mssql' });
    expect(decodeCursor(mssqlCursor)).toBeNull();
  });

  it('rejects unknown kind', () => {
    const wrong = JSON.stringify({ k: 'keyset', v: 100, s: 'postgres' });
    expect(decodeCursor(wrong)).toBeNull();
  });

  it('rejects negative offset', () => {
    const wrong = JSON.stringify({ k: 'offset', v: -1, s: 'postgres' });
    expect(decodeCursor(wrong)).toBeNull();
  });

  it('rejects malformed JSON', () => {
    expect(decodeCursor('not-json')).toBeNull();
  });

  it('rejects empty/non-string tokens', () => {
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor(null)).toBeNull();
    expect(decodeCursor(42)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// auto-registration (side-effect)
// ════════════════════════════════════════════════════════════════════

describe('auto-registration', () => {
  it('adapter is registered in the registry on import', async () => {
    const { getAdapter } = await import('./registry');
    const found = getAdapter('postgres');
    expect(found).toBe(postgresHandshakeAdapter);
  });
});
