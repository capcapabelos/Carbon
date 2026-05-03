// ═══════════════════════════════════════════════════════════════════
// lib/services/microsoftSql/schema.test.ts — Fase 16.1
//
// Mockea el driver `mssql` para verificar:
//   · Connection config builder (paridad executor existing)
//   · Identifier validation (database name regex strict)
//   · Native type catalog (mssql:<type>)
//   · 4 capabilities públicas con queries parametrizadas via Request.input
//   · Path A identity capture base (identity column + primary key surface)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructure
// ────────────────────────────────────────────────────────────────────

interface MockQueryCapture {
  sql:    string;
  inputs: Record<string, unknown>;
}

let lastConfig: any = null;
let queryLog: MockQueryCapture[] = [];
let recordsetQueue: any[][] = [];
let queryShouldThrow: Error | null = null;

vi.mock('mssql', () => {
  const ConnectionPool = vi.fn(function (this: any, config: any) {
    lastConfig = config;
    this.connect = vi.fn().mockResolvedValue(undefined);
    this.close   = vi.fn().mockResolvedValue(undefined);
    this.request = vi.fn(() => {
      const collectedInputs: Record<string, unknown> = {};
      const req: any = {
        input: vi.fn(function (this: any, name: string, value: unknown) {
          collectedInputs[name] = value;
          return this;
        }),
        query: vi.fn(async (sql: string) => {
          queryLog.push({ sql, inputs: { ...collectedInputs } });
          if (queryShouldThrow) throw queryShouldThrow;
          const recordset = recordsetQueue.shift() ?? [];
          return { recordset };
        }),
      };
      return req;
    });
  });
  return { default: { ConnectionPool } };
});

import {
  buildConnectionConfig,
  getTableSchema,
  isValidSqlIdentifier,
  listDatabases,
  listSchemas,
  listTables,
  mssqlTypeToNativeKey,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_CREDS: ServiceCredentials = {
  server: 'sql.example.com',
  port: 1433,
  database: 'master',
  user: 'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  queryLog = [];
  recordsetQueue = [];
  queryShouldThrow = null;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// mssqlTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('mssqlTypeToNativeKey', () => {
  it.each([
    ['int',              'mssql:int'],
    ['bigint',           'mssql:bigint'],
    ['smallint',         'mssql:smallint'],
    ['tinyint',          'mssql:tinyint'],
    ['decimal',          'mssql:decimal'],
    ['numeric',          'mssql:numeric'],
    ['money',            'mssql:money'],
    ['smallmoney',       'mssql:smallmoney'],
    ['float',            'mssql:float'],
    ['real',             'mssql:real'],
    ['char',             'mssql:char'],
    ['varchar',          'mssql:varchar'],
    ['nchar',            'mssql:nchar'],
    ['nvarchar',         'mssql:nvarchar'],
    ['text',             'mssql:text'],
    ['ntext',            'mssql:ntext'],
    ['date',             'mssql:date'],
    ['time',             'mssql:time'],
    ['datetime',         'mssql:datetime'],
    ['datetime2',        'mssql:datetime2'],
    ['datetimeoffset',   'mssql:datetimeoffset'],
    ['smalldatetime',    'mssql:smalldatetime'],
    ['binary',           'mssql:binary'],
    ['varbinary',        'mssql:varbinary'],
    ['image',            'mssql:image'],
    ['bit',              'mssql:bit'],
    ['uniqueidentifier', 'mssql:uniqueidentifier'],
    ['xml',              'mssql:xml'],
    ['sql_variant',      'mssql:sql_variant'],
  ] as const)('%s → %s', (dataType, expected) => {
    expect(mssqlTypeToNativeKey(dataType)).toBe(expected);
  });

  it('case-insensitive (uppercase NVARCHAR)', () => {
    expect(mssqlTypeToNativeKey('NVARCHAR')).toBe('mssql:nvarchar');
  });

  it('returns null for unknown type', () => {
    expect(mssqlTypeToNativeKey('rowversion')).toBeNull();
    expect(mssqlTypeToNativeKey('hierarchyid')).toBeNull();
  });

  it('trims whitespace', () => {
    expect(mssqlTypeToNativeKey('  int  ')).toBe('mssql:int');
  });
});

// ════════════════════════════════════════════════════════════════════
// isValidSqlIdentifier — defensive guard
// ════════════════════════════════════════════════════════════════════

describe('isValidSqlIdentifier', () => {
  it.each([
    ['MyDatabase',   true],
    ['db_2025',      true],
    ['_internal',    true],
    ['@temp_db',     true],
    ['#tempdb',      true],
    ['Sales_2025_Q1', true],
  ] as const)('%s → valid=%s', (name, expected) => {
    expect(isValidSqlIdentifier(name)).toBe(expected);
  });

  it.each([
    ['',                  'empty'],
    ['1starts_with_num',  'starts with digit'],
    ['has space',         'contains space'],
    ['drop;table',        'contains semicolon'],
    ['name--comment',     'contains comment marker'],
    ['name/*comment*/',   'contains block comment'],
    ['x'.repeat(129),     'exceeds 128 chars'],
    ['a]embed',           'contains bracket'],
    ["'quote",            'contains quote'],
  ])('rejects %s (%s)', (name) => {
    expect(isValidSqlIdentifier(name)).toBe(false);
  });

  it('rejects non-string input defensively', () => {
    expect(isValidSqlIdentifier(undefined as any)).toBe(false);
    expect(isValidSqlIdentifier(null as any)).toBe(false);
    expect(isValidSqlIdentifier(42 as any)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// buildConnectionConfig — paridad executor
// ════════════════════════════════════════════════════════════════════

describe('buildConnectionConfig', () => {
  it('uses creds.server + port + database from input', () => {
    const cfg = buildConnectionConfig(FAKE_CREDS, 'mydb');
    expect(cfg.server).toBe('sql.example.com');
    expect(cfg.port).toBe(1433);
    expect(cfg.database).toBe('mydb');
    expect(cfg.user).toBe('app');
    expect(cfg.password).toBe('secret');
  });

  it('falls back to creds.host when server missing', () => {
    const cfg = buildConnectionConfig({ host: 'fallback.example' } as any, undefined);
    expect(cfg.server).toBe('fallback.example');
  });

  it('falls back to creds.username when user missing', () => {
    const cfg = buildConnectionConfig({ username: 'svc' } as any, undefined);
    expect(cfg.user).toBe('svc');
  });

  it('default database = empty when no override AND no creds.database', () => {
    const cfg = buildConnectionConfig({} as any, undefined);
    expect(cfg.database).toBe('');
  });

  it('databaseOverride wins over creds.database', () => {
    const cfg = buildConnectionConfig({ database: 'creds-db' } as any, 'override-db');
    expect(cfg.database).toBe('override-db');
  });

  it('TLS encrypt default true; trustServerCertificate default true', () => {
    const cfg = buildConnectionConfig({} as any, undefined);
    expect((cfg.options as any).encrypt).toBe(true);
    expect((cfg.options as any).trustServerCertificate).toBe(true);
  });

  it('TLS encrypt = false when creds.tls === false', () => {
    const cfg = buildConnectionConfig({ tls: false } as any, undefined);
    expect((cfg.options as any).encrypt).toBe(false);
  });

  it('default port 1433 when missing/invalid', () => {
    expect(buildConnectionConfig({} as any, undefined).port).toBe(1433);
    expect(buildConnectionConfig({ port: 'not-a-number' } as any, undefined).port).toBe(1433);
  });

  it('parses string port to number', () => {
    expect(buildConnectionConfig({ port: '14330' } as any, undefined).port).toBe(14330);
  });
});

// ════════════════════════════════════════════════════════════════════
// listDatabases — sys.databases query
// ════════════════════════════════════════════════════════════════════

describe('listDatabases', () => {
  it('queries sys.databases scoped to master + filters system DBs (database_id > 4)', async () => {
    recordsetQueue.push([
      { name: 'CustomerDB',  database_id: 5,
        create_date: new Date('2026-01-01T00:00:00Z'),
        compatibility_level: 150, state_desc: 'ONLINE' },
      { name: 'Analytics',   database_id: 6,
        create_date: '2026-02-15T10:00:00Z',
        compatibility_level: 160, state_desc: 'ONLINE' },
    ]);

    const out = await listDatabases(FAKE_CREDS);

    expect(lastConfig.database).toBe('master');
    expect(queryLog).toHaveLength(1);
    expect(queryLog[0]!.sql).toContain('FROM sys.databases');
    expect(queryLog[0]!.sql).toContain('database_id > 4');
    expect(queryLog[0]!.sql).toContain('ORDER BY name ASC');
    expect(queryLog[0]!.inputs).toEqual({});  // no parametrized inputs

    expect(out).toHaveLength(2);
    expect(out[0]!.name).toBe('CustomerDB');
    expect(out[0]!.databaseId).toBe(5);
    expect(out[0]!.createDate).toBe('2026-01-01T00:00:00.000Z');
    expect(out[0]!.compatibility).toBe(150);
    expect(out[0]!.state).toBe('ONLINE');
    expect(out[1]!.createDate).toBe('2026-02-15T10:00:00Z');
  });

  it('returns empty array when no databases', async () => {
    recordsetQueue.push([]);
    expect(await listDatabases(FAKE_CREDS)).toEqual([]);
  });

  it('closes pool even on query error', async () => {
    queryShouldThrow = new Error('Login failed');
    await expect(listDatabases(FAKE_CREDS)).rejects.toThrow(/Login failed/);
  });
});

// ════════════════════════════════════════════════════════════════════
// listSchemas — INFORMATION_SCHEMA.SCHEMATA
// ════════════════════════════════════════════════════════════════════

describe('listSchemas', () => {
  it('queries INFORMATION_SCHEMA.SCHEMATA scoped to database + filters system schemas', async () => {
    recordsetQueue.push([
      { SCHEMA_NAME: 'dbo',                SCHEMA_OWNER: 'dbo' },
      { SCHEMA_NAME: 'Sales',              SCHEMA_OWNER: 'dbo' },
      { SCHEMA_NAME: 'sys',                SCHEMA_OWNER: 'sys' },
      { SCHEMA_NAME: 'INFORMATION_SCHEMA', SCHEMA_OWNER: 'INFORMATION_SCHEMA' },
      { SCHEMA_NAME: 'db_owner',           SCHEMA_OWNER: 'dbo' },
      { SCHEMA_NAME: 'guest',              SCHEMA_OWNER: 'guest' },
    ]);

    const out = await listSchemas(FAKE_CREDS, 'CustomerDB');

    expect(lastConfig.database).toBe('CustomerDB');
    expect(queryLog).toHaveLength(1);
    expect(queryLog[0]!.sql).toContain('FROM INFORMATION_SCHEMA.SCHEMATA');
    expect(out).toHaveLength(2);
    expect(out.map((s) => s.name)).toEqual(['dbo', 'Sales']);
    expect(out[0]!.owner).toBe('dbo');
  });

  it('throws on empty database name', async () => {
    await expect(listSchemas(FAKE_CREDS, '')).rejects.toThrow(/database is required/);
  });

  it('rejects database names with invalid characters (injection guard)', async () => {
    await expect(listSchemas(FAKE_CREDS, 'db; DROP TABLE x'))
      .rejects.toThrow(/invalid database name/);
    await expect(listSchemas(FAKE_CREDS, 'db--comment'))
      .rejects.toThrow(/invalid database name/);
    await expect(listSchemas(FAKE_CREDS, ' '))
      .rejects.toThrow(/invalid database name/);
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables — INFORMATION_SCHEMA.TABLES
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('queries INFORMATION_SCHEMA.TABLES with parametrized schema input', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'Customers',  TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: 'dbo' },
      { TABLE_NAME: 'OrdersView', TABLE_TYPE: 'VIEW',       TABLE_SCHEMA: 'dbo' },
    ]);

    const out = await listTables(FAKE_CREDS, 'CustomerDB', 'dbo');

    expect(queryLog[0]!.sql).toContain('FROM INFORMATION_SCHEMA.TABLES');
    expect(queryLog[0]!.sql).toContain('TABLE_SCHEMA = @schema');
    expect(queryLog[0]!.inputs).toEqual({ schema: 'dbo' });  // parametrized input

    expect(out).toHaveLength(2);
    expect(out[0]!.name).toBe('Customers');
    expect(out[0]!.tableType).toBe('BASE TABLE');
    expect(out[1]!.tableType).toBe('VIEW');
  });

  it('filters by tableTypes opt = ["BASE TABLE"] excludes views', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'Customers', TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: 'dbo' },
      { TABLE_NAME: 'V1',        TABLE_TYPE: 'VIEW',       TABLE_SCHEMA: 'dbo' },
    ]);

    const out = await listTables(FAKE_CREDS, 'CustomerDB', 'dbo', { tableTypes: ['BASE TABLE'] });

    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe('Customers');
  });

  it('throws on empty database/schema', async () => {
    await expect(listTables(FAKE_CREDS, '', 'dbo')).rejects.toThrow(/database is required/);
    await expect(listTables(FAKE_CREDS, 'db', '')).rejects.toThrow(/schema is required/);
  });

  it('rejects invalid database name', async () => {
    await expect(listTables(FAKE_CREDS, 'db; DROP', 'dbo'))
      .rejects.toThrow(/invalid database name/);
  });

  it('schema input passes via parametrized query (NOT string-interpolated)', async () => {
    recordsetQueue.push([]);
    // Even with a malicious schema value, it must end up as @schema input,
    // not appended to the SQL string.
    const evilSchema = "dbo'; DROP TABLE Customers; --";
    await listTables(FAKE_CREDS, 'CustomerDB', evilSchema);

    expect(queryLog[0]!.sql).not.toContain('DROP TABLE');
    expect(queryLog[0]!.inputs).toEqual({ schema: evilSchema });
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableSchema — 4 round-trips (Fase 17.6 M.4 retroactive: + TABLES preflight)
// ════════════════════════════════════════════════════════════════════

/**
 * Helper para pushear el preflight TABLES query (1st round-trip post-17.6
 * M.4 cross-service hardening). Default tableType='BASE TABLE'.
 */
function pushPreflightFor(
  tableName: string,
  schemaName: string = 'dbo',
  type: 'BASE TABLE' | 'VIEW' = 'BASE TABLE',
) {
  recordsetQueue.push([{
    TABLE_NAME:   tableName,
    TABLE_TYPE:   type,
    TABLE_SCHEMA: schemaName,
  }]);
}

describe('getTableSchema', () => {
  it('runs 4 queries: TABLES preflight + columns + identity + primary key, parametrized', async () => {
    pushPreflightFor('Customers');
    // Round 2: columns
    recordsetQueue.push([
      { COLUMN_NAME: 'Id',        ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int',         CHARACTER_MAXIMUM_LENGTH: null,
        NUMERIC_PRECISION: 10,    NUMERIC_SCALE: 0,    COLUMN_DEFAULT: null },
      { COLUMN_NAME: 'Name',      ORDINAL_POSITION: 2, IS_NULLABLE: 'NO',
        DATA_TYPE: 'nvarchar',    CHARACTER_MAXIMUM_LENGTH: 100,
        NUMERIC_PRECISION: null,  NUMERIC_SCALE: null,  COLUMN_DEFAULT: null },
      { COLUMN_NAME: 'CreatedAt', ORDINAL_POSITION: 3, IS_NULLABLE: 'YES',
        DATA_TYPE: 'datetime2',   CHARACTER_MAXIMUM_LENGTH: null,
        NUMERIC_PRECISION: null,  NUMERIC_SCALE: null,  COLUMN_DEFAULT: '(getdate())' },
    ]);
    // Round 3: identity column
    recordsetQueue.push([{ name: 'Id' }]);
    // Round 4: primary key
    recordsetQueue.push([{ COLUMN_NAME: 'Id', ORDINAL_POSITION: 1 }]);

    const schema = await getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'Customers');

    expect(queryLog).toHaveLength(4);
    expect(queryLog[0]!.sql).toContain('FROM INFORMATION_SCHEMA.TABLES');
    expect(queryLog[0]!.inputs).toEqual({ schema: 'dbo', table: 'Customers' });
    expect(queryLog[1]!.sql).toContain('FROM INFORMATION_SCHEMA.COLUMNS');
    expect(queryLog[1]!.inputs).toEqual({ schema: 'dbo', table: 'Customers' });
    expect(queryLog[2]!.sql).toContain('sys.identity_columns');
    expect(queryLog[2]!.inputs).toEqual({ schema: 'dbo', table: 'Customers' });
    expect(queryLog[3]!.sql).toContain('PRIMARY KEY');
    expect(queryLog[3]!.inputs).toEqual({ schema: 'dbo', table: 'Customers' });

    expect(schema.database).toBe('CustomerDB');
    expect(schema.schema).toBe('dbo');
    expect(schema.table.name).toBe('Customers');
    expect(schema.columns).toHaveLength(3);
    expect(schema.identityColumn).toBe('Id');
    expect(schema.primaryKey).toEqual(['Id']);

    // Column 1 — Id (int, identity, PK)
    expect(schema.columns[0]!.name).toBe('Id');
    expect(schema.columns[0]!.dataType).toBe('int');
    expect(schema.columns[0]!.nativeType).toBe('mssql:int');
    expect(schema.columns[0]!.nullable).toBe(false);
    expect(schema.columns[0]!.numericPrecision).toBe(10);
    expect(schema.columns[0]!.numericScale).toBe(0);
    expect(schema.columns[0]!.isIdentity).toBe(true);
    expect(schema.columns[0]!.isPrimaryKey).toBe(true);

    // Column 2 — Name (nvarchar(100))
    expect(schema.columns[1]!.dataType).toBe('nvarchar');
    expect(schema.columns[1]!.nativeType).toBe('mssql:nvarchar');
    expect(schema.columns[1]!.characterMaxLength).toBe(100);
    expect(schema.columns[1]!.isIdentity).toBe(false);
    expect(schema.columns[1]!.isPrimaryKey).toBe(false);

    // Column 3 — CreatedAt (datetime2, nullable, with default)
    expect(schema.columns[2]!.dataType).toBe('datetime2');
    expect(schema.columns[2]!.nullable).toBe(true);
    expect(schema.columns[2]!.columnDefault).toBe('(getdate())');
  });

  it('handles table without identity column (no row from sys.identity_columns)', async () => {
    pushPreflightFor('Products');
    recordsetQueue.push([
      { COLUMN_NAME: 'Sku', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'nvarchar', CHARACTER_MAXIMUM_LENGTH: 50 },
    ]);
    recordsetQueue.push([]);  // no identity
    recordsetQueue.push([{ COLUMN_NAME: 'Sku', ORDINAL_POSITION: 1 }]);

    const schema = await getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'Products');
    expect(schema.identityColumn).toBeUndefined();
    expect(schema.columns[0]!.isIdentity).toBe(false);
    expect(schema.primaryKey).toEqual(['Sku']);
    expect(schema.columns[0]!.isPrimaryKey).toBe(true);
  });

  it('handles table without primary key (composite metadata still works)', async () => {
    pushPreflightFor('StagingTable');
    recordsetQueue.push([
      { COLUMN_NAME: 'X', ORDINAL_POSITION: 1, IS_NULLABLE: 'YES', DATA_TYPE: 'int' },
    ]);
    recordsetQueue.push([]);
    recordsetQueue.push([]);  // no PK

    const schema = await getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'StagingTable');
    expect(schema.primaryKey).toEqual([]);
    expect(schema.columns[0]!.isPrimaryKey).toBe(false);
  });

  it('handles composite primary key (multiple columns)', async () => {
    pushPreflightFor('OrderLines');
    recordsetQueue.push([
      { COLUMN_NAME: 'OrderId',  ORDINAL_POSITION: 1, IS_NULLABLE: 'NO', DATA_TYPE: 'int' },
      { COLUMN_NAME: 'LineItem', ORDINAL_POSITION: 2, IS_NULLABLE: 'NO', DATA_TYPE: 'int' },
      { COLUMN_NAME: 'Qty',      ORDINAL_POSITION: 3, IS_NULLABLE: 'NO', DATA_TYPE: 'int' },
    ]);
    recordsetQueue.push([]);
    recordsetQueue.push([
      { COLUMN_NAME: 'OrderId',  ORDINAL_POSITION: 1 },
      { COLUMN_NAME: 'LineItem', ORDINAL_POSITION: 2 },
    ]);

    const schema = await getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'OrderLines');
    expect(schema.primaryKey).toEqual(['OrderId', 'LineItem']);
    expect(schema.columns[0]!.isPrimaryKey).toBe(true);
    expect(schema.columns[1]!.isPrimaryKey).toBe(true);
    expect(schema.columns[2]!.isPrimaryKey).toBe(false);
  });

  it('preserves unknown native types as fallback (e.g. rowversion)', async () => {
    pushPreflightFor('Audited');
    recordsetQueue.push([
      { COLUMN_NAME: 'Stamp', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO', DATA_TYPE: 'rowversion' },
    ]);
    recordsetQueue.push([]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'Audited');
    expect(schema.columns[0]!.dataType).toBe('rowversion');
    expect(schema.columns[0]!.nativeType).toBe('mssql:rowversion');  // preserved fallback
  });

  it('throws on missing inputs', async () => {
    await expect(getTableSchema(FAKE_CREDS, '', 'dbo', 't')).rejects.toThrow(/database is required/);
    await expect(getTableSchema(FAKE_CREDS, 'db', '', 't')).rejects.toThrow(/schema is required/);
    await expect(getTableSchema(FAKE_CREDS, 'db', 'dbo', '')).rejects.toThrow(/table is required/);
  });

  it('rejects malicious database name', async () => {
    await expect(getTableSchema(FAKE_CREDS, "db'; DROP", 'dbo', 'Customers'))
      .rejects.toThrow(/invalid database name/);
  });

  it('schema and table inputs go via parametrized inputs (defense-in-depth)', async () => {
    const evilSchema = "dbo' OR 1=1 --";
    const evilTable  = "Customers'; DELETE FROM x; --";
    // Preflight fakes table existing so we can verify all 4 queries use parametrized inputs
    recordsetQueue.push([{
      TABLE_NAME: evilTable, TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: evilSchema,
    }]);
    recordsetQueue.push([]);
    recordsetQueue.push([]);
    recordsetQueue.push([]);

    await getTableSchema(FAKE_CREDS, 'CustomerDB', evilSchema, evilTable);

    for (const q of queryLog) {
      expect(q.sql).not.toContain('DELETE FROM x');
      expect(q.sql).not.toContain('OR 1=1');
      expect(q.inputs).toEqual({ schema: evilSchema, table: evilTable });
    }
  });

  it('throws when preflight returns 0 rows (table not found)', async () => {
    recordsetQueue.push([]);  // empty preflight

    await expect(getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'GhostTable'))
      .rejects.toThrow(/table 'dbo\.GhostTable' not found/);
  });

  it('captures real tableType from preflight (BASE TABLE vs VIEW)', async () => {
    pushPreflightFor('CustomerView', 'dbo', 'VIEW');
    recordsetQueue.push([
      { COLUMN_NAME: 'Id', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO', DATA_TYPE: 'int' },
    ]);
    recordsetQueue.push([]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'CustomerDB', 'dbo', 'CustomerView');
    expect(schema.table.tableType).toBe('VIEW');
  });
});
