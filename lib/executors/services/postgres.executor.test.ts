// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/postgres.executor.test.ts — Fase 19.4
//
// Cubre:
//   · Handshake-driven dispatch (resource:operation)
//   · Legacy n8n shape preservation (:operation) — 6 ops governed-only
//   · Parametrization 100% via client.query(sql, [values]) — `$N` numbered
//   · Identity capture via rows[0][returningCol] (Path A — RETURNING clause)
//   · LIMIT/OFFSET pagination con meta.nextOffset surface
//   · Connection lifecycle (close on error, URI variant, SSL modes)
//   · Legacy contract gating (lección 17.6 B.2 desde día 1)
//   · 4 E2E adapter→executor regression tests (lección 16.6 M.2 desde día 1)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructura
// ────────────────────────────────────────────────────────────────────

interface MockQueryCapture {
  sql:    string;
  values: unknown[];
}

let lastConfig:        any                = null;
let connectLog:        any[]              = [];
let queryLog:          MockQueryCapture[] = [];
let resultQueue:       any[]              = [];
let queryShouldThrow:  Error | null       = null;
let connectShouldThrow: Error | null      = null;
let connEndCount       = 0;

vi.mock('pg', () => {
  const Client = vi.fn(function (this: any, config: any) {
    lastConfig = config;
    connectLog.push(config);
    this.connect = vi.fn(async () => {
      if (connectShouldThrow) throw connectShouldThrow;
    });
    this.query = vi.fn(async (sql: string, values: unknown[] = []) => {
      queryLog.push({ sql, values: values ?? [] });
      if (queryShouldThrow) throw queryShouldThrow;
      const next = resultQueue.shift();
      if (!next) return { rows: [], rowCount: 0, command: 'SELECT' };
      return next;
    });
    this.end = vi.fn(async () => { connEndCount++; });
  });
  return { default: { Client }, Client };
});

import { postgresExecutor } from './postgres.executor';

const FAKE_CREDS: any = {
  host: 'pg.example.com',
  database: 'app_db',
  user: 'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  connectLog = [];
  queryLog = [];
  resultQueue = [];
  queryShouldThrow = null;
  connectShouldThrow = null;
  connEndCount = 0;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// table:insert — handshake path (Identity Path A via RETURNING clause)
// ════════════════════════════════════════════════════════════════════

describe('table:insert handshake path', () => {
  it('parametrizes values via $N numbered binds + surfaces RETURNING rows', async () => {
    resultQueue.push({
      rows: [{ id: 42, email: 'alice@x.com' }],
      rowCount: 1,
      command: 'INSERT',
    });

    const res = await postgresExecutor.execute({
      resource:  'table',
      operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "public"."users" ("email", "status") VALUES ($1, $2) RETURNING "id"',
        parameters: ['alice@x.com', 'active'],
        returningColumn: 'id',
        identityColumn: 'id',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toHaveLength(1);
    expect((res.data as any).returningColumn).toBe('id');
    expect((res.data as any).rowCount).toBe(1);
    expect(res.meta?.externalId).toBe(42);
    expect(res.meta?.rowCount).toBe(1);

    // Critical: parametrized values (NOT string interpolation)
    expect(queryLog).toHaveLength(1);
    expect(queryLog[0]!.values).toEqual(['alice@x.com', 'active']);
    expect(queryLog[0]!.sql).not.toContain("'alice@x.com'");
    expect(queryLog[0]!.sql).not.toContain("'active'");
  });

  it('does NOT surface externalId when no returningColumn (insertOnly fallback)', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "public"."t" ("name") VALUES ($1)',
        parameters: ['X'],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.externalId).toBeUndefined();
    expect((res.data as any).returningColumn).toBeUndefined();
  });

  it('returns error when sql missing', async () => {
    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/sql is required/);
  });

  it('handles parameters undefined defensively (empty array fallback)', async () => {
    resultQueue.push({ rows: [{ id: 1 }], rowCount: 1, command: 'INSERT' });

    await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "t" DEFAULT VALUES RETURNING "id"', returningColumn: 'id', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(queryLog[0]!.values).toEqual([]);
  });

  it('closes connection even on query error', async () => {
    queryShouldThrow = new Error('23505: duplicate key violates unique constraint');
    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('23505');
    expect(connEndCount).toBe(1);
  });

  it('handles BigInt-as-string externalId (BIGSERIAL beyond MAX_SAFE_INTEGER)', async () => {
    resultQueue.push({
      rows: [{ id: '9007199254740993' }],   // pg returns BIGINT as string
      rowCount: 1,
      command: 'INSERT',
    });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT ... RETURNING "id"',
        parameters: ['X'],
        returningColumn: 'id',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.externalId).toBe('9007199254740993');
  });

  it('handles UUID externalId (Postgres native UUID type)', async () => {
    resultQueue.push({
      rows: [{ id: '550e8400-e29b-41d4-a716-446655440000' }],
      rowCount: 1,
      command: 'INSERT',
    });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "t" ("name") VALUES ($1) RETURNING "id"',
        parameters: ['X'],
        returningColumn: 'id',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.externalId).toBe('550e8400-e29b-41d4-a716-446655440000');
  });

  it('omits meta.externalId when rows empty (no IDENTITY/PK or no RETURNING)', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO "t" ("name") VALUES ($1)',
        parameters: ['X'],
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
  it('parametrizes SET values + WHERE pk via $N binds', async () => {
    resultQueue.push({ rows: [], rowCount: 3, command: 'UPDATE' });

    const res = await postgresExecutor.execute({
      resource:  'table',
      operation: 'update',
      parameters: {
        sql: 'UPDATE "public"."users" SET "email" = $1, "status" = $2 WHERE "id" = $3',
        parameters: ['new@x.com', 'closed', 42],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.rowCount).toBe(3);
    expect(queryLog[0]!.values).toEqual(['new@x.com', 'closed', 42]);
    expect(queryLog[0]!.sql).not.toContain("'42'");
    expect(queryLog[0]!.sql).not.toContain("'new@x.com'");
  });

  it('returns error when sql missing', async () => {
    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: { parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });

  it('coerces numeric pk to driver param (no string interp)', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'UPDATE' });

    await postgresExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: {
        sql: 'UPDATE "t" SET "a" = $1 WHERE "id" = $2',
        parameters: ['X', 9999],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(queryLog[0]!.values[1]).toBe(9999);
    expect(typeof queryLog[0]!.values[1]).toBe('number');
  });
});

// ════════════════════════════════════════════════════════════════════
// table:select — handshake path (cursor pagination)
// ════════════════════════════════════════════════════════════════════

describe('table:select handshake path', () => {
  it('parametrizes LIMIT + OFFSET and surfaces nextOffset on full page', async () => {
    const fullPage = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }));
    resultQueue.push({ rows: fullPage, rowCount: 100, command: 'SELECT' });

    const res = await postgresExecutor.execute({
      resource:  'table',
      operation: 'select',
      parameters: {
        sql: 'SELECT * FROM "public"."users" LIMIT $1 OFFSET $2',
        parameters: [100, 200],
        limit: 100, offset: 200,
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toHaveLength(100);
    expect((res.data as any).recordset).toHaveLength(100);
    expect(queryLog[0]!.values).toEqual([100, 200]);
    expect(res.meta?.nextOffset).toBe(300);   // 200 + 100
  });

  it('does NOT surface nextOffset when page came back short', async () => {
    resultQueue.push({ rows: [{ id: 1 }, { id: 2 }], rowCount: 2, command: 'SELECT' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: {
        sql: 'SELECT * FROM "t" LIMIT $1 OFFSET $2',
        parameters: [100, 0],
        limit: 100, offset: 0,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.nextOffset).toBeUndefined();
    expect((res.data as any).rows).toHaveLength(2);
  });

  it('respects custom limit', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: {
        sql: 'SELECT * FROM "t" LIMIT $1 OFFSET $2',
        parameters: [500, 0],
        limit: 500, offset: 0,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.limit).toBe(500);
  });

  it('returns error when sql missing', async () => {
    const res = await postgresExecutor.execute({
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
  it('passes user SQL with $N positional parameters', async () => {
    resultQueue.push({
      rows: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
      rowCount: 2,
      command: 'SELECT',
    });

    const res = await postgresExecutor.execute({
      resource:  'query',
      operation: 'execute',
      parameters: {
        sql: 'SELECT id, name FROM users WHERE active = $1 AND age > $2',
        parameters: [true, 18],
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toHaveLength(2);
    expect(queryLog[0]!.values).toEqual([true, 18]);
  });

  it('handles DML result (rowCount only, no rows)', async () => {
    resultQueue.push({ rows: [], rowCount: 5, command: 'UPDATE' });

    const res = await postgresExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'UPDATE users SET active = $1 WHERE id < $2',
        parameters: [true, 100],
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).rows).toEqual([]);
    expect((res.data as any).rowCount).toBe(5);
    expect((res.data as any).command).toBe('UPDATE');
    expect(res.meta?.rowCount).toBe(5);
  });

  it('returns error when sql missing', async () => {
    const res = await postgresExecutor.execute({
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
  it('passes raw query string with optional queryParams', async () => {
    resultQueue.push({ rows: [{ x: 1 }], rowCount: 1, command: 'SELECT' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 AS x' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT 1 AS x');
  });

  it('parses options.queryParams as JSON array', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });
    await postgresExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 WHERE a = $1', options: { queryParams: '"hello"' } },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(queryLog[0]!.values).toEqual(['hello']);
  });

  it('returns error when query missing', async () => {
    const res = await postgresExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: {},
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':select legacy', () => {
  it('builds SELECT FROM with WHERE conditions and ORDER BY', async () => {
    resultQueue.push({ rows: [{ id: 1 }], rowCount: 1, command: 'SELECT' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'select',
      parameters: {
        schema: 'public',
        table: 'users',
        selectColumns: '*',
        where: { values: [{ column: 'status', operator: '=', value: 'active' }] },
        sort: { values: [{ column: 'id', direction: 'DESC' }] },
        limit: 10,
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toContain('SELECT * FROM "public"."users"');
    expect(queryLog[0]!.sql).toContain('WHERE "status" = $1');
    expect(queryLog[0]!.sql).toContain('ORDER BY "id" DESC');
    expect(queryLog[0]!.sql).toContain('LIMIT 10');
    expect(queryLog[0]!.values[0]).toBe('active');
  });

  it('defaults to public schema when not provided', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });
    await postgresExecutor.execute({
      resource: '', operation: 'select',
      parameters: { table: 'users' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(queryLog[0]!.sql).toContain('"public"."users"');
  });
});

describe(':insert legacy', () => {
  it('builds parametrized INSERT with $N placeholders', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'insert',
      parameters: {
        table: 'products',
        insertColumns: 'sku, title',
        sku: 'A1', title: 'Widget',
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).inserted).toBe(1);
    expect(queryLog[0]!.sql).toContain('INSERT INTO "public"."products"');
    expect(queryLog[0]!.sql).toContain('("sku", "title") VALUES ($1, $2)');
    expect(queryLog[0]!.values).toEqual(['A1', 'Widget']);
  });

  it('returns error when table missing', async () => {
    const res = await postgresExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { insertColumns: 'a' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':update legacy', () => {
  it('builds UPDATE SET with WHERE conditions (re-indexes $N for SET + WHERE)', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'UPDATE' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'update',
      parameters: {
        table: 'users',
        updateColumns: 'email, status',
        email: 'new@x.com', status: 'closed',
        where: { values: [{ column: 'id', operator: '=', value: 42 }] },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).updated).toBe(1);
    expect(queryLog[0]!.sql).toContain('UPDATE "public"."users"');
    expect(queryLog[0]!.sql).toContain('SET "email" = $1, "status" = $2');
    expect(queryLog[0]!.sql).toContain('WHERE "id" = $3');   // re-indexed from $1 → $3
    expect(queryLog[0]!.values).toEqual(['new@x.com', 'closed', 42]);
  });

  it('rejects update without WHERE conditions', async () => {
    const res = await postgresExecutor.execute({
      resource: '', operation: 'update',
      parameters: { table: 't', updateColumns: 'a', a: 1 },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/WHERE conditions/);
  });
});

describe(':delete legacy', () => {
  it('builds DELETE WHERE with $N binds', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'DELETE' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'delete',
      parameters: {
        table: 'stale_rows',
        where: { values: [{ column: 'id', operator: '=', value: 99 }] },
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(1);
    expect(queryLog[0]!.sql).toContain('DELETE FROM "public"."stale_rows"');
    expect(queryLog[0]!.values[0]).toBe(99);
  });

  it('rejects delete without WHERE conditions', async () => {
    const res = await postgresExecutor.execute({
      resource: '', operation: 'delete',
      parameters: { table: 't' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/WHERE conditions/);
  });
});

describe(':upsert legacy (ON CONFLICT)', () => {
  it('builds INSERT ... ON CONFLICT DO UPDATE SET', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'upsert',
      parameters: {
        table: 'customers',
        insertColumns: 'id, name, email',
        conflictColumn: 'id',
        id: 1, name: 'Alice', email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toContain('INSERT INTO "public"."customers"');
    expect(queryLog[0]!.sql).toContain('ON CONFLICT ("id") DO UPDATE SET');
    expect(queryLog[0]!.sql).toContain('"name" = EXCLUDED."name"');
    expect(queryLog[0]!.sql).toContain('"email" = EXCLUDED."email"');
  });

  it('builds DO NOTHING when only conflictColumn in insertColumns', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'INSERT' });

    await postgresExecutor.execute({
      resource: '', operation: 'upsert',
      parameters: {
        table: 't',
        insertColumns: 'id',
        conflictColumn: 'id',
        id: 1,
      },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(queryLog[0]!.sql).toContain('ON CONFLICT ("id") DO NOTHING');
  });

  it('returns error when conflictColumn missing', async () => {
    const res = await postgresExecutor.execute({
      resource: '', operation: 'upsert',
      parameters: { table: 't', insertColumns: 'a' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);
    expect(res.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Connection lifecycle + URI variant + SSL
// ════════════════════════════════════════════════════════════════════

describe('connection lifecycle', () => {
  it('builds connection config from creds (structured fields)', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });

    await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: { sql: 'SELECT 1', parameters: [], limit: 100, offset: 0, useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, port: '5433' },
    } as any);

    expect(lastConfig.host).toBe('pg.example.com');
    expect(lastConfig.port).toBe(5433);
    expect(lastConfig.database).toBe('app_db');
    expect(lastConfig.user).toBe('app');
    expect(lastConfig.password).toBe('secret');
  });

  it('uses URI variant when connectionString provided', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });

    await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: { sql: 'SELECT 1', parameters: [], limit: 100, offset: 0, useExactFieldNames: true },
      credentials: { connectionString: 'postgresql://user:pass@host:5432/db' } as any,
    } as any);

    expect(lastConfig.connectionString).toBe('postgresql://user:pass@host:5432/db');
    expect(lastConfig.host).toBeUndefined();   // structured fields ignored
  });

  it('falls back creds.username when user missing', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });
    await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: { sql: 'SELECT 1', parameters: [], limit: 100, offset: 0, useExactFieldNames: true },
      credentials: { username: 'svc', password: 'p', host: 'h', database: 'd' },
    } as any);
    expect(lastConfig.user).toBe('svc');
  });

  it('SSL config when creds.ssl=require (basic SSL)', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });
    await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: { sql: 'SELECT 1', parameters: [], limit: 100, offset: 0, useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, ssl: 'require' },
    } as any);
    expect(lastConfig.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('SSL with verify-full + sslcert/sslkey/sslrootcert (mTLS)', async () => {
    resultQueue.push({ rows: [], rowCount: 0, command: 'SELECT' });
    await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: { sql: 'SELECT 1', parameters: [], limit: 100, offset: 0, useExactFieldNames: true },
      credentials: {
        ...FAKE_CREDS,
        ssl: 'verify-full',
        sslcert: '/path/client.crt',
        sslkey: '/path/client.key',
        sslrootcert: '/path/ca.crt',
      },
    } as any);
    expect(lastConfig.ssl).toMatchObject({
      rejectUnauthorized: true,
      cert: '/path/client.crt',
      key:  '/path/client.key',
      ca:   '/path/ca.crt',
    });
  });

  it('closes connection on connect failure', async () => {
    connectShouldThrow = new Error('ECONNREFUSED');

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: [], useExactFieldNames: true },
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
    resultQueue.push({ rows: [{ '?column?': 1 }], rowCount: 1, command: 'SELECT' });

    const res = await postgresExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT 1');
    expect(connEndCount).toBe(1);
  });

  it('returns failure on connect error', async () => {
    connectShouldThrow = new Error('28P01: invalid_password');

    const res = await postgresExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(false);
    expect(res.error).toContain('28P01');
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported operation
// ════════════════════════════════════════════════════════════════════

describe('unsupported operation', () => {
  it('returns error for unknown opKey', async () => {
    const res = await postgresExecutor.execute({
      resource: 'extension', operation: 'install',
      parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation "extension:install"/);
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
  ])('rejects %s when contract is not governed', async (opKey) => {
    const operation = opKey.slice(1);

    const res = await postgresExecutor.execute({
      resource: '', operation,
      parameters: {
        table: 't', insertColumns: 'a', updateColumns: 'a',
        conflictColumn: 'id', a: 1, query: 'SELECT 1',
      },
      credentials: FAKE_CREDS,
      contract: 'outbound',
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/requires contract='governed'/);
    expect(res.error).toMatch(/string-concat for identifiers/);
  });

  it('allows :insert when contract=governed', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { table: 'staging', insertColumns: 'a', a: 'X' },
      credentials: FAKE_CREDS,
      contract: 'governed',
    } as any);

    expect(res.success).toBe(true);
  });

  it('handshake ops do NOT trigger legacy gate', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "t" DEFAULT VALUES', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
      // No contract specified
    } as any);

    expect(res.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// closeConnSafely smoke (lección 17.6 M.9 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('M.9 — closeConnSafely with timeout (smoke)', () => {
  it('completes execute and calls client.end() on happy path', async () => {
    resultQueue.push({ rows: [], rowCount: 1, command: 'INSERT' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO "t" DEFAULT VALUES', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(connEndCount).toBe(1);
  });

  it('completes execute and calls client.end() even on error', async () => {
    queryShouldThrow = new Error('23505: duplicate key');

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT...', parameters: [], useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(connEndCount).toBe(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// M.2 regression — adapter → executor end-to-end (lección 16.6 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('M.2 regression: adapter → executor end-to-end', () => {
  it('table:insert — adapter output executes parametrized INSERT + RETURNING capture', async () => {
    const { postgresHandshakeAdapter } = await import('@/lib/handshake/adapters/postgres');
    const profile = postgresHandshakeAdapter.actionProfile('table', 'insert');
    const params = postgresHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'app_db', schema: 'public',
        table: { name: 'users', schema: 'public', database: 'app_db', tableType: 'BASE TABLE' },
        columns: [
          { name: 'id', ordinalPosition: 1, dataType: 'integer', nativeType: 'postgres:integer',
            rawDataType: 'integer', udtName: 'int4', nullable: false,
            isIdentity: true, isSerial: false, isPrimaryKey: true },
          { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'postgres:varchar',
            rawDataType: 'character varying', udtName: 'varchar', nullable: false,
            characterMaxLength: 255, isIdentity: false, isSerial: false, isPrimaryKey: false },
        ],
        primaryKey: ['id'], identityColumn: 'id',
      } as any,
      resolvedOutbound: { email: 'alice@x.com' },
      identity: { kind: 'none' },
      profile,
    });

    resultQueue.push({
      rows: [{ id: 99 }],
      rowCount: 1,
      command: 'INSERT',
    });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'INSERT INTO "public"."users" ("email") VALUES ($1) RETURNING "id"',
    );
    expect(queryLog[0]!.values).toEqual(['alice@x.com']);
    expect(res.meta?.externalId).toBe(99);
    // IDENTITY column was NOT included in INSERT (driver populates via RETURNING)
    expect(queryLog[0]!.sql).not.toContain('"id",');
  });

  it('table:update — adapter output executes parametrized UPDATE SET WHERE pk', async () => {
    const { postgresHandshakeAdapter } = await import('@/lib/handshake/adapters/postgres');
    const profile = postgresHandshakeAdapter.actionProfile('table', 'update');
    const params = postgresHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'app_db', schema: 'public',
        table: { name: 'users', schema: 'public', database: 'app_db', tableType: 'BASE TABLE' },
        columns: [
          { name: 'id', ordinalPosition: 1, dataType: 'integer', nativeType: 'postgres:integer',
            rawDataType: 'integer', udtName: 'int4', nullable: false,
            isIdentity: true, isSerial: false, isPrimaryKey: true },
          { name: 'email', ordinalPosition: 2, dataType: 'varchar', nativeType: 'postgres:varchar',
            rawDataType: 'character varying', udtName: 'varchar', nullable: false,
            characterMaxLength: 255, isIdentity: false, isSerial: false, isPrimaryKey: false },
        ],
        primaryKey: ['id'], identityColumn: 'id',
      } as any,
      resolvedOutbound: { email: 'updated@x.com' },
      identity: { kind: 'externalId', value: '42', serviceField: 'id' },
      profile,
    });

    resultQueue.push({ rows: [], rowCount: 1, command: 'UPDATE' });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'UPDATE "public"."users" SET "email" = $1 WHERE "id" = $2',
    );
    expect(queryLog[0]!.values).toEqual(['updated@x.com', '42']);
    expect(res.meta?.rowCount).toBe(1);
  });

  it('table:select — adapter output executes SELECT * with cursor + nextOffset round-trip', async () => {
    const { postgresHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/postgres');
    const profile = postgresHandshakeAdapter.actionProfile('table', 'select');
    const params = postgresHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'app_db', schema: 'public',
        table: { name: 'users', schema: 'public', database: 'app_db', tableType: 'BASE TABLE' },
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
      rowCount: 100,
      command: 'SELECT',
    });

    const res = await postgresExecutor.execute({
      resource: 'table', operation: 'select',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT * FROM "public"."users" LIMIT $1 OFFSET $2');
    expect(queryLog[0]!.values).toEqual([100, 100]);
    expect((res.data as any).rows).toHaveLength(100);
    expect(res.meta?.nextOffset).toBe(200);

    // Verify adapter's extractContinuationToken can encode it back (round-trip)
    const next = postgresHandshakeAdapter.extractContinuationToken!(res, profile);
    expect(next).not.toBeNull();
    const { decodeCursor } = await import('@/lib/handshake/adapters/postgres');
    const decoded = decodeCursor(next!);
    expect(decoded?.v).toBe(200);
    expect(decoded?.s).toBe('postgres');
  });

  it('query:execute — adapter output executes raw parametrized SQL', async () => {
    const { postgresHandshakeAdapter } = await import('@/lib/handshake/adapters/postgres');
    const profile = postgresHandshakeAdapter.actionProfile('query', 'execute');
    const params = postgresHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { resource: 'query', database: 'app_db', schema: 'public' } as any,
      resolvedOutbound: {
        query: 'SELECT id FROM users WHERE active = $1 AND age > $2',
        active: true,
        minAge: 18,
      },
      outboundBindings: [
        { serviceField: 'query',  serviceNativeType: 'postgres:query',   required: true },
        { serviceField: 'active', serviceNativeType: 'postgres:boolean', required: true },
        { serviceField: 'minAge', serviceNativeType: 'postgres:integer', required: true },
      ],
      identity: { kind: 'insertOnly' },
      profile,
    });

    resultQueue.push({
      rows: [{ id: 1 }, { id: 2 }],
      rowCount: 2,
      command: 'SELECT',
    });

    const res = await postgresExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'SELECT id FROM users WHERE active = $1 AND age > $2',
    );
    expect(queryLog[0]!.values).toEqual([true, 18]);   // query system field excluded
    expect((res.data as any).rows).toHaveLength(2);
  });
});
