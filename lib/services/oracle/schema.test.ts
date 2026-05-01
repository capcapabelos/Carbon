// ═══════════════════════════════════════════════════════════════════
// lib/services/oracle/schema.test.ts — Fase 18.1
//
// Mockea el driver `oracledb` para verificar:
//   · Connection config builder (TNS auto-parse + wallet support)
//   · Identifier validation (Oracle name regex strict, 128 char cap)
//   · Double-quote escape with `""` doubling
//   · Native type catalog (oracle:<canonical>) — 30+ types incl.
//     compound TIMESTAMP/INTERVAL variants
//   · 3 capabilities públicas con queries parametrizadas via `:name` binds
//   · Identity capture (12c+ IDENTITY_COLUMN='YES' surface)
//   · System user/table prefix filtering
//   · TNS → Easy Connect fallback (NJS-515 retry)
//   · closeConnSafely race con timeout
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructura
// ────────────────────────────────────────────────────────────────────

interface MockQueryCapture {
  sql:    string;
  inputs: Record<string, unknown>;
  options?: Record<string, unknown>;
}

let lastConfig:        any                 = null;
let getConnectionLog:  any[]               = [];
let queryLog:          MockQueryCapture[]  = [];
let recordsetQueue:    any[][]             = [];
let queryShouldThrow:  Error | null        = null;
let getConnShouldThrow: { err: Error; once: boolean } | null = null;
let connCloseCount     = 0;

vi.mock('oracledb', () => {
  const getConnection = vi.fn(async (config: any) => {
    lastConfig = config;
    getConnectionLog.push(config);
    if (getConnShouldThrow) {
      const err = getConnShouldThrow.err;
      if (getConnShouldThrow.once) getConnShouldThrow = null;
      throw err;
    }
    return {
      execute: vi.fn(async (sql: string, inputs: Record<string, unknown> = {}, options: any = {}) => {
        queryLog.push({ sql, inputs, options });
        if (queryShouldThrow) throw queryShouldThrow;
        const rows = recordsetQueue.shift() ?? [];
        return { rows, metaData: [], rowsAffected: 0 };
      }),
      close: vi.fn(async () => { connCloseCount++; }),
    };
  });
  return {
    default: {
      getConnection,
      OUT_FORMAT_OBJECT: 4002,
    },
    getConnection,
    OUT_FORMAT_OBJECT: 4002,
  };
});

import {
  buildConnectionConfig,
  buildConnectionString,
  closeConnSafely,
  doubleQuoteEscape,
  getTableSchema,
  isValidOracleIdentifier,
  listSchemas,
  listTables,
  oracleTypeToNativeKey,
  parseTNSDescriptor,
  tnsToEasyConnect,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_CREDS: ServiceCredentials = {
  host: 'oracle.example.com',
  port: 1521,
  serviceName: 'orclpdb',
  user: 'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  getConnectionLog = [];
  queryLog = [];
  recordsetQueue = [];
  queryShouldThrow = null;
  getConnShouldThrow = null;
  connCloseCount = 0;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// oracleTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('oracleTypeToNativeKey', () => {
  it.each([
    // Numeric
    ['NUMBER',         'oracle:number'],
    ['INTEGER',        'oracle:integer'],
    ['INT',            'oracle:integer'],
    ['SMALLINT',       'oracle:integer'],
    ['NUMERIC',        'oracle:number'],
    ['DECIMAL',        'oracle:number'],
    ['DEC',            'oracle:number'],
    ['FLOAT',          'oracle:float'],
    ['REAL',           'oracle:float'],
    ['BINARY_FLOAT',   'oracle:binary_float'],
    ['BINARY_DOUBLE',  'oracle:binary_double'],
    // String single-byte
    ['CHAR',           'oracle:char'],
    ['CHARACTER',      'oracle:char'],
    ['VARCHAR',        'oracle:varchar2'],
    ['VARCHAR2',       'oracle:varchar2'],
    ['LONG',           'oracle:long'],
    // String UTF-16
    ['NCHAR',          'oracle:nchar'],
    ['NVARCHAR2',      'oracle:nvarchar2'],
    // LOB
    ['CLOB',           'oracle:clob'],
    ['NCLOB',          'oracle:nclob'],
    ['BLOB',           'oracle:blob'],
    ['BFILE',          'oracle:bfile'],
    // Binary
    ['RAW',            'oracle:raw'],
    ['LONG RAW',       'oracle:long_raw'],
    // Identifiers
    ['ROWID',          'oracle:rowid'],
    ['UROWID',         'oracle:urowid'],
    // Other
    ['XMLTYPE',        'oracle:xmltype'],
    ['JSON',           'oracle:json'],
    ['BOOLEAN',        'oracle:boolean'],
    ['VECTOR',         'oracle:vector'],
    ['SDO_GEOMETRY',   'oracle:sdo_geometry'],
  ] as const)('%s → %s', (dataType, expected) => {
    expect(oracleTypeToNativeKey(dataType)).toBe(expected);
  });

  // Compound temporal — collapse precision suffix
  it.each([
    ['DATE',                              'oracle:date'],
    ['TIMESTAMP',                         'oracle:timestamp'],
    ['TIMESTAMP(6)',                      'oracle:timestamp'],
    ['TIMESTAMP(0)',                      'oracle:timestamp'],
    ['TIMESTAMP(9)',                      'oracle:timestamp'],
    ['TIMESTAMP(6) WITH TIME ZONE',       'oracle:timestamp_with_tz'],
    ['TIMESTAMP WITH TIME ZONE',          'oracle:timestamp_with_tz'],
    ['TIMESTAMP(9) WITH TIME ZONE',       'oracle:timestamp_with_tz'],
    ['TIMESTAMP(6) WITH LOCAL TIME ZONE', 'oracle:timestamp_with_local_tz'],
    ['TIMESTAMP WITH LOCAL TIME ZONE',    'oracle:timestamp_with_local_tz'],
  ] as const)('compound temporal %s → %s', (dataType, expected) => {
    expect(oracleTypeToNativeKey(dataType)).toBe(expected);
  });

  // Compound interval — collapse precision suffix
  it.each([
    ['INTERVAL YEAR(2) TO MONTH',         'oracle:interval_year_to_month'],
    ['INTERVAL YEAR TO MONTH',            'oracle:interval_year_to_month'],
    ['INTERVAL YEAR(4) TO MONTH',         'oracle:interval_year_to_month'],
    ['INTERVAL DAY(2) TO SECOND(6)',      'oracle:interval_day_to_second'],
    ['INTERVAL DAY TO SECOND',            'oracle:interval_day_to_second'],
    ['INTERVAL DAY(9) TO SECOND(9)',      'oracle:interval_day_to_second'],
  ] as const)('compound interval %s → %s', (dataType, expected) => {
    expect(oracleTypeToNativeKey(dataType)).toBe(expected);
  });

  it('case-insensitive (lowercase varchar2)', () => {
    expect(oracleTypeToNativeKey('varchar2')).toBe('oracle:varchar2');
    expect(oracleTypeToNativeKey('Number')).toBe('oracle:number');
  });

  it('returns null for unknown type', () => {
    expect(oracleTypeToNativeKey('hierarchyid')).toBeNull();
    expect(oracleTypeToNativeKey('rowversion')).toBeNull();
    expect(oracleTypeToNativeKey('text')).toBeNull();   // Oracle no tiene 'text'
    expect(oracleTypeToNativeKey('')).toBeNull();
  });

  it('returns null for unrecognized interval flavor', () => {
    expect(oracleTypeToNativeKey('INTERVAL HOUR TO MINUTE')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(oracleTypeToNativeKey(undefined as any)).toBeNull();
    expect(oracleTypeToNativeKey(null as any)).toBeNull();
    expect(oracleTypeToNativeKey(42 as any)).toBeNull();
  });

  it('trims whitespace', () => {
    expect(oracleTypeToNativeKey('  NUMBER  ')).toBe('oracle:number');
  });
});

// ════════════════════════════════════════════════════════════════════
// isValidOracleIdentifier — defensive guard (128 char cap)
// ════════════════════════════════════════════════════════════════════

describe('isValidOracleIdentifier', () => {
  it.each([
    ['HR',              true],
    ['EMPLOYEES',       true],
    ['MyTable',         true],
    ['table_2025',      true],
    ['_internal',       false],   // Oracle requires letter as first char
    ['MyApp$Test#prod', true],
    ['a'.repeat(128),   true],   // boundary
  ] as const)('%s → valid=%s', (name, expected) => {
    expect(isValidOracleIdentifier(name)).toBe(expected);
  });

  it.each([
    ['',                     'empty'],
    ['1starts_with_num',     'starts with digit'],
    ['has space',            'contains space'],
    ['drop;table',           'contains semicolon'],
    ['name--comment',        'contains line comment'],
    ['name/*comment*/',      'contains block comment'],
    ['a'.repeat(129),        'exceeds 128 chars'],
    ['a"embed',              'contains double-quote'],
    ["'quote",               'contains single-quote'],
    ['name@host',            'contains @'],
    ['name-dash',            'contains dash'],
  ])('rejects %s (%s)', (name) => {
    expect(isValidOracleIdentifier(name)).toBe(false);
  });

  it('rejects non-string input defensively', () => {
    expect(isValidOracleIdentifier(undefined as any)).toBe(false);
    expect(isValidOracleIdentifier(null as any)).toBe(false);
    expect(isValidOracleIdentifier(42 as any)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// doubleQuoteEscape — identifier escape with `""` doubling
// ════════════════════════════════════════════════════════════════════

describe('doubleQuoteEscape', () => {
  it('wraps name in double-quotes', () => {
    expect(doubleQuoteEscape('USERS')).toBe('"USERS"');
  });

  it('doubles literal double-quotes', () => {
    expect(doubleQuoteEscape('weird"name')).toBe('"weird""name"');
    expect(doubleQuoteEscape('""edge')).toBe('"""""edge"');
  });

  it('handles empty name', () => {
    expect(doubleQuoteEscape('')).toBe('""');
  });

  it('preserves dots, dashes (legitimate cuando quoted)', () => {
    expect(doubleQuoteEscape('my-table')).toBe('"my-table"');
    expect(doubleQuoteEscape('foo.bar')).toBe('"foo.bar"');
  });

  it('does NOT uppercase — caller responsability', () => {
    expect(doubleQuoteEscape('lower_case')).toBe('"lower_case"');
  });
});

// ════════════════════════════════════════════════════════════════════
// parseTNSDescriptor + tnsToEasyConnect
// ════════════════════════════════════════════════════════════════════

describe('parseTNSDescriptor', () => {
  it('extracts host/port/service_name/protocol from canonical TNS', () => {
    const tns = '(description=(retry_count=20)(retry_delay=3)(address=(protocol=tcps)(port=1522)(host=adb.us-phoenix-1.oraclecloud.com))(connect_data=(service_name=db_medium.adb.oraclecloud.com))(security=(ssl_server_dn_match=yes)))';
    expect(parseTNSDescriptor(tns)).toEqual({
      host:        'adb.us-phoenix-1.oraclecloud.com',
      port:        1522,
      serviceName: 'db_medium.adb.oraclecloud.com',
      protocol:    'tcps',
    });
  });

  it('defaults protocol to tcps when missing', () => {
    const tns = '(description=(address=(host=h)(port=1522))(connect_data=(service_name=svc)))';
    expect(parseTNSDescriptor(tns)?.protocol).toBe('tcps');
  });

  it('returns null when host missing', () => {
    expect(parseTNSDescriptor('(description=(address=(port=1521))(connect_data=(service_name=svc)))')).toBeNull();
  });

  it('returns null when port missing', () => {
    expect(parseTNSDescriptor('(description=(address=(host=h))(connect_data=(service_name=svc)))')).toBeNull();
  });

  it('returns null when service_name missing', () => {
    expect(parseTNSDescriptor('(description=(address=(host=h)(port=1521))(connect_data=()))')).toBeNull();
  });

  it('returns null for non-string input', () => {
    expect(parseTNSDescriptor(undefined as any)).toBeNull();
    expect(parseTNSDescriptor(null as any)).toBeNull();
  });

  it('handles whitespace insensitively', () => {
    const tns = '( description = ( address = ( protocol = tcp ) ( host = h ) ( port = 1521 ) ) ( connect_data = ( service_name = svc ) ) )';
    const parsed = parseTNSDescriptor(tns);
    expect(parsed?.host).toBe('h');
    expect(parsed?.port).toBe(1521);
    expect(parsed?.serviceName).toBe('svc');
  });
});

describe('tnsToEasyConnect', () => {
  it('converts canonical Oracle Cloud TNS to tcps://...', () => {
    const tns = '(description=(address=(protocol=tcps)(port=1522)(host=adb.example.com))(connect_data=(service_name=svc_medium)))';
    expect(tnsToEasyConnect(tns)).toBe('tcps://adb.example.com:1522/svc_medium');
  });

  it('returns null for non-TNS input', () => {
    expect(tnsToEasyConnect('host:port/service')).toBeNull();
    expect(tnsToEasyConnect('')).toBeNull();
    expect(tnsToEasyConnect(undefined as any)).toBeNull();
  });

  it('returns null when TNS components incomplete', () => {
    expect(tnsToEasyConnect('(description=(garbage))')).toBeNull();
  });

  it('preserves explicit tcp protocol when not tcps', () => {
    const tns = '(description=(address=(protocol=tcp)(port=1521)(host=h))(connect_data=(service_name=svc)))';
    expect(tnsToEasyConnect(tns)).toBe('tcp://h:1521/svc');
  });
});

// ════════════════════════════════════════════════════════════════════
// buildConnectionString — resolve from structured creds
// ════════════════════════════════════════════════════════════════════

describe('buildConnectionString', () => {
  it('uses creds.connectionString when present (preserves verbatim)', () => {
    const tns = '(description=(...))';
    expect(buildConnectionString({ connectionString: tns } as any)).toBe(tns);
  });

  it('trims connectionString whitespace', () => {
    expect(buildConnectionString({ connectionString: '  tcps://h:1522/svc  ' } as any))
      .toBe('tcps://h:1522/svc');
  });

  it('builds Easy Connect from host+port+serviceName', () => {
    expect(buildConnectionString({ host: 'h', port: 1521, serviceName: 'orcl' } as any))
      .toBe('h:1521/orcl');
  });

  it('builds TNS for SID-based connect', () => {
    const cs = buildConnectionString({ host: 'h', port: 1521, sid: 'XE' } as any);
    expect(cs).toContain('SID=XE');
    expect(cs).toContain('HOST=h');
    expect(cs).toContain('PORT=1521');
  });

  it('default port 1521 when missing', () => {
    expect(buildConnectionString({ host: 'h', serviceName: 'svc' } as any))
      .toBe('h:1521/svc');
  });

  it('default host localhost when missing', () => {
    expect(buildConnectionString({ serviceName: 'svc' } as any))
      .toBe('localhost:1521/svc');
  });

  it('falls back to ORCL when no service/sid', () => {
    expect(buildConnectionString({ host: 'h' } as any)).toBe('h:1521/ORCL');
  });

  it('parses string port to number', () => {
    expect(buildConnectionString({ host: 'h', port: '1525', serviceName: 'svc' } as any))
      .toBe('h:1525/svc');
  });

  it('empty connectionString triggers fallback to structured', () => {
    expect(buildConnectionString({ connectionString: '   ', host: 'h', serviceName: 's' } as any))
      .toBe('h:1521/s');
  });
});

// ════════════════════════════════════════════════════════════════════
// buildConnectionConfig — wallet support + user/password
// ════════════════════════════════════════════════════════════════════

describe('buildConnectionConfig', () => {
  it('uses creds.user + password + connectString from structured', () => {
    const cfg = buildConnectionConfig(FAKE_CREDS);
    expect(cfg.user).toBe('app');
    expect(cfg.password).toBe('secret');
    expect(cfg.connectString).toBe('oracle.example.com:1521/orclpdb');
  });

  it('falls back creds.username when user missing', () => {
    const cfg = buildConnectionConfig({ username: 'svc', password: 'p', host: 'h', serviceName: 's' } as any);
    expect(cfg.user).toBe('svc');
  });

  it('includes walletLocation when present', () => {
    const cfg = buildConnectionConfig({
      ...FAKE_CREDS, walletLocation: '/path/to/wallet',
    } as any);
    expect(cfg.walletLocation).toBe('/path/to/wallet');
  });

  it('includes walletPassword when present', () => {
    const cfg = buildConnectionConfig({
      ...FAKE_CREDS, walletLocation: '/wallet', walletPassword: 'wpass',
    } as any);
    expect(cfg.walletPassword).toBe('wpass');
  });

  it('omits wallet keys when not in creds', () => {
    const cfg = buildConnectionConfig(FAKE_CREDS);
    expect(cfg.walletLocation).toBeUndefined();
    expect(cfg.walletPassword).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// closeConnSafely — race con timeout
// ════════════════════════════════════════════════════════════════════

describe('closeConnSafely', () => {
  it('calls conn.close()', async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const conn = { close };
    await closeConnSafely(conn, 100);
    expect(close).toHaveBeenCalledOnce();
  });

  it('no-ops when conn is null', async () => {
    await expect(closeConnSafely(null as any, 100)).resolves.toBeUndefined();
  });

  it('swallows close errors', async () => {
    const conn = { close: vi.fn().mockRejectedValue(new Error('boom')) };
    await expect(closeConnSafely(conn, 100)).resolves.toBeUndefined();
  });

  it('races with timeout — never blocks past timeout', async () => {
    // close that never resolves (simulates network hang)
    const conn = { close: () => new Promise(() => {}) };
    const start = Date.now();
    await closeConnSafely(conn, 50);
    expect(Date.now() - start).toBeLessThan(500);   // generous bound, should be ~50ms
  });
});

// ════════════════════════════════════════════════════════════════════
// listSchemas — ALL_USERS
// ════════════════════════════════════════════════════════════════════

describe('listSchemas', () => {
  it('queries ALL_USERS sorted ascending', async () => {
    recordsetQueue.push([
      { USERNAME: 'HR',        DEFAULT_TABLESPACE: 'USERS', CREATED: new Date('2024-01-15T00:00:00Z') },
      { USERNAME: 'SALES',     DEFAULT_TABLESPACE: 'USERS', CREATED: '2024-02-01T00:00:00.000Z' },
    ]);
    const result = await listSchemas(FAKE_CREDS);
    expect(result).toEqual([
      { name: 'HR',    defaultTablespace: 'USERS', created: '2024-01-15T00:00:00.000Z' },
      { name: 'SALES', defaultTablespace: 'USERS', created: '2024-02-01T00:00:00.000Z' },
    ]);
    expect(queryLog[0]?.sql).toContain('ALL_USERS');
    expect(queryLog[0]?.sql).toContain('ORDER BY USERNAME ASC');
  });

  it('filters system users (SYS, SYSTEM, OUTLN, etc.)', async () => {
    recordsetQueue.push([
      { USERNAME: 'SYS' },
      { USERNAME: 'SYSTEM' },
      { USERNAME: 'OUTLN' },
      { USERNAME: 'DBSNMP' },
      { USERNAME: 'XS$NULL' },
      { USERNAME: 'HR' },          // user — keep
      { USERNAME: 'CTXSYS' },
    ]);
    const result = await listSchemas(FAKE_CREDS);
    expect(result.map((s) => s.name)).toEqual(['HR']);
  });

  it('filters APEX_* prefix and C##* common-users', async () => {
    recordsetQueue.push([
      { USERNAME: 'APEX_220100' },
      { USERNAME: 'APEX_REST_PUBLIC_USER' },
      { USERNAME: 'C##COMMON_USER' },
      { USERNAME: 'MY_APP' },        // user — keep
    ]);
    const result = await listSchemas(FAKE_CREDS);
    expect(result.map((s) => s.name)).toEqual(['MY_APP']);
  });

  it('filters Oracle Cloud system users (GGADMIN, ADBSNMP)', async () => {
    recordsetQueue.push([
      { USERNAME: 'GGADMIN' },
      { USERNAME: 'ADBSNMP' },
      { USERNAME: 'ADBADMIN' },
      { USERNAME: 'ADMIN' },          // user-facing — keep
    ]);
    const result = await listSchemas(FAKE_CREDS);
    expect(result.map((s) => s.name)).toEqual(['ADMIN']);
  });

  it('omits defaultTablespace when missing', async () => {
    recordsetQueue.push([{ USERNAME: 'HR' }]);
    const result = await listSchemas(FAKE_CREDS);
    expect(result[0]?.defaultTablespace).toBeUndefined();
    expect(result[0]?.created).toBeUndefined();
  });

  it('returns empty array when no rows', async () => {
    recordsetQueue.push([]);
    expect(await listSchemas(FAKE_CREDS)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables — UNION ALL_TABLES + ALL_VIEWS
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('queries UNION ALL_TABLES + ALL_VIEWS by owner', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'CUSTOMERS', OWNER: 'HR', TABLE_TYPE: 'TABLE', ESTIMATED_ROWS: 1000 },
      { TABLE_NAME: 'EMPLOYEES', OWNER: 'HR', TABLE_TYPE: 'TABLE', ESTIMATED_ROWS: 500 },
      { TABLE_NAME: 'V_REPORT',  OWNER: 'HR', TABLE_TYPE: 'VIEW',  ESTIMATED_ROWS: null },
    ]);
    const result = await listTables(FAKE_CREDS, 'HR');
    expect(result).toEqual([
      { name: 'CUSTOMERS', schema: 'HR', tableType: 'TABLE', estimatedRows: 1000 },
      { name: 'EMPLOYEES', schema: 'HR', tableType: 'TABLE', estimatedRows: 500 },
      { name: 'V_REPORT',  schema: 'HR', tableType: 'VIEW' },
    ]);
    expect(queryLog[0]?.sql).toContain('ALL_TABLES');
    expect(queryLog[0]?.sql).toContain('ALL_VIEWS');
    expect(queryLog[0]?.sql).toContain(':owner');
    expect(queryLog[0]?.inputs.owner).toBe('HR');
  });

  it('upper-cases owner before binding', async () => {
    recordsetQueue.push([]);
    await listTables(FAKE_CREDS, 'hr');
    expect(queryLog[0]?.inputs.owner).toBe('HR');
  });

  it('filters system table prefixes (SYS_, BIN$, MLOG$, etc.)', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'SYS_TEMP_FBT',     OWNER: 'HR', TABLE_TYPE: 'TABLE' },
      { TABLE_NAME: 'BIN$0xyz==$0',     OWNER: 'HR', TABLE_TYPE: 'TABLE' },
      { TABLE_NAME: 'MLOG$_CUSTOMERS',  OWNER: 'HR', TABLE_TYPE: 'TABLE' },
      { TABLE_NAME: 'AQ$_QUEUES',       OWNER: 'HR', TABLE_TYPE: 'TABLE' },
      { TABLE_NAME: 'CUSTOMERS',        OWNER: 'HR', TABLE_TYPE: 'TABLE', ESTIMATED_ROWS: 100 },
    ]);
    const result = await listTables(FAKE_CREDS, 'HR');
    expect(result.map((r) => r.name)).toEqual(['CUSTOMERS']);
  });

  it('respects opts.tableTypes filter (TABLE only)', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'CUSTOMERS', OWNER: 'HR', TABLE_TYPE: 'TABLE' },
      { TABLE_NAME: 'V_REPORT',  OWNER: 'HR', TABLE_TYPE: 'VIEW' },
    ]);
    const result = await listTables(FAKE_CREDS, 'HR', { tableTypes: ['TABLE'] });
    expect(result.map((r) => r.tableType)).toEqual(['TABLE']);
  });

  it('respects opts.tableTypes filter (VIEW only)', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'CUSTOMERS', OWNER: 'HR', TABLE_TYPE: 'TABLE' },
      { TABLE_NAME: 'V_REPORT',  OWNER: 'HR', TABLE_TYPE: 'VIEW' },
    ]);
    const result = await listTables(FAKE_CREDS, 'HR', { tableTypes: ['VIEW'] });
    expect(result.map((r) => r.tableType)).toEqual(['VIEW']);
  });

  it('omits estimatedRows when 0 or null', async () => {
    recordsetQueue.push([
      { TABLE_NAME: 'EMPTY_TABLE', OWNER: 'HR', TABLE_TYPE: 'TABLE', ESTIMATED_ROWS: 0 },
    ]);
    const result = await listTables(FAKE_CREDS, 'HR');
    expect(result[0]?.estimatedRows).toBeUndefined();
  });

  it('throws when schema is empty', async () => {
    await expect(listTables(FAKE_CREDS, '')).rejects.toThrow(/schema is required/);
  });

  it('throws when schema is invalid', async () => {
    await expect(listTables(FAKE_CREDS, 'has space')).rejects.toThrow(/invalid schema name/);
    await expect(listTables(FAKE_CREDS, '1starts')).rejects.toThrow(/invalid schema name/);
  });

  it('returns empty array when no rows', async () => {
    recordsetQueue.push([]);
    expect(await listTables(FAKE_CREDS, 'HR')).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableSchema — 3 round-trips (preflight + columns + PK)
// ════════════════════════════════════════════════════════════════════

describe('getTableSchema', () => {
  function pushPreflight(tableName: string, type: 'TABLE' | 'VIEW' = 'TABLE', estimatedRows?: number) {
    recordsetQueue.push([{
      TABLE_NAME: tableName,
      OWNER: 'HR',
      TABLE_TYPE: type,
      ESTIMATED_ROWS: estimatedRows ?? 0,
    }]);
  }

  it('issues 3 round-trips: preflight + columns + PK', async () => {
    pushPreflight('EMPLOYEES', 'TABLE', 500);
    recordsetQueue.push([
      { COLUMN_NAME: 'ID',         COLUMN_ID: 1, DATA_TYPE: 'NUMBER',    DATA_PRECISION: 10, DATA_SCALE: 0, NULLABLE: 'N', IDENTITY_COLUMN: 'YES' },
      { COLUMN_NAME: 'FIRST_NAME', COLUMN_ID: 2, DATA_TYPE: 'VARCHAR2',  DATA_LENGTH: 50,    NULLABLE: 'Y' },
    ]);
    recordsetQueue.push([{ COLUMN_NAME: 'ID', POSITION: 1 }]);

    const result = await getTableSchema(FAKE_CREDS, 'HR', 'EMPLOYEES');

    expect(queryLog).toHaveLength(3);
    expect(queryLog[0]?.sql).toContain('ALL_TABLES');
    expect(queryLog[0]?.sql).toContain('ALL_VIEWS');
    expect(queryLog[1]?.sql).toContain('ALL_TAB_COLUMNS');
    expect(queryLog[2]?.sql).toContain('ALL_CONSTRAINTS');
    expect(queryLog[2]?.sql).toContain("CONSTRAINT_TYPE = 'P'");

    expect(result.schema).toBe('HR');
    expect(result.table.name).toBe('EMPLOYEES');
    expect(result.table.tableType).toBe('TABLE');
    expect(result.table.estimatedRows).toBe(500);
    expect(result.columns).toHaveLength(2);
    expect(result.primaryKey).toEqual(['ID']);
    expect(result.identityColumn).toBe('ID');
  });

  it('passes uppercase :owner + :tname binds to all 3 queries', async () => {
    pushPreflight('CUSTOMERS', 'TABLE');
    recordsetQueue.push([]);
    recordsetQueue.push([]);
    await getTableSchema(FAKE_CREDS, 'hr', 'customers');
    for (const q of queryLog) {
      expect(q.inputs.owner).toBe('HR');
      expect(q.inputs.tname).toBe('CUSTOMERS');
    }
  });

  it('throws when preflight returns 0 rows (table not found)', async () => {
    recordsetQueue.push([]);  // preflight returns nothing
    await expect(getTableSchema(FAKE_CREDS, 'HR', 'GHOST_TABLE'))
      .rejects.toThrow(/'HR\.GHOST_TABLE' not found/);
    expect(queryLog).toHaveLength(1);   // short-circuited
  });

  it('preserves rawDataType and resolves canonical dataType', async () => {
    pushPreflight('T');
    recordsetQueue.push([
      { COLUMN_NAME: 'TS',  COLUMN_ID: 1, DATA_TYPE: 'TIMESTAMP(6) WITH TIME ZONE', NULLABLE: 'Y' },
      { COLUMN_NAME: 'NUM', COLUMN_ID: 2, DATA_TYPE: 'NUMBER', DATA_PRECISION: 10, DATA_SCALE: 2, NULLABLE: 'Y' },
    ]);
    recordsetQueue.push([]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'T');

    expect(result.columns[0]?.rawDataType).toBe('TIMESTAMP(6) WITH TIME ZONE');
    expect(result.columns[0]?.nativeType).toBe('oracle:timestamp_with_tz');
    expect(result.columns[0]?.dataType).toBe('timestamp_with_tz');

    expect(result.columns[1]?.rawDataType).toBe('NUMBER');
    expect(result.columns[1]?.nativeType).toBe('oracle:number');
    expect(result.columns[1]?.numericPrecision).toBe(10);
    expect(result.columns[1]?.numericScale).toBe(2);
  });

  it('marks composite PK columns ordered by POSITION', async () => {
    pushPreflight('ORDER_LINES');
    recordsetQueue.push([
      { COLUMN_NAME: 'ORDER_ID', COLUMN_ID: 1, DATA_TYPE: 'NUMBER', NULLABLE: 'N' },
      { COLUMN_NAME: 'LINE_NO',  COLUMN_ID: 2, DATA_TYPE: 'NUMBER', NULLABLE: 'N' },
      { COLUMN_NAME: 'QTY',      COLUMN_ID: 3, DATA_TYPE: 'NUMBER', NULLABLE: 'Y' },
    ]);
    recordsetQueue.push([
      { COLUMN_NAME: 'ORDER_ID', POSITION: 1 },
      { COLUMN_NAME: 'LINE_NO',  POSITION: 2 },
    ]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'ORDER_LINES');

    expect(result.primaryKey).toEqual(['ORDER_ID', 'LINE_NO']);
    expect(result.columns[0]?.isPrimaryKey).toBe(true);
    expect(result.columns[1]?.isPrimaryKey).toBe(true);
    expect(result.columns[2]?.isPrimaryKey).toBe(false);
  });

  it('omits identityColumn when no IDENTITY_COLUMN=YES', async () => {
    pushPreflight('LEGACY_T');
    recordsetQueue.push([
      { COLUMN_NAME: 'ID', COLUMN_ID: 1, DATA_TYPE: 'NUMBER', NULLABLE: 'N' },
    ]);
    recordsetQueue.push([{ COLUMN_NAME: 'ID', POSITION: 1 }]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'LEGACY_T');
    expect(result.identityColumn).toBeUndefined();
    expect(result.columns[0]?.isIdentity).toBe(false);
  });

  it('captures only the FIRST identity column when multiple flagged', async () => {
    // Defensive — Oracle 12c+ allows max 1 identity per table, but mock
    // could simulate buggy data; we surface only the first.
    pushPreflight('ODD_T');
    recordsetQueue.push([
      { COLUMN_NAME: 'A', COLUMN_ID: 1, DATA_TYPE: 'NUMBER', NULLABLE: 'N', IDENTITY_COLUMN: 'YES' },
      { COLUMN_NAME: 'B', COLUMN_ID: 2, DATA_TYPE: 'NUMBER', NULLABLE: 'N', IDENTITY_COLUMN: 'YES' },
    ]);
    recordsetQueue.push([]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'ODD_T');
    expect(result.identityColumn).toBe('A');
  });

  it('propagates VIEW tableType from preflight', async () => {
    pushPreflight('V_REPORT', 'VIEW');
    recordsetQueue.push([
      { COLUMN_NAME: 'METRIC', COLUMN_ID: 1, DATA_TYPE: 'NUMBER', NULLABLE: 'Y' },
    ]);
    recordsetQueue.push([]);   // VIEWs no PK
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'V_REPORT');
    expect(result.table.tableType).toBe('VIEW');
    expect(result.primaryKey).toEqual([]);
  });

  it('NULLABLE Y/N normalization', async () => {
    pushPreflight('T');
    recordsetQueue.push([
      { COLUMN_NAME: 'A', COLUMN_ID: 1, DATA_TYPE: 'NUMBER', NULLABLE: 'Y' },
      { COLUMN_NAME: 'B', COLUMN_ID: 2, DATA_TYPE: 'NUMBER', NULLABLE: 'N' },
    ]);
    recordsetQueue.push([]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'T');
    expect(result.columns[0]?.nullable).toBe(true);
    expect(result.columns[1]?.nullable).toBe(false);
  });

  it('captures DATA_DEFAULT and trims whitespace', async () => {
    pushPreflight('T');
    recordsetQueue.push([
      { COLUMN_NAME: 'A', COLUMN_ID: 1, DATA_TYPE: 'DATE', NULLABLE: 'Y', DATA_DEFAULT: '  SYSDATE  ' },
      { COLUMN_NAME: 'B', COLUMN_ID: 2, DATA_TYPE: 'NUMBER', NULLABLE: 'Y', DATA_DEFAULT: '   ' },
    ]);
    recordsetQueue.push([]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'T');
    expect(result.columns[0]?.columnDefault).toBe('SYSDATE');
    expect(result.columns[1]?.columnDefault).toBeUndefined();
  });

  it('throws on invalid schema/table identifier', async () => {
    await expect(getTableSchema(FAKE_CREDS, 'has space', 'T')).rejects.toThrow(/invalid schema name/);
    await expect(getTableSchema(FAKE_CREDS, 'HR', 'bad-table')).rejects.toThrow(/invalid table name/);
    await expect(getTableSchema(FAKE_CREDS, '', 'T')).rejects.toThrow(/schema is required/);
    await expect(getTableSchema(FAKE_CREDS, 'HR', '')).rejects.toThrow(/table is required/);
  });

  it('preserves unknown DATA_TYPE as raw fallback', async () => {
    pushPreflight('T');
    recordsetQueue.push([
      { COLUMN_NAME: 'X', COLUMN_ID: 1, DATA_TYPE: 'CUSTOM_UDT', NULLABLE: 'Y' },
    ]);
    recordsetQueue.push([]);
    const result = await getTableSchema(FAKE_CREDS, 'HR', 'T');
    expect(result.columns[0]?.rawDataType).toBe('CUSTOM_UDT');
    expect(result.columns[0]?.nativeType).toBe('oracle:custom_udt');
    expect(result.columns[0]?.dataType).toBe('custom_udt');
  });
});

// ════════════════════════════════════════════════════════════════════
// executeSchemaQuery — internal plumbing (verified via listSchemas etc.)
// ════════════════════════════════════════════════════════════════════

describe('executeSchemaQuery (verified via listSchemas)', () => {
  it('passes outFormat: OUT_FORMAT_OBJECT (4002) to execute()', async () => {
    recordsetQueue.push([]);
    await listSchemas(FAKE_CREDS);
    expect(queryLog[0]?.options?.outFormat).toBe(4002);
  });

  it('passes autoCommit: true to execute()', async () => {
    recordsetQueue.push([]);
    await listSchemas(FAKE_CREDS);
    expect(queryLog[0]?.options?.autoCommit).toBe(true);
  });

  it('closes connection after success', async () => {
    recordsetQueue.push([]);
    await listSchemas(FAKE_CREDS);
    expect(connCloseCount).toBe(1);
  });

  it('closes connection even when query throws', async () => {
    queryShouldThrow = new Error('boom');
    await expect(listSchemas(FAKE_CREDS)).rejects.toThrow('boom');
    expect(connCloseCount).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// NJS-515 fallback — auto-convert TNS to Easy Connect
// ════════════════════════════════════════════════════════════════════

describe('NJS-515 fallback — TNS → Easy Connect retry', () => {
  it('retries with Easy Connect when getConnection rejects with NJS-515', async () => {
    const tns = '(description=(address=(protocol=tcps)(port=1522)(host=adb.example.com))(connect_data=(service_name=svc_medium)))';
    const njsErr: any = new Error('NJS-515: connection string format not recognized');

    // First call throws NJS-515, second succeeds.
    getConnShouldThrow = { err: njsErr, once: true };

    recordsetQueue.push([]);
    await listSchemas({
      connectionString: tns, user: 'app', password: 'p',
    } as any);

    expect(getConnectionLog).toHaveLength(2);
    expect(getConnectionLog[0]?.connectString).toBe(tns);
    expect(getConnectionLog[1]?.connectString).toBe('tcps://adb.example.com:1522/svc_medium');
  });

  it('does NOT retry on non-NJS-515 errors', async () => {
    const authErr = new Error('ORA-01017: invalid username/password');
    getConnShouldThrow = { err: authErr, once: false };

    await expect(listSchemas(FAKE_CREDS)).rejects.toThrow(/ORA-01017/);
    expect(getConnectionLog).toHaveLength(1);   // no retry
  });

  it('rethrows when NJS-515 but TNS unparseable', async () => {
    const njsErr: any = new Error('NJS-515: rejected');
    getConnShouldThrow = { err: njsErr, once: false };

    await expect(listSchemas({
      // NOT a TNS — just an unparseable string
      connectionString: 'garbage://not-tns', user: 'a', password: 'b',
    } as any)).rejects.toThrow(/NJS-515/);
    expect(getConnectionLog).toHaveLength(1);
  });
});
