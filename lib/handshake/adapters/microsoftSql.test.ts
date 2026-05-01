// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/microsoftSql.test.ts — Fase 16.3
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock del schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/microsoftSql/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/microsoftSql/schema')
  >('@/lib/services/microsoftSql/schema');
  return {
    ...actual,
    getTableSchema: vi.fn(),
  };
});

import {
  decodeCursor,
  encodeCursor,
  mssqlHandshakeAdapter,
  mssqlIdentityKindFor,
  validateExecuteQuery,
} from './microsoftSql';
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
  type MssqlTableSchema,
} from '@/lib/services/microsoftSql/schema';

const mockGetTableSchema = getTableSchema as ReturnType<typeof vi.fn>;

const FAKE_CREDS: ServiceCredentials = {
  server: 'sql.example.com',
  database: 'master',
  user: 'app',
  password: 'secret',
};

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function makeCustomersTableSchema(): MssqlTableSchema {
  return {
    database: 'CustomerDB',
    schema:   'dbo',
    table:    { name: 'Customers', schema: 'dbo', tableType: 'BASE TABLE' },
    columns: [
      { name: 'Id',        ordinalPosition: 1, dataType: 'int',
        nativeType: 'mssql:int', nullable: false,
        numericPrecision: 10, numericScale: 0,
        isIdentity: true, isPrimaryKey: true },
      { name: 'Name',      ordinalPosition: 2, dataType: 'nvarchar',
        nativeType: 'mssql:nvarchar', nullable: false,
        characterMaxLength: 100,
        isIdentity: false, isPrimaryKey: false },
      { name: 'Email',     ordinalPosition: 3, dataType: 'nvarchar',
        nativeType: 'mssql:nvarchar', nullable: true,
        characterMaxLength: 255,
        isIdentity: false, isPrimaryKey: false },
      { name: 'CreatedAt', ordinalPosition: 4, dataType: 'datetime2',
        nativeType: 'mssql:datetime2', nullable: false,
        isIdentity: false, isPrimaryKey: false },
    ],
    primaryKey:     ['Id'],
    identityColumn: 'Id',
  };
}

const SNAPSHOT_TABLE: any = {
  resource: 'table',
  database: 'CustomerDB',
  schema:   'dbo',
  table:    { name: 'Customers', schema: 'dbo', tableType: 'BASE TABLE' },
  columns: [
    { name: 'Id',        ordinalPosition: 1, dataType: 'int',      nativeType: 'mssql:int',
      nullable: false, isIdentity: true,  isPrimaryKey: true },
    { name: 'Name',      ordinalPosition: 2, dataType: 'nvarchar', nativeType: 'mssql:nvarchar',
      nullable: false, isIdentity: false, isPrimaryKey: false },
    { name: 'Email',     ordinalPosition: 3, dataType: 'nvarchar', nativeType: 'mssql:nvarchar',
      nullable: true,  isIdentity: false, isPrimaryKey: false },
    { name: 'CreatedAt', ordinalPosition: 4, dataType: 'datetime2', nativeType: 'mssql:datetime2',
      nullable: false, isIdentity: false, isPrimaryKey: false },
  ],
  primaryKey:     ['Id'],
  identityColumn: 'Id',
};

const SNAPSHOT_QUERY: any = {
  resource: 'query',
  database: 'CustomerDB',
};

beforeEach(() => {
  mockGetTableSchema.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('mssqlHandshakeAdapter — metadata', () => {
  it('service key is "mssql"', () => {
    expect(mssqlHandshakeAdapter.service).toBe('mssql');
  });

  it('displayName is "Microsoft SQL Server"', () => {
    expect(mssqlHandshakeAdapter.displayName).toBe('Microsoft SQL Server');
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile — 3 mappable ops
// ════════════════════════════════════════════════════════════════════

describe('actionProfile — 3 mappable ops', () => {
  it.each([
    ['table', 'insert',  'reciprocal', 'externalId', false, true,  true,  false],
    ['table', 'update',  'outbound',   'externalId', true,  true,  false, false],
    ['query', 'execute', 'inbound',    'insertOnly', false, true,  true,  true ],
  ] as const)('%s:%s → contract=%s, identityKind=%s', (
    resource, operation, contract, identityKind,
    needsIdentity, hasOutbound, hasInbound, batchInbound,
  ) => {
    const p = mssqlHandshakeAdapter.actionProfile(resource, operation);
    expect(p.service).toBe('mssql');
    expect(p.contract).toBe(contract);
    expect(p.identityKind).toBe(identityKind);
    expect(p.needsIdentity).toBe(needsIdentity);
    expect(p.hasOutbound).toBe(hasOutbound);
    expect(p.hasInbound).toBe(hasInbound);
    expect(p.batchInbound).toBe(batchInbound);
  });

  it('throws UnsupportedOperationError for unknown op', () => {
    expect(() => mssqlHandshakeAdapter.actionProfile('table', 'merge'))
      .toThrow(UnsupportedOperationError);
    expect(() => mssqlHandshakeAdapter.actionProfile('table', 'delete'))
      .toThrow(UnsupportedOperationError);
  });

  it('throws UnsupportedOperationError for unknown resource', () => {
    expect(() => mssqlHandshakeAdapter.actionProfile('procedure', 'execute'))
      .toThrow(UnsupportedOperationError);
  });

  it('helper mssqlIdentityKindFor matches profile', () => {
    expect(mssqlIdentityKindFor('table', 'insert')).toBe('externalId');
    expect(mssqlIdentityKindFor('table', 'update')).toBe('externalId');
    expect(mssqlIdentityKindFor('query', 'execute')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native types catalog
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes catalog', () => {
  it('exposes 6 system-level + 29 data-cell types', () => {
    const types = mssqlHandshakeAdapter.nativeTypes();
    expect(types).toHaveLength(35);
    const system = types.filter((t) => t.systemField);
    const data   = types.filter((t) => !t.systemField);
    expect(system).toHaveLength(6);
    expect(data).toHaveLength(29);
  });

  it('returns deep clones (mutation-safe)', () => {
    const a = mssqlHandshakeAdapter.nativeTypes();
    a[0]!.canonical = 'Boolean';
    const b = mssqlHandshakeAdapter.nativeTypes();
    expect(b[0]!.canonical).not.toBe('Boolean');
  });

  it('all data types have canonical mapping (no null)', () => {
    const data = mssqlHandshakeAdapter.nativeTypes().filter((t) => !t.systemField);
    for (const t of data) {
      expect(t.canonical).not.toBeNull();
    }
  });

  it('all types are writable (Fase 16 baseline — calculated/rowversion deferred)', () => {
    for (const t of mssqlHandshakeAdapter.nativeTypes()) {
      expect(t.writable).toBe(true);
    }
  });
});

describe('nativeTypeToCanonical / canonicalToNativeType / isWritable', () => {
  it.each([
    ['mssql:int',              'Integer'],
    ['mssql:bigint',           'Long'],
    ['mssql:smallint',         'Short'],
    ['mssql:tinyint',          'Short'],
    ['mssql:decimal',          'Decimal'],
    ['mssql:numeric',          'Decimal'],
    ['mssql:money',            'Decimal'],
    ['mssql:smallmoney',       'Decimal'],
    ['mssql:float',            'Double'],
    ['mssql:real',             'Float'],
    ['mssql:nvarchar',         'String'],
    ['mssql:varchar',          'String'],
    ['mssql:text',             'Text'],
    ['mssql:ntext',            'Text'],
    ['mssql:date',             'Date'],
    ['mssql:time',             'Time'],
    ['mssql:datetime',         'Timestamp'],
    ['mssql:datetime2',        'Timestamp'],
    ['mssql:datetimeoffset',   'Timestamp'],
    ['mssql:bit',              'Boolean'],
    ['mssql:uniqueidentifier', 'UUID'],
    ['mssql:varbinary',        'Binary'],
    ['mssql:xml',              'Text'],
  ] as const)('%s → %s', (nativeType, expected) => {
    expect(mssqlHandshakeAdapter.nativeTypeToCanonical(nativeType)).toBe(expected);
  });

  it('unknown native → null', () => {
    expect(mssqlHandshakeAdapter.nativeTypeToCanonical('mssql:unknown')).toBeNull();
  });

  it.each([
    ['String',    'mssql:nvarchar'],
    ['Boolean',   'mssql:bit'],
    ['Integer',   'mssql:int'],
    ['Long',      'mssql:bigint'],
    ['Decimal',   'mssql:decimal'],
    ['Double',    'mssql:float'],
    ['Date',      'mssql:date'],
    ['Timestamp', 'mssql:datetime2'],
    ['UUID',      'mssql:uniqueidentifier'],
    ['Binary',    'mssql:varbinary'],
  ] as const)('canonical %s → %s', (canonical, expected) => {
    expect(mssqlHandshakeAdapter.canonicalToNativeType(canonical)).toBe(expected);
  });

  it('canonical Vector → null (no equivalent)', () => {
    expect(mssqlHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
  });

  it('isWritable: known types → true', () => {
    expect(mssqlHandshakeAdapter.isWritable('mssql:nvarchar')).toBe(true);
    expect(mssqlHandshakeAdapter.isWritable('mssql:int')).toBe(true);
  });

  it('isWritable: unknown → false', () => {
    expect(mssqlHandshakeAdapter.isWritable('mssql:nope')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// SQL injection guard (validateExecuteQuery)
// ════════════════════════════════════════════════════════════════════

describe('validateExecuteQuery — SQL injection guard', () => {
  it('accepts plain SELECT', () => {
    expect(() => validateExecuteQuery('SELECT * FROM Customers')).not.toThrow();
  });

  it('accepts SELECT with parametrized WHERE', () => {
    expect(() => validateExecuteQuery('SELECT Id, Name FROM Customers WHERE Active = @p1')).not.toThrow();
  });

  it('accepts SELECT with OFFSET/FETCH NEXT', () => {
    expect(() => validateExecuteQuery(
      'SELECT * FROM Customers ORDER BY Id OFFSET @__offset ROWS FETCH NEXT @__limit ROWS ONLY',
    )).not.toThrow();
  });

  it('accepts SELECT with CTE', () => {
    expect(() => validateExecuteQuery(
      `WITH c AS (SELECT * FROM Customers) SELECT * FROM c`,
    )).not.toThrow();
  });

  it('accepts trailing semicolon (allowed at statement end)', () => {
    expect(() => validateExecuteQuery('SELECT 1;')).not.toThrow();
  });

  it.each([
    'DROP TABLE Customers',
    'drop database master',
    'TRUNCATE TABLE Orders',
    'CREATE TABLE Hack (x int)',
    'ALTER TABLE Customers ADD col int',
    'EXEC sp_executesql @sql',
    'EXEC xp_cmdshell \'whoami\'',
    'GRANT SELECT ON Users TO public',
    'REVOKE INSERT FROM x',
    'BACKUP DATABASE master TO DISK = \'a\'',
    'RESTORE DATABASE master FROM DISK = \'a\'',
    'DBCC CHECKDB',
    'SHUTDOWN',
    'KILL 42',
  ])('rejects DDL/control: %s', (q) => {
    expect(() => validateExecuteQuery(q)).toThrow(/blocked .+ keyword/);
  });

  it('rejects line comment `--`', () => {
    expect(() => validateExecuteQuery("SELECT * FROM x WHERE y = 1 -- evil"))
      .toThrow(/comment markers/);
  });

  it('rejects block comment `/* */`', () => {
    expect(() => validateExecuteQuery('SELECT /* hidden */ * FROM x'))
      .toThrow(/comment markers/);
  });

  it('rejects mid-query semicolon (multi-statement)', () => {
    expect(() => validateExecuteQuery('SELECT 1; SELECT 2'))
      .toThrow(/separator/);
  });

  it('does NOT false-positive on `;` inside string literals', () => {
    expect(() => validateExecuteQuery("SELECT * FROM Notes WHERE body = 'a;b'")).not.toThrow();
  });

  it('rejects empty query', () => {
    expect(() => validateExecuteQuery('')).toThrow(/required/);
    expect(() => validateExecuteQuery('   ')).toThrow(/required/);
  });

  it('rejects oversize query (>100K chars)', () => {
    const huge = 'SELECT 1 ' + 'a'.repeat(100_001);
    expect(() => validateExecuteQuery(huge)).toThrow(/exceeds 100K/);
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema — resource=table happy path
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema — resource=table', () => {
  it('calls getTableSchema and produces serviceData with descriptors', async () => {
    mockGetTableSchema.mockResolvedValueOnce(makeCustomersTableSchema());

    const snap = await mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table',
      database: 'CustomerDB',
      schema:   'dbo',
      table:    'Customers',
    });

    expect(snap.service).toBe('mssql');
    expect(snap.version).toBe('tsql');
    expect(snap.discoveredAt).toMatch(/^\d{4}-/);

    const data = snap.serviceData;
    expect(data.resource).toBe('table');
    expect(data.database).toBe('CustomerDB');
    expect(data.schema).toBe('dbo');
    expect(data.table?.name).toBe('Customers');
    expect(data.columns).toHaveLength(4);
    expect(data.primaryKey).toEqual(['Id']);
    expect(data.identityColumn).toBe('Id');

    // Columns surface isIdentity + isPrimaryKey flags
    expect(data.columns![0]!.isIdentity).toBe(true);
    expect(data.columns![0]!.isPrimaryKey).toBe(true);
    expect(data.columns![1]!.isIdentity).toBe(false);
  });

  it('omits identityColumn when no IDENTITY in table', async () => {
    mockGetTableSchema.mockResolvedValueOnce({
      ...makeCustomersTableSchema(),
      identityColumn: undefined,
    } as any);

    const snap = await mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'table',
      database: 'CustomerDB',
      schema:   'dbo',
      table:    'Customers',
    });
    expect(snap.serviceData.identityColumn).toBeUndefined();
  });

  it('throws SchemaDiscoveryError when getTableSchema fails', async () => {
    mockGetTableSchema.mockRejectedValueOnce(new Error('Table not found'));

    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table',
        database: 'CustomerDB',
        schema:   'dbo',
        table:    'Ghost',
      }),
    ).rejects.toThrow(SchemaDiscoveryError);
  });

  it('preserves underlying error in cause chain', async () => {
    const inner = new Error('Login failed');
    mockGetTableSchema.mockRejectedValueOnce(inner);

    try {
      await mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table',
        database: 'CustomerDB',
        schema:   'dbo',
        table:    'Customers',
      });
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaDiscoveryError);
      expect((e as SchemaDiscoveryError).cause).toBe(inner);
    }
  });

  it('throws when missing schema for resource=table', async () => {
    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table',
        database: 'CustomerDB',
        table:    'Customers',
      } as any),
    ).rejects.toThrow(/missing schema/);
  });

  it('throws when missing table for resource=table', async () => {
    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'table',
        database: 'CustomerDB',
        schema:   'dbo',
      } as any),
    ).rejects.toThrow(/missing table/);
  });
});

describe('discoverSchema — resource=query', () => {
  it('does not call getTableSchema and stores database only', async () => {
    const snap = await mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'query',
      database: 'CustomerDB',
    });

    expect(mockGetTableSchema).not.toHaveBeenCalled();
    expect(snap.serviceData.resource).toBe('query');
    expect(snap.serviceData.database).toBe('CustomerDB');
    expect(snap.serviceData.schema).toBeUndefined();
    expect(snap.serviceData.table).toBeUndefined();
    expect(snap.serviceData.columns).toBeUndefined();
  });
});

describe('discoverSchema — error handling', () => {
  it('throws when missing resource', async () => {
    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, { database: 'x' } as any),
    ).rejects.toThrow(/missing resource/);
  });

  it('throws when missing database', async () => {
    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'table' } as any),
    ).rejects.toThrow(/missing database/);
  });

  it('rejects malicious database name (injection guard)', async () => {
    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'query',
        database: "db'; DROP TABLE x; --",
      }),
    ).rejects.toThrow(/invalid database name/);
  });

  it('throws on unsupported resource', async () => {
    await expect(
      mssqlHandshakeAdapter.discoverSchema(FAKE_CREDS, {
        resource: 'storedProcedure',
        database: 'CustomerDB',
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
  const profile = mssqlHandshakeAdapter.actionProfile('table', 'insert');

  it('builds parametrized INSERT with OUTPUT inserted.Id (Path A)', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { Name: 'Alice', Email: 'alice@x.com' },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.database).toBe('CustomerDB');
    expect(out.schema).toBe('dbo');
    expect(out.table).toBe('Customers');
    expect(out.identityColumn).toBe('Id');

    expect(out.sql).toBe(
      'INSERT INTO [dbo].[Customers] ([Name], [Email]) ' +
      'OUTPUT inserted.[Id] VALUES (@p0, @p1)',
    );
    expect(out.parameters).toEqual({ p0: 'Alice', p1: 'alice@x.com' });
  });

  it('falls back to PK[0] when no identityColumn', () => {
    const snapshotNoIdentity = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey:     ['Sku'],
      columns: [{
        name: 'Sku', ordinalPosition: 1, dataType: 'nvarchar', nativeType: 'mssql:nvarchar',
        nullable: false, isIdentity: false, isPrimaryKey: true,
      }, {
        name: 'Title', ordinalPosition: 2, dataType: 'nvarchar', nativeType: 'mssql:nvarchar',
        nullable: false, isIdentity: false, isPrimaryKey: false,
      }],
    };
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snapshotNoIdentity,
      resolvedOutbound: { Sku: 'ABC-123', Title: 'Widget' },
    }));

    expect(out.identityColumn).toBe('Sku');
    expect(out.sql).toContain('OUTPUT inserted.[Sku]');
  });

  it('omits OUTPUT clause when no identity AND no single-col PK', () => {
    const snapshotNoCapture = {
      ...SNAPSHOT_TABLE,
      identityColumn: undefined,
      primaryKey:     [],
      columns: [{
        name: 'X', ordinalPosition: 1, dataType: 'int', nativeType: 'mssql:int',
        nullable: false, isIdentity: false, isPrimaryKey: false,
      }],
    };
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snapshotNoCapture,
      resolvedOutbound: { X: 42 },
    }));

    expect(out.sql).not.toContain('OUTPUT');
    expect(out.identityColumn).toBeUndefined();
  });

  it('filters body to columns in snapshot (drift safety)', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: { Name: 'A', GhostColumn: 'should-drop', Email: 'a@b' },
    }));

    expect(out.parameters).toEqual({ p0: 'A', p1: 'a@b' });
    expect(out.sql).toContain('([Name], [Email])');
    expect(out.sql).not.toContain('GhostColumn');
  });

  it('strips system fields from body', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      resolvedOutbound: {
        Name: 'X', database: 'evil-db-override', schema: 'evil-schema',
      },
    }));

    expect(out.database).toBe('CustomerDB');  // from snapshot, not body
    expect(out.schema).toBe('dbo');
    expect(out.parameters).toEqual({ p0: 'X' });
  });

  it('escapes column names with brackets correctly', () => {
    const snapshotWithBracket = {
      ...SNAPSHOT_TABLE,
      columns: [{
        name: 'Weird]Name', ordinalPosition: 1, dataType: 'nvarchar',
        nativeType: 'mssql:nvarchar', nullable: false,
        isIdentity: false, isPrimaryKey: false,
      }, ...SNAPSHOT_TABLE.columns.slice(1)],
    };
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: snapshotWithBracket,
      resolvedOutbound: { 'Weird]Name': 'X' },
    }));

    expect(out.sql).toContain('[Weird]]Name]');  // doubled `]]` escape
  });

  it('throws when no valid column bindings', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { GhostA: 1, GhostB: 2 },
      })),
    ).toThrow(/no valid column bindings/);
  });

  it('throws when snapshot missing schema', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { resource: 'table', database: 'x' },
      })),
    ).toThrow(/missing schema/);
  });

  it('throws when snapshot missing table', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { resource: 'table', database: 'x', schema: 'dbo' },
      })),
    ).toThrow(/missing table/);
  });

  it('rejects unknown nativeType binding', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { Name: 'X' },
        outboundBindings: [
          { serviceField: 'Name', serviceNativeType: 'mssql:imaginary', required: false },
        ],
      })),
    ).toThrow(UnknownNativeTypeError);
  });

  it('rejects object value for text-class native', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        resolvedOutbound: { Name: { foo: 'bar' } },
        outboundBindings: [
          { serviceField: 'Name', serviceNativeType: 'mssql:nvarchar', required: false },
        ],
      })),
    ).toThrow(UnsafeSerializationError);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — table:update
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — table:update', () => {
  const profile = mssqlHandshakeAdapter.actionProfile('table', 'update');

  it('builds parametrized UPDATE SET ... WHERE pk = @pkValue', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' },
      resolvedOutbound: { Name: 'Updated', Email: 'new@x.com' },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.primaryKey).toBe('Id');
    expect(out.sql).toBe(
      'UPDATE [dbo].[Customers] SET [Name] = @p0, [Email] = @p1 WHERE [Id] = @pkValue',
    );
    expect(out.parameters).toEqual({ p0: 'Updated', p1: 'new@x.com', pkValue: '42' });
  });

  it('coerces numeric pk identity', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: 42, serviceField: 'Id' },
      resolvedOutbound: { Name: 'X' },
    }));
    expect((out.parameters as any).pkValue).toBe(42);
  });

  it('excludes PK column from SET clause (PK is locator, not target)', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' },
      resolvedOutbound: { Id: 'should-be-ignored', Name: 'X' },
    }));
    expect(out.sql).toContain('SET [Name] = @p0');
    expect(out.sql).not.toContain('SET [Id]');
    expect(out.parameters).toEqual({ p0: 'X', pkValue: '1' });
  });

  it('throws when identity is not externalId', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'insertOnly' },
        resolvedOutbound: { Name: 'X' },
      })),
    ).toThrow(/requires externalId identity/);
  });

  it('throws when identity.value is empty', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '', serviceField: 'Id' },
        resolvedOutbound: { Name: 'X' },
      })),
    ).toThrow(/identity.value is empty/);
  });

  it('throws when no SET column bindings', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        identity: { kind: 'externalId', value: '1', serviceField: 'Id' },
        resolvedOutbound: {},
      })),
    ).toThrow(/no valid SET column bindings/);
  });

  it('throws when snapshot has no PK', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { ...SNAPSHOT_TABLE, primaryKey: [] },
        identity: { kind: 'externalId', value: '1', serviceField: 'Id' },
        resolvedOutbound: { Name: 'X' },
      })),
    ).toThrow(/no primary key/);
  });

  it('throws when composite PK (Fase 16 limitation)', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: { ...SNAPSHOT_TABLE, primaryKey: ['A', 'B'] },
        identity: { kind: 'externalId', value: '1', serviceField: 'A' },
        resolvedOutbound: { Name: 'X' },
      })),
    ).toThrow(/composite primary key/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — query:execute
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — query:execute', () => {
  const profile = mssqlHandshakeAdapter.actionProfile('query', 'execute');

  it('builds parametrized query + default __offset=0, __limit=100', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: {
        query: 'SELECT * FROM Customers WHERE Active = @active',
        active: true,
      },
    }));

    expect(out.useExactFieldNames).toBe(true);
    expect(out.singlePage).toBe(true);
    expect(out.database).toBe('CustomerDB');
    expect(out.sql).toBe('SELECT * FROM Customers WHERE Active = @active');
    expect(out.parameters).toEqual({
      active: true,
      __offset: 0,
      __limit:  100,
    });
    expect(out.offset).toBe(0);
    expect(out.limit).toBe(100);
  });

  it('respects user-provided limit', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: { query: 'SELECT 1', limit: 500 },
    }));
    expect(out.limit).toBe(500);
    expect((out.parameters as any).__limit).toBe(500);
  });

  it('decodes cursor and applies offset', () => {
    const cursor = encodeCursor({ k: 'offset', v: 200 });
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: { query: 'SELECT 1' },
      continuationToken: cursor,
    }));
    expect(out.offset).toBe(200);
    expect((out.parameters as any).__offset).toBe(200);
  });

  it('ignores invalid cursor (offset stays 0)', () => {
    const out = mssqlHandshakeAdapter.assembleRequest(buildInput({
      profile,
      serviceSchemaSnapshot: SNAPSHOT_QUERY,
      resolvedOutbound: { query: 'SELECT 1' },
      continuationToken: 'not-json',
    }));
    expect(out.offset).toBe(0);
  });

  it('runs SQL injection guard — rejects DROP', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'DROP TABLE Customers' },
      })),
    ).toThrow(/blocked .+ keyword/);
  });

  it('runs SQL injection guard — rejects comment markers', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: { query: 'SELECT 1 -- comment' },
      })),
    ).toThrow(/comment markers/);
  });

  it('throws when query missing', () => {
    expect(() =>
      mssqlHandshakeAdapter.assembleRequest(buildInput({
        profile,
        serviceSchemaSnapshot: SNAPSHOT_QUERY,
        resolvedOutbound: {},
      })),
    ).toThrow(/'query' system field is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — table:insert', () => {
  const profile = mssqlHandshakeAdapter.actionProfile('table', 'insert');

  it('captures externalId from OUTPUT recordset (Path A)', () => {
    const raw = {
      recordset:    [{ Id: 42 }],
      rowsAffected: [1],
    };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toEqual({ externalId: '42' });
    expect(items[0]!.fields.Id).toBe(42);
    expect(items[0]!.fields._rowsAffected).toBe(1);
  });

  it('handles envelope shape {success, data}', () => {
    const raw = { success: true, data: { recordset: [{ Id: 5 }], rowsAffected: [1] } };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toEqual({ externalId: '5' });
  });

  it('returns empty fields when no recordset (insertOnly fallback)', () => {
    const raw = { recordset: [], rowsAffected: [1] };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields._rowsAffected).toBe(1);
  });

  it('coerces numeric id to string (UUID/bigint paridad)', () => {
    const raw = { recordset: [{ Id: 9007199254740993 }], rowsAffected: [1] };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(typeof items[0]!.identity?.externalId).toBe('string');
  });

  it('returns empty when rawResponse null', () => {
    expect(mssqlHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
  });
});

describe('parseResponse — table:update', () => {
  const profile = mssqlHandshakeAdapter.actionProfile('table', 'update');

  it('surfaces rowsAffected as fields', () => {
    const raw = { recordset: [], rowsAffected: [3] };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields._rowsAffected).toBe(3);
    expect(items[0]!.identity).toBeNull();
  });

  it('handles missing rowsAffected (defensive)', () => {
    const raw = { recordset: [] };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items[0]!.fields).toEqual({});
  });
});

describe('parseResponse — query:execute', () => {
  const profile = mssqlHandshakeAdapter.actionProfile('query', 'execute');

  it('flattens recordset rows', () => {
    const raw = {
      recordset: [
        { Id: 1, Name: 'A' },
        { Id: 2, Name: 'B' },
        { Id: 3, Name: 'C' },
      ],
      rowsAffected: [3],
    };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);

    expect(items).toHaveLength(3);
    expect(items[0]!.fields).toEqual({ Id: 1, Name: 'A' });
    expect(items[2]!.fields).toEqual({ Id: 3, Name: 'C' });
    // No identity capture in batch (insertOnly)
    expect(items[0]!.identity).toBeNull();
  });

  it('handles direct array (no envelope recordset)', () => {
    const raw = [{ Id: 1, Name: 'A' }];
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
  });

  it('handles {success, data: {recordset}} envelope', () => {
    const raw = { success: true, data: { recordset: [{ Id: 1 }] } };
    const items = mssqlHandshakeAdapter.parseResponse(raw, profile);
    expect(items).toHaveLength(1);
    expect(items[0]!.fields.Id).toBe(1);
  });

  it('returns empty when recordset missing', () => {
    expect(mssqlHandshakeAdapter.parseResponse({ recordset: undefined }, profile)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  const batchProfile = mssqlHandshakeAdapter.actionProfile('query', 'execute');
  const singleProfile = mssqlHandshakeAdapter.actionProfile('table', 'insert');

  it('encodes meta.nextOffset as cursor', () => {
    const raw = {
      data: { recordset: [], rowsAffected: [10] },
      meta: { nextOffset: 100 },
    };
    const token = mssqlHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(token).not.toBeNull();
    const decoded = decodeCursor(token!);
    expect(decoded?.k).toBe('offset');
    expect(decoded?.v).toBe(100);
    expect(decoded?.s).toBe('mssql');
  });

  it('falls back to inner.nextOffset when meta absent', () => {
    const raw = { recordset: [], nextOffset: 50 };
    const token = mssqlHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(decodeCursor(token!)?.v).toBe(50);
  });

  it('returns null when no nextOffset', () => {
    expect(mssqlHandshakeAdapter.extractContinuationToken!({ recordset: [] }, batchProfile)).toBeNull();
  });

  it('returns null for non-batch profile', () => {
    const raw = { meta: { nextOffset: 100 } };
    expect(mssqlHandshakeAdapter.extractContinuationToken!(raw, singleProfile)).toBeNull();
  });

  it('returns null on null raw', () => {
    expect(mssqlHandshakeAdapter.extractContinuationToken!(null, batchProfile)).toBeNull();
  });

  it('rejects negative nextOffset', () => {
    const raw = { meta: { nextOffset: -1 } };
    // -1 is not >= 0, but is finite. Adapter accepts >= 0 only.
    const token = mssqlHandshakeAdapter.extractContinuationToken!(raw, batchProfile);
    expect(token).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// cursor encoding
// ════════════════════════════════════════════════════════════════════

describe('encodeCursor / decodeCursor', () => {
  it('round-trips offset', () => {
    const enc = encodeCursor({ k: 'offset', v: 500 });
    const dec = decodeCursor(enc);
    expect(dec?.k).toBe('offset');
    expect(dec?.v).toBe(500);
    expect(dec?.s).toBe('mssql');
  });

  it('hardcodes s="mssql" inside encode', () => {
    const enc = encodeCursor({ k: 'offset', v: 0 });
    const obj = JSON.parse(enc);
    expect(obj.s).toBe('mssql');
  });

  it('rejects non-mssql cursors (cross-service replay defense)', () => {
    const graphCursor = JSON.stringify({ n: 'X', v: 'graph' });
    expect(decodeCursor(graphCursor)).toBeNull();

    const wrongService = JSON.stringify({ k: 'offset', v: 100, s: 'postgres' });
    expect(decodeCursor(wrongService)).toBeNull();
  });

  it('rejects unknown kind', () => {
    const wrong = JSON.stringify({ k: 'keyset', v: 100, s: 'mssql' });
    expect(decodeCursor(wrong)).toBeNull();
  });

  it('rejects negative offset', () => {
    const wrong = JSON.stringify({ k: 'offset', v: -1, s: 'mssql' });
    expect(decodeCursor(wrong)).toBeNull();
  });

  it('rejects non-numeric offset', () => {
    const wrong = JSON.stringify({ k: 'offset', v: 'NaN', s: 'mssql' });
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
    const found = getAdapter('mssql');
    expect(found).toBe(mssqlHandshakeAdapter);
  });
});
