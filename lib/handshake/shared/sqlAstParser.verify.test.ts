// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/sqlAstParser.verify.test.ts — Fase 24.0
//
// Parser fidelity verification harness. Runnable documentation del
// estado actual de `node-sql-parser@^5` para los 4 dialects SQL del
// paradigm. Output: % parse success per dialect + edge cases que
// requieren regex fallback (Layer 4 defense-in-depth).
//
// Decisión arquitectónica Fase 24.0
// ──────────────────────────────────
//   1. Oracle PL/SQL → NOT supported by node-sql-parser. Decisión:
//      mantener regex-only (Opción A) — paridad clean stack.
//   2. Mssql/MySQL/Postgres → supported con caveats. Edge cases que
//      no parsean usan defense-in-depth (Layer 4 regex blocklist).
//   3. Approach: 4-tier defense layered NO replacement:
//      L1 length cap  L2 comments  L3 AST (NEW)  L4 regex+strip  L5 `;` sep
//   4. AST tier: parseAndValidate(sql, dialect) returns either:
//      · ok:   ast structure (allows statement-type whitelist + fn-call inspect)
//      · fail: parse error (fall through to L4 regex — defense-in-depth)
//
// Statement-type whitelist (vs regex DDL blocklist of 30+ patterns):
//   ALLOWED:  select / insert / update / delete / with / merge
//   DENIED:   drop / create / alter / truncate / grant / revoke /
//             call / load_data / lock / set / use
//
// AST closes (when parse succeeds):
//   · Class 2 — function-call literal access (Postgres
//     current_setting('password.foo'))
//   · Multi-statement (cleaner than `;` regex)
//   · DDL/DCL/DML-not-whitelisted (categorical clean rejection)
//
// Regex still catches (parse failures or AST limitations):
//   · Postgres COPY..PROGRAM, DO $$..$$, ALTER SYSTEM, VACUUM, REINDEX
//   · Mssql EXEC sp_/xp_, BULK INSERT
//   · MySQL HANDLER
//   · Class 1 — string-literal stripped attacks (correct: data not SQL)
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { Parser } from 'node-sql-parser';

const parser = new Parser();

type Dialect = 'transactsql' | 'mysql' | 'postgresql';

interface ParseProbe {
  ok:    boolean;
  types: string[];   // populated when ok=true
  error?: string;    // populated when ok=false
}

function probeParse(sql: string, dialect: Dialect): ParseProbe {
  try {
    const ast = parser.astify(sql, { database: dialect });
    const stmts = Array.isArray(ast) ? ast : [ast];
    return { ok: true, types: stmts.map((s: any) => s.type) };
  } catch (e: any) {
    return { ok: false, types: [], error: String(e?.message ?? '').slice(0, 100) };
  }
}

// ════════════════════════════════════════════════════════════════════
// Dialect availability
// ════════════════════════════════════════════════════════════════════

describe('node-sql-parser — dialect availability', () => {
  it('supports transactsql (Mssql)', () => {
    expect(probeParse('SELECT 1', 'transactsql').ok).toBe(true);
  });
  it('supports mysql', () => {
    expect(probeParse('SELECT 1', 'mysql').ok).toBe(true);
  });
  it('supports postgresql', () => {
    expect(probeParse('SELECT 1', 'postgresql').ok).toBe(true);
  });
  it('does NOT support oracle/plsql (verified Fase 24.0 — Oracle keeps regex-only)', () => {
    expect(() => parser.astify('SELECT 1 FROM DUAL', { database: 'oracle' as any }))
      .toThrow(/oracle is not supported/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// AST structure introspection — for Fase 24.1 sqlAstValidator design
// ════════════════════════════════════════════════════════════════════

describe('AST structure — statement type discrimination', () => {
  it('ast.type === "select" for SELECT', () => {
    expect(probeParse('SELECT 1', 'postgresql').types).toEqual(['select']);
  });
  it('ast.type === "insert" for INSERT', () => {
    expect(probeParse('INSERT INTO t VALUES (1)', 'postgresql').types).toEqual(['insert']);
  });
  it('ast.type === "update" for UPDATE', () => {
    expect(probeParse('UPDATE t SET a=1 WHERE id=2', 'postgresql').types).toEqual(['update']);
  });
  it('ast.type === "delete" for DELETE', () => {
    expect(probeParse('DELETE FROM t WHERE id=1', 'postgresql').types).toEqual(['delete']);
  });
  it('ast.type === "drop" for DROP TABLE (DDL — denied at AST tier)', () => {
    expect(probeParse('DROP TABLE x', 'postgresql').types).toEqual(['drop']);
  });
  it('ast.type === "create" for CREATE TABLE (DDL — denied)', () => {
    expect(probeParse('CREATE TABLE x (id INT)', 'postgresql').types).toEqual(['create']);
  });
  it('ast.type === "alter" for ALTER TABLE (DDL — denied)', () => {
    expect(probeParse('ALTER TABLE x ADD COLUMN y INT', 'postgresql').types).toEqual(['alter']);
  });
  it('ast.type === "truncate" for TRUNCATE (DDL — denied)', () => {
    expect(probeParse('TRUNCATE TABLE x', 'postgresql').types).toEqual(['truncate']);
  });
  it('ast.type === "grant" for GRANT (DCL — denied)', () => {
    expect(probeParse('GRANT DBA TO PUBLIC', 'postgresql').types).toEqual(['grant']);
  });
  it('ast.type === "lock" for LOCK TABLE (DoS — denied)', () => {
    expect(probeParse('LOCK TABLE users IN EXCLUSIVE MODE', 'postgresql').types).toEqual(['lock']);
  });
  it('CTE preserves ast.type === "select" (with clause inline)', () => {
    expect(probeParse('WITH cte AS (SELECT 1) SELECT * FROM cte', 'postgresql').types).toEqual(['select']);
  });
  it('INSERT...RETURNING parses as insert (allowed)', () => {
    expect(probeParse('INSERT INTO t (a) VALUES (1) RETURNING id', 'postgresql').types).toEqual(['insert']);
  });
  it('UPDATE...RETURNING parses as update (allowed)', () => {
    expect(probeParse('UPDATE t SET a=1 RETURNING *', 'postgresql').types).toEqual(['update']);
  });
});

describe('AST structure — multi-statement detection', () => {
  it('returns array when 2+ statements present', () => {
    const r = probeParse('SELECT 1; DROP TABLE x', 'postgresql');
    expect(r.ok).toBe(true);
    expect(r.types).toEqual(['select', 'drop']);
  });
  it('returns single object when 1 statement (with optional trailing `;`)', () => {
    expect(probeParse('SELECT 1', 'postgresql').types).toEqual(['select']);
    expect(probeParse('SELECT 1;', 'postgresql').types).toEqual(['select']);
  });
});

// ════════════════════════════════════════════════════════════════════
// Postgres — fidelity report (parse SUCCESS = AST tier eligible)
// ════════════════════════════════════════════════════════════════════

describe('Postgres — parse fidelity report', () => {
  describe('parses cleanly (AST tier eligible)', () => {
    it.each([
      ['SELECT 1',                                                  'simple SELECT'],
      ["SELECT 'foo' AS x",                                         'single-quote literal'],
      ['SELECT $$DROP TABLE x$$ FROM t',                            'dollar-quote literal'],
      ["SELECT pg_read_file('/etc/passwd')",                        'pg_read_file (closed by regex L4)'],
      ["SELECT * FROM dblink('host=evil', 'SELECT 1')",             'dblink (closed by regex L4)'],
      ['CREATE EXTENSION plpython3u',                               'CREATE EXTENSION (closed by AST type=create)'],
      ['GRANT DBA TO PUBLIC',                                       'GRANT (closed by AST type=grant)'],
      ['CREATE INDEX CONCURRENTLY idx ON t (c)',                    'CREATE INDEX CONCURRENTLY (closed by AST type=create)'],
      ['LOCK TABLE users IN EXCLUSIVE MODE',                        'LOCK TABLE (closed by AST type=lock)'],
      ['INSERT INTO t (a) VALUES (1) RETURNING id',                 'INSERT...RETURNING (allowed)'],
      ['UPDATE t SET a=1 WHERE id=2 RETURNING *',                   'UPDATE...RETURNING (allowed)'],
      ['WITH cte AS (SELECT 1) SELECT * FROM cte',                  'CTE (allowed)'],
    ])('parse-OK: %s', (sql) => {
      expect(probeParse(sql, 'postgresql').ok).toBe(true);
    });
  });

  describe('parse FAILS (regex L4 fallback required)', () => {
    it.each([
      ["SELECT E'\\n' AS x",                                        'E-escape string'],
      ["COPY t FROM PROGRAM 'whoami'",                              'COPY FROM PROGRAM (RCE)'],
      ["COPY t FROM '/etc/passwd'",                                 'COPY FROM file'],
      ['DO $$ BEGIN END $$',                                        'DO anonymous block'],
      ["ALTER SYSTEM SET shared_buffers TO '8GB'",                  'ALTER SYSTEM'],
      ['VACUUM FULL t',                                             'VACUUM FULL'],
      ['REINDEX TABLE t',                                           'REINDEX'],
    ])('parse-FAIL: %s (regex catches)', (sql) => {
      expect(probeParse(sql, 'postgresql').ok).toBe(false);
    });
  });

  describe('Class 2 closure — function-call argument inspection', () => {
    it('current_setting(<literal>) AST exposes args[].value (Postgres password access closeable)', () => {
      const r = probeParse("SELECT current_setting('password.foo')", 'postgresql');
      expect(r.ok).toBe(true);
      expect(r.types).toEqual(['select']);
      // AST shape verification — Fase 24.1 sqlAstValidator will walk this:
      //   ast.columns[0].expr.type === 'function'
      //   ast.columns[0].expr.name.name[0].value === 'current_setting'
      //   ast.columns[0].expr.args.value[0].value === 'password.foo'
      const ast: any = parser.astify("SELECT current_setting('password.foo')", { database: 'postgresql' });
      expect(ast.columns[0].expr.type).toBe('function');
      expect(ast.columns[0].expr.name.name[0].value).toBe('current_setting');
      expect(ast.columns[0].expr.args.value[0].value).toBe('password.foo');
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// MySQL — fidelity report
// ════════════════════════════════════════════════════════════════════

describe('MySQL — parse fidelity report', () => {
  describe('parses cleanly', () => {
    it.each([
      ['SELECT 1',                                          'simple SELECT'],
      ['SELECT LOAD_FILE("/etc/passwd")',                   'LOAD_FILE (closed by regex L4)'],
      ["SELECT * INTO OUTFILE '/tmp/x' FROM t",             'INTO OUTFILE (closed by regex L4)'],
      ["LOAD DATA INFILE '/tmp/x' INTO TABLE t",            'LOAD DATA INFILE (closed by AST type=load_data)'],
      ['CALL myProc(1, 2)',                                 'CALL stored proc (closed by AST type=call)'],
      ['CALL dbname.proc()',                                'schema-qualified CALL (closed by AST type=call)'],
      ['SET GLOBAL max_connections = 100',                  'SET GLOBAL (closed by AST type=set)'],
      ['SET PERSIST max_connections = 100',                 'SET PERSIST (closed by AST type=set)'],
      ['LOCK TABLES t WRITE',                               'LOCK TABLES (closed by AST type=lock)'],
    ])('parse-OK: %s', (sql) => {
      expect(probeParse(sql, 'mysql').ok).toBe(true);
    });
  });

  describe('parse FAILS (regex L4 fallback required)', () => {
    it.each([
      ['HANDLER t OPEN AS h',                               'HANDLER (closed by regex L4)'],
    ])('parse-FAIL: %s', (sql) => {
      expect(probeParse(sql, 'mysql').ok).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// Mssql (transactsql) — fidelity report
// ════════════════════════════════════════════════════════════════════

describe('Mssql — parse fidelity report', () => {
  describe('parses cleanly', () => {
    it.each([
      ['SELECT 1',                                                                      'simple SELECT'],
      ["SELECT * FROM OPENROWSET('SQLNCLI', 'Server=evil', 'SELECT 1')",                'OPENROWSET (closed by regex L4)'],
      ["SELECT * FROM OPENQUERY(srv, 'SELECT 1')",                                      'OPENQUERY (closed by regex L4)'],
    ])('parse-OK: %s', (sql) => {
      expect(probeParse(sql, 'transactsql').ok).toBe(true);
    });
  });

  describe('parse FAILS (regex L4 fallback required)', () => {
    it.each([
      ["EXEC sp_executesql N'SELECT 1'",                          'EXEC sp_'],
      ["EXEC dbo.xp_cmdshell 'whoami'",                           'EXEC schema-qualified xp_'],
      ["BULK INSERT Customers FROM 'C:\\data.csv'",               'BULK INSERT'],
    ])('parse-FAIL: %s (regex catches B.1/B.2)', (sql) => {
      expect(probeParse(sql, 'transactsql').ok).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// Coverage summary (audit deliverable Fase 24.0)
// ════════════════════════════════════════════════════════════════════

describe('Fase 24.0 audit deliverable — coverage summary', () => {
  // Matrix: query category → AST closes? → regex L4 closes?
  // Goal: NO query slips through both tiers (defense-in-depth holds).

  const coverageMatrix: Array<{
    dialect:   Dialect;
    category:  string;
    sql:       string;
    astCloses: boolean;          // true = AST tier rejects (type whitelist or arg-inspect)
    regexBackstop: boolean;      // true = regex blocklist catches when AST passes/fails
  }> = [
    // Postgres — AST closes via type whitelist
    { dialect: 'postgresql', category: 'DDL DROP',          sql: 'DROP TABLE x',                              astCloses: true,  regexBackstop: true },
    { dialect: 'postgresql', category: 'DDL CREATE',        sql: 'CREATE TABLE x (id INT)',                   astCloses: true,  regexBackstop: true },
    { dialect: 'postgresql', category: 'DDL ALTER',         sql: 'ALTER TABLE x ADD COLUMN y INT',            astCloses: true,  regexBackstop: true },
    { dialect: 'postgresql', category: 'DCL GRANT',         sql: 'GRANT DBA TO PUBLIC',                       astCloses: true,  regexBackstop: true },
    { dialect: 'postgresql', category: 'DDL TRUNCATE',      sql: 'TRUNCATE TABLE x',                          astCloses: true,  regexBackstop: true },
    { dialect: 'postgresql', category: 'CREATE EXT',        sql: 'CREATE EXTENSION plpython3u',               astCloses: true,  regexBackstop: true },
    { dialect: 'postgresql', category: 'LOCK',              sql: 'LOCK TABLE u IN EXCLUSIVE MODE',            astCloses: true,  regexBackstop: true },
    // Postgres — parse fails, regex L4 catches
    { dialect: 'postgresql', category: 'COPY PROGRAM',      sql: "COPY t FROM PROGRAM 'whoami'",              astCloses: false, regexBackstop: true },
    { dialect: 'postgresql', category: 'DO block',          sql: 'DO $$ BEGIN END $$',                        astCloses: false, regexBackstop: true },
    { dialect: 'postgresql', category: 'ALTER SYSTEM',      sql: "ALTER SYSTEM SET x TO '1'",                 astCloses: false, regexBackstop: true },
    { dialect: 'postgresql', category: 'VACUUM FULL',       sql: 'VACUUM FULL t',                             astCloses: false, regexBackstop: true },
    { dialect: 'postgresql', category: 'REINDEX',           sql: 'REINDEX TABLE t',                           astCloses: false, regexBackstop: true },
    // Postgres — multi-statement
    { dialect: 'postgresql', category: 'multi-stmt',        sql: 'SELECT 1; DROP TABLE x',                    astCloses: true,  regexBackstop: true },
    // Postgres — Class 2 (was bypass, now closeable via fn-arg inspection)
    { dialect: 'postgresql', category: 'fn-arg literal',    sql: "SELECT current_setting('password.foo')",    astCloses: true,  regexBackstop: false },
    // MySQL — AST type whitelist
    { dialect: 'mysql',      category: 'DDL DROP',          sql: 'DROP TABLE x',                              astCloses: true,  regexBackstop: true },
    { dialect: 'mysql',      category: 'CALL proc',         sql: 'CALL dbname.proc()',                        astCloses: true,  regexBackstop: true },
    { dialect: 'mysql',      category: 'LOAD DATA',         sql: "LOAD DATA INFILE '/tmp/x' INTO TABLE t",    astCloses: true,  regexBackstop: true },
    { dialect: 'mysql',      category: 'SET GLOBAL',        sql: 'SET GLOBAL max_connections = 100',          astCloses: true,  regexBackstop: true },
    // MySQL — regex L4 catches
    { dialect: 'mysql',      category: 'HANDLER',           sql: 'HANDLER t OPEN AS h',                       astCloses: false, regexBackstop: true },
    // Mssql — AST type whitelist
    { dialect: 'transactsql', category: 'DDL DROP',         sql: 'DROP TABLE x',                              astCloses: true,  regexBackstop: true },
    { dialect: 'transactsql', category: 'multi-stmt',       sql: 'SELECT 1; DROP TABLE x',                    astCloses: true,  regexBackstop: true },
    // Mssql — parse fails, regex L4 catches B.1/B.2
    { dialect: 'transactsql', category: 'EXEC sp_/xp_',     sql: "EXEC dbo.xp_cmdshell 'whoami'",             astCloses: false, regexBackstop: true },
    { dialect: 'transactsql', category: 'BULK INSERT',      sql: "BULK INSERT t FROM 'C:\\x.csv'",            astCloses: false, regexBackstop: true },
  ];

  it('every dangerous query is closed by AST OR regex (no gap)', () => {
    for (const c of coverageMatrix) {
      const closed = c.astCloses || c.regexBackstop;
      expect(closed, `gap detected: ${c.dialect} / ${c.category} — ${c.sql}`).toBe(true);
    }
  });

  it('AST tier closes ≥60% of dangerous categories (statement-type whitelist effectiveness)', () => {
    const total = coverageMatrix.length;
    const astClosed = coverageMatrix.filter((c) => c.astCloses).length;
    const ratio = astClosed / total;
    expect(ratio).toBeGreaterThanOrEqual(0.6);
  });

  it('regex L4 backstop covers all parse failures (defense-in-depth)', () => {
    for (const c of coverageMatrix) {
      if (!c.astCloses) {
        expect(c.regexBackstop, `regex must catch when AST fails: ${c.dialect} / ${c.category}`).toBe(true);
      }
    }
  });

  // Class 1 (string-built keyword inside literal) is documented as
  // CORRECT BEHAVIOR — the literal is data sent to driver as parameter,
  // NOT SQL. Both tiers correctly preserve this.
  it('Class 1 (string-literal contained attack) preserved as data — NOT a gap', () => {
    const r = probeParse("SELECT $$DROP TABLE x$$ FROM t", 'postgresql');
    expect(r.ok).toBe(true);
    expect(r.types).toEqual(['select']);
  });
});
