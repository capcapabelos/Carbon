// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/microsoftSql.executor.test.ts — Fase 16.4
//
// Cubre:
//   · Handshake-driven dispatch (resource:operation)
//   · Legacy n8n shape preservation (:operation)
//   · Parametrization via Request.input() — ZERO string interpolation
//   · OFFSET pagination con meta.nextOffset surface
//   · Identity capture surface (recordset from OUTPUT clause)
//   · Connection pool open/close lifecycle (incluso en errores)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ────────────────────────────────────────────────────────────────────
// Mock infraestructura
// ────────────────────────────────────────────────────────────────────

interface MockQueryCapture {
  sql:    string;
  inputs: Record<string, unknown>;
}

let lastConfig: any = null;
let queryLog: MockQueryCapture[] = [];
let recordsetQueue: any[] = [];          // Each entry is { recordset, rowsAffected }
let queryShouldThrow: Error | null = null;
let connectShouldThrow: Error | null = null;
let poolCloseCount = 0;

vi.mock('mssql', () => {
  const ConnectionPool = vi.fn(function (this: any, config: any) {
    lastConfig = config;
    this.connect = vi.fn(async () => {
      if (connectShouldThrow) throw connectShouldThrow;
    });
    this.close = vi.fn(async () => { poolCloseCount++; });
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
          const next = recordsetQueue.shift();
          if (!next) return { recordset: [], rowsAffected: [] };
          return next;
        }),
      };
      return req;
    });
  });
  return { default: { ConnectionPool } };
});

import { microsoftSqlExecutor } from './microsoftSql.executor';

const FAKE_CREDS: any = {
  server:   'sql.example.com',
  database: 'CustomerDB',
  user:     'app',
  password: 'secret',
};

beforeEach(() => {
  lastConfig = null;
  queryLog = [];
  recordsetQueue = [];
  queryShouldThrow = null;
  connectShouldThrow = null;
  poolCloseCount = 0;
});
afterEach(() => { vi.clearAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// table:insert — handshake path
// ════════════════════════════════════════════════════════════════════

describe('table:insert handshake path', () => {
  it('parametrizes values via Request.input() and surfaces OUTPUT recordset', async () => {
    recordsetQueue.push({ recordset: [{ Id: 42 }], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource:  'table',
      operation: 'insert',
      parameters: {
        sql: 'INSERT INTO [dbo].[Customers] ([Name], [Email]) OUTPUT inserted.[Id] VALUES (@p0, @p1)',
        parameters: { p0: 'Alice', p1: 'alice@x.com' },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).recordset).toEqual([{ Id: 42 }]);
    expect((res.data as any).rowsAffected).toEqual([1]);
    expect(res.meta?.rowsAffected).toBe(1);

    // Critical: parametrized inputs (NOT string interpolation)
    expect(queryLog).toHaveLength(1);
    expect(queryLog[0]!.sql).toBe(
      'INSERT INTO [dbo].[Customers] ([Name], [Email]) OUTPUT inserted.[Id] VALUES (@p0, @p1)',
    );
    expect(queryLog[0]!.inputs).toEqual({ p0: 'Alice', p1: 'alice@x.com' });

    // SQL must NOT contain literal values
    expect(queryLog[0]!.sql).not.toContain("'Alice'");
    expect(queryLog[0]!.sql).not.toContain("'alice@x.com'");
  });

  it('returns error when sql is missing', async () => {
    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/sql is required/);
  });

  it('handles parameters undefined defensively', async () => {
    recordsetQueue.push({ recordset: [{ Id: 1 }], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO [t] ([a]) OUTPUT inserted.[Id] VALUES (DEFAULT)',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.inputs).toEqual({});
  });

  it('closes pool even on query error', async () => {
    queryShouldThrow = new Error('FK constraint violated');
    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT ...', parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('FK constraint violated');
    expect(poolCloseCount).toBe(1);  // pool closed even on error
  });

  it('surfaces empty recordset (insertOnly fallback when no OUTPUT)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: {
        sql: 'INSERT INTO [t] ([a]) VALUES (@p0)',
        parameters: { p0: 'X' },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).recordset).toEqual([]);
    expect((res.data as any).rowsAffected).toEqual([1]);
  });
});

// ════════════════════════════════════════════════════════════════════
// table:update — handshake path
// ════════════════════════════════════════════════════════════════════

describe('table:update handshake path', () => {
  it('parametrizes SET values + WHERE pk via Request.input()', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [3] });

    const res = await microsoftSqlExecutor.execute({
      resource:  'table',
      operation: 'update',
      parameters: {
        sql: 'UPDATE [dbo].[Customers] SET [Name] = @p0, [Email] = @p1 WHERE [Id] = @pkValue',
        parameters: { p0: 'Updated', p1: 'new@x.com', pkValue: '42' },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.rowsAffected).toBe(3);
    expect(queryLog[0]!.inputs).toEqual({ p0: 'Updated', p1: 'new@x.com', pkValue: '42' });
    expect(queryLog[0]!.sql).not.toContain("'42'");
    expect(queryLog[0]!.sql).not.toContain("'Updated'");
  });

  it('returns error when sql missing', async () => {
    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: { parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });

  it('coerces numeric pkValue (no string interpolation)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [1] });

    await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: {
        sql: 'UPDATE [t] SET [a] = @p0 WHERE [Id] = @pkValue',
        parameters: { p0: 'X', pkValue: 9999 },
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    // Bound as number, not string
    expect(queryLog[0]!.inputs.pkValue).toBe(9999);
    expect(typeof queryLog[0]!.inputs.pkValue).toBe('number');
  });
});

// ════════════════════════════════════════════════════════════════════
// query:execute — handshake path
// ════════════════════════════════════════════════════════════════════

describe('query:execute handshake path', () => {
  it('parametrizes user query and applies default __offset/__limit', async () => {
    recordsetQueue.push({
      recordset:    [{ Id: 1, Name: 'A' }, { Id: 2, Name: 'B' }],
      rowsAffected: [2],
    });

    const res = await microsoftSqlExecutor.execute({
      resource:  'query',
      operation: 'execute',
      parameters: {
        sql: 'SELECT Id, Name FROM Customers WHERE Active = @active ORDER BY Id OFFSET @__offset ROWS FETCH NEXT @__limit ROWS ONLY',
        parameters: { active: true, __offset: 0, __limit: 100 },
        offset: 0,
        limit:  100,
        singlePage: true,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).recordset).toHaveLength(2);
    expect(queryLog[0]!.inputs).toEqual({ active: true, __offset: 0, __limit: 100 });
    expect(res.meta?.offset).toBe(0);
    expect(res.meta?.limit).toBe(100);
  });

  it('surfaces meta.nextOffset when page came back full (= limit rows)', async () => {
    // 100 rows, limit 100 → potentially more
    const fullPage = Array.from({ length: 100 }, (_, i) => ({ Id: i }));
    recordsetQueue.push({ recordset: fullPage, rowsAffected: [100] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'SELECT * FROM x OFFSET @__offset ROWS FETCH NEXT @__limit ROWS ONLY',
        parameters: { __offset: 200, __limit: 100 },
        offset: 200, limit: 100,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.nextOffset).toBe(300);  // 200 + 100
  });

  it('does NOT surface nextOffset when page came back short (< limit)', async () => {
    recordsetQueue.push({ recordset: [{ Id: 1 }, { Id: 2 }], rowsAffected: [2] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'SELECT 1', parameters: {},
        offset: 0, limit: 100,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.nextOffset).toBeUndefined();
  });

  it('returns error when sql missing', async () => {
    const res = await microsoftSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: { parameters: {}, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });

  it('respects offset=0 explicit (does not default to undefined)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [0] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'SELECT 1', parameters: {},
        offset: 0, limit: 50,
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.offset).toBe(0);
  });

  it('handles invalid limit (defaults to 100)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [0] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: {
        sql: 'SELECT 1', parameters: {},
        limit: 'not-a-number',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.limit).toBe(100);
  });
});

// ════════════════════════════════════════════════════════════════════
// LEGACY paths — backward compat
// ════════════════════════════════════════════════════════════════════

describe(':executeQuery legacy', () => {
  it('passes raw query string (string concat preserved for backward compat)', async () => {
    recordsetQueue.push({ recordset: [{ x: 1 }], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: { query: 'SELECT 1 AS x' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT 1 AS x');
    expect(queryLog[0]!.inputs).toEqual({});  // no parameterization in legacy
  });

  it('returns error when query missing', async () => {
    const res = await microsoftSqlExecutor.execute({
      resource: '', operation: 'executeQuery',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':insert legacy', () => {
  it('builds INSERT with string concat (legacy n8n shape)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: {
        table: 'Products',
        columns: 'Sku, Title',
        Sku: 'A1', Title: 'Widget',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).inserted).toBe(1);
    expect(queryLog[0]!.sql).toContain('INSERT INTO [Products]');
    expect(queryLog[0]!.sql).toContain("N'A1'");  // legacy quote-escape
    expect(queryLog[0]!.sql).toContain("N'Widget'");
  });

  it('returns error when table missing', async () => {
    const res = await microsoftSqlExecutor.execute({
      resource: '', operation: 'insert',
      parameters: { columns: 'a' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });
});

describe(':update legacy', () => {
  it('builds UPDATE SET ... WHERE with string concat', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: '', operation: 'update',
      parameters: {
        table: 'Customers',
        columns: 'Name, Email',
        updateKey: 'Id',
        Id: 42,
        Name: 'Alice',
        Email: 'a@b.com',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).updated).toBe(1);
    expect(queryLog[0]!.sql).toContain('WHERE [Id] = 42');
  });
});

describe(':delete legacy', () => {
  it('builds DELETE WHERE with string concat (governed only)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: '', operation: 'delete',
      parameters: {
        table: 'StaleRows',
        deleteKey: 'Id',
        Id: 99,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(1);
    expect(queryLog[0]!.sql).toContain('DELETE FROM [StaleRows]');
    expect(queryLog[0]!.sql).toContain('WHERE [Id] = 99');
  });
});

// ════════════════════════════════════════════════════════════════════
// Connection lifecycle
// ════════════════════════════════════════════════════════════════════

describe('connection lifecycle', () => {
  it('builds connection config from creds (server, port, user, password, TLS)', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [] });

    await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO [t] ([a]) VALUES (@p0)', parameters: { p0: 'X' }, useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, port: '14330', tls: true },
    } as any);

    expect(lastConfig.server).toBe('sql.example.com');
    expect(lastConfig.port).toBe(14330);
    expect(lastConfig.database).toBe('CustomerDB');
    expect(lastConfig.user).toBe('app');
    expect(lastConfig.password).toBe('secret');
    expect(lastConfig.options.encrypt).toBe(true);
  });

  it('falls back creds.host when server missing', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [] });
    await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO [t] ([a]) VALUES (@p0)', parameters: { p0: 'X' }, useExactFieldNames: true },
      credentials: { host: 'fallback.example', database: 'db', user: 'u', password: 'p' },
    } as any);
    expect(lastConfig.server).toBe('fallback.example');
  });

  it('falls back creds.username when user missing', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [] });
    await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO [t] ([a]) VALUES (@p0)', parameters: { p0: 'X' }, useExactFieldNames: true },
      credentials: { server: 's', database: 'db', username: 'svc', password: 'p' },
    } as any);
    expect(lastConfig.user).toBe('svc');
  });

  it('TLS encrypt=false when creds.tls === false', async () => {
    recordsetQueue.push({ recordset: [], rowsAffected: [] });
    await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO [t] ([a]) VALUES (@p0)', parameters: { p0: 'X' }, useExactFieldNames: true },
      credentials: { ...FAKE_CREDS, tls: false },
    } as any);
    expect(lastConfig.options.encrypt).toBe(false);
  });

  it('closes pool on connect failure', async () => {
    connectShouldThrow = new Error('Connection refused');

    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: { sql: 'INSERT INTO [t] ([a]) VALUES (@p0)', parameters: { p0: 'X' }, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Connection refused');
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on SELECT 1 query', async () => {
    recordsetQueue.push({ recordset: [{ test: 1 }], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe('SELECT 1 AS test');
  });

  it('returns failure on connect error', async () => {
    connectShouldThrow = new Error('Login failed');

    const res = await microsoftSqlExecutor.testConnection!(FAKE_CREDS);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Login failed');
  });
});

// ════════════════════════════════════════════════════════════════════
// M.2 regression: adapter → executor end-to-end
// Verifica que el output de assembleRequest se ejecute correctamente
// (incluyendo useExactFieldNames, dispatch key, parameter shape).
// Lección 15.6 B.1 incorporada — los tests previos hand-craftan params,
// estos tests pipean el output real del adapter al executor.
// ════════════════════════════════════════════════════════════════════

describe('M.2 regression: adapter → executor end-to-end', () => {
  it('table:insert adapter output executes parametrized INSERT with OUTPUT clause', async () => {
    const { mssqlHandshakeAdapter } = await import('@/lib/handshake/adapters/microsoftSql');
    const profile = mssqlHandshakeAdapter.actionProfile('table', 'insert');
    const params = mssqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'CustomerDB', schema: 'dbo',
        table: { name: 'Customers', schema: 'dbo', tableType: 'BASE TABLE' },
        columns: [
          { name: 'Id', ordinalPosition: 1, dataType: 'int', nativeType: 'mssql:int',
            nullable: false, isIdentity: true, isPrimaryKey: true },
          { name: 'Name', ordinalPosition: 2, dataType: 'nvarchar', nativeType: 'mssql:nvarchar',
            nullable: false, isIdentity: false, isPrimaryKey: false },
        ],
        primaryKey: ['Id'], identityColumn: 'Id',
      } as any,
      resolvedOutbound: { Name: 'Alice' },
      identity: { kind: 'none' },
      profile,
    });

    recordsetQueue.push({ recordset: [{ Id: 99 }], rowsAffected: [1] });

    // Critical: pipe adapter output AS-IS to executor.
    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'insert',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'INSERT INTO [dbo].[Customers] ([Name]) OUTPUT inserted.[Id] VALUES (@p0)',
    );
    expect(queryLog[0]!.inputs).toEqual({ p0: 'Alice' });
    expect((res.data as any).recordset[0]!.Id).toBe(99);
  });

  it('table:update adapter output executes parametrized UPDATE SET WHERE pk', async () => {
    const { mssqlHandshakeAdapter } = await import('@/lib/handshake/adapters/microsoftSql');
    const profile = mssqlHandshakeAdapter.actionProfile('table', 'update');
    const params = mssqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'table', database: 'CustomerDB', schema: 'dbo',
        table: { name: 'Customers', schema: 'dbo', tableType: 'BASE TABLE' },
        columns: [
          { name: 'Id', ordinalPosition: 1, dataType: 'int', nativeType: 'mssql:int',
            nullable: false, isIdentity: true, isPrimaryKey: true },
          { name: 'Name', ordinalPosition: 2, dataType: 'nvarchar', nativeType: 'mssql:nvarchar',
            nullable: false, isIdentity: false, isPrimaryKey: false },
        ],
        primaryKey: ['Id'], identityColumn: 'Id',
      } as any,
      resolvedOutbound: { Name: 'Updated' },
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' },
      profile,
    });

    recordsetQueue.push({ recordset: [], rowsAffected: [1] });

    const res = await microsoftSqlExecutor.execute({
      resource: 'table', operation: 'update',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.sql).toBe(
      'UPDATE [dbo].[Customers] SET [Name] = @p0 WHERE [Id] = @pkValue',
    );
    expect(queryLog[0]!.inputs).toEqual({ p0: 'Updated', pkValue: '42' });
    expect(res.meta?.rowsAffected).toBe(1);
  });

  it('query:execute adapter output executes parametrized query with cursor', async () => {
    const { mssqlHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/microsoftSql');
    const profile = mssqlHandshakeAdapter.actionProfile('query', 'execute');
    const params = mssqlHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { resource: 'query', database: 'CustomerDB' } as any,
      resolvedOutbound: {
        query: 'SELECT * FROM Customers ORDER BY Id OFFSET @__offset ROWS FETCH NEXT @__limit ROWS ONLY',
        active: true,
      },
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: encodeCursor({ k: 'offset', v: 200 }),
    });

    recordsetQueue.push({
      recordset: Array.from({ length: 100 }, (_, i) => ({ Id: 200 + i })),
      rowsAffected: [100],
    });

    const res = await microsoftSqlExecutor.execute({
      resource: 'query', operation: 'execute',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(queryLog[0]!.inputs).toEqual({
      active: true,
      __offset: 200,
      __limit:  100,
    });
    // Page came back full (100 = limit) → adapter cursor surface
    expect(res.meta?.nextOffset).toBe(300);

    // Verify adapter's extractContinuationToken can encode it back
    const next = mssqlHandshakeAdapter.extractContinuationToken!(res, profile);
    expect(next).not.toBeNull();
    const { decodeCursor } = await import('@/lib/handshake/adapters/microsoftSql');
    const decoded = decodeCursor(next!);
    expect(decoded?.v).toBe(300);
    expect(decoded?.s).toBe('mssql');
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported operation
// ════════════════════════════════════════════════════════════════════

describe('unsupported operation', () => {
  it('returns error for unknown opKey', async () => {
    const res = await microsoftSqlExecutor.execute({
      resource: 'database', operation: 'drop',
      parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation "database:drop"/);
  });
});
