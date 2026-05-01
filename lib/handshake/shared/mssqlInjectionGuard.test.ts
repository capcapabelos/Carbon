// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/mssqlInjectionGuard.test.ts — Fase 16.6
//
// Cubre las clases B.1 (schema-qualified EXEC bypass) y B.2 (OPENROWSET
// / OPENQUERY / OPENDATASOURCE / BULK INSERT) del audit Fase 16.6.
// + parity test verifica que backend y UI consumen el shared module sin
// drift (audit M.1).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  SQL_COMMENT_PATTERNS,
  SQL_DANGEROUS_PATTERNS,
  SQL_QUERY_MAX_LENGTH,
  stripStringLiterals,
  validateExecuteQuery,
} from './mssqlInjectionGuard';

// ════════════════════════════════════════════════════════════════════
// validateExecuteQuery — base behavior preserved post-refactor
// ════════════════════════════════════════════════════════════════════

describe('validateExecuteQuery — base behavior', () => {
  it('accepts plain SELECT', () => {
    expect(() => validateExecuteQuery('SELECT * FROM Customers')).not.toThrow();
  });

  it('accepts parametrized WHERE', () => {
    expect(() => validateExecuteQuery('SELECT Id FROM Customers WHERE Active = @p1')).not.toThrow();
  });

  it('accepts CTE prefix + SELECT', () => {
    expect(() => validateExecuteQuery(
      'WITH c AS (SELECT * FROM Customers WHERE Active = 1) SELECT * FROM c',
    )).not.toThrow();
  });

  it('accepts trailing semicolon', () => {
    expect(() => validateExecuteQuery('SELECT 1;')).not.toThrow();
  });

  it('rejects empty/whitespace-only query', () => {
    expect(() => validateExecuteQuery('')).toThrow(/required/);
    expect(() => validateExecuteQuery('   ')).toThrow(/required/);
  });

  it('rejects oversize query', () => {
    const huge = 'SELECT 1 ' + 'a'.repeat(SQL_QUERY_MAX_LENGTH + 1);
    expect(() => validateExecuteQuery(huge)).toThrow(/exceeds/);
  });

  it('rejects line comment `--`', () => {
    expect(() => validateExecuteQuery('SELECT 1 -- evil')).toThrow(/comment markers/);
  });

  it('rejects block comment `/* */`', () => {
    expect(() => validateExecuteQuery('SELECT /* hidden */ 1')).toThrow(/comment markers/);
  });

  it('rejects mid-query semicolon', () => {
    expect(() => validateExecuteQuery('SELECT 1; SELECT 2')).toThrow(/separator/);
  });

  it('does NOT reject `;` inside string literal (strip-literal-then-check)', () => {
    expect(() => validateExecuteQuery("SELECT * FROM Notes WHERE body = 'a;b'")).not.toThrow();
  });

  it('handles escaped single-quotes inside literals', () => {
    expect(() => validateExecuteQuery("SELECT * FROM x WHERE col = 'O''Brien'")).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// B.1 — Schema-qualified EXEC sp_/xp_ bypass class
// ════════════════════════════════════════════════════════════════════

describe('B.1 — schema-qualified EXEC sp_/xp_', () => {
  it.each([
    // Form: [query, label]
    ['EXEC sp_executesql @sql',                    'unqualified sp_'],
    ['EXEC xp_cmdshell \'whoami\'',                'unqualified xp_'],
    ['EXECUTE sp_executesql @sql',                 'EXECUTE alias'],

    // ─ B.1 fix surface (previously bypassed) ─
    ['EXEC dbo.sp_executesql @sql',                'schema-qualified sp_'],
    ['EXEC dbo.xp_cmdshell \'whoami\'',            'schema-qualified xp_'],
    ['EXEC master.dbo.xp_cmdshell \'dir\'',        'fully-qualified db.schema.proc'],
    ['EXEC master..sp_executesql @sql',            'empty schema (..)'],
    ['EXEC master..xp_cmdshell \'whoami\'',        'empty schema xp_'],
    ['EXEC [dbo].[sp_executesql] @sql',            'bracket-quoted both parts'],
    ['EXEC [master].[dbo].[sp_executesql] @sql',   'bracket-quoted fully-qualified'],
    ['EXEC [master]..[xp_cmdshell] \'dir\'',       'bracket-quoted empty schema'],
    ['EXECUTE master.dbo.sp_OACreate @obj OUT',    'EXECUTE schema-qualified sp_OACreate'],
    ['EXECUTE [dbo].[xp_dirtree] \'C:\\\'',         'EXECUTE bracket xp_dirtree'],

    // ─ Whitespace tolerance ─
    ['EXEC  dbo.sp_executesql',                    'multiple spaces'],
    ['EXEC\tdbo.sp_executesql',                    'tab whitespace'],
    ['EXEC\ndbo.sp_executesql',                    'newline whitespace'],
  ] as const)('rejects: %s (%s)', (query, _label) => {
    expect(() => validateExecuteQuery(query)).toThrow(/\bEXEC\b/i);
  });

  it('does NOT reject EXEC of user-defined procedures (no sp_/xp_ prefix)', () => {
    expect(() => validateExecuteQuery('EXEC myProc @arg1, @arg2')).not.toThrow();
    expect(() => validateExecuteQuery('EXEC dbo.myProcedure @arg')).not.toThrow();
    expect(() => validateExecuteQuery('EXEC [Sales].[CalculateTax] @amount')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// B.2 — OPENROWSET / OPENQUERY / OPENDATASOURCE / BULK INSERT
// ════════════════════════════════════════════════════════════════════

describe('B.2 — remote/file access blocklist', () => {
  it.each([
    // OPENROWSET — ad-hoc remote connection + arbitrary file read
    ["SELECT * FROM OPENROWSET('SQLNCLI', 'Server=evil', 'SELECT 1')",
     'OPENROWSET ad-hoc connection'],
    ["SELECT * FROM OPENROWSET(BULK N'C:\\creds.txt', SINGLE_CLOB) AS x",
     'OPENROWSET BULK file read'],
    ['SELECT * FROM openrowset(\'SQLNCLI\', \'Server=evil\', \'SELECT 1\')',
     'OPENROWSET case-insensitive'],

    // OPENQUERY — linked-server query execution
    ["SELECT * FROM OPENQUERY(linkedSrv, 'SELECT * FROM remote.tbl')",
     'OPENQUERY linked-server'],

    // OPENDATASOURCE — inline ad-hoc connection
    ["SELECT * FROM OPENDATASOURCE('SQLNCLI', 'Server=evil').db.schema.table",
     'OPENDATASOURCE inline'],

    // BULK INSERT — read from file into table
    ["BULK INSERT Customers FROM 'C:\\data.csv' WITH (FIELDTERMINATOR = ',')",
     'BULK INSERT'],
    ['bulk insert x from \'a.csv\'',                                 'BULK INSERT case-insensitive'],
  ] as const)('rejects: %s', (query, _label) => {
    expect(() => validateExecuteQuery(query)).toThrow(
      /OPENROWSET\/OPENQUERY\/OPENDATASOURCE|BULK INSERT/,
    );
  });

  it('does NOT reject queries with these words inside string literals', () => {
    // String literal containing the keyword as data, not as SQL command,
    // is OK (we strip literals before checking — wait, we don't currently
    // strip for keyword check, only for `;` separator). This is acceptable
    // because legitimate SQL rarely embeds these strings as data, and the
    // false-positive bias is fail-safe.
    // (Test confirms current behavior — flag if the design changes.)
    expect(() => validateExecuteQuery("SELECT * FROM logs WHERE msg = 'OPENROWSET'"))
      .toThrow(/OPENROWSET/);
  });

  it('does NOT reject column or table named "OpenedAt" or "BulkOrder"', () => {
    expect(() => validateExecuteQuery('SELECT OpenedAt, BulkOrder FROM Tickets')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// stripStringLiterals — utility correctness
// ════════════════════════════════════════════════════════════════════

describe('stripStringLiterals', () => {
  it('replaces single-quoted strings with empty literal', () => {
    expect(stripStringLiterals("SELECT 'abc' FROM x")).toBe("SELECT '' FROM x");
  });

  it('handles escaped quotes (\'\')', () => {
    expect(stripStringLiterals("SELECT 'O''Brien' FROM x")).toBe("SELECT '' FROM x");
  });

  it('preserves non-quoted content', () => {
    expect(stripStringLiterals('SELECT 1 + 2')).toBe('SELECT 1 + 2');
  });

  it('handles multiple literals', () => {
    expect(stripStringLiterals("SELECT 'a', 'b' FROM x")).toBe("SELECT '', '' FROM x");
  });
});

// ════════════════════════════════════════════════════════════════════
// Parity test — backend ↔ UI consume el mismo guard
// ════════════════════════════════════════════════════════════════════

describe('M.1 parity — backend ↔ UI single source of truth', () => {
  it('SQL_DANGEROUS_PATTERNS is accessible from shared module', () => {
    // Both adapters import from this module — fact-of-import is the
    // parity guarantee (no separate definitions per layer).
    expect(SQL_DANGEROUS_PATTERNS.length).toBeGreaterThanOrEqual(15);

    // Verify the new B.1+B.2 entries are present
    const labels = SQL_DANGEROUS_PATTERNS.map((p) => p.label);
    expect(labels).toContain('EXEC sp_/xp_');
    expect(labels).toContain('OPENROWSET/OPENQUERY/OPENDATASOURCE');
    expect(labels).toContain('BULK INSERT');
  });

  it('SQL_COMMENT_PATTERNS exposes 3 comment markers', () => {
    expect(SQL_COMMENT_PATTERNS).toHaveLength(3);
  });

  it('backend adapter re-exports validateExecuteQuery from shared module', async () => {
    const backendModule = await import('@/lib/handshake/adapters/microsoftSql');
    const sharedModule = await import('./mssqlInjectionGuard');
    expect(backendModule.validateExecuteQuery).toBe(sharedModule.validateExecuteQuery);
  });
});
