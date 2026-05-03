// ═══════════════════════════════════════════════════════════════════
// lib/services/mysql/schema.test.ts — Fase 17.1
//
// Mockea `mysql2/promise` driver para verificar:
//   · Connection config builder + multipleStatements:false enforcement
//   · Identifier validation (database name regex strict, 64 char cap)
//   · Backtick escape with `` `` `` `` doubling
//   · Native type catalog (mysql:<type>) — 32 types + spatial umbrella
//   · 3 capabilities públicas con queries parametrizadas via `?`
//   · ENUM/SET allowed values extraction from COLUMN_TYPE
//   · Identity capture base (auto_increment column + primary key)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructure
// ────────────────────────────────────────────────────────────────────

interface MockQueryCapture {
  sql:    string;
  inputs: unknown[];
}

let lastConfig: any = null;
let queryLog: MockQueryCapture[] = [];
let recordsetQueue: any[][] = [];
let queryShouldThrow: Error | null = null;
let connEndCount = 0;

vi.mock('mysql2/promise', () => {
  const createConnection = vi.fn(async (config: any) => {
    lastConfig = config;
    return {
      execute: vi.fn(async (sql: string, inputs: unknown[] = []) => {
        queryLog.push({ sql, inputs });
        if (queryShouldThrow) throw queryShouldThrow;
        const recordset = recordsetQueue.shift() ?? [];
        return [recordset, undefined];
      }),
      end: vi.fn(async () => { connEndCount++; }),
    };
  });
  return { default: { createConnection }, createConnection };
});

import {
  backtickEscape,
  buildConnectionConfig,
  getTableSchema,
  isValidMysqlIdentifier,
  listDatabases,
  listTables,
  mysqlTypeToNativeKey,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_CREDS: ServiceCredentials = {
  host: 'mysql.example.com',
  port: 3306,
  database: 'app_db',
  user: 'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  queryLog = [];
  recordsetQueue = [];
  queryShouldThrow = null;
  connEndCount = 0;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// mysqlTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('mysqlTypeToNativeKey', () => {
  it.each([
    // Integer family
    ['tinyint',     'mysql:tinyint'],
    ['smallint',    'mysql:smallint'],
    ['mediumint',   'mysql:mediumint'],
    ['int',         'mysql:int'],
    ['bigint',      'mysql:bigint'],
    // Decimal/numeric
    ['decimal',     'mysql:decimal'],
    ['numeric',     'mysql:numeric'],
    // Float
    ['float',       'mysql:float'],
    ['double',      'mysql:double'],
    // String
    ['char',        'mysql:char'],
    ['varchar',     'mysql:varchar'],
    ['tinytext',    'mysql:tinytext'],
    ['text',        'mysql:text'],
    ['mediumtext',  'mysql:mediumtext'],
    ['longtext',    'mysql:longtext'],
    // Binary
    ['binary',      'mysql:binary'],
    ['varbinary',   'mysql:varbinary'],
    ['tinyblob',    'mysql:tinyblob'],
    ['blob',        'mysql:blob'],
    ['mediumblob',  'mysql:mediumblob'],
    ['longblob',    'mysql:longblob'],
    // Temporal
    ['date',        'mysql:date'],
    ['time',        'mysql:time'],
    ['datetime',    'mysql:datetime'],
    ['timestamp',   'mysql:timestamp'],
    ['year',        'mysql:year'],
    // Other
    ['bit',         'mysql:bit'],
    ['enum',        'mysql:enum'],
    ['set',         'mysql:set'],
    ['json',        'mysql:json'],
  ] as const)('%s → %s', (dataType, expected) => {
    expect(mysqlTypeToNativeKey(dataType)).toBe(expected);
  });

  it('boolean alias → mysql:boolean', () => {
    expect(mysqlTypeToNativeKey('boolean')).toBe('mysql:boolean');
    expect(mysqlTypeToNativeKey('bool')).toBe('mysql:boolean');
  });

  it.each([
    'geometry', 'point', 'linestring', 'polygon',
    'multipoint', 'multilinestring', 'multipolygon', 'geometrycollection',
  ])('spatial %s → mysql:geometry (umbrella)', (t) => {
    expect(mysqlTypeToNativeKey(t)).toBe('mysql:geometry');
  });

  it('case-insensitive (uppercase VARCHAR)', () => {
    expect(mysqlTypeToNativeKey('VARCHAR')).toBe('mysql:varchar');
  });

  it('returns null for unknown type', () => {
    expect(mysqlTypeToNativeKey('rowversion')).toBeNull();
    expect(mysqlTypeToNativeKey('hierarchyid')).toBeNull();
  });

  it('trims whitespace', () => {
    expect(mysqlTypeToNativeKey('  int  ')).toBe('mysql:int');
  });
});

// ════════════════════════════════════════════════════════════════════
// isValidMysqlIdentifier — defensive guard (64 char cap)
// ════════════════════════════════════════════════════════════════════

describe('isValidMysqlIdentifier', () => {
  it.each([
    ['app_db',         true],
    ['db_2025',        true],
    ['_internal',      true],
    ['MyApp$Test',     true],
    ['a'.repeat(64),   true],   // boundary
  ] as const)('%s → valid=%s', (name, expected) => {
    expect(isValidMysqlIdentifier(name)).toBe(expected);
  });

  it.each([
    ['',                     'empty'],
    ['1starts_with_num',     'starts with digit'],
    ['has space',            'contains space'],
    ['drop;table',           'contains semicolon'],
    ['name--comment',        'contains line comment'],
    ['name#hash',            'contains hash comment'],
    ['name/*comment*/',      'contains block comment'],
    ['a'.repeat(65),         'exceeds 64 chars'],
    ['a`embed',              'contains backtick'],
    ["'quote",               'contains quote'],
    ['name@host',            'contains @'],
  ])('rejects %s (%s)', (name) => {
    expect(isValidMysqlIdentifier(name)).toBe(false);
  });

  it('rejects non-string input defensively', () => {
    expect(isValidMysqlIdentifier(undefined as any)).toBe(false);
    expect(isValidMysqlIdentifier(null as any)).toBe(false);
    expect(isValidMysqlIdentifier(42 as any)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// backtickEscape — identifier escape with `` `` `` `` doubling
// ════════════════════════════════════════════════════════════════════

describe('backtickEscape', () => {
  it('wraps name in backticks', () => {
    expect(backtickEscape('users')).toBe('`users`');
  });

  it('doubles literal backticks', () => {
    expect(backtickEscape('weird`name')).toBe('`weird``name`');
    // Input '``edge' → each ` doubled = '````edge' → wrap = '`````edge`' (5+1 backticks)
    expect(backtickEscape('``edge')).toBe('`````edge`');
  });

  it('handles empty name', () => {
    expect(backtickEscape('')).toBe('``');
  });

  it('preserves dots, dashes (legitimate in MySQL identifiers if quoted)', () => {
    expect(backtickEscape('my-table')).toBe('`my-table`');
    expect(backtickEscape('foo.bar')).toBe('`foo.bar`');
  });
});

// ════════════════════════════════════════════════════════════════════
// buildConnectionConfig — paridad executor + multipleStatements:false
// ════════════════════════════════════════════════════════════════════

describe('buildConnectionConfig', () => {
  it('uses creds.host + port + user + password from input', () => {
    const cfg = buildConnectionConfig(FAKE_CREDS, 'mydb');
    expect(cfg.host).toBe('mysql.example.com');
    expect(cfg.port).toBe(3306);
    expect(cfg.user).toBe('app');
    expect(cfg.password).toBe('secret');
    expect(cfg.database).toBe('mydb');
  });

  it('multipleStatements is ALWAYS false (security baseline)', () => {
    expect(buildConnectionConfig(FAKE_CREDS, 'mydb').multipleStatements).toBe(false);
    expect(buildConnectionConfig({} as any, undefined).multipleStatements).toBe(false);
    expect(buildConnectionConfig({ multipleStatements: true } as any, undefined).multipleStatements).toBe(false);
  });

  it('falls back creds.username when user missing', () => {
    const cfg = buildConnectionConfig({ username: 'svc' } as any, undefined);
    expect(cfg.user).toBe('svc');
  });

  it('omits database key when no override AND no creds.database', () => {
    const cfg = buildConnectionConfig({} as any, undefined);
    expect(cfg.database).toBeUndefined();
  });

  it('databaseOverride wins over creds.database', () => {
    const cfg = buildConnectionConfig({ database: 'creds-db' } as any, 'override-db');
    expect(cfg.database).toBe('override-db');
  });

  it('default port 3306 when missing/invalid', () => {
    expect(buildConnectionConfig({} as any, undefined).port).toBe(3306);
    expect(buildConnectionConfig({ port: 'not-a-number' } as any, undefined).port).toBe(3306);
  });

  it('parses string port to number', () => {
    expect(buildConnectionConfig({ port: '33060' } as any, undefined).port).toBe(33060);
  });

  it('SSL config when creds.ssl=true', () => {
    const cfg = buildConnectionConfig({ ...FAKE_CREDS, ssl: true } as any, undefined);
    expect(cfg.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('SSL with allowUnauthorizedCerts=true → rejectUnauthorized=false', () => {
    const cfg = buildConnectionConfig({
      ...FAKE_CREDS, ssl: true, allowUnauthorizedCerts: true,
    } as any, undefined);
    expect((cfg.ssl as any).rejectUnauthorized).toBe(false);
  });

  it('omits SSL when creds.ssl falsy', () => {
    const cfg = buildConnectionConfig(FAKE_CREDS, undefined);
    expect(cfg.ssl).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// listDatabases — INFORMATION_SCHEMA.SCHEMATA
// ════════════════════════════════════════════════════════════════════

describe('listDatabases', () => {
  it('queries SCHEMATA + filters system DBs (mysql/information_schema/perf/sys)', async () => {
    recordsetQueue.push([
      { SCHEMA_NAME: 'app_db',             DEFAULT_CHARACTER_SET_NAME: 'utf8mb4', DEFAULT_COLLATION_NAME: 'utf8mb4_unicode_ci' },
      { SCHEMA_NAME: 'analytics',          DEFAULT_CHARACTER_SET_NAME: 'utf8mb4' },
      { SCHEMA_NAME: 'mysql',              DEFAULT_CHARACTER_SET_NAME: 'utf8mb4' },
      { SCHEMA_NAME: 'information_schema', DEFAULT_CHARACTER_SET_NAME: 'utf8' },
      { SCHEMA_NAME: 'performance_schema', DEFAULT_CHARACTER_SET_NAME: 'utf8' },
      { SCHEMA_NAME: 'sys',                DEFAULT_CHARACTER_SET_NAME: 'utf8' },
    ]);

    const out = await listDatabases(FAKE_CREDS);

    expect(queryLog).toHaveLength(1);
    expect(queryLog[0]!.sql).toContain('FROM INFORMATION_SCHEMA.SCHEMATA');
    expect(queryLog[0]!.inputs).toEqual([]);

    expect(out).toHaveLength(2);
    expect(out.map((d) => d.name)).toEqual(['app_db', 'analytics']);
    expect(out[0]!.defaultCharset).toBe('utf8mb4');
    expect(out[0]!.defaultCollation).toBe('utf8mb4_unicode_ci');
  });

  it('returns empty when only system DBs present', async () => {
    recordsetQueue.push([
      { SCHEMA_NAME: 'mysql' },
      { SCHEMA_NAME: 'information_schema' },
    ]);
    expect(await listDatabases(FAKE_CREDS)).toEqual([]);
  });

  it('case-insensitive system DB filter', async () => {
    recordsetQueue.push([
      { SCHEMA_NAME: 'MYSQL' },
      { SCHEMA_NAME: 'app' },
    ]);
    const out = await listDatabases(FAKE_CREDS);
    expect(out.map((d) => d.name)).toEqual(['app']);
  });

  it('closes connection even on query error', async () => {
    queryShouldThrow = new Error('Access denied');
    await expect(listDatabases(FAKE_CREDS)).rejects.toThrow(/Access denied/);
    expect(connEndCount).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables — INFORMATION_SCHEMA.TABLES
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('queries TABLES with parametrized database input + sort asc', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'orders',     TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: 'app_db', ENGINE: 'InnoDB', TABLE_COLLATION: 'utf8mb4_unicode_ci' },
      { TABLE_NAME: 'customers',  TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: 'app_db', ENGINE: 'InnoDB' },
      { TABLE_NAME: 'order_view', TABLE_TYPE: 'VIEW',       TABLE_SCHEMA: 'app_db' },
    ]);

    const out = await listTables(FAKE_CREDS, 'app_db');

    expect(queryLog[0]!.sql).toContain('FROM INFORMATION_SCHEMA.TABLES');
    expect(queryLog[0]!.sql).toContain('TABLE_SCHEMA = ?');
    expect(queryLog[0]!.sql).toContain('ORDER BY TABLE_NAME ASC');
    expect(queryLog[0]!.inputs).toEqual(['app_db']);

    // Sort handled by MySQL ORDER BY clause — function preserves driver order.
    // Mock fixture order is the order returned (server would have sorted).
    expect(out).toHaveLength(3);
    expect(out[0]!.name).toBe('orders');
    expect(out[0]!.tableType).toBe('BASE TABLE');
    expect(out[0]!.engine).toBe('InnoDB');
    expect(out[2]!.tableType).toBe('VIEW');
    expect(out[2]!.engine).toBeUndefined();  // VIEW has no engine
  });

  it('filters by tableTypes opt = ["BASE TABLE"] excludes views', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'orders', TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: 'app_db' },
      { TABLE_NAME: 'v1',     TABLE_TYPE: 'VIEW',       TABLE_SCHEMA: 'app_db' },
    ]);
    const out = await listTables(FAKE_CREDS, 'app_db', { tableTypes: ['BASE TABLE'] });
    expect(out).toHaveLength(1);
    expect(out[0]!.name).toBe('orders');
  });

  it('throws on empty database', async () => {
    await expect(listTables(FAKE_CREDS, '')).rejects.toThrow(/database is required/);
  });

  it('rejects invalid database name (injection guard)', async () => {
    await expect(listTables(FAKE_CREDS, 'db; DROP TABLE x')).rejects.toThrow(/invalid database name/);
    await expect(listTables(FAKE_CREDS, 'db--comment')).rejects.toThrow(/invalid database name/);
    await expect(listTables(FAKE_CREDS, 'db#hash')).rejects.toThrow(/invalid database name/);
    await expect(listTables(FAKE_CREDS, ' ')).rejects.toThrow(/invalid database name/);
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableSchema — 3 round-trips (Fase 17.6 M.4: + TABLES preflight)
// ════════════════════════════════════════════════════════════════════

/**
 * Helper para pushear el preflight TABLES query (1st round-trip post-17.6
 * M.4). Default tableType=BASE TABLE; pasar 'VIEW' para test VIEW path.
 */
function pushPreflightFor(
  tableName: string,
  type: 'BASE TABLE' | 'VIEW' = 'BASE TABLE',
  engine: string = 'InnoDB',
  collation: string = 'utf8mb4_unicode_ci',
) {
  recordsetQueue.push([{
    TABLE_NAME:      tableName,
    TABLE_TYPE:      type,
    TABLE_SCHEMA:    'app_db',
    ENGINE:          engine,
    TABLE_COLLATION: collation,
  }]);
}

describe('getTableSchema', () => {
  it('runs 3 queries: TABLES preflight + columns + primary key, parametrized', async () => {
    pushPreflightFor('users');
    recordsetQueue.push([
      { COLUMN_NAME: 'id',       ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11) unsigned', CHARACTER_MAXIMUM_LENGTH: null,
        NUMERIC_PRECISION: 10, NUMERIC_SCALE: 0, COLUMN_DEFAULT: null,
        COLUMN_KEY: 'PRI', EXTRA: 'auto_increment' },
      { COLUMN_NAME: 'email',    ORDINAL_POSITION: 2, IS_NULLABLE: 'NO',
        DATA_TYPE: 'varchar', COLUMN_TYPE: 'varchar(255)', CHARACTER_MAXIMUM_LENGTH: 255,
        COLUMN_DEFAULT: null, COLUMN_KEY: 'UNI', EXTRA: '' },
      { COLUMN_NAME: 'created_at', ORDINAL_POSITION: 3, IS_NULLABLE: 'NO',
        DATA_TYPE: 'datetime', COLUMN_TYPE: 'datetime',
        COLUMN_DEFAULT: 'CURRENT_TIMESTAMP', COLUMN_KEY: '', EXTRA: 'DEFAULT_GENERATED' },
    ]);
    recordsetQueue.push([
      { COLUMN_NAME: 'id', ORDINAL_POSITION: 1 },
    ]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'users');

    expect(queryLog).toHaveLength(3);
    expect(queryLog[0]!.sql).toContain('FROM INFORMATION_SCHEMA.TABLES');
    expect(queryLog[0]!.inputs).toEqual(['app_db', 'users']);
    expect(queryLog[1]!.sql).toContain('FROM INFORMATION_SCHEMA.COLUMNS');
    expect(queryLog[1]!.inputs).toEqual(['app_db', 'users']);
    expect(queryLog[2]!.sql).toContain('PRIMARY KEY');
    expect(queryLog[2]!.inputs).toEqual(['app_db', 'users']);

    expect(schema.database).toBe('app_db');
    expect(schema.table.name).toBe('users');
    expect(schema.table.tableType).toBe('BASE TABLE');
    expect(schema.columns).toHaveLength(3);
    expect(schema.primaryKey).toEqual(['id']);
    expect(schema.autoIncrementColumn).toBe('id');

    // id — int unsigned, PK, AUTO_INCREMENT
    expect(schema.columns[0]!.dataType).toBe('int');
    expect(schema.columns[0]!.nativeType).toBe('mysql:int');
    expect(schema.columns[0]!.unsigned).toBe(true);
    expect(schema.columns[0]!.isAutoIncrement).toBe(true);
    expect(schema.columns[0]!.isPrimaryKey).toBe(true);

    // email — varchar(255), UNIQUE (not PK)
    expect(schema.columns[1]!.dataType).toBe('varchar');
    expect(schema.columns[1]!.characterMaxLength).toBe(255);
    expect(schema.columns[1]!.isPrimaryKey).toBe(false);
    expect(schema.columns[1]!.isAutoIncrement).toBe(false);

    // created_at — datetime con default CURRENT_TIMESTAMP
    expect(schema.columns[2]!.dataType).toBe('datetime');
    expect(schema.columns[2]!.columnDefault).toBe('CURRENT_TIMESTAMP');
  });

  it('handles table without auto_increment', async () => {
    pushPreflightFor('products');
    recordsetQueue.push([
      { COLUMN_NAME: 'sku',  ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'varchar', COLUMN_TYPE: 'varchar(50)',
        COLUMN_KEY: 'PRI', EXTRA: '' },
    ]);
    recordsetQueue.push([{ COLUMN_NAME: 'sku', ORDINAL_POSITION: 1 }]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'products');
    expect(schema.autoIncrementColumn).toBeUndefined();
    expect(schema.columns[0]!.isAutoIncrement).toBe(false);
    expect(schema.primaryKey).toEqual(['sku']);
  });

  it('handles table without primary key', async () => {
    pushPreflightFor('staging');
    recordsetQueue.push([
      { COLUMN_NAME: 'x', ORDINAL_POSITION: 1, IS_NULLABLE: 'YES',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11)' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'staging');
    expect(schema.primaryKey).toEqual([]);
    expect(schema.columns[0]!.isPrimaryKey).toBe(false);
  });

  it('handles composite primary key (multiple columns)', async () => {
    pushPreflightFor('order_lines');
    recordsetQueue.push([
      { COLUMN_NAME: 'order_id',  ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11) unsigned', COLUMN_KEY: 'PRI', EXTRA: '' },
      { COLUMN_NAME: 'line_item', ORDINAL_POSITION: 2, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11)', COLUMN_KEY: '', EXTRA: '' },
      { COLUMN_NAME: 'qty',       ORDINAL_POSITION: 3, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11)' },
    ]);
    recordsetQueue.push([
      { COLUMN_NAME: 'order_id',  ORDINAL_POSITION: 1 },
      { COLUMN_NAME: 'line_item', ORDINAL_POSITION: 2 },
    ]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'order_lines');
    expect(schema.primaryKey).toEqual(['order_id', 'line_item']);
    expect(schema.columns[0]!.isPrimaryKey).toBe(true);
    expect(schema.columns[1]!.isPrimaryKey).toBe(true);
    expect(schema.columns[2]!.isPrimaryKey).toBe(false);
  });

  it('extracts ENUM allowed values from COLUMN_TYPE', async () => {
    pushPreflightFor('orders');
    recordsetQueue.push([
      { COLUMN_NAME: 'status', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'enum', COLUMN_TYPE: "enum('active','pending','closed')",
        COLUMN_KEY: '', EXTRA: '' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'orders');
    expect(schema.columns[0]!.dataType).toBe('enum');
    expect(schema.columns[0]!.enumValues).toEqual(['active', 'pending', 'closed']);
    expect(schema.columns[0]!.setValues).toBeUndefined();
  });

  it('extracts SET allowed values from COLUMN_TYPE', async () => {
    pushPreflightFor('roles');
    recordsetQueue.push([
      { COLUMN_NAME: 'flags', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'set', COLUMN_TYPE: "set('admin','user','guest')",
        COLUMN_KEY: '', EXTRA: '' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'roles');
    expect(schema.columns[0]!.setValues).toEqual(['admin', 'user', 'guest']);
    expect(schema.columns[0]!.enumValues).toBeUndefined();
  });

  it('handles ENUM with escaped quotes in values', async () => {
    pushPreflightFor('family');
    recordsetQueue.push([
      { COLUMN_NAME: 'state', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'enum', COLUMN_TYPE: "enum('O''Brien','Smith')",
        COLUMN_KEY: '', EXTRA: '' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'family');
    expect(schema.columns[0]!.enumValues).toEqual(["O'Brien", 'Smith']);
  });

  it('decimal precision/scale captured', async () => {
    pushPreflightFor('products');
    recordsetQueue.push([
      { COLUMN_NAME: 'price', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'decimal', COLUMN_TYPE: 'decimal(10,2)',
        NUMERIC_PRECISION: 10, NUMERIC_SCALE: 2,
        COLUMN_KEY: '', EXTRA: '' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'products');
    expect(schema.columns[0]!.numericPrecision).toBe(10);
    expect(schema.columns[0]!.numericScale).toBe(2);
    expect(schema.columns[0]!.columnType).toBe('decimal(10,2)');
  });

  it('detects unsigned variant from COLUMN_TYPE', async () => {
    pushPreflightFor('metrics');
    recordsetQueue.push([
      { COLUMN_NAME: 'count_signed',   ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11)' },
      { COLUMN_NAME: 'count_unsigned', ORDINAL_POSITION: 2, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11) unsigned' },
      { COLUMN_NAME: 'big_unsigned',   ORDINAL_POSITION: 3, IS_NULLABLE: 'NO',
        DATA_TYPE: 'bigint', COLUMN_TYPE: 'bigint(20) UNSIGNED' },  // case-insensitive
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'metrics');
    expect(schema.columns[0]!.unsigned).toBe(false);
    expect(schema.columns[1]!.unsigned).toBe(true);
    expect(schema.columns[2]!.unsigned).toBe(true);  // uppercase UNSIGNED
  });

  it('preserves unknown native types as fallback', async () => {
    pushPreflightFor('odd');
    recordsetQueue.push([
      { COLUMN_NAME: 'weird', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'futuretype', COLUMN_TYPE: 'futuretype(99)' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'odd');
    expect(schema.columns[0]!.dataType).toBe('futuretype');
    expect(schema.columns[0]!.nativeType).toBe('mysql:futuretype');
  });

  it('throws on missing inputs', async () => {
    await expect(getTableSchema(FAKE_CREDS, '', 't')).rejects.toThrow(/database is required/);
    await expect(getTableSchema(FAKE_CREDS, 'db', '')).rejects.toThrow(/table is required/);
  });

  it('rejects malicious database name', async () => {
    await expect(getTableSchema(FAKE_CREDS, "db'; DROP", 'users'))
      .rejects.toThrow(/invalid database name/);
  });

  it('database + table inputs go via parametrized inputs (defense-in-depth)', async () => {
    const evilTable = "users'; DELETE FROM x; --";
    // Preflight fakes the table existing so we can verify all 3 queries use parametrized inputs
    recordsetQueue.push([{
      TABLE_NAME: evilTable, TABLE_TYPE: 'BASE TABLE', TABLE_SCHEMA: 'app_db',
    }]);
    recordsetQueue.push([]);
    recordsetQueue.push([]);

    await getTableSchema(FAKE_CREDS, 'app_db', evilTable);

    for (const q of queryLog) {
      expect(q.sql).not.toContain('DELETE FROM x');
      // table value goes via inputs, not interpolation
      expect(q.inputs).toContain(evilTable);
    }
  });

  it('throws when preflight returns 0 rows (table not found)', async () => {
    recordsetQueue.push([]);  // empty preflight → table not found

    await expect(getTableSchema(FAKE_CREDS, 'app_db', 'ghost_table'))
      .rejects.toThrow(/table 'app_db\.ghost_table' not found/);
  });

  it('captures real tableType from preflight (BASE TABLE vs VIEW)', async () => {
    pushPreflightFor('user_view', 'VIEW');
    recordsetQueue.push([
      { COLUMN_NAME: 'id', ORDINAL_POSITION: 1, IS_NULLABLE: 'NO',
        DATA_TYPE: 'int', COLUMN_TYPE: 'int(11)' },
    ]);
    recordsetQueue.push([]);

    const schema = await getTableSchema(FAKE_CREDS, 'app_db', 'user_view');
    expect(schema.table.tableType).toBe('VIEW');
  });
});
