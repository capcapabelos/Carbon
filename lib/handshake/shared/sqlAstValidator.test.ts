// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/sqlAstValidator.test.ts — Fase 24.1
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  AstValidationError,
  STATEMENT_WHITELIST,
  dialectKey,
  enforceStatementWhitelist,
  inspectDangerousFunctionCalls,
  parseAndValidate,
  walkAst,
  type AstParseResult,
  type SqlDialect,
} from './sqlAstValidator';

// ════════════════════════════════════════════════════════════════════
// dialectKey
// ════════════════════════════════════════════════════════════════════

describe('dialectKey', () => {
  it('mssql → "transactsql"', () => {
    expect(dialectKey('mssql')).toBe('transactsql');
  });
  it('mysql → "mysql"', () => {
    expect(dialectKey('mysql')).toBe('mysql');
  });
  it('postgres → "postgresql"', () => {
    expect(dialectKey('postgres')).toBe('postgresql');
  });
});

// ════════════════════════════════════════════════════════════════════
// STATEMENT_WHITELIST
// ════════════════════════════════════════════════════════════════════

describe('STATEMENT_WHITELIST', () => {
  it('contains 7 DML+CTE entries', () => {
    expect(STATEMENT_WHITELIST.size).toBe(7);
  });
  it('allows select/insert/update/delete', () => {
    for (const t of ['select', 'insert', 'update', 'delete']) {
      expect(STATEMENT_WHITELIST.has(t)).toBe(true);
    }
  });
  it('allows with/merge/replace', () => {
    expect(STATEMENT_WHITELIST.has('with')).toBe(true);
    expect(STATEMENT_WHITELIST.has('merge')).toBe(true);
    expect(STATEMENT_WHITELIST.has('replace')).toBe(true);
  });
  it('does NOT allow DDL keywords', () => {
    for (const t of ['drop', 'create', 'alter', 'truncate', 'rename']) {
      expect(STATEMENT_WHITELIST.has(t)).toBe(false);
    }
  });
  it('does NOT allow DCL keywords', () => {
    expect(STATEMENT_WHITELIST.has('grant')).toBe(false);
    expect(STATEMENT_WHITELIST.has('revoke')).toBe(false);
  });
  it('does NOT allow control / proc invocation', () => {
    for (const t of ['call', 'set', 'use', 'lock', 'load_data', 'use', 'declare', 'exec']) {
      expect(STATEMENT_WHITELIST.has(t)).toBe(false);
    }
  });
});

/** Helper — narrows discriminated result, fails fast when ok===false. */
function typesOf(r: AstParseResult): string[] {
  if (!r.ok) throw new Error(`expected parse ok, got error: ${r.error}`);
  return r.statementTypes;
}

// ════════════════════════════════════════════════════════════════════
// parseAndValidate — happy paths
// ════════════════════════════════════════════════════════════════════

describe('parseAndValidate — Postgres', () => {
  it('parses simple SELECT', () => {
    const r = parseAndValidate('SELECT 1', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['select']);
  });
  it('parses INSERT...RETURNING', () => {
    const r = parseAndValidate('INSERT INTO t (a) VALUES (1) RETURNING id', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['insert']);
  });
  it('parses UPDATE...RETURNING', () => {
    const r = parseAndValidate('UPDATE t SET a=1 WHERE id=2 RETURNING *', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['update']);
  });
  it('parses DELETE', () => {
    const r = parseAndValidate('DELETE FROM t WHERE id=1', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['delete']);
  });
  it('parses WITH cte', () => {
    const r = parseAndValidate('WITH cte AS (SELECT 1) SELECT * FROM cte', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['select']);
  });
  it('parses DDL statements (returned for whitelist enforcement)', () => {
    expect(typesOf(parseAndValidate('DROP TABLE x', 'postgres'))).toEqual(['drop']);
    expect(typesOf(parseAndValidate('CREATE TABLE x (id INT)', 'postgres'))).toEqual(['create']);
    expect(typesOf(parseAndValidate('ALTER TABLE x ADD COLUMN y INT', 'postgres'))).toEqual(['alter']);
    expect(typesOf(parseAndValidate('TRUNCATE TABLE x', 'postgres'))).toEqual(['truncate']);
    expect(typesOf(parseAndValidate('GRANT DBA TO PUBLIC', 'postgres'))).toEqual(['grant']);
  });
});

describe('parseAndValidate — MySQL', () => {
  it('parses simple SELECT', () => {
    expect(typesOf(parseAndValidate('SELECT 1', 'mysql'))).toEqual(['select']);
  });
  it('parses LOAD DATA INFILE as load_data', () => {
    expect(typesOf(parseAndValidate("LOAD DATA INFILE '/x' INTO TABLE t", 'mysql'))).toEqual(['load_data']);
  });
  it('parses CALL stored proc', () => {
    expect(typesOf(parseAndValidate('CALL myProc()', 'mysql'))).toEqual(['call']);
  });
  it('parses SET GLOBAL', () => {
    expect(typesOf(parseAndValidate('SET GLOBAL max_connections = 100', 'mysql'))).toEqual(['set']);
  });
});

describe('parseAndValidate — Mssql', () => {
  it('parses simple SELECT', () => {
    expect(typesOf(parseAndValidate('SELECT 1', 'mssql'))).toEqual(['select']);
  });
  it('parses DDL DROP', () => {
    expect(typesOf(parseAndValidate('DROP TABLE x', 'mssql'))).toEqual(['drop']);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseAndValidate — multi-statement detection
// ════════════════════════════════════════════════════════════════════

describe('parseAndValidate — multi-statement', () => {
  it('returns array of types for 2+ statements', () => {
    const r = parseAndValidate('SELECT 1; DROP TABLE x', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['select', 'drop']);
  });
  it('returns single type for trailing-semicolon (still 1 statement)', () => {
    const r = parseAndValidate('SELECT 1;', 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.statementTypes).toEqual(['select']);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseAndValidate — failure paths (graceful, NOT throw)
// ════════════════════════════════════════════════════════════════════

describe('parseAndValidate — graceful failures (regex L4 fallback)', () => {
  it('returns ok:false for empty query', () => {
    const r = parseAndValidate('', 'postgres');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/empty/);
  });
  it('returns ok:false for whitespace-only', () => {
    expect(parseAndValidate('   \n\t  ', 'postgres').ok).toBe(false);
  });
  it('returns ok:false for non-string input', () => {
    // @ts-expect-error — testing runtime defense
    expect(parseAndValidate(null, 'postgres').ok).toBe(false);
    // @ts-expect-error
    expect(parseAndValidate(undefined, 'postgres').ok).toBe(false);
    // @ts-expect-error
    expect(parseAndValidate(123, 'postgres').ok).toBe(false);
  });
  it('returns ok:false for Postgres COPY..PROGRAM (parser-unsupported)', () => {
    const r = parseAndValidate("COPY t FROM PROGRAM 'whoami'", 'postgres');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBeTruthy();
  });
  it('returns ok:false for Postgres DO block (parser-unsupported)', () => {
    expect(parseAndValidate('DO $$ BEGIN END $$', 'postgres').ok).toBe(false);
  });
  it('returns ok:false for Mssql EXEC sp_ (parser-unsupported)', () => {
    expect(parseAndValidate("EXEC dbo.xp_cmdshell 'whoami'", 'mssql').ok).toBe(false);
  });
  it('returns ok:false for MySQL HANDLER (parser-unsupported)', () => {
    expect(parseAndValidate('HANDLER t OPEN AS h', 'mysql').ok).toBe(false);
  });
  it('truncates parser error message at 200 chars', () => {
    const r = parseAndValidate('CREATE FUNCTION garbage with totally invalid syntax that exceeds the truncation limit '.repeat(10), 'postgres');
    if (!r.ok) {
      expect(r.error.length).toBeLessThanOrEqual(200);
    }
  });
  it('does NOT throw on parser failure (returns discriminated)', () => {
    expect(() => parseAndValidate('!!!total garbage!!!', 'postgres')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// enforceStatementWhitelist
// ════════════════════════════════════════════════════════════════════

describe('enforceStatementWhitelist — allowed types', () => {
  it.each([
    ['select'], ['insert'], ['update'], ['delete'], ['with'], ['merge'], ['replace'],
  ])('allows %s', (type) => {
    expect(() => enforceStatementWhitelist([type], 'postgres')).not.toThrow();
  });
});

describe('enforceStatementWhitelist — denied types', () => {
  it.each([
    'drop', 'create', 'alter', 'truncate', 'rename',
    'grant', 'revoke',
    'call', 'set', 'use', 'lock', 'load_data', 'declare', 'exec',
  ])('denies %s', (type) => {
    expect(() => enforceStatementWhitelist([type], 'postgres')).toThrow(AstValidationError);
  });

  it('error has dialect + category="statement_type"', () => {
    try {
      enforceStatementWhitelist(['drop'], 'postgres');
      expect.fail('should have thrown');
    } catch (e: any) {
      expect(e).toBeInstanceOf(AstValidationError);
      expect(e.dialect).toBe('postgres');
      expect(e.category).toBe('statement_type');
      expect(e.detail).toMatch(/DROP/);   // uppercase preserved for test compat
      expect(e.detail).toMatch(/whitelist/);
    }
  });

  it('error message uses UPPERCASE keywords (regex-test compat)', () => {
    try {
      enforceStatementWhitelist(['drop'], 'postgres');
      expect.fail('should have thrown');
    } catch (e: any) {
      // Existing per-guard tests use /DROP/, /CREATE/, etc. patterns
      expect(e.message).toMatch(/DROP/);
      expect(e.detail).toMatch(/DELETE\/INSERT\/MERGE\/REPLACE\/SELECT\/UPDATE\/WITH/);
    }
  });
});

describe('enforceStatementWhitelist — multi-statement', () => {
  it('throws on 2+ types regardless of whitelist membership', () => {
    expect(() => enforceStatementWhitelist(['select', 'select'], 'postgres'))
      .toThrow(AstValidationError);
  });
  it('error has category="multi_statement"', () => {
    try {
      enforceStatementWhitelist(['select', 'drop'], 'postgres');
      expect.fail('should have thrown');
    } catch (e: any) {
      expect(e.category).toBe('multi_statement');
      expect(e.detail).toMatch(/2 statements/);
    }
  });
});

describe('enforceStatementWhitelist — defensive', () => {
  it('no-op on empty array', () => {
    expect(() => enforceStatementWhitelist([], 'postgres')).not.toThrow();
  });
  it('no-op on non-array (defensive)', () => {
    // @ts-expect-error — testing runtime defense
    expect(() => enforceStatementWhitelist(null, 'postgres')).not.toThrow();
    // @ts-expect-error
    expect(() => enforceStatementWhitelist(undefined, 'postgres')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// walkAst
// ════════════════════════════════════════════════════════════════════

describe('walkAst', () => {
  it('visits root object', () => {
    const visited: any[] = [];
    walkAst({ a: 1 }, (n) => visited.push(n));
    expect(visited).toEqual([{ a: 1 }]);
  });
  it('visits nested objects recursively', () => {
    const visited: any[] = [];
    walkAst({ a: { b: { c: 1 } } }, (n) => visited.push(n));
    expect(visited).toHaveLength(3);
  });
  it('visits all elements in arrays', () => {
    const visited: any[] = [];
    walkAst([{ a: 1 }, { b: 2 }, { c: 3 }], (n) => visited.push(n));
    expect(visited).toHaveLength(3);
  });
  it('handles null/undefined gracefully', () => {
    expect(() => walkAst(null, () => {})).not.toThrow();
    expect(() => walkAst(undefined, () => {})).not.toThrow();
  });
  it('handles primitives gracefully (no visit)', () => {
    const visited: any[] = [];
    walkAst('string', (n) => visited.push(n));
    walkAst(42, (n) => visited.push(n));
    walkAst(true, (n) => visited.push(n));
    expect(visited).toEqual([]);
  });
  it('propagates throw from visitor', () => {
    expect(() => walkAst({ a: 1 }, () => { throw new Error('stop'); }))
      .toThrow('stop');
  });
  it('walks deeply nested mixed array+object', () => {
    const tree = {
      a: [
        { b: 1 },
        { c: [{ d: 2 }, { e: 3 }] },
      ],
      f: { g: 4 },
    };
    const visited: any[] = [];
    walkAst(tree, (n) => visited.push(n));
    // Root + 2 array elems + nested array (2 elems) + f object = 6 plain-object visits
    expect(visited.length).toBe(6);
  });
});

// ════════════════════════════════════════════════════════════════════
// inspectDangerousFunctionCalls — Postgres Class 2 closure
// ════════════════════════════════════════════════════════════════════

describe('inspectDangerousFunctionCalls — Postgres', () => {
  it('CLOSES Class 2: current_setting(\'password.foo\')', () => {
    const r = parseAndValidate("SELECT current_setting('password.foo')", 'postgres');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres')).toThrow(AstValidationError);
    }
  });

  it('CLOSES current_setting with secret/key/token/credential prefixes', () => {
    for (const arg of ['secret.api_key', 'token.bearer', 'credential.user', 'KEY.lookup']) {
      const r = parseAndValidate(`SELECT current_setting('${arg}')`, 'postgres');
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres'))
          .toThrow(AstValidationError);
      }
    }
  });

  it('error has dialect="postgres" + category="function_arg"', () => {
    const r = parseAndValidate("SELECT current_setting('password.foo')", 'postgres');
    if (r.ok) {
      try {
        inspectDangerousFunctionCalls(r.ast, 'postgres');
        expect.fail('should have thrown');
      } catch (e: any) {
        expect(e).toBeInstanceOf(AstValidationError);
        expect(e.dialect).toBe('postgres');
        expect(e.category).toBe('function_arg');
        expect(e.detail).toMatch(/current_setting/i);
        expect(e.detail).toMatch(/secret/i);
      }
    }
  });

  it('does NOT block current_setting() with benign arg', () => {
    const r = parseAndValidate("SELECT current_setting('search_path')", 'postgres');
    if (r.ok) {
      expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres')).not.toThrow();
    }
  });

  it('does NOT block current_setting() with column ref (non-literal)', () => {
    const r = parseAndValidate('SELECT current_setting(name) FROM cfg', 'postgres');
    if (r.ok) {
      expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres')).not.toThrow();
    }
  });

  it('finds current_setting in WHERE clause (deep walk)', () => {
    const r = parseAndValidate(
      "SELECT 1 WHERE current_setting('password.x') IS NOT NULL",
      'postgres',
    );
    if (r.ok) {
      expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres'))
        .toThrow(AstValidationError);
    }
  });

  it('finds current_setting in subquery', () => {
    const r = parseAndValidate(
      "SELECT * FROM (SELECT current_setting('password.foo') AS p) sub",
      'postgres',
    );
    if (r.ok) {
      expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres'))
        .toThrow(AstValidationError);
    }
  });

  it('does NOT block benign function calls (lower, upper, count, sum)', () => {
    for (const sql of [
      "SELECT lower('FOO')",
      "SELECT upper('foo')",
      'SELECT count(*) FROM t',
      'SELECT sum(amount) FROM t',
      "SELECT now()",
    ]) {
      const r = parseAndValidate(sql, 'postgres');
      if (r.ok) {
        expect(() => inspectDangerousFunctionCalls(r.ast, 'postgres')).not.toThrow();
      }
    }
  });
});

describe('inspectDangerousFunctionCalls — MySQL/Mssql (no patterns)', () => {
  it('MySQL has no dangerous fn patterns at AST tier (regex L4 covers)', () => {
    const r = parseAndValidate('SELECT LOAD_FILE("/etc/passwd")', 'mysql');
    if (r.ok) {
      // AST tier doesn't catch LOAD_FILE — regex L4 does. Defense-in-depth.
      expect(() => inspectDangerousFunctionCalls(r.ast, 'mysql')).not.toThrow();
    }
  });
  it('Mssql has no dangerous fn patterns at AST tier', () => {
    const r = parseAndValidate('SELECT 1', 'mssql');
    if (r.ok) {
      expect(() => inspectDangerousFunctionCalls(r.ast, 'mssql')).not.toThrow();
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// AstValidationError
// ════════════════════════════════════════════════════════════════════

describe('AstValidationError', () => {
  it('has name="AstValidationError"', () => {
    const e = new AstValidationError('postgres', 'statement_type', 'test');
    expect(e.name).toBe('AstValidationError');
  });
  it('exposes dialect/category/detail', () => {
    const e = new AstValidationError('mysql', 'function_arg', 'load_file detected');
    expect(e.dialect).toBe('mysql');
    expect(e.category).toBe('function_arg');
    expect(e.detail).toBe('load_file detected');
  });
  it('message includes dialect+category+detail formatted', () => {
    const e = new AstValidationError('mssql', 'multi_statement', 'detected 3 stmts');
    expect(e.message).toMatch(/mssql/);
    expect(e.message).toMatch(/multi_statement/);
    expect(e.message).toMatch(/detected 3 stmts/);
  });
  it('is instanceof Error', () => {
    expect(new AstValidationError('postgres', 'statement_type', 'x')).toBeInstanceOf(Error);
  });
});

// ════════════════════════════════════════════════════════════════════
// End-to-end — parse → enforce → inspect
// ════════════════════════════════════════════════════════════════════

describe('end-to-end — full L3 tier pipeline', () => {
  function fullPipeline(sql: string, dialect: SqlDialect): { ok: boolean; reason?: string } {
    const parseResult: AstParseResult = parseAndValidate(sql, dialect);
    if (!parseResult.ok) {
      return { ok: false, reason: `parse_failed: ${parseResult.error}` };
    }
    try {
      enforceStatementWhitelist(parseResult.statementTypes, dialect);
      inspectDangerousFunctionCalls(parseResult.ast, dialect);
      return { ok: true };
    } catch (e: any) {
      return { ok: false, reason: `${e.category}: ${e.detail}` };
    }
  }

  it('allows clean SELECT', () => {
    expect(fullPipeline('SELECT * FROM users WHERE id = 1', 'postgres').ok).toBe(true);
  });

  it('allows INSERT...RETURNING', () => {
    expect(fullPipeline('INSERT INTO t (a) VALUES (1) RETURNING id', 'postgres').ok).toBe(true);
  });

  it('blocks DROP via statement_type', () => {
    const r = fullPipeline('DROP TABLE x', 'postgres');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/statement_type/);
  });

  it('blocks multi-statement', () => {
    const r = fullPipeline('SELECT 1; DROP TABLE x', 'postgres');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/multi_statement/);
  });

  it('CLOSES Class 2 — current_setting password access', () => {
    const r = fullPipeline("SELECT current_setting('password.foo')", 'postgres');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/function_arg/);
  });

  it('parse-failure paths through (regex L4 backstop)', () => {
    const r = fullPipeline("COPY t FROM PROGRAM 'whoami'", 'postgres');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/parse_failed/);
  });

  it('Mssql blocks DROP via statement_type', () => {
    const r = fullPipeline('DROP TABLE x', 'mssql');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/statement_type/);
  });

  it('MySQL blocks CALL stored proc via statement_type', () => {
    const r = fullPipeline('CALL myProc()', 'mysql');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/statement_type/);
  });

  it('MySQL blocks LOAD DATA INFILE via statement_type', () => {
    const r = fullPipeline("LOAD DATA INFILE '/x' INTO TABLE t", 'mysql');
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/statement_type/);
  });
});
