// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/mysql.test.ts — Fase 17.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/mysql/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/mysql/schema')
  >('@/lib/services/mysql/schema');
  return {
    ...actual,
    getTableSchema: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  mysqlHandshakeAdapter,
  mysqlIdentityKindFor,
} from './mysql';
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
  type MysqlTableSchema,
} from '@/lib/services/mysql/schema';

const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  host: 'mysql.example.com',
  database: 'app_db',
  user: 'app',
  password: 'secret',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeUsersTableSchema(): MysqlTableSchema {
  return {
    database: 'app_db',
    table:    { name: 'users', database: 'app_db', tableType: 'BASE TABLE' },
    columns: [
      { name: 'id',         ordinalPosition: 1, dataType: 'int',
        nativeType: 'mysql:int', nullable: false,
        columnType: 'int(11) unsigned', unsigned: true,
        numericPrecision: 10, numericScale: 0,
        isAutoIncrement: true, isPrimaryKey: true },
      { name: 'email',      ordinalPosition: 2, dataType: 'varchar',
        nativeType: 'mysql:varchar', nullable: false,
        columnType: 'varchar(255)', unsigned: false,
        characterMaxLength: 255,
        isAutoIncrement: false, isPrimaryKey: false },
      { name: 'status',     ordinalPosition: 3, dataType: 'enum',
        nativeType: 'mysql:enum', nullable: false,
        columnType: "enum('active','pending','closed')", unsigned: false,
        isAutoIncrement: false, isPrimaryKey: false,
        enumValues: ['active', 'pending', 'closed'] },
      { name: 'created_at', ordinalPosition: 4, dataType: 'datetime',
        nativeType: 'mysql:datetime', nullable: false,
        columnType: 'datetime', unsigned: false,
        isAutoIncrement: false, isPrimaryKey: false },
    ],
    primaryKey:          ['id'],
    autoIncrementColumn: 'id',
  };
}

const SNAPSHOT_TABLE: any = {
  resource: 'table',
  database: 'app_db',
  table:    { name: 'users', database: 'app_db', tableType: 'BASE TABLE' },
  columns: [
    { name: 'id',         ordinalPosition: 1, dataType: 'int',      nativeType: 'mysql:int',
      nullable: false, columnType: 'int(11) unsigned', unsigned: true,
      isAutoIncrement: true,  isPrimaryKey: true },
    { name: 'email',      ordinalPosition: 2, dataType: 'varchar',  nativeType: 'mysql:varchar',
      nullable: false, columnType: 'varchar(255)', unsigned: false,
      characterMaxLength: 255, isAutoIncrement: false, isPrimaryKey: false },
    { name: 'status',     ordinalPosition: 3, dataType: 'enum',     nativeType: 'mysql:enum',
      nullable: false, columnType: "enum('active','pending','closed')", unsigned: false,
      isAutoIncrement: false, isPrimaryKey: false,
      enumValues: ['active', 'pending', 'closed'] },
    { name: 'created_at', ordinalPosition: 4, dataType: 'datetime', nativeType: 'mysql:datetime',
      nullable: false, columnType: 'datetime', unsigned: false,
      isAutoIncrement: false, isPrimaryKey: false },
  ],
  primaryKey:          ['id'],
  autoIncrementColumn: 'id',
};

const SNAPSHOT_QUERY: any = {
  resource: 'query',
  database: 'app_db',
};

beforeEach(() => {
  mockGetTableSchema.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('mysqlHandshakeAdapter — metadata', () => {
  it('service key is "mysql"', () => {
    expect(mysqlHandshakeAdapter.service).toBe('mysql');
  });

  it('displayName is "MySQL"', () => {
    expect(mysqlHandshakeAdapter.displayName).toBe('MySQL');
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
    const p = mysqlHandshakeAdapter.actionProfile(resource, operation);
    expect(p.service).toBe('mysql');
    expect(p.contract).toBe(contract);
    expect(p.identityKind).toBe(identityKind);
    expect(p.needsIdentity).toBe(needsIdentity);
    expect(p.hasOutbound).toBe(hasOutbound);
    expect(p.hasInbound).toBe(hasInbound);
    expect(p.batchInbound).toBe(batchInbound);
  });

  it('throws UnsupportedOperationError for unknown op', () => {
    expect(() => mysqlHandshakeAdapter.actionProfile('table', 'merge'))
      .toThrow(UnsupportedOperationError);
    expect(() => mysqlHandshakeAdapter.actionProfile('table', 'delete'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => mysqlHandshakeAdapter.actionProfile('procedure', 'execute'))
      .toThrow(UnsupportedOperationError);
  });

  it('helper mysqlIdentityKindFor matches profile', () => {
    expect(mysqlIdentityKindFor('table', 'insert')).toBe('externalId');
    expect(mysqlIdentityKindFor('table', 'select')).toBe('insertOnly');
    expect(mysqlIdentityKindFor('query', 'execute')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native types catalog (38)
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes catalog', () => {
  it('exposes 6 system + 32 data = 38 types', () => {
    const types = mysqlHandshakeAdapter.nativeTypes();
    expect(types).toHaveLength(38);
    const system = types.filter((t) => t.systemField);
    const data   = types.filter((t) => !t.systemField);
    expect(system).toHaveLength(6);
    expect(data).toHaveLength(32);
  });

  it('returns deep clones (mutation-safe)', () => {
    const a = mysqlHandshakeAdapter.nativeTypes();
    a[0]!.canonical = 'Boolean';
    const b = mysqlHandshakeAdapter.nativeTypes();
    expect(b[0]!.canonical).not.toBe('Boolean');
  });

  it('all data types have canonical mapping (no null)', () => {
    const data = mysqlHandshakeAdapter.nativeTypes().filter((t) => !t.systemField);
    for (const t of data) {
      expect(t.canonical).not.toBeNull();
    }
  });

  it('all types are writable (Fase 17 baseline)', () => {
    for (const t of mysqlHandshakeAdapter.nativeTypes()) {
      expect(t.writable).toBe(true);
    }
  });
});

describe('nativeTypeToCanonical / canonicalToNativeType / isWritable', () => {
  it.each([
    ['mysql:tinyint',    'Short'],
    ['mysql:smallint',   'Short'],
    ['mysql:mediumint',  'Integer'],
    ['mysql:int',        'Integer'],
    ['mysql:bigint',     'Long'],
    ['mysql:decimal',    'Decimal'],
    ['mysql:float',      'Float'],
    ['mysql:double',     'Double'],
    ['mysql:varchar',    'String'],
    ['mysql:text',       'Text'],
    ['mysql:longtext',   'Text'],
    ['mysql:varbinary',  'Binary'],
    ['mysql:longblob',   'Binary'],
    ['mysql:date',       'Date'],
    ['mysql:datetime',   'Timestamp'],
    ['mysql:timestamp',  'Timestamp'],
    ['mysql:bit',        'Boolean'],
    ['mysql:boolean',    'Boolean'],
    ['mysql:enum',       'String'],
    ['mysql:set',        'String'],
    ['mysql:json',       'Text'],
    ['mysql:geometry',   'String'],
  ] as const)('%s → %s', (nativeType, expected) => {
    expect(mysqlHandshakeAdapter.nativeTypeToCanonical(nativeType)).toBe(expected);
  });

  it('unknown native → null', () => {
    expect(mysqlHandshakeAdapter.nativeTypeToCanonical('mysql:unknown')).toBeNull();
  });

  it.each([
    ['String',    'mysql:varchar'],
    ['Text',      'mysql:text'],
    ['Boolean',   'mysql:boolean'],
    ['Integer',   'mysql:int'],
    ['Long',      'mysql:bigint'],
    ['Decimal',   'mysql:decimal'],
    ['Date',      'mysql:date'],
    ['Timestamp', 'mysql:datetime'],
    ['Object',    'mysql:json'],
    ['Array',     'mysql:json'],
    ['Enum',      'mysql:enum'],
    ['Binary',    'mysql:varbinary'],
  ] as const)('canonical %s → %s', (canonical, expected) => {
    expect(mysqlHandshakeAdapter.canonicalToNativeType(canonical)).toBe(expected);
  });

  it('canonical Vector → null', () => {
    expect(mysqlHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
  });

  it('isWritable: known true, unknown false', () => {
    expect(mysqlHandshakeAdapter.isWritable('mysql:varchar')).toBe(true);
    expect(mysqlHandshakeAdapter.isWritable('mysql:nope')).toBeFalsy();
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema — resource=table happy path
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema — resource=table', () => {
  it('calls getTableSchema and produces serviceData with descriptors', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeUsersTableSchema());

    const snap = await mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table',
      database: 'app_db',
      table:    'users',
    });

    expect(snap.service).toBe('mysql');
    expect(snap.version).toBe('mysql8');
    const data = snap.serviceData;
    expect(data.resource).toBe('table');
    expect(data.database).toBe('app_db');
    expect(data.table?.name).toBe('users');
    expect(data.columns).toHaveLength(4);
    expect(data.primaryKey).toEqual(['id']);
    expect(data.autoIncrementColumn).toBe('id');

    // Auto increment + unsigned + ENUM values propagated
    expect(data.columns![0]!.isAutoIncrement).toBe(true);
    expect(data.columns![0]!.unsigned).toBe(true);
    expect(data.columns![2]!.enumValues).toEqual(['active', 'pending', 'closed']);
  });

  it('omits autoIncrementColumn when no AUTO_INCREMENT column', async () => {
    mockGetTableSchema.mockResolvedValueOnce({
      ...makeUsersTableSchema(),
      autoIncrementColumn: undefined,
    } as any);

    const snap = await mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table', database: 'app_db', table: 'users',
    });
    expect(snap.serviceData.autoIncrementColumn).toBeUndefined();
  });

  it('throws SchemaDiscoveryError when getTableSchema fails', async () => {
    mockGetTableSchema.mockRejectedValueOnce(new Error('Table not found'));

    await expect(
      mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db', table: 'ghost',
      }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('preserves underlying error in cause chain', async () => {
    const inner = new Error('Access denied');
    mockGetTableSchema.mockRejectedValueOnce(inner);

    try {
      await mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db', table: 'users',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaDiscoveryError);
      expect((e as SchemaDiscoveryError).cause).toBe(inner);
    }
  });

  it('throws when missing table for resource=table', async () => {
    await expect(
      mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table', database: 'app_db',
      } as any),
    ).rejects.toThrow(/missing table/);
  });
});

describe('discoverSchema — resource=query', () => {
  it('does not call getTableSchema and stores database only', async () => {
    const snap = await mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'query', database: 'app_db',
    });

    expect(mockGetTableSchema).not.toHaveBeenCalled();
    expect(snap.serviceData.resource).toBe('query');
    expect(snap.serviceData.database).toBe('app_db');
    expect(snap.serviceData.table).toBeUndefined();
    expect(snap.serviceData.columns).toBeUndefined();
  });
});

describe('discoverSchema — error handling', () => {
  it('throws when missing resource', async () => {
    await expect(
      mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, { database: 'x' } as any),
    ).rejects.toThrow(/missing resource/);
  });

  it('throws when missing database', async () => {
    await expect(
      mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'table' } as any),
    ).rejects.toThrow(/missing database/);
  });

  it('rejects malicious database name (injection guard)', async () => {
    await expect(
      mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'query',
        database: "db'; DROP TABLE x; --",
      }),
    ).rejects.toThrow(/invalid database name/);
  });

  it('throws on unsupported resource', async () => {
    await expect(
      mysqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'event',
        database: 'app_db',
      }),
    ).rejects.toThrow(/unsupported resource/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:insert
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
  const profile = mysqlHandshakeAdapter.actionProfile('table', 'insert');

  it('builds parametrized INSERT, AUTO_INCREMENT excluded, useExactFieldNames=true', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { email: 'alice@x.com', status: 'active' },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.database).toBe('app_db');
    expect(out.table).toBe('users');
    expect(out.autoIncrementColumn).toBe('id');
    expect(out.primaryKey).toBe('id');

    expect(out.sql).toBe(
      'INSERT INTO `app_db`.`users` (`email`, `status`) VALUES (?, ?)',
    );
    expect(out.parameters).toEqual(['alice@x.com', 'active']);
  });

  it('excludes AUTO_INCREMENT column even when user binds it (driver auto-populates)', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { id: 999, email: 'a@b.com' },  // user tries to bind id
    }));

    expect(out.parameters).toEqual(['a@b.com']);
    expect(out.sql).not.toContain('`id`');
    expect(out.sql).toBe('INSERT INTO `app_db`.`users` (`email`) VALUES (?)');
  });

  it('omits autoIncrementColumn from output when no AUTO_INCREMENT in snapshot', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      autoIncrementColumn: undefined,
      primaryKey:          ['sku'],
      columns: [{
        name: 'sku', ordinalPosition: 1, dataType: 'varchar', nativeType: 'mysql:varchar',
        nullable: false, columnType: 'varchar(50)', unsigned: false,
        isAutoIncrement: false, isPrimaryKey: true,
      }, {
        name: 'title', ordinalPosition: 2, dataType: 'varchar', nativeType: 'mysql:varchar',
        nullable: false, columnType: 'varchar(255)', unsigned: false,
        isAutoIncrement: false, isPrimaryKey: false,
      }],
    };
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { sku: 'ABC-123', title: 'Widget' },
    }));

    expect(out.autoIncrementColumn).toBeUndefined();
    expect(out.primaryKey).toBe('sku');
    expect(out.parameters).toEqual(['ABC-123', 'Widget']);
  });

  it('filters body to columns in snapshot (drift safety)', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { email: 'a@b.com', GhostColumn: 'should-drop', status: 'active' },
    }));

    expect(out.parameters).toEqual(['a@b.com', 'active']);
    expect(out.sql).toContain('(`email`, `status`)');
    expect(out.sql).not.toContain('GhostColumn');
  });

  it('strips system fields from body', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { email: 'X', database: 'override', table: 'override' },
    }));

    expect(out.database).toBe('app_db');
    expect(out.table).toBe('users');
    expect(out.parameters).toEqual(['X']);
  });

  it('escapes column names with backticks correctly', () => {
    const snap = {
      ...SNAPSHOT_TABLE,
      autoIncrementColumn: undefined,
      primaryKey: [],
      columns: [{
        name: 'weird`name', ordinalPosition: 1, dataType: 'varchar',
        nativeType: 'mysql:varchar', nullable: false,
        columnType: 'varchar(50)', unsigned: false,
        isAutoIncrement: false, isPrimaryKey: false,
      }],
    };
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snap,
      resolvedOutbound: { 'weird`name': 'X' },
    }));

    expect(out.sql).toContain('`weird``name`');  // doubled backtick escape
  });

  it('throws when no valid column bindings', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { GhostA: 1, GhostB: 2 },
      })),
    ).toThrow(/no valid column bindings/);
  });

  it('throws when snapshot missing table', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { resource: 'table', database: 'x' },
      })),
    ).toThrow(/missing table/);
  });

  it('rejects unknown nativeType binding', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { email: 'X' },
        outboundBindings: [
          { serviceField: 'email', serviceNativeType: 'mysql:imaginary', required: false },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('rejects object value for text-class native', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { email: { foo: 'bar' } },
        outboundBindings: [
          { serviceField: 'email', serviceNativeType: 'mysql:varchar', required: false },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — table:update', () => {
  const profile = mysqlHandshakeAdapter.actionProfile('table', 'update');

  it('builds parametrized UPDATE SET ... WHERE pk = ?', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '42', serviceField: 'id' },
      resolvedOutbound: { email: 'new@x.com', status: 'closed' },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.primaryKey).toBe('id');
    expect(out.sql).toBe(
      'UPDATE `app_db`.`users` SET `email` = ?, `status` = ? WHERE `id` = ?',
    );
    expect(out.parameters).toEqual(['new@x.com', 'closed', '42']);
  });

  it('coerces numeric pk identity', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: 42, serviceField: 'id' },
      resolvedOutbound: { email: 'X' },
    }));
    expect((out.parameters as unknown[])![1]).toBe(42);
  });

  it('excludes PK column from SET clause', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '1', serviceField: 'id' },
      resolvedOutbound: { id: 'should-be-ignored', email: 'X' },
    }));
    expect(out.sql).toContain('SET `email` = ?');
    expect(out.sql).not.toContain('SET `id`');
    expect(out.parameters).toEqual(['X', '1']);
  });

  it('throws when identity is not externalId', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'insertOnly' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/requires externalId identity/);
  });

  it('throws when identity.value is empty', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '', serviceField: 'id' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/identity.value is empty/);
  });

  it('throws when no SET column bindings', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '1', serviceField: 'id' },
        resolvedOutbound: {},
      })),
    ).toThrow(/no valid SET column bindings/);
  });

  it('throws when snapshot has no PK', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { ...SNAPSHOT_TABLE, primaryKey: [] },
        identity: { kind: 'externalId', value: '1', serviceField: 'id' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/no primary key/);
  });

  it('throws when composite PK (Fase 17 limitation)', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { ...SNAPSHOT_TABLE, primaryKey: ['order_id', 'line_item'] },
        identity: { kind: 'externalId', value: '1', serviceField: 'order_id' },
        resolvedOutbound: { email: 'X' },
      })),
    ).toThrow(/composite primary key/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:select
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — table:select', () => {
  const profile = mysqlHandshakeAdapter.actionProfile('table', 'select');

  it('builds SELECT * FROM table LIMIT ? OFFSET ? with default offset=0', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({ profile }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.sql).toBe('SELECT * FROM `app_db`.`users` LIMIT ? OFFSET ?');
    expect(out.parameters).toEqual([100, 0]);
    expect(out.limit).toBe(100);
    expect(out.offset).toBe(0);
    expect(out.singlePage).toBe(true);
  });

  it('respects user-provided limit', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { limit: 500 },
    }));
    expect(out.limit).toBe(500);
    expect(out.parameters).toEqual([500, 0]);
  });

  it('decodes cursor and applies offset', () => {
    const cursor = encodeCursor({ k: 'offset', v: 200 });
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: cursor,
    }));
    expect(out.offset).toBe(200);
    expect(out.parameters).toEqual([100, 200]);
  });

  it('ignores invalid cursor (offset stays 0)', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      continuationToken: 'not-json',
    }));
    expect(out.offset).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — query:execute
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — query:execute', () => {
  const profile = mysqlHandshakeAdapter.actionProfile('query', 'execute');

  it('builds parametrized query with positional `?` values from outbound bindings', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: {
        query: 'SELECT * FROM users WHERE active = ? AND created_at > ?',
        active: true,
        since:  '2026-01-01',
      },
      outboundBindings: [
        { serviceField: 'query',  serviceNativeType: 'mysql:query',   required: true },
        { serviceField: 'active', serviceNativeType: 'mysql:boolean', required: true },
        { serviceField: 'since',  serviceNativeType: 'mysql:datetime', required: true },
      ],
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.singlePage).toBe(true);
    expect(out.sql).toBe('SELECT * FROM users WHERE active = ? AND created_at > ?');
    expect(out.parameters).toEqual([true, '2026-01-01']);  // query system field excluded
  });

  it('falls back to insertion order when outboundBindings absent', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: {
        query: 'SELECT 1 WHERE a = ? AND b = ?',
        a: 'first',
        b: 'second',
      },
    }));
    expect(out.parameters).toEqual(['first', 'second']);
  });

  it('runs SQL injection guard — rejects DROP', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'DROP TABLE users' },
      })),
    ).toThrow(/blocked .+ keyword/);
  });

  it('runs guard — rejects LOAD_FILE (MySQL-specific)', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: "SELECT LOAD_FILE('/etc/passwd')" },
      })),
    ).toThrow(/LOAD_FILE/);
  });

  it('runs guard — rejects INTO OUTFILE', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: "SELECT * FROM users INTO OUTFILE '/tmp/x.csv'" },
      })),
    ).toThrow(/INTO OUTFILE/);
  });

  it('runs guard — rejects # comment (MySQL-specific)', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'SELECT 1 # evil' },
      })),
    ).toThrow(/comment markers/);
  });

  it('throws when query missing', () => {
    expect(() =>
      mysqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: {},
      })),
    ).toThrow(/'query' system field is required/);
  });

  it('does NOT auto-inject limit/offset (raw query owners pagination)', () => {
    const out = mysqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: { query: 'SELECT 1' },
    }));
    expect(out.parameters).toEqual([]);  // no auto __offset/__limit
    expect((out as any).limit).toBeUndefined();
    expect((out as any).offset).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — table:insert', () => {
  const profile = mysqlHandshakeAdapter.actionProfile('table', 'insert');

  it('captures externalId from result.insertId (Path A)', () => {
    const raw = { insertId: 42, affectedRows: 1 };
    const items = mysqlHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toEqual({ externalId: '42' });
    expect(items[0]!.fields._insertId).toBe(42);
    expect(items[0]!.fields._rowsAffected).toBe(1);
  });

  it('handles envelope shape {success, data}', () => {
    const raw = { success: true, data: { insertId: 5, affectedRows: 1 } };
    const items = mysqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toEqual({ externalId: '5' });
  });

  it('handles BigInt-like string insertId (mysql2 large IDs)', () => {
    const raw = { insertId: '9007199254740993', affectedRows: 1 };
    const items = mysqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toEqual({ externalId: '9007199254740993' });
    expect(items[0]!.fields._insertId).toBe('9007199254740993');
  });

  it('returns null identity when no insertId (no AUTO_INCREMENT table)', () => {
    const raw = { insertId: 0, affectedRows: 1 };
    const items = mysqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields._rowsAffected).toBe(1);
  });

  it('returns empty when rawResponse null', () => {
    expect(mysqlHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
  });
});

describe('parseResponse — table:update', () => {
  const profile = mysqlHandshakeAdapter.actionProfile('table', 'update');

  it('surfaces affectedRows + changedRows', () => {
    const raw = { affectedRows: 3, changedRows: 2 };
    const items = mysqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields._rowsAffected).toBe(3);
    expect(items[0]!.fields._changedRows).toBe(2);
    expect(items[0]!.identity).toBeNull();
  });

  it('handles missing changedRows (defensive)', () => {
    const raw = { affectedRows: 1 };
    const items = mysqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.fields._rowsAffected).toBe(1);
    expect(items[0]!.fields._changedRows).toBeUndefined();
  });
});

describe('parseResponse — table:select / query:execute', () => {
  const selectProfile = mysqlHandshakeAdapter.actionProfile('table', 'select');
  const execProfile   = mysqlHandshakeAdapter.actionProfile('query', 'execute');

  it('flattens recordset rows from inner.recordset', () => {
    const raw = {
      recordset: [
        { id: 1, email: 'a@x.com' },
        { id: 2, email: 'b@x.com' },
      ],
    };
    const items = mysqlHandshakeAdapter.parseResponse(raw, selectProfile);

    expect(items).toHaveLength(2);
    expect(items[0]!.fields).toEqual({ id: 1, email: 'a@x.com' });
    expect(items[0]!.identity).toBeNull();
  });

  it('handles direct array (no envelope recordset)', () => {
    const raw = [{ id: 1, email: 'a@x.com' }];
    const items = mysqlHandshakeAdapter.parseResponse(raw, execProfile);
    expect(items).toHaveLength(1);
  });

  it('handles {success, data: {recordset}} envelope', () => {
    const raw = { success: true, data: { recordset: [{ id: 1 }] } };
    const items = mysqlHandshakeAdapter.parseResponse(raw, selectProfile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields.id).toBe(1);
  });

  it('returns empty when recordset missing', () => {
    expect(mysqlHandshakeAdapter.parseResponse({ recordset: undefined }, execProfile)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  const batchProfile  = mysqlHandshakeAdapter.actionProfile('table', 'select');
  const singleProfile = mysqlHandshakeAdapter.actionProfile('table', 'insert');

  it('encodes meta.nextOffset as cursor (s: mysql)', () => {
    const raw = {
      data: { recordset: [], affectedRows: 100 },
      meta: { nextOffset: 100 },
    };
    const token = mysqlHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.k).toBe('offset');
    expect(decoded?.v).toBe(100);
    expect(decoded?.s).toBe('mysql');
  });

  it('falls back to inner.nextOffset when meta absent', () => {
    const raw = { recordset: [], nextOffset: 50 };
    const token = mysqlHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(decodeCursor(token!)?.v).toBe(50);
  });

  it('returns null when no nextOffset', () => {
    expect(mysqlHandshakeAdapter.extractContinuationToken!({ recordset: [] }, batchProfile)).toBeNull();
  });

  it('returns null for non-batch profile (insert)', () => {
    const raw = { meta: { nextOffset: 100 } };
    expect(mysqlHandshakeAdapter.extractContinuationToken!(raw, singleProfile)).toBeNull();
  });

  it('rejects negative nextOffset', () => {
    const raw = { meta: { nextOffset: -1 } };
    expect(mysqlHandshakeAdapter.extractContinuationToken!(raw, batchProfile)).toBeNull();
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
    expect(dec?.s).toBe('mysql');
  });

  it('hardcodes s="mysql" inside encode', () => {
    const enc = encodeCursor({ k: 'offset', v: 0 });
    const obj = JSON.parse(enc);
    expect(obj.s).toBe('mysql');
  });

  it('rejects non-mysql cursors (cross-service replay defense)', () => {
    const mssqlCursor = JSON.stringify({ k: 'offset', v: 100, s: 'mssql' });
    expect(decodeCursor(mssqlCursor)).toBeNull();

    const graphCursor = JSON.stringify({ n: 'X', v: 'graph' });
    expect(decodeCursor(graphCursor)).toBeNull();

    const postgresCursor = JSON.stringify({ k: 'offset', v: 100, s: 'postgres' });
    expect(decodeCursor(postgresCursor)).toBeNull();
  });

  it('rejects unknown kind', () => {
    const wrong = JSON.stringify({ k: 'keyset', v: 100, s: 'mysql' });
    expect(decodeCursor(wrong)).toBeNull();
  });

  it('rejects negative offset', () => {
    const wrong = JSON.stringify({ k: 'offset', v: -1, s: 'mysql' });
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
    const found = getAdapter('mysql');
    expect(found).toBe(mysqlHandshakeAdapter);
  });
});
