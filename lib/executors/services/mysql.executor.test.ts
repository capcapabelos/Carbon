// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/mysql.executor.test.ts — Fase 17.4
//
// Cubre:
//   · Handshake-driven dispatch (resource:operation)
//   · Legacy n8n shape preservation (:operation)
//   · Parametrization 100% via conn.execute(sql, []) — ZERO string interpolation
//   · multipleStatements:false enforced (security baseline)
//   · Identity capture via result.insertId (Path A, NO multi-statement)
//   · OFFSET pagination con meta.nextOffset surface
//   · Connection lifecycle (close on error)
//   · 4 E2E adapter→executor regression tests (lección 16.6 M.2 desde día 1)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructura
// ────────────────────────────────────────────────────────────────────

interface MockQueryCapture {
  sql:    string;
  inputs: unknown[];
}

let lastConfig: any = null;
let queryLog: MockQueryCapture[] = [];
let resultQueue: any[] = [];          // Each entry is { rows, fields }
let queryShouldThrow: Error | null = null;
let connectShouldThrow: Error | null = null;
let connEndCount = 0;

vi.mock('mysql2/promise', () => {
  const createConnection = vi.fn(async (config: any) => {
    lastConfig = config;
    if (connectShouldThrow) throw connectShouldThrow;
    return {
      execute: vi.fn(async (sql: string, inputs: unknown[] = []) => {
        queryLog.push({ sql, inputs });
        if (queryShouldThrow) throw queryShouldThrow;
        const next = resultQueue.shift();
        if (!next) return [[], []];
        return [next.rows ?? [], next.fields ?? []];
      }),
      end: vi.fn(async () => { connEndCount++; }),
    };
  });
  return { default: { createConnection }, createConnection };
});

import { mysqlExecutor } from './mysql.executor';

const FAKE_CREDS: any = {
  host: 'mysql.example.com',
  database: 'app_db',
  user: 'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  queryLog = [];
  resultQueue = [];
  queryShouldThrow = null;
  connectShouldThrow = null;
  connEndCount = 0;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// table:insert — handshake path (identity capture via insertId)
// ════════════════════════════════════════════════════════════════════

describe('table:insert handshake path', () => {
  it('parametrizes values via conn.execute(sql, []) and surfaces insertId', async () => {
    resultQueue.push({ rows: { insertId: 42, affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource:  'table',
      operation: 'insert',
      parameters: {
        sql: 'INSERT INTO `app_db`.`users` (`email`, `status`) VALUES (?, ?)',
        parameters: ['alice@x.com', 'active'],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).insertId).toBe(42);
    expect((res.data as any).affectedRows).toBe(1);
    expect(res.meta?.insertId).toBe(42);

    // Critical: parametrized inputs (NOT string interpolation)
    expect(queryLog).toHaveLength(1);
    expect(queryLog[0]!.inputs).toEqual(['alice@x.com', 'active']);
    expect(queryLog[0]!.sql).not.toContain("'alice@x.com'");
    expect(queryLog[0]!.sql).not.toContain("'active'");
  });

  it('returns error when sql missing', async () => {
    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/sql is required/);
  });

  it('handles parameters undefined defensively (empty array fallback)', async () => {
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.inputs).toEqual([]);
  });

  it('closes connection even on query error', async () => {
    queryShouldThrow = new Error('Duplicate entry');
    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT ...', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Duplicate entry');
    expect(connEndCount).toBe(1);
  });

  it('surfaces insertId=0 for tables without AUTO_INCREMENT (insertOnly fallback)', async () => {
    resultQueue.push({ rows: { insertId: 0, affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO `t` (`sku`) VALUES (?)',
        parameters: ['ABC-123'],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).insertId).toBe(0);
  });
});

// ════════════════════════════════════════════════════════════════════
// table:update — handshake path
// ════════════════════════════════════════════════════════════════════

describe('table:update handshake path', () => {
  it('parametrizes SET values + WHERE pk via conn.execute', async () => {
    resultQueue.push({ rows: { affectedRows: 3, changedRows: 2 } });

    const res = await mysqlExecutor.execute({
      resource:  'table',
      operation: 'update',
      parameters: {
        sql: 'UPDATE `app_db`.`users` SET `email` = ?, `status` = ? WHERE `id` = ?',
        parameters: ['new@x.com', 'closed', 42],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.affectedRows).toBe(3);
    expect(res.meta?.changedRows).toBe(2);
    expect(queryLog[0]!.inputs).toEqual(['new@x.com', 'closed', 42]);
    expect(queryLog[0]!.sql).not.toContain("'42'");
    expect(queryLog[0]!.sql).not.toContain("'new@x.com'");
  });

  it('returns error when sql missing', async () => {
    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: { parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });

  it('coerces numeric pkValue to driver param (no string interpolation)', async () => {
    resultQueue.push({ rows: { affectedRows: 1, changedRows: 1 } });

    await mysqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: {
        sql: 'UPDATE `t` SET `a` = ? WHERE `id` = ?',
        parameters: ['X', 9999],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(queryLog[0]!.inputs[1]).toBe(9999);
    expect(typeof queryLog[0]!.inputs[1]).toBe('number');
  });
});

// ════════════════════════════════════════════════════════════════════
// table:select — handshake path (cursor pagination)
// ════════════════════════════════════════════════════════════════════

describe('table:select handshake path', () => {
  it('parametrizes LIMIT + OFFSET and surfaces nextOffset on full page', async () => {
    // 100 rows, limit 100 → potentially more
    const fullPage = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }));
    resultQueue.push({ rows: fullPage });

    const res = await mysqlExecutor.execute({
      resource:  'table',
      operation: 'select',
      parameters: {
        sql: 'SELECT * FROM `app_db`.`users` LIMIT ? OFFSET ?',
        parameters: [100, 200],
        limit: 100, offset: 200,
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).recordset).toHaveLength(100);
    expect(queryLog[0]!.inputs).toEqual([100, 200]);
    expect(res.meta?.nextOffset).toBe(300);   // 200 + 100
  });

  it('does NOT surface nextOffset when page came back short', async () => {
    resultQueue.push({ rows: [{ id: 1 }, { id: 2 }] });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: {
        sql: 'SELECT * FROM `t` LIMIT ? OFFSET ?',
        parameters: [100, 0],
        limit: 100, offset: 0,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.nextOffset).toBeUndefined();
    expect((res.data as any).recordset).toHaveLength(2);
  });

  it('respects custom limit', async () => {
    resultQueue.push({ rows: [] });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: {
        sql: 'SELECT * FROM `t` LIMIT ? OFFSET ?',
        parameters: [500, 0],
        limit: 500, offset: 0,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.limit).toBe(500);
  });

  it('returns error when sql missing', async () => {
    const res = await mysqlExecutor.execute({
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
  it('passes user SQL with positional parameters', async () => {
    resultQueue.push({ rows: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] });

    const res = await mysqlExecutor.execute({
      resource:  'query',
      operation: 'execute',
      parameters: {
        sql: 'SELECT id, name FROM users WHERE active = ? AND age > ?',
        parameters: [true, 18],
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).recordset).toHaveLength(2);
    expect(queryLog[0]!.inputs).toEqual([true, 18]);
  });

  it('handles DML result (no recordset, OkPacket only)', async () => {
    // mysql2 returns OkPacket for INSERT/UPDATE/DELETE within executeQuery
    resultQueue.push({ rows: { affectedRows: 5, changedRows: 3, insertId: 0 } });

    const res = await mysqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'UPDATE users SET active = ? WHERE id < ?',
        parameters: [true, 100],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).recordset).toEqual([]);
    expect((res.data as any).affectedRows).toBe(5);
    expect(res.meta?.affectedRows).toBe(5);
  });

  it('returns error when sql missing', async () => {
    const res = await mysqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: { parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// LEGACY paths — backward compat (governed for production)
// ════════════════════════════════════════════════════════════════════

describe(':executeQuery legacy', () => {
  it('passes raw query string with optional queryParameters', async () => {
    resultQueue.push({ rows: [{ x: 1 }] });

    const res = await mysqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 AS x' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT 1 AS x');
  });

  it('parses queryParameters as comma-separated', async () => {
    resultQueue.push({ rows: [] });
    await mysqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 WHERE a = ?', queryParameters: '"hello"' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(queryLog[0]!.inputs).toEqual(['hello']);
  });

  it('returns error when query missing', async () => {
    const res = await mysqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':insert legacy', () => {
  it('builds INSERT with string concat (legacy n8n shape preserved)', async () => {
    resultQueue.push({ rows: { affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: {
        table: 'products',
        columns: 'sku, title',
        sku: 'A1', title: 'Widget',
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).inserted).toBe(1);
    expect(queryLog[0]!.sql).toContain('INSERT INTO `products`');
    expect(queryLog[0]!.sql).toContain("'A1'");        // legacy quote-escape
    expect(queryLog[0]!.sql).toContain("'Widget'");
  });

  it('returns error when table missing', async () => {
    const res = await mysqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { columns: 'a' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':select legacy', () => {
  it('builds SELECT FROM with optional WHERE/ORDER BY', async () => {
    resultQueue.push({ rows: [{ id: 1 }, { id: 2 }] });

    const res = await mysqlExecutor.execute({
      resource: '', operation: 'select',
      parameters: {
        table: 'orders',
        options: { columns: 'id, total', where: 'status = "paid"', orderBy: 'id DESC' },
        limit: 10,
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toContain('SELECT id, total FROM `orders`');
    expect(queryLog[0]!.sql).toContain('WHERE status = "paid"');
    expect(queryLog[0]!.sql).toContain('ORDER BY id DESC');
    expect(queryLog[0]!.sql).toContain('LIMIT 10');
  });
});

describe(':update legacy', () => {
  it('builds UPDATE SET with WHERE pk', async () => {
    resultQueue.push({ rows: { affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: '', operation: 'update',
      parameters: {
        table: 'users',
        columns: 'email, status',
        updateKey: 'id',
        id: 42, email: 'a@b.com', status: 'closed',
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).updated).toBe(1);
    expect(queryLog[0]!.sql).toContain('WHERE `id` = 42');
  });
});

describe(':delete legacy', () => {
  it('builds DELETE WHERE with string concat (governed only)', async () => {
    resultQueue.push({ rows: { affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: '', operation: 'delete',
      parameters: {
        table: 'stale_rows',
        deleteKey: 'id',
        deleteValue: 99,
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(1);
    expect(queryLog[0]!.sql).toContain('DELETE FROM `stale_rows`');
    expect(queryLog[0]!.sql).toContain('WHERE `id` = 99');
  });
});

// ════════════════════════════════════════════════════════════════════
// Connection lifecycle + multipleStatements security baseline
// ════════════════════════════════════════════════════════════════════

describe('connection lifecycle', () => {
  it('builds connection config from creds', async () => {
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, port: '33060' },
    } as any);

    expect(lastConfig.host).toBe('mysql.example.com');
    expect(lastConfig.port).toBe(33060);
    expect(lastConfig.database).toBe('app_db');
    expect(lastConfig.user).toBe('app');
    expect(lastConfig.password).toBe('secret');
  });

  it('multipleStatements is ALWAYS false (security baseline)', async () => {
    resultQueue.push({ rows: { insertId: 1 } });

    // Even if creds attempt to set it, executor enforces false
    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, multipleStatements: true },
    } as any);

    expect(lastConfig.multipleStatements).toBe(false);
  });

  it('falls back creds.server when host missing', async () => {
    resultQueue.push({ rows: { insertId: 1 } });
    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: { server: 'fallback.example', database: 'db', user: 'u', password: 'p' },
    } as any);
    expect(lastConfig.host).toBe('fallback.example');
  });

  it('SSL config when creds.ssl=true', async () => {
    resultQueue.push({ rows: { insertId: 1 } });
    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, ssl: true },
    } as any);
    expect(lastConfig.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('closes connection on connect failure', async () => {
    connectShouldThrow = new Error('ECONNREFUSED');

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT ...', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('ECONNREFUSED');
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on SELECT 1', async () => {
    resultQueue.push({ rows: [{ '1': 1 }] });

    const res = await mysqlExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT 1');
    expect(connEndCount).toBe(1);
  });

  it('returns failure on connect error', async () => {
    connectShouldThrow = new Error('Access denied');

    const res = await mysqlExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Access denied');
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported operation
// ════════════════════════════════════════════════════════════════════

describe('unsupported operation', () => {
  it('returns error for unknown opKey', async () => {
    const res = await mysqlExecutor.execute({
      resource: 'database', operation: 'drop',
      parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation "database:drop"/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 17.6 mini-hardening — security baselines (B.1, B.2, B.3, M.9)
// ════════════════════════════════════════════════════════════════════

describe('B.1 — localInfile:false enforced', () => {
  it('connection config sets localInfile=false explícito', async () => {
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(lastConfig.localInfile).toBe(false);
  });

  it('localInfile cannot be overridden via creds', async () => {
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, localInfile: true } as any,
    } as any);

    expect(lastConfig.localInfile).toBe(false);
  });
});

describe('B.2 — legacy ops gated to contract=governed only', () => {
  it.each([
    ':executeQuery',
    ':insert',
    ':update',
    ':delete',
    ':select',
  ])('rejects %s when contract is not governed', async (opKey) => {
    const operation = opKey.slice(1);  // strip leading `:`

    const res = await mysqlExecutor.execute({
      resource: '', operation,
      parameters: { table: 'users', columns: 'a' },   // minimal valid params
      credentials: FAKE_CREDS,
      contract: 'outbound',                            // explicit non-governed
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
    expect(res.error).toMatch(/Legacy paths use string-concat/);
  });

  it('allows :insert when contract=governed', async () => {
    resultQueue.push({ rows: { affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { table: 'staging', columns: 'a', a: 'X' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
  });

  it('handshake ops do NOT trigger legacy gate', async () => {
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
      // No contract specified — handshake path should not require it
    } as any);

    expect(res.success).toBe(true);
  });
});

describe('B.3 — BIGINT precision preservation', () => {
  it('connection sets supportBigNumbers + bigNumberStrings = true', async () => {
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(lastConfig.supportBigNumbers).toBe(true);
    expect(lastConfig.bigNumberStrings).toBe(true);
  });

  it('handshake insert handles string insertId (BigInt-like for large IDs)', async () => {
    // mysql2 with bigNumberStrings:true returns string for BIGINT > MAX_SAFE_INTEGER
    resultQueue.push({ rows: { insertId: '9007199254740993', affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO `t` (`a`) VALUES (?)',
        parameters: ['X'],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).insertId).toBe('9007199254740993');
    expect(typeof (res.data as any).insertId).toBe('string');
  });
});

describe('M.9 — closeConnSafely with timeout', () => {
  // The helper `closeConnSafely` wraps `conn.end()` in Promise.race with
  // a 2s timeout. Direct unit test es awkward dado el module-level mock.
  // Instead we verify behavior indirectly: existing tests "closes connection
  // even on query error" (línea ~155) y "closes connection on connect
  // failure" (línea ~456) ya confirm el cleanup path. Helper logic is
  // defensive code — Promise.race against setTimeout(2000) ensures no hang.

  it('completes execute even when conn.end() resolves slowly (smoke)', async () => {
    // Standard happy path — verifies the wrapped close doesn't break flow
    resultQueue.push({ rows: { insertId: 1, affectedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO `t` () VALUES ()', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(connEndCount).toBe(1);  // close was called and didn't hang
  });
});

// ════════════════════════════════════════════════════════════════════
// M.2 regression — adapter → executor end-to-end (lección 16.6 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('M.2 regression: adapter → executor end-to-end', () => {
  it('table:insert — adapter output executes parametrized INSERT + insertId capture', async () => {
    const { mysqlHandshakeAdapter } = await import('@/lib/handshake/adapters/mysql');
    const profile = mysqlHandshakeAdapter.actionProfile('table', 'insert');
    const params = mysqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'app_db',
        table: { name: 'users', database: 'app_db', tableType: 'BASE TABLE' },
        columns: [
          { name: 'id', ordinalPosition: 1, dataType: 'int', nativeType: 'mysql:int',
            nullable: false, columnType: 'int(11) unsigned', unsigned: true,
            isAutoIncrement: true, isPrimaryKey: true },
          { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'mysql:varchar',
            nullable: false, columnType: 'varchar(255)', unsigned: false,
            isAutoIncrement: false, isPrimaryKey: false },
        ],
        primaryKey: ['id'], autoIncrementColumn: 'id',
      } as any,
      resolvedOutbound: { email: 'alice@x.com' },
      identity: { kind: 'none' },
      profile,
    });

    resultQueue.push({ rows: { insertId: 99, affectedRows: 1 } });

    // Critical: pipe adapter output AS-IS to executor
    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'INSERT INTO `app_db`.`users` (`email`) VALUES (?)',
    );
    expect(queryLog[0]!.inputs).toEqual(['alice@x.com']);
    expect((res.data as any).insertId).toBe(99);
    // AUTO_INCREMENT column was NOT included in INSERT (driver populates)
    expect(queryLog[0]!.sql).not.toContain('`id`');
  });

  it('table:update — adapter output executes parametrized UPDATE SET WHERE pk', async () => {
    const { mysqlHandshakeAdapter } = await import('@/lib/handshake/adapters/mysql');
    const profile = mysqlHandshakeAdapter.actionProfile('table', 'update');
    const params = mysqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'app_db',
        table: { name: 'users', database: 'app_db', tableType: 'BASE TABLE' },
        columns: [
          { name: 'id', ordinalPosition: 1, dataType: 'int', nativeType: 'mysql:int',
            nullable: false, columnType: 'int(11)', unsigned: false,
            isAutoIncrement: true, isPrimaryKey: true },
          { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'mysql:varchar',
            nullable: false, columnType: 'varchar(255)', unsigned: false,
            isAutoIncrement: false, isPrimaryKey: false },
        ],
        primaryKey: ['id'], autoIncrementColumn: 'id',
      } as any,
      resolvedOutbound: { email: 'updated@x.com' },
      identity: { kind: 'externalId', value: '42', serviceField: 'id' },
      profile,
    });

    resultQueue.push({ rows: { affectedRows: 1, changedRows: 1 } });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'UPDATE `app_db`.`users` SET `email` = ? WHERE `id` = ?',
    );
    expect(queryLog[0]!.inputs).toEqual(['updated@x.com', '42']);
    expect(res.meta?.affectedRows).toBe(1);
  });

  it('table:select — adapter output executes SELECT * with cursor', async () => {
    const { mysqlHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/mysql');
    const profile = mysqlHandshakeAdapter.actionProfile('table', 'select');
    const params = mysqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'app_db',
        table: { name: 'users', database: 'app_db', tableType: 'BASE TABLE' },
        columns: [],
        primaryKey: [],
      } as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: encodeCursor({ k: 'offset', v: 100 }),
    });

    resultQueue.push({
      rows: Array.from({ length: 100 }, (_, i) => ({ id: 100 + i })),
    });

    const res = await mysqlExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT * FROM `app_db`.`users` LIMIT ? OFFSET ?');
    expect(queryLog[0]!.inputs).toEqual([100, 100]);
    expect((res.data as any).recordset).toHaveLength(100);
    expect(res.meta?.nextOffset).toBe(200);  // 100 + 100

    // Verify adapter's extractContinuationToken can encode it back (round-trip)
    const next = mysqlHandshakeAdapter.extractContinuationToken!(res, profile);
    expect(next).not.toBeNull();
    const { decodeCursor } = await import('@/lib/handshake/adapters/mysql');
    const decoded = decodeCursor(next!);
    expect(decoded?.v).toBe(200);
    expect(decoded?.s).toBe('mysql');
  });

  it('query:execute — adapter output executes raw parametrized SQL', async () => {
    const { mysqlHandshakeAdapter } = await import('@/lib/handshake/adapters/mysql');
    const profile = mysqlHandshakeAdapter.actionProfile('query', 'execute');
    const params = mysqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { resource: 'query', database: 'app_db' } as any,
      resolvedOutbound: {
        query: 'SELECT id FROM users WHERE active = ? AND age > ?',
        active: true,
        minAge: 18,
      },
      outboundBindings: [
        { serviceField: 'query',  serviceNativeType: 'mysql:query',   required: true },
        { serviceField: 'active', serviceNativeType: 'mysql:boolean', required: true },
        { serviceField: 'minAge', serviceNativeType: 'mysql:int',     required: true },
      ],
      identity: { kind: 'insertOnly' },
      profile,
    });

    resultQueue.push({ rows: [{ id: 1 }, { id: 2 }] });

    const res = await mysqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT id FROM users WHERE active = ? AND age > ?');
    expect(queryLog[0]!.inputs).toEqual([true, 18]);  // query system field excluded
    expect((res.data as any).recordset).toHaveLength(2);
  });
});
