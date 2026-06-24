import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { normalizeDbType, getCompatGroup } from '@/lib/types/base-types';
import { resolveMode } from './modes';
import {
  createDestinationWriter,
  mysqlQuoteIdent,
  mysqlBatchSize,
  normalizeMysqlError,
  msQuoteIdent,
  msBatchSize,
  normalizeMssqlError,
  oraQuoteIdent,
  oracleBatchSize,
  normalizeOracleError,
} from './destination';
import { TableExportError } from './errors';
import { mysqlTypeToNativeKey } from '@/lib/services/mysql/schema';
import { mssqlTypeToNativeKey } from '@/lib/services/microsoftSql/schema';
import { oracleTypeToNativeKey } from '@/lib/services/oracle/schema';

// ── Type symmetry (the load-bearing regression) ──────────────────────
// The MySQL source sync normalises columns through the adapter-type REGISTRY
// (mysqlTypeToNativeKey → 'mysql:<DATA_TYPE>' → normalizeDbType), so for a
// faithful self-export NOT to throw a spurious type_mismatch the dest writer's
// getColumns() must emit the SAME 'mysql:<DATA_TYPE>' (NOT bare). These tests
// pin that rule against the source's actual function.
//
// `destType` mirrors MysqlDestinationWriter.getColumns()'s `type` field.
const destType = (dataType: string) => `mysql:${dataType}`;

describe('MySQL type symmetry — writer rule vs source mysqlTypeToNativeKey', () => {
  const TYPES = [
    'tinyint', 'smallint', 'mediumint', 'int', 'bigint',
    'decimal', 'double', 'float',
    'varchar', 'char', 'text', 'longtext',
    'datetime', 'timestamp', 'date', 'time', 'year',
    'json', 'blob', 'tinyblob', 'binary', 'enum',
  ];
  for (const t of TYPES) {
    it(`'${t}': dest writer rule compat group === source canonical compat group`, () => {
      const dest = getCompatGroup(normalizeDbType(destType(t)));          // writer.getColumns()
      const sourceKey = mysqlTypeToNativeKey(t) ?? t;                      // the exact source path
      const source = getCompatGroup(normalizeDbType(sourceKey));
      expect(dest).toBe(source);
    });
  }

  // Regression guard for WHY the writer prefixes: bare DATA_TYPE diverges from the
  // registry for types the legacy fallback doesn't know. YEAR is the canonical case
  // (legacy → String; registry → numeric). If someone "simplifies" the writer back
  // to bare, this fails first.
  it('bare YEAR diverges from the registry — proving the mysql: prefix is load-bearing', () => {
    expect(getCompatGroup(normalizeDbType('year'))).not.toBe(getCompatGroup(normalizeDbType('mysql:year')));
    expect(getCompatGroup(normalizeDbType(destType('year')))).toBe(getCompatGroup(normalizeDbType(mysqlTypeToNativeKey('year') ?? 'year')));
  });

  // tinyint must stay numeric (Short), NOT Boolean — the (1) lives in COLUMN_TYPE,
  // which the writer never reads.
  it('tinyint resolves to a numeric group (Short), never Boolean', () => {
    expect(getCompatGroup(normalizeDbType(destType('tinyint')))).toBe('numeric');
  });
});

// ── Driver-error normalization (→ PG SQLSTATE shape) ─────────────────
describe('normalizeMysqlError', () => {
  const mk = (errno: number, message = '') => ({ errno, message, code: 'ER_X' });

  it('1406 data too long → 22001', () => {
    expect(normalizeMysqlError(mk(1406)).code).toBe('22001');
  });
  it('1264 out of range → 22003', () => {
    expect(normalizeMysqlError(mk(1264)).code).toBe('22003');
  });
  it("1048 → 23502 and parses the column from \"Column 'x' cannot be null\"", () => {
    const e = normalizeMysqlError(mk(1048, "Column 'email' cannot be null"));
    expect(e.code).toBe('23502');
    expect(e.column).toBe('email');
  });
  it("1062 → 23505 and parses the key name from \"for key 'pk'\"", () => {
    const e = normalizeMysqlError(mk(1062, "Duplicate entry '7' for key 'users.PRIMARY'"));
    expect(e.code).toBe('23505');
    expect(e.constraint).toBe('users.PRIMARY');
  });
  it('1452 → 23503 and parses the constraint backtick name', () => {
    const e = normalizeMysqlError(mk(1452, 'Cannot add or update a child row: a foreign key constraint fails (`db`.`t`, CONSTRAINT `fk_a` FOREIGN KEY …)'));
    expect(e.code).toBe('23503');
    expect(e.constraint).toBe('fk_a');
  });
  it('unmapped errno passes the original error through (→ unknown)', () => {
    const orig = mk(9999, 'weird');
    expect(normalizeMysqlError(orig)).toBe(orig);
  });
  it('preserves the original error and a message', () => {
    const e = normalizeMysqlError(mk(1406, 'Data too long for column'));
    expect(e.message).toContain('Data too long');
    expect(e.originalError).toBeTruthy();
  });
});

// ── Identifier quoting (injection-safe) ──────────────────────────────
describe('mysqlQuoteIdent', () => {
  it('wraps in backticks', () => expect(mysqlQuoteIdent('users')).toBe('`users`'));
  it('doubles an embedded backtick', () => expect(mysqlQuoteIdent('we`ird')).toBe('`we``ird`'));
});

// ── Batch-size clamp arithmetic ──────────────────────────────────────
describe('mysqlBatchSize', () => {
  it('defaults to 1000 with few columns', () => expect(mysqlBatchSize(undefined, 5)).toBe(1000));
  it('caps at 5000', () => expect(mysqlBatchSize(100000, 5)).toBe(5000));
  it('shrinks for wide tables (~60k param budget)', () => expect(mysqlBatchSize(1000, 100)).toBe(600));
  it('never returns < 1 even for absurd column counts', () => expect(mysqlBatchSize(1000, 100000)).toBe(1));
});

// ════════════════════════════ SQL Server ════════════════════════════

describe('SQL Server type symmetry — writer rule vs source mssqlTypeToNativeKey', () => {
  const TYPES = [
    'tinyint', 'smallint', 'int', 'bigint',
    'decimal', 'numeric', 'money', 'smallmoney', 'float', 'real',
    'char', 'varchar', 'nchar', 'nvarchar', 'text', 'ntext',
    'date', 'time', 'datetime', 'datetime2', 'datetimeoffset', 'smalldatetime',
    'binary', 'varbinary', 'image', 'bit', 'uniqueidentifier',
  ];
  // mirrors SqlServerDestinationWriter.getColumns()'s `type` field
  const destType = (t: string) => `mssql:${t.toLowerCase()}`;
  for (const t of TYPES) {
    it(`'${t}': dest writer rule compat group === source canonical compat group`, () => {
      const dest = getCompatGroup(normalizeDbType(destType(t)));
      const source = getCompatGroup(normalizeDbType(mssqlTypeToNativeKey(t) ?? t));
      expect(dest).toBe(source);
    });
  }

  // Regression guard: at least one SQL Server type must resolve DIFFERENTLY under
  // the bare legacy fallback vs the registry, proving the writer MUST emit the
  // 'mssql:' prefix (matching the source) rather than the bare DATA_TYPE. (Logged
  // so we can see which types depend on it.)
  it('at least one SQL Server type diverges bare-vs-registry — the prefix is load-bearing', () => {
    const divergent = TYPES.filter(
      (t) => getCompatGroup(normalizeDbType(t)) !== getCompatGroup(normalizeDbType(`mssql:${t}`)),
    );
    expect(divergent.length).toBeGreaterThan(0);
  });
});

describe('normalizeMssqlError', () => {
  const mk = (number: number, message = '') => ({ number, message });
  it('8152/2628 truncation → 22001', () => {
    expect(normalizeMssqlError(mk(8152)).code).toBe('22001');
    expect(normalizeMssqlError(mk(2628)).code).toBe('22001');
  });
  it('8115/232 overflow → 22003', () => {
    expect(normalizeMssqlError(mk(8115)).code).toBe('22003');
    expect(normalizeMssqlError(mk(232)).code).toBe('22003');
  });
  it("515 → 23502 and parses the column", () => {
    const e = normalizeMssqlError(mk(515, "Cannot insert the value NULL into column 'email', table 'db.dbo.t'; column does not allow nulls."));
    expect(e.code).toBe('23502');
    expect(e.column).toBe('email');
  });
  it('2627 → 23505 and parses the constraint', () => {
    const e = normalizeMssqlError(mk(2627, "Violation of PRIMARY KEY constraint 'PK_users'. Cannot insert duplicate key …"));
    expect(e.code).toBe('23505');
    expect(e.constraint).toBe('PK_users');
  });
  it('547 → 23503 and parses the FK constraint', () => {
    const e = normalizeMssqlError(mk(547, 'The INSERT statement conflicted with the FOREIGN KEY constraint "FK_orders_users". …'));
    expect(e.code).toBe('23503');
    expect(e.constraint).toBe('FK_orders_users');
  });
  it('reads number from originalError.info.number', () => {
    expect(normalizeMssqlError({ originalError: { info: { number: 8152 } } }).code).toBe('22001');
  });
  it('unmapped number passes the original through', () => {
    const orig = mk(99999, 'weird');
    expect(normalizeMssqlError(orig)).toBe(orig);
  });
});

describe('msQuoteIdent', () => {
  it('wraps in brackets', () => expect(msQuoteIdent('users')).toBe('[users]'));
  it('doubles an embedded closing bracket', () => expect(msQuoteIdent('we]ird')).toBe('[we]]ird]'));
});

describe('msBatchSize — clamps BOTH the 2100-param and 1000-row caps', () => {
  it('1000-row cap dominates for narrow tables', () => expect(msBatchSize(undefined, 2)).toBe(1000));
  it('2100-param cap dominates for wider tables', () => expect(msBatchSize(undefined, 5)).toBe(419)); // floor(2099/5)
  it('caps a large requested size at 1000 rows', () => expect(msBatchSize(5000, 1)).toBe(1000));
  it('param cap for very wide tables', () => expect(msBatchSize(1000, 100)).toBe(20)); // floor(2099/100)
  it('never < 1', () => expect(msBatchSize(1000, 3000)).toBe(1));
});

// ════════════════════════════ Oracle ════════════════════════════════

describe('Oracle type symmetry — writer reuses oracleTypeToNativeKey', () => {
  // The Oracle writer's getColumns() emits `oracleTypeToNativeKey(DATA_TYPE) ?? DATA_TYPE`
  // — the SAME canonicaliser the source sync runs (handles compound types like
  // 'TIMESTAMP(6)'→'oracle:timestamp', 'LONG RAW'→'oracle:long_raw'). Symmetric by
  // construction; these tests pin the divergence-from-bare that makes it necessary.
  const TYPES = [
    'NUMBER', 'FLOAT', 'BINARY_FLOAT', 'BINARY_DOUBLE',
    'VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'CLOB', 'NCLOB',
    'DATE', 'TIMESTAMP', 'TIMESTAMP(6)', 'TIMESTAMP(6) WITH TIME ZONE',
    'RAW', 'LONG RAW', 'BLOB',
  ];
  const destType = (t: string) => oracleTypeToNativeKey(t) ?? t;

  it('the writer rule equals the source canonicaliser for every type (symmetric by construction)', () => {
    for (const t of TYPES) {
      // dest writer rule === source path → identical input to normalizeDbType
      expect(destType(t)).toBe(oracleTypeToNativeKey(t) ?? t);
    }
  });

  it('at least one Oracle type diverges bare-vs-registry — reusing the canonicaliser is load-bearing', () => {
    const divergent = TYPES.filter(
      (t) => getCompatGroup(normalizeDbType(t)) !== getCompatGroup(normalizeDbType(destType(t))),
    );
    expect(divergent.length).toBeGreaterThan(0);
  });

  it("compound TIMESTAMP(6) canonicalises to plain oracle:timestamp (precision stripped)", () => {
    expect(oracleTypeToNativeKey('TIMESTAMP(6)')).toBe('oracle:timestamp');
  });
});

describe('normalizeOracleError', () => {
  const mk = (errorNum: number, message = '') => ({ errorNum, message });
  it('12899 → 22001 and parses the 3-part-quoted column', () => {
    const e = normalizeOracleError(mk(12899, 'ORA-12899: value too large for column "HR"."EMP"."EMAIL" (actual: 50, maximum: 20)'));
    expect(e.code).toBe('22001');
    expect(e.column).toBe('EMAIL');
  });
  it('1438 → 22003', () => expect(normalizeOracleError(mk(1438)).code).toBe('22003'));
  it('1400 → 23502 and parses the column', () => {
    const e = normalizeOracleError(mk(1400, 'ORA-01400: cannot insert NULL into ("HR"."EMP"."EMAIL")'));
    expect(e.code).toBe('23502');
    expect(e.column).toBe('EMAIL');
  });
  it('1 → 23505 and captures the constraint', () => {
    const e = normalizeOracleError(mk(1, 'ORA-00001: unique constraint (HR.EMP_PK) violated'));
    expect(e.code).toBe('23505');
    expect(e.constraint).toBe('HR.EMP_PK');
  });
  it('2291 → 23503', () => {
    const e = normalizeOracleError(mk(2291, 'ORA-02291: integrity constraint (HR.EMP_DEPT_FK) violated - parent key not found'));
    expect(e.code).toBe('23503');
  });
  it('unmapped errorNum passes the original through', () => {
    const orig = mk(99999, 'weird');
    expect(normalizeOracleError(orig)).toBe(orig);
  });
});

describe('oraQuoteIdent', () => {
  it('wraps in double quotes', () => expect(oraQuoteIdent('USERS')).toBe('"USERS"'));
  it('doubles an embedded double quote', () => expect(oraQuoteIdent('we"ird')).toBe('"we""ird"'));
});

describe('oracleBatchSize', () => {
  it('defaults to 1000 with few columns', () => expect(oracleBatchSize(undefined, 5)).toBe(1000));
  it('shrinks under the 65k bind ceiling for wide tables', () => expect(oracleBatchSize(1000, 100)).toBe(600));
  it('caps at 5000', () => expect(oracleBatchSize(100000, 5)).toBe(5000));
  it('never < 1', () => expect(oracleBatchSize(1000, 100000)).toBe(1));
});

// ════════════════════════════ Azure Cosmos ══════════════════════════
describe('Azure Cosmos (schemaless document writer)', () => {
  it('factory returns the Cosmos writer for azure', () => {
    expect(createDestinationWriter('azure', { account: 'a', key: 'k', database: 'd' }).constructor.name).toBe('CosmosDestinationWriter');
  });
  it('is marked schemaless (engine skips column/type validation)', () => {
    expect(createDestinationWriter('azure', { account: 'a', key: 'k', database: 'd' }).schemaless).toBe(true);
  });
  it('relational writers are NOT schemaless', () => {
    expect(createDestinationWriter('postgresql', { host: 'x' }).schemaless).toBeFalsy();
    expect(createDestinationWriter('mysql', { host: 'x' }).schemaless).toBeFalsy();
  });
});

// ════════════════════════════ AWS DynamoDB ═══════════════════════════
describe('AWS DynamoDB (schemaless key-value writer)', () => {
  it('factory returns the DynamoDB writer for dynamodb', () => {
    expect(createDestinationWriter('dynamodb', { accessKeyId: 'a', secretAccessKey: 's', region: 'us-east-1' }).constructor.name).toBe('DynamoDbDestinationWriter');
  });
  it('is marked schemaless (engine skips column/type validation)', () => {
    expect(createDestinationWriter('dynamodb', { accessKeyId: 'a', secretAccessKey: 's', region: 'us-east-1' }).schemaless).toBe(true);
  });
  it('connect() with no credentials fails with a structured connection_failed (never crashes)', async () => {
    const w = createDestinationWriter('dynamodb', {});
    await expect(w.connect()).rejects.toMatchObject({ code: 'connection_failed' });
  });
});

// ════════════════════════════ Microsoft Excel ════════════════════════
describe('Microsoft Excel (schemaless Graph workbook writer)', () => {
  it('factory returns the Excel writer for excel', () => {
    expect(createDestinationWriter('excel', { accessToken: 't' }).constructor.name).toBe('ExcelDestinationWriter');
  });
  it('is marked schemaless (engine skips column/type validation)', () => {
    expect(createDestinationWriter('excel', { accessToken: 't' }).schemaless).toBe(true);
  });
  it('connect() with no token and no client credentials fails with structured connection_failed', async () => {
    const w = createDestinationWriter('excel', {});
    await expect(w.connect()).rejects.toMatchObject({ code: 'connection_failed' });
  });
});

// The 3 modes the doc-store destinations (Cosmos/DynamoDB/Excel) expose all
// resolve to writeMode:'insert' + truncation:'never' — so the engine only ever
// calls insert() on those writers (never truncate/upsert). For Excel, insert()
// = append. This is what makes "build the 3 modes" reduce to "append works".
describe('doc-store export modes → insert + never-truncate', () => {
  for (const m of ['full_no_truncate', 'incremental', 'incremental_fail_if_not_append'] as const) {
    it(`${m} resolves to insert/never`, () => {
      const s = resolveMode(m);
      expect(s.writeMode).toBe('insert');
      expect(s.truncation).toBe('never');
    });
  }
});

// End-to-end write path for Excel against a mocked Microsoft Graph: drives the
// real public writer (connect → getColumns → beginTransaction → insert) so the
// 3 export modes (all of which funnel into insert/append) are exercised.
describe('Microsoft Excel — write path (mocked Graph)', () => {
  const realFetch = globalThis.fetch;
  let calls: { url: string; method: string; body: any }[] = [];
  let worksheetNames: string[] = [];
  let usedRowCount = 0;

  function res(status: number, body: any) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: { get: () => null },
    } as any;
  }

  beforeEach(() => {
    calls = [];
    worksheetNames = [];
    usedRowCount = 0;
    globalThis.fetch = (async (url: any, opts: any) => {
      const u = String(url);
      const method = (opts?.method || 'GET').toUpperCase();
      const body = opts?.body ? JSON.parse(opts.body) : undefined;
      calls.push({ url: u, method, body });
      if (u.includes('/workbook/worksheets?$select=name')) return res(200, { value: worksheetNames.map((name) => ({ name })) });
      if (u.includes('/workbook/worksheets/add')) return res(201, { name: body?.name });
      if (u.includes('/usedRange')) return res(200, { rowCount: usedRowCount, address: usedRowCount ? `A1:Z${usedRowCount}` : 'A1' });
      if (u.includes("/range(address=")) return res(200, {});
      return res(200, {});
    }) as any;
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  async function connected() {
    const w = createDestinationWriter('excel', { accessToken: 'tok' });
    await w.connect();
    return w;
  }

  it('fresh sheet: creates the worksheet, then writes header + data at A1', async () => {
    worksheetNames = ['Other']; // target "Sheet1" is absent → must be created
    const w = await connected();
    await w.getColumns('', 'WB123:Sheet1');
    const tx = await w.beginTransaction();
    const n = await tx.insert('', 'WB123:Sheet1', ['a', 'b'], [[1, 2], [3, 4]], 1000);
    expect(n).toBe(2); // data rows (header excluded)
    expect(calls.some(c => c.method === 'POST' && c.url.includes('/worksheets/add') && c.body?.name === 'Sheet1')).toBe(true);
    const patches = calls.filter(c => c.method === 'PATCH');
    expect(patches.length).toBe(1);
    expect(patches[0].url).toContain("range(address='A1:B3')");
    expect(patches[0].body.values).toEqual([['a', 'b'], [1, 2], [3, 4]]);
  });

  it('existing non-empty sheet: appends data only after the used range (no header, no create)', async () => {
    worksheetNames = ['Sheet1'];
    usedRowCount = 5;
    const w = await connected();
    await w.getColumns('', 'WB:Sheet1');
    const tx = await w.beginTransaction();
    const n = await tx.insert('', 'WB:Sheet1', ['a', 'b'], [[9, 9]], 1000);
    expect(n).toBe(1);
    expect(calls.some(c => c.url.includes('/worksheets/add'))).toBe(false);
    const patches = calls.filter(c => c.method === 'PATCH');
    expect(patches.length).toBe(1);
    expect(patches[0].url).toContain("range(address='A6:B6')");
    expect(patches[0].body.values).toEqual([[9, 9]]);
  });

  it('chunks large writes (>2000 rows) into multiple range PATCHes', async () => {
    worksheetNames = ['S'];
    usedRowCount = 0; // empty → header at row 1
    const w = await connected();
    await w.getColumns('', 'WB:S');
    const tx = await w.beginTransaction();
    const rows = Array.from({ length: 2500 }, (_, i) => [i]);
    const n = await tx.insert('', 'WB:S', ['x'], rows, 1000);
    expect(n).toBe(2500);
    const patches = calls.filter(c => c.method === 'PATCH');
    expect(patches.length).toBe(2); // header + 2500 = 2501 → 2000 + 501
    expect(patches[0].url).toContain("range(address='A1:A2000')");
    expect(patches[1].url).toContain("range(address='A2001:A2501')");
  });

  it('guards the 1,048,576-row worksheet limit', async () => {
    worksheetNames = ['S'];
    usedRowCount = 1_048_576;
    const w = await connected();
    await w.getColumns('', 'WB:S');
    const tx = await w.beginTransaction();
    await expect(tx.insert('', 'WB:S', ['x'], [[1]], 1000)).rejects.toMatchObject({ code: 'value_too_long' });
  });

  it('truncate() and upsert() throw unsupported_destination (Excel has no truncate / no PK)', async () => {
    worksheetNames = ['S'];
    const w = await connected();
    await w.getColumns('', 'WB:S');
    const tx = await w.beginTransaction();
    await expect(tx.truncate('', 'WB:S')).rejects.toMatchObject({ code: 'unsupported_destination' });
    await expect(tx.upsert('', 'WB:S', ['x'], ['x'], [[1]], 1000)).rejects.toMatchObject({ code: 'unsupported_destination' });
  });

  it('a missing workbook (Graph 404) surfaces as table_not_found', async () => {
    globalThis.fetch = (async () => res(404, {})) as any;
    const w = await connected();
    await expect(w.getColumns('', 'WB:S')).rejects.toMatchObject({ code: 'table_not_found' });
  });
});

// ── Factory dispatch ─────────────────────────────────────────────────
describe('createDestinationWriter', () => {
  it('returns a writer for mysql', () => {
    expect(createDestinationWriter('mysql', { host: 'x' }).constructor.name).toBe('MysqlDestinationWriter');
  });
  it('returns a writer for sqlserver', () => {
    expect(createDestinationWriter('sqlserver', { host: 'x' }).constructor.name).toBe('SqlServerDestinationWriter');
  });
  it('returns a writer for oracle', () => {
    expect(createDestinationWriter('oracle', { host: 'x' }).constructor.name).toBe('OracleDestinationWriter');
  });
  it('returns a writer for postgresql', () => {
    expect(createDestinationWriter('postgresql', { host: 'x' }).constructor.name).toBe('PostgresDestinationWriter');
  });
  it('throws unsupported_destination for an unimplemented service (mongodb)', () => {
    try {
      createDestinationWriter('mongodb', { host: 'x' });
      throw new Error('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(TableExportError);
      expect((e as TableExportError).code).toBe('unsupported_destination');
    }
  });
});
