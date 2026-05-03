// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/oracleSql.executor.test.ts — Fase 18.4
//
// Cubre:
//   · Handshake-driven dispatch (resource:operation)
//   · Legacy n8n shape preservation (:operation) — 7 ops governed-only
//   · Parametrization 100% via conn.execute(sql, {p0..pN}) — ZERO string interp
//   · Identity capture via outBinds.__externalId__[0] (Path A RETURNING +
//     BIND_OUT mode) — single roundtrip
//   · OFFSET..FETCH FIRST pagination con meta.nextOffset surface
//   · Connection lifecycle (close on error, NJS-515 retry, wallet support)
//   · Legacy contract gating (lección 17.6 B.2 desde día 1)
//   · LOB auto-materialize global flags (CLOB/BLOB)
//   · 4 E2E adapter→executor regression tests (lección 16.6 M.2 desde día 1)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructura
// ────────────────────────────────────────────────────────────────────

interface MockExecuteCall {
  sql:     string;
  binds:   Record<string, unknown>;
  options: Record<string, unknown>;
}

let lastConfig:        any                = null;
let getConnectionLog:  any[]              = [];
let executeLog:        MockExecuteCall[]  = [];
let resultQueue:       any[]              = [];
let executeShouldThrow: Error | null      = null;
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
      execute: vi.fn(async (sql: string, binds: Record<string, unknown> = {}, options: any = {}) => {
        executeLog.push({ sql, binds, options });
        if (executeShouldThrow) throw executeShouldThrow;
        const next = resultQueue.shift();
        if (!next) return { rows: [], rowsAffected: 0, outBinds: undefined, metaData: [] };
        return next;
      }),
      close: vi.fn(async () => { connCloseCount++; }),
    };
  });
  return {
    default: {
      getConnection,
      OUT_FORMAT_OBJECT: 4002,
      BIND_OUT: 3003,
      STRING:   2001,
      NUMBER:   2010,
      CLOB:     2006,
      NCLOB:    2017,
      BLOB:     2007,
      // Mutable flags (executor sets these on first call)
      fetchAsString: undefined as any,
      fetchAsBuffer: undefined as any,
      autoCommit:    undefined as any,
      outFormat:     undefined as any,
    },
    getConnection,
    OUT_FORMAT_OBJECT: 4002,
    BIND_OUT: 3003,
    STRING:   2001,
    NUMBER:   2010,
    CLOB:     2006,
    NCLOB:    2017,
    BLOB:     2007,
  };
});

import { oracleSqlExecutor } from './oracleSql.executor';

const FAKE_CREDS: any = {
  host: 'oracle.example.com',
  serviceName: 'orclpdb',
  user: 'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  getConnectionLog = [];
  executeLog = [];
  resultQueue = [];
  executeShouldThrow = null;
  getConnShouldThrow = null;
  connCloseCount = 0;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// table:insert — handshake path (Identity Path A via RETURNING + BIND_OUT)
// ════════════════════════════════════════════════════════════════════

describe('table:insert handshake path', () => {
  it('parametrizes values via named binds + injects BIND_OUT for RETURNING', async () => {
    resultQueue.push({
      rowsAffected: 1,
      outBinds: { __externalId__: ['42'] },
    });

    const res = await oracleSqlExecutor.execute({
      resource:  'table',
      operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "HR"."EMPLOYEES" ("EMAIL", "STATUS") VALUES (:p0, :p1) RETURNING "ID" INTO :__externalId__',
        parameters: { p0: 'alice@x.com', p1: 'active' },
        returningColumn: 'ID',
        identityColumn: 'ID',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rowsAffected).toBe(1);
    expect((res.data as any).outBinds.__externalId__).toEqual(['42']);
    expect(res.meta?.externalId).toBe('42');
    expect(res.meta?.rowsAffected).toBe(1);

    // Critical: parametrized binds (NOT string interpolation)
    expect(executeLog).toHaveLength(1);
    expect(executeLog[0]!.binds).toMatchObject({
      p0: 'alice@x.com',
      p1: 'active',
    });
    // BIND_OUT injected for __externalId__
    expect(executeLog[0]!.binds.__externalId__).toMatchObject({
      dir: 3003,        // BIND_OUT
      type: 2001,       // STRING
      maxSize: 4000,
    });
    expect(executeLog[0]!.sql).not.toContain("'alice@x.com'");
  });

  it('does NOT inject BIND_OUT when no returningColumn (insertOnly fallback)', async () => {
    resultQueue.push({ rowsAffected: 1, outBinds: undefined });

    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "HR"."T" ("NAME") VALUES (:p0)',
        parameters: { p0: 'X' },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(executeLog[0]!.binds.__externalId__).toBeUndefined();
  });

  it('returns error when sql missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/sql is required/);
  });

  it('handles parameters undefined defensively (empty object fallback)', async () => {
    resultQueue.push({ rowsAffected: 1 });

    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "T" () VALUES ()', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    // Empty binds object (no user params) — only __externalId__ if RETURNING
    const binds = executeLog[0]!.binds;
    expect(Object.keys(binds).filter((k) => k !== '__externalId__')).toEqual([]);
  });

  it('closes connection even on query error', async () => {
    executeShouldThrow = new Error('ORA-00001: unique constraint violated');
    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('ORA-00001');
    expect(connCloseCount).toBe(1);
  });

  it('handles BigInt-as-string externalId (large NUMBER beyond MAX_SAFE_INTEGER)', async () => {
    resultQueue.push({
      rowsAffected: 1,
      outBinds: { __externalId__: ['9007199254740993'] },
    });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT ... RETURNING "ID" INTO :__externalId__',
        parameters: { p0: 'X' },
        returningColumn: 'ID',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.externalId).toBe('9007199254740993');
  });

  it('omits meta.externalId when outBinds empty (no IDENTITY/RETURNING)', async () => {
    resultQueue.push({ rowsAffected: 1, outBinds: undefined });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "T" ("A") VALUES (:p0)',
        parameters: { p0: 'X' },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.externalId).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// table:update — handshake path
// ════════════════════════════════════════════════════════════════════

describe('table:update handshake path', () => {
  it('parametrizes SET values + WHERE pk via named binds', async () => {
    resultQueue.push({ rowsAffected: 3 });

    const res = await oracleSqlExecutor.execute({
      resource:  'table',
      operation: 'update',
      parameters: {
        sql: 'UPDATE "HR"."EMPLOYEES" SET "EMAIL" = :s0, "STATUS" = :s1 WHERE "ID" = :pk',
        parameters: { s0: 'new@x.com', s1: 'closed', pk: 42 },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.rowsAffected).toBe(3);
    expect(executeLog[0]!.binds).toEqual({ s0: 'new@x.com', s1: 'closed', pk: 42 });
    expect(executeLog[0]!.sql).not.toContain("'42'");
    expect(executeLog[0]!.sql).not.toContain("'new@x.com'");
  });

  it('returns error when sql missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: { parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });

  it('coerces numeric pk to driver param (no string interp)', async () => {
    resultQueue.push({ rowsAffected: 1 });

    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: {
        sql: 'UPDATE "T" SET "A" = :s0 WHERE "ID" = :pk',
        parameters: { s0: 'X', pk: 9999 },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(executeLog[0]!.binds.pk).toBe(9999);
    expect(typeof executeLog[0]!.binds.pk).toBe('number');
  });
});

// ════════════════════════════════════════════════════════════════════
// table:select — handshake path (cursor pagination)
// ════════════════════════════════════════════════════════════════════

describe('table:select handshake path', () => {
  it('parametrizes OFFSET + FETCH FIRST and surfaces nextOffset on full page', async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) => ({ ID: i + 1 }));
    resultQueue.push({ rows: fullPage, rowsAffected: 0 });

    const res = await oracleSqlExecutor.execute({
      resource:  'table',
      operation: 'select',
      parameters: {
        sql: 'SELECT * FROM "HR"."EMPLOYEES" OFFSET :off ROWS FETCH FIRST :lim ROWS ONLY',
        parameters: { off: 200, lim: 100 },
        limit: 100, offset: 200,
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toHaveLength(100);
    expect((res.data as any).recordset).toHaveLength(100);
    expect(executeLog[0]!.binds).toEqual({ off: 200, lim: 100 });
    expect(res.meta?.nextOffset).toBe(300);   // 200 + 100
  });

  it('does NOT surface nextOffset when page came back short', async () => {
    resultQueue.push({ rows: [{ ID: 1 }, { ID: 2 }] });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: {
        sql: 'SELECT * FROM "T" OFFSET :off ROWS FETCH FIRST :lim ROWS ONLY',
        parameters: { off: 0, lim: 100 },
        limit: 100, offset: 0,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.nextOffset).toBeUndefined();
    expect((res.data as any).rows).toHaveLength(2);
  });

  it('respects custom limit', async () => {
    resultQueue.push({ rows: [] });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: {
        sql: 'SELECT * FROM "T" OFFSET :off ROWS FETCH FIRST :lim ROWS ONLY',
        parameters: { off: 0, lim: 500 },
        limit: 500, offset: 0,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.limit).toBe(500);
  });

  it('returns error when sql missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: { useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// query:execute — handshake path (parametrized raw SQL)
// ════════════════════════════════════════════════════════════════════

describe('query:execute handshake path', () => {
  it('passes user SQL with named bind parameters', async () => {
    resultQueue.push({ rows: [{ ID: 1, NAME: 'A' }, { ID: 2, NAME: 'B' }] });

    const res = await oracleSqlExecutor.execute({
      resource:  'query',
      operation: 'execute',
      parameters: {
        sql: 'SELECT ID, NAME FROM HR.EMPLOYEES WHERE ACTIVE = :p0 AND AGE > :p1',
        parameters: { p0: true, p1: 18 },
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toHaveLength(2);
    expect(executeLog[0]!.binds).toEqual({ p0: true, p1: 18 });
  });

  it('handles DML result (rowsAffected only, no rows)', async () => {
    resultQueue.push({ rows: [], rowsAffected: 5 });

    const res = await oracleSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'UPDATE HR.USERS SET ACTIVE = :p0 WHERE ID < :p1',
        parameters: { p0: 'Y', p1: 100 },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toEqual([]);
    expect((res.data as any).rowsAffected).toBe(5);
    expect(res.meta?.rowsAffected).toBe(5);
  });

  it('returns error when sql missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: { parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// LEGACY paths — backward compat (governed for production)
// ════════════════════════════════════════════════════════════════════

describe(':executeQuery legacy', () => {
  it('passes raw query string with bindParams object', async () => {
    resultQueue.push({ rows: [{ X: 1 }] });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 AS X FROM DUAL' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toBe('SELECT 1 AS X FROM DUAL');
  });

  it('parses bindParams as JSON object', async () => {
    resultQueue.push({ rows: [] });
    await oracleSqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 FROM DUAL WHERE A = :a', bindParams: '{"a": "hello"}' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(executeLog[0]!.binds).toEqual({ a: 'hello' });
  });

  it('returns error when query missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':select legacy', () => {
  it('builds SELECT FROM with WHERE conditions', async () => {
    resultQueue.push({ rows: [{ ID: 1 }] });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'select',
      parameters: {
        schema: 'HR',
        table: 'EMPLOYEES',
        columns: '*',
        where: { conditions: [{ column: 'STATUS', operator: '=', value: 'active' }] },
        options: { orderBy: 'ID DESC', limit: 10 },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toContain('SELECT * FROM "HR"."EMPLOYEES"');
    expect(executeLog[0]!.sql).toContain('WHERE "STATUS" = :w0');
    expect(executeLog[0]!.sql).toContain('ORDER BY ID DESC');
    expect(executeLog[0]!.sql).toContain('FETCH FIRST 10 ROWS ONLY');
    expect(executeLog[0]!.binds.w0).toBe('active');
  });
});

describe(':insert legacy', () => {
  it('builds parametrized INSERT (named binds)', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: {
        table: 'PRODUCTS',
        data: { SKU: 'A1', TITLE: 'Widget' },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).inserted).toBe(1);
    expect(executeLog[0]!.sql).toContain('INSERT INTO "PRODUCTS"');
    expect(executeLog[0]!.binds).toEqual({ SKU: 'A1', TITLE: 'Widget' });
  });

  it('returns error when table missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { data: { A: 1 } },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });

  it('returns error when no data', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { table: 'T' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':update legacy', () => {
  it('builds UPDATE SET with WHERE conditions', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'update',
      parameters: {
        table: 'USERS',
        data: { EMAIL: 'a@b.com', STATUS: 'closed' },
        where: { conditions: [{ column: 'ID', operator: '=', value: 42 }] },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).updated).toBe(1);
    expect(executeLog[0]!.sql).toContain('UPDATE "USERS"');
    expect(executeLog[0]!.sql).toContain('WHERE "ID" = :w0');
    expect(executeLog[0]!.binds).toMatchObject({ set_EMAIL: 'a@b.com', w0: 42 });
  });

  it('rejects update without WHERE conditions', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'update',
      parameters: { table: 'T', data: { A: 1 } },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/WHERE conditions/);
  });
});

describe(':delete legacy', () => {
  it('builds DELETE WHERE (governed only)', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'delete',
      parameters: {
        table: 'STALE_ROWS',
        where: { conditions: [{ column: 'ID', operator: '=', value: 99 }] },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(1);
    expect(executeLog[0]!.sql).toContain('DELETE FROM "STALE_ROWS"');
    expect(executeLog[0]!.binds.w0).toBe(99);
  });

  it('rejects delete without WHERE conditions', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'delete',
      parameters: { table: 'T' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/WHERE conditions/);
  });
});

describe(':upsert legacy (MERGE)', () => {
  it('builds MERGE INTO ... USING DUAL ... WHEN MATCHED', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'upsert',
      parameters: {
        table: 'CUSTOMERS',
        matchColumns: 'ID',
        data: { ID: 1, NAME: 'Alice', EMAIL: 'a@b.com' },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toContain('MERGE INTO "CUSTOMERS"');
    expect(executeLog[0]!.sql).toContain('WHEN MATCHED THEN UPDATE');
    expect(executeLog[0]!.sql).toContain('WHEN NOT MATCHED THEN INSERT');
  });

  it('omits WHEN MATCHED when all columns are match keys', async () => {
    resultQueue.push({ rowsAffected: 1 });

    await oracleSqlExecutor.execute({
      resource: '', operation: 'upsert',
      parameters: {
        table: 'T',
        matchColumns: 'A,B',
        data: { A: 1, B: 2 },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(executeLog[0]!.sql).not.toContain('WHEN MATCHED');
    expect(executeLog[0]!.sql).toContain('WHEN NOT MATCHED');
  });

  it('returns error when matchColumns missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'upsert',
      parameters: { table: 'T', data: { A: 1 } },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':callProcedure legacy (PL/SQL)', () => {
  it('builds BEGIN procName(...) END block', async () => {
    resultQueue.push({ outBinds: { result: 'ok' } });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'callProcedure',
      parameters: {
        procedureName: 'MY_PROC',
        procedureSchema: 'HR',
        args: { in1: 'value' },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toContain('BEGIN "HR"."MY_PROC"(:in1); END;');
    expect(executeLog[0]!.binds.in1).toBe('value');
  });

  it('returns error when procedureName missing', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'callProcedure',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Connection lifecycle + LOB auto-materialize + wallet
// ════════════════════════════════════════════════════════════════════

describe('connection lifecycle', () => {
  it('builds connection config from creds', async () => {
    resultQueue.push({ rowsAffected: 1 });

    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "T" () VALUES ()', parameters: {}, useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, port: '1525' },
    } as any);

    expect(lastConfig.user).toBe('app');
    expect(lastConfig.password).toBe('secret');
    expect(lastConfig.connectString).toBe('oracle.example.com:1525/orclpdb');
  });

  it('falls back creds.username when user missing', async () => {
    resultQueue.push({ rowsAffected: 1 });
    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: { username: 'svc', password: 'p', host: 'h', serviceName: 's' },
    } as any);
    expect(lastConfig.user).toBe('svc');
  });

  it('includes wallet credentials when present (mTLS ATP/ADW)', async () => {
    resultQueue.push({ rowsAffected: 1 });
    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, walletLocation: '/path/wallet', walletPassword: 'wpass' },
    } as any);
    expect(lastConfig.walletLocation).toBe('/path/wallet');
    expect(lastConfig.walletPassword).toBe('wpass');
  });

  it('omits wallet keys when not in creds', async () => {
    resultQueue.push({ rowsAffected: 1 });
    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(lastConfig.walletLocation).toBeUndefined();
    expect(lastConfig.walletPassword).toBeUndefined();
  });

  it('closes connection on connect failure', async () => {
    getConnShouldThrow = { err: new Error('ORA-12541: TNS no listener'), once: false };

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('ORA-12541');
  });

  it('NJS-515 retry: auto-converts TNS to Easy Connect on first failure', async () => {
    const tns = '(description=(address=(protocol=tcps)(port=1522)(host=adb.example.com))(connect_data=(service_name=svc_medium)))';
    const njsErr: any = new Error('NJS-515: connection string format not recognized');
    getConnShouldThrow = { err: njsErr, once: true };

    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: { connectionString: tns, user: 'app', password: 'p' } as any,
    } as any);

    expect(res.success).toBe(true);
    expect(getConnectionLog).toHaveLength(2);
    expect(getConnectionLog[0]!.connectString).toBe(tns);
    expect(getConnectionLog[1]!.connectString).toBe('tcps://adb.example.com:1522/svc_medium');
  });

  it('does NOT retry on non-NJS-515 errors', async () => {
    const authErr = new Error('ORA-01017: invalid username/password');
    getConnShouldThrow = { err: authErr, once: false };

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/ORA-01017/);
    expect(getConnectionLog).toHaveLength(1);
  });
});

describe('LOB auto-materialize global flags', () => {
  it('configures fetchAsString=[CLOB,NCLOB] and fetchAsBuffer=[BLOB] on first call', async () => {
    resultQueue.push({ rowsAffected: 1 });

    await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    const oracledb: any = (await import('oracledb')).default;
    expect(oracledb.fetchAsString).toEqual([oracledb.CLOB, oracledb.NCLOB]);
    expect(oracledb.fetchAsBuffer).toEqual([oracledb.BLOB]);
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on SELECT 1 FROM DUAL', async () => {
    resultQueue.push({ rows: [{ '1': 1 }] });

    const res = await oracleSqlExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toBe('SELECT 1 FROM DUAL');
    expect(connCloseCount).toBe(1);
  });

  it('returns failure on connect error', async () => {
    getConnShouldThrow = { err: new Error('ORA-01017: invalid creds'), once: false };

    const res = await oracleSqlExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(false);
    expect(res.error).toContain('ORA-01017');
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported operation
// ════════════════════════════════════════════════════════════════════

describe('unsupported operation', () => {
  it('returns error for unknown opKey', async () => {
    const res = await oracleSqlExecutor.execute({
      resource: 'package', operation: 'execute',
      parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation "package:execute"/);
  });
});

// ════════════════════════════════════════════════════════════════════
// B.2 — legacy ops gated to contract='governed' only (lección 17.6)
// ════════════════════════════════════════════════════════════════════

describe('B.2 — legacy ops gated to contract=governed only', () => {
  it.each([
    ':executeQuery',
    ':select',
    ':insert',
    ':update',
    ':delete',
    ':upsert',
    ':callProcedure',
  ])('rejects %s when contract is not governed', async (opKey) => {
    const operation = opKey.slice(1);

    const res = await oracleSqlExecutor.execute({
      resource: '', operation,
      parameters: { table: 'T', data: { A: 1 }, matchColumns: 'A', procedureName: 'P' },
      credentials: FAKE_CREDS,
      contract: 'outbound',
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
    expect(res.error).toMatch(/Legacy paths use string-concat/);
  });

  it('allows :insert when contract=governed', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { table: 'STAGING', data: { A: 'X' } },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
  });

  it('handshake ops do NOT trigger legacy gate', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "T" () VALUES ()', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
      // No contract specified — handshake path should not require it
    } as any);

    expect(res.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// closeConnSafely smoke (lección 17.6 M.9 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('M.9 — closeConnSafely with timeout (smoke)', () => {
  it('completes execute and calls conn.close() on happy path', async () => {
    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "T" () VALUES ()', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(connCloseCount).toBe(1);
  });

  it('completes execute and calls conn.close() even on error', async () => {
    executeShouldThrow = new Error('ORA-00001: unique violated');

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(connCloseCount).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// M.2 regression — adapter → executor end-to-end (lección 16.6 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('M.2 regression: adapter → executor end-to-end', () => {
  it('table:insert — adapter output executes parametrized INSERT + RETURNING capture', async () => {
    const { oracleHandshakeAdapter } = await import('@/lib/handshake/adapters/oracle');
    const profile = oracleHandshakeAdapter.actionProfile('table', 'insert');
    const params = oracleHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', schema: 'HR',
        table: { name: 'EMPLOYEES', schema: 'HR', tableType: 'TABLE' },
        columns: [
          { name: 'ID', ordinalPosition: 1, dataType: 'number', nativeType: 'oracle:number',
            rawDataType: 'NUMBER', nullable: false,
            isIdentity: true, isPrimaryKey: true },
          { name: 'EMAIL', ordinalPosition: 2, dataType: 'varchar2', nativeType: 'oracle:varchar2',
            rawDataType: 'VARCHAR2', nullable: false,
            characterMaxLength: 255, isIdentity: false, isPrimaryKey: false },
        ],
        primaryKey: ['ID'], identityColumn: 'ID',
      } as any,
      resolvedOutbound: { EMAIL: 'alice@x.com' },
      identity: { kind: 'none' },
      profile,
    });

    resultQueue.push({
      rowsAffected: 1,
      outBinds: { __externalId__: ['99'] },
    });

    // Critical: pipe adapter output AS-IS to executor
    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toBe(
      'INSERT INTO "HR"."EMPLOYEES" ("EMAIL") VALUES (:p0) ' +
      'RETURNING "ID" INTO :__externalId__',
    );
    expect(executeLog[0]!.binds.p0).toBe('alice@x.com');
    expect(executeLog[0]!.binds.__externalId__).toMatchObject({
      dir: 3003, type: 2001, maxSize: 4000,
    });
    expect(res.meta?.externalId).toBe('99');
    // IDENTITY column was NOT included in INSERT (driver populates via RETURNING)
    expect(executeLog[0]!.sql).not.toContain('"ID",');
  });

  it('table:update — adapter output executes parametrized UPDATE SET WHERE pk', async () => {
    const { oracleHandshakeAdapter } = await import('@/lib/handshake/adapters/oracle');
    const profile = oracleHandshakeAdapter.actionProfile('table', 'update');
    const params = oracleHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', schema: 'HR',
        table: { name: 'EMPLOYEES', schema: 'HR', tableType: 'TABLE' },
        columns: [
          { name: 'ID', ordinalPosition: 1, dataType: 'number', nativeType: 'oracle:number',
            rawDataType: 'NUMBER', nullable: false,
            isIdentity: true, isPrimaryKey: true },
          { name: 'EMAIL', ordinalPosition: 2, dataType: 'varchar2', nativeType: 'oracle:varchar2',
            rawDataType: 'VARCHAR2', nullable: false,
            characterMaxLength: 255, isIdentity: false, isPrimaryKey: false },
        ],
        primaryKey: ['ID'], identityColumn: 'ID',
      } as any,
      resolvedOutbound: { EMAIL: 'updated@x.com' },
      identity: { kind: 'externalId', value: '42', serviceField: 'ID' },
      profile,
    });

    resultQueue.push({ rowsAffected: 1 });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toBe(
      'UPDATE "HR"."EMPLOYEES" SET "EMAIL" = :s0 WHERE "ID" = :pk',
    );
    expect(executeLog[0]!.binds).toEqual({ s0: 'updated@x.com', pk: '42' });
    expect(res.meta?.rowsAffected).toBe(1);
  });

  it('table:select — adapter output executes SELECT * with cursor + nextOffset round-trip', async () => {
    const { oracleHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/oracle');
    const profile = oracleHandshakeAdapter.actionProfile('table', 'select');
    const params = oracleHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', schema: 'HR',
        table: { name: 'EMPLOYEES', schema: 'HR', tableType: 'TABLE' },
        columns: [],
        primaryKey: [],
      } as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: encodeCursor({ k: 'offset', v: 100 }),
    });

    resultQueue.push({
      rows: Array.from({ length: 100 }, (_, i) => ({ ID: 100 + i })),
    });

    const res = await oracleSqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toBe(
      'SELECT * FROM "HR"."EMPLOYEES" OFFSET :off ROWS FETCH FIRST :lim ROWS ONLY',
    );
    expect(executeLog[0]!.binds).toEqual({ off: 100, lim: 100 });
    expect((res.data as any).rows).toHaveLength(100);
    expect(res.meta?.nextOffset).toBe(200);   // 100 + 100

    // Verify adapter's extractContinuationToken can encode it back (round-trip)
    const next = oracleHandshakeAdapter.extractContinuationToken!(res, profile);
    expect(next).not.toBeNull();
    const { decodeCursor } = await import('@/lib/handshake/adapters/oracle');
    const decoded = decodeCursor(next!);
    expect(decoded?.v).toBe(200);
    expect(decoded?.s).toBe('oracle');
  });

  it('query:execute — adapter output executes raw parametrized SQL', async () => {
    const { oracleHandshakeAdapter } = await import('@/lib/handshake/adapters/oracle');
    const profile = oracleHandshakeAdapter.actionProfile('query', 'execute');
    const params = oracleHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { resource: 'query', schema: 'HR' } as any,
      resolvedOutbound: {
        query: 'SELECT ID FROM HR.EMPLOYEES WHERE ACTIVE = :p0 AND AGE > :p1',
        active: 'Y',
        minAge: 18,
      },
      outboundBindings: [
        { serviceField: 'query',  serviceNativeType: 'oracle:query',   required: true },
        { serviceField: 'active', serviceNativeType: 'oracle:boolean', required: true },
        { serviceField: 'minAge', serviceNativeType: 'oracle:number',  required: true },
      ],
      identity: { kind: 'insertOnly' },
      profile,
    });

    resultQueue.push({ rows: [{ ID: 1 }, { ID: 2 }] });

    const res = await oracleSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(executeLog[0]!.sql).toBe(
      'SELECT ID FROM HR.EMPLOYEES WHERE ACTIVE = :p0 AND AGE > :p1',
    );
    expect(executeLog[0]!.binds).toEqual({ p0: 'Y', p1: 18 });
    expect((res.data as any).rows).toHaveLength(2);
  });
});
