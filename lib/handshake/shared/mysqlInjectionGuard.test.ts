// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/mysqlInjectionGuard.test.ts — Fase 17.3
//
// Cubre todas las clases de threat MySQL-specific:
//   · 5 file access vectors (LOAD_FILE, INTO OUTFILE, INTO DUMPFILE,
//     LOAD DATA INFILE, LOAD XML INFILE)
//   · CALL stored proc (incluye schema-qualified — lección 16.6 B.1)
//   · 3 comment styles (--, #, /* */)
//   · 2 string literal styles ('...' Y "...")
//   · DDL families completas (DROP/TRUNCATE/CREATE/ALTER/RENAME)
//   · Privilege (GRANT/REVOKE)
//   · Server control (SHUTDOWN/KILL/SET GLOBAL/SET PASSWORD)
//   · Replication tampering
//   · LOCK TABLES (DoS vector)
// + parity test verifica que backend consume el shared module.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  SQL_COMMENT_PATTERNS,
  SQL_DANGEROUS_PATTERNS,
  SQL_QUERY_MAX_LENGTH,
  stripStringLiterals,
  validateExecuteQuery,
} from './mysqlInjectionGuard';

// ════════════════════════════════════════════════════════════════════
// validateExecuteQuery — base behavior
// ════════════════════════════════════════════════════════════════════

describe('validateExecuteQuery — base behavior', () => {
  it('accepts plain SELECT', () => {
    expect(() => validateExecuteQuery('SELECT * FROM customers')).not.toThrow();
  });

  it('accepts parametrized WHERE with `?`', () => {
    expect(() => validateExecuteQuery('SELECT id FROM customers WHERE active = ?')).not.toThrow();
  });

  it('accepts CTE prefix + SELECT', () => {
    expect(() => validateExecuteQuery(
      'WITH c AS (SELECT * FROM customers WHERE active = 1) SELECT * FROM c',
    )).not.toThrow();
  });

  it('accepts trailing semicolon', () => {
    expect(() => validateExecuteQuery('SELECT 1;')).not.toThrow();
  });

  it('accepts SELECT with LIMIT OFFSET', () => {
    expect(() => validateExecuteQuery('SELECT * FROM t LIMIT 10 OFFSET 100')).not.toThrow();
  });

  it('rejects empty/whitespace-only', () => {
    expect(() => validateExecuteQuery('')).toThrow(/required/);
    expect(() => validateExecuteQuery('   ')).toThrow(/required/);
  });

  it('rejects oversize query', () => {
    const huge = 'SELECT 1 ' + 'a'.repeat(SQL_QUERY_MAX_LENGTH + 1);
    expect(() => validateExecuteQuery(huge)).toThrow(/exceeds/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Comment patterns — 3 styles MySQL
// ════════════════════════════════════════════════════════════════════

describe('comment patterns (3 styles MySQL)', () => {
  it('rejects line comment `--`', () => {
    expect(() => validateExecuteQuery('SELECT 1 -- evil')).toThrow(/comment markers/);
  });

  it('rejects MySQL-specific line comment `#`', () => {
    expect(() => validateExecuteQuery('SELECT 1 # evil')).toThrow(/comment markers/);
  });

  it('rejects block comment `/* */`', () => {
    expect(() => validateExecuteQuery('SELECT /* hidden */ 1')).toThrow(/comment markers/);
  });

  it('rejects mid-statement block comment', () => {
    expect(() => validateExecuteQuery('SELECT */ DROP TABLE x')).toThrow(/comment markers/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Statement separator (with 2 string literal styles)
// ════════════════════════════════════════════════════════════════════

describe('statement separator with MySQL string literals', () => {
  it('rejects mid-query semicolon', () => {
    expect(() => validateExecuteQuery('SELECT 1; SELECT 2')).toThrow(/separator/);
  });

  it('does NOT reject `;` inside single-quoted literal', () => {
    expect(() => validateExecuteQuery("SELECT * FROM notes WHERE body = 'a;b'")).not.toThrow();
  });

  it('does NOT reject `;` inside double-quoted literal (MySQL non-ANSI)', () => {
    expect(() => validateExecuteQuery('SELECT * FROM notes WHERE body = "a;b"')).not.toThrow();
  });

  it('handles escaped single-quotes inside literals', () => {
    expect(() => validateExecuteQuery("SELECT * FROM x WHERE col = 'O''Brien'")).not.toThrow();
  });

  it('handles escaped double-quotes inside literals', () => {
    expect(() => validateExecuteQuery('SELECT * FROM x WHERE col = "say ""hi"""')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// File access — 5 MySQL-specific vectors
// ════════════════════════════════════════════════════════════════════

describe('file access blocklist (5 MySQL-specific vectors)', () => {
  it.each([
    // LOAD_FILE — arbitrary local file read
    ["SELECT LOAD_FILE('/etc/passwd')",                      'LOAD_FILE'],
    ["SELECT load_file('C:/secrets.txt')",                   'LOAD_FILE case-insensitive'],
    ["SELECT LOAD_FILE  (  '/var/log/auth.log'  )",          'LOAD_FILE with whitespace'],

    // INTO OUTFILE / INTO DUMPFILE — write SELECT to local file
    ["SELECT * FROM users INTO OUTFILE '/tmp/dump.csv'",     'INTO OUTFILE'],
    ["SELECT password FROM users INTO DUMPFILE '/tmp/p'",    'INTO DUMPFILE'],
    ["SELECT 1 into outfile 'a.txt'",                        'into outfile case-insensitive'],

    // LOAD DATA / XML INFILE — read local file into table
    ["LOAD DATA INFILE '/tmp/x.csv' INTO TABLE users",       'LOAD DATA INFILE'],
    ["LOAD DATA LOCAL INFILE '/x.csv' INTO TABLE t",          'LOAD DATA LOCAL INFILE'],
    ["LOAD XML INFILE '/data.xml' INTO TABLE t",              'LOAD XML INFILE'],
    ["LOAD XML LOCAL INFILE '/d.xml' INTO TABLE t",           'LOAD XML LOCAL INFILE'],
  ] as const)('rejects: %s (%s)', (query, _label) => {
    expect(() => validateExecuteQuery(query)).toThrow(
      /LOAD_FILE|INTO OUTFILE|LOAD DATA|LOAD_DATA|whitelist/i,
    );
  });

  it('does NOT reject column or table named `loadable` or `infiles`', () => {
    expect(() => validateExecuteQuery('SELECT loadable, infiles FROM Reports')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// CALL stored procedure (lección 16.6 B.1 desde día 1)
// ════════════════════════════════════════════════════════════════════

describe('CALL stored procedure blocklist', () => {
  it.each([
    'CALL my_proc()',
    'CALL my_proc(@arg1, @arg2)',
    'call sys_eval(\'whoami\')',
    'CALL mysql.proc_evil()',                       // schema-qualified
    'CALL `db`.`proc`()',                            // backtick-qualified
    'CALL mysql.`evil_proc`(1, 2)',                  // mixed quoting
    'CALL `mysql`.proc_x()',                         // backtick + bare
    'CALL\tmy_proc()',                               // tab whitespace
    'CALL\nproc_eol()',                              // newline whitespace
  ])('rejects: %s', (query) => {
    expect(() => validateExecuteQuery(query)).toThrow(/\bCALL\b/i);
  });

  it('does NOT reject column `call_count` or table `recall`', () => {
    expect(() => validateExecuteQuery('SELECT call_count, recall_id FROM agents')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// DDL families
// ════════════════════════════════════════════════════════════════════

describe('DDL blocklist', () => {
  it.each([
    ['DROP TABLE users',           'DROP'],
    ['drop database appdb',        'DROP'],
    ['DROP EVENT my_event',        'DROP EVENT (MySQL-specific)'],
    ['TRUNCATE TABLE orders',      'TRUNCATE'],
    ['truncate orders',            'TRUNCATE (TABLE keyword optional)'],
    ['CREATE TABLE x (id int)',    'CREATE'],
    ['CREATE TEMPORARY TABLE t',   'CREATE TEMPORARY (MySQL extension)'],
    ['CREATE EVENT e ON SCHEDULE', 'CREATE EVENT'],
    ['ALTER TABLE x ADD col int',  'ALTER'],
    ['ALTER USER admin@host',      'ALTER USER'],
    ['RENAME TABLE old TO new',    'RENAME TABLE'],
    ['RENAME USER a TO b',         'RENAME USER'],
  ] as const)('rejects: %s (%s)', (query, _label) => {
    expect(() => validateExecuteQuery(query)).toThrow(
      /DROP|TRUNCATE|CREATE|ALTER|RENAME/,
    );
  });
});

// ════════════════════════════════════════════════════════════════════
// Server control / SET GLOBAL / replication / locks
// ════════════════════════════════════════════════════════════════════

describe('server control blocklist', () => {
  it.each([
    'GRANT SELECT ON *.* TO user',
    'REVOKE ALL FROM admin',
    'SET GLOBAL max_connections = 1',
    'SET SESSION time_zone = \'UTC\'',
    'SET @@autocommit = 0',
    'SET PASSWORD FOR root = \'new_pass\'',
    'SHUTDOWN',
    'KILL 42',
    'KILL CONNECTION 42',
    'START SLAVE',
    'STOP SLAVE',
    'RESET MASTER',
    'CHANGE MASTER TO master_host = \'evil\'',
    'LOCK TABLES users WRITE',
    'UNLOCK TABLES',
  ])('rejects: %s', (query) => {
    expect(() => validateExecuteQuery(query)).toThrow(/blocked .+ keyword/);
  });

  it('does NOT reject SELECT ... FOR UPDATE (legitimate row-lock)', () => {
    expect(() => validateExecuteQuery('SELECT * FROM users WHERE id = ? FOR UPDATE')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// M.6 — SET PERSIST blocking (Fase 17.6)
// ════════════════════════════════════════════════════════════════════

describe('M.6 — SET PERSIST blocking (MySQL 8.0+)', () => {
  it('rejects SET PERSIST', () => {
    expect(() => validateExecuteQuery('SET PERSIST max_connections = 1'))
      .toThrow(/\bSET\b/i);
  });

  it('rejects SET PERSIST_ONLY', () => {
    expect(() => validateExecuteQuery('SET PERSIST_ONLY innodb_buffer_pool_size = 1G'))
      .toThrow(/\bSET\b/i);
  });

  it('rejects set persist case-insensitive', () => {
    expect(() => validateExecuteQuery('set persist sql_mode = \'\''))
      .toThrow(/\bSET\b/i);
  });

  it('still rejects SET GLOBAL/SESSION (regression)', () => {
    expect(() => validateExecuteQuery('SET GLOBAL max_connections = 1'))
      .toThrow(/\bSET\b/i);
    expect(() => validateExecuteQuery('SET SESSION sql_mode = \'\''))
      .toThrow(/\bSET\b/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// M.7 — HANDLER blocking (row-level access bypass) (Fase 17.6)
// ════════════════════════════════════════════════════════════════════

describe('M.7 — HANDLER blocking (row-level access)', () => {
  it.each([
    'HANDLER tab OPEN AS h',
    'HANDLER h READ NEXT',
    'HANDLER h READ FIRST',
    'HANDLER h READ LAST',
    'HANDLER h READ idx FIRST',
    'HANDLER h CLOSE',
    'handler my_tab open',           // case-insensitive
  ])('rejects: %s', (query) => {
    expect(() => validateExecuteQuery(query)).toThrow(/HANDLER/);
  });

  it('does NOT reject column or table named "handler_count"', () => {
    expect(() => validateExecuteQuery('SELECT handler_count FROM events')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// stripStringLiterals (2 quote styles)
// ════════════════════════════════════════════════════════════════════

describe('stripStringLiterals — MySQL 2 quote styles', () => {
  it('strips single-quoted strings', () => {
    expect(stripStringLiterals("SELECT 'abc' FROM x")).toBe("SELECT '' FROM x");
  });

  it('strips double-quoted strings (MySQL non-ANSI)', () => {
    expect(stripStringLiterals('SELECT "abc" FROM x')).toBe('SELECT "" FROM x');
  });

  it('handles `\'\'` escape', () => {
    expect(stripStringLiterals("SELECT 'O''Brien' FROM x")).toBe("SELECT '' FROM x");
  });

  it('handles `""` escape', () => {
    expect(stripStringLiterals('SELECT "say ""hi""" FROM x')).toBe('SELECT "" FROM x');
  });

  it('strips both styles in same query', () => {
    expect(stripStringLiterals(`SELECT 'a', "b" FROM x`)).toBe(`SELECT '', "" FROM x`);
  });

  it('preserves non-quoted content', () => {
    expect(stripStringLiterals('SELECT 1 + 2')).toBe('SELECT 1 + 2');
  });
});

// ════════════════════════════════════════════════════════════════════
// Parity test — backend consume shared module
// ════════════════════════════════════════════════════════════════════

describe('M.1 parity — backend consume shared module (lección 16.6)', () => {
  it('SQL_DANGEROUS_PATTERNS exposes the full MySQL blocklist', () => {
    expect(SQL_DANGEROUS_PATTERNS.length).toBeGreaterThanOrEqual(15);

    const labels = SQL_DANGEROUS_PATTERNS.map((p) => p.label);
    expect(labels).toContain('LOAD_FILE');
    expect(labels).toContain('INTO OUTFILE/DUMPFILE');
    expect(labels).toContain('LOAD DATA/XML INFILE');
    expect(labels).toContain('CALL stored procedure');
    expect(labels).toContain('SET GLOBAL/SESSION/PERSIST');
    expect(labels).toContain('HANDLER');
    expect(labels).toContain('LOCK TABLES');
    expect(labels).toContain('replication control');
  });

  it('SQL_COMMENT_PATTERNS has 4 entries (3 markers — `--`, `#`, `/*`/`*/`)', () => {
    // 4 patterns: `--`, `#`, `/*`, `*/`
    expect(SQL_COMMENT_PATTERNS).toHaveLength(4);
  });

  it('backend adapter re-exports validateExecuteQuery from shared module', async () => {
    const backendModule = await import('@/lib/handshake/adapters/mysql');
    const sharedModule = await import('./mysqlInjectionGuard');
    expect(backendModule.validateExecuteQuery).toBe(sharedModule.validateExecuteQuery);
  });
});
