// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/qbqlInjectionGuard.test.ts — Fase 20.5
//
// Cobertura del QBQL injection guard. Categorías:
//   · validateQbql: SELECT-only, comments, multi-statement, UNION,
//     subqueries, verbs DML/DDL, length cap
//   · stripStringLiterals: 1 style ('...' con '' doubling)
//   · escapeQbqlString: quoting, '' escape, NUL rejection
//   · validateQbqlSelectShape: SELECT prefix + FROM clause
//   · Tokenizer-bypass documentation (regex blocklist limits)
//   · Pattern array introspection (QBQL_DANGEROUS_PATTERNS labels)
//   · Adversarial coverage (encoded chars, casing tricks, whitespace)
// + parity test verifica backend + UI consumen el shared module
//   (lección 16.6 M.1 — single source of truth desde día 1).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  escapeQbqlString,
  QBQL_COMMENT_PATTERNS,
  QBQL_DANGEROUS_PATTERNS,
  QBQL_QUERY_MAX_LENGTH,
  stripStringLiterals,
  validateQbql,
  validateQbqlSelectShape,
} from './qbqlInjectionGuard';

// ════════════════════════════════════════════════════════════════════
// validateQbql — happy path (SELECT shapes)
// ════════════════════════════════════════════════════════════════════

describe('validateQbql — happy path', () => {
  it.each([
    'SELECT * FROM Customer',
    'SELECT * FROM Invoice',
    'SELECT * FROM Bill STARTPOSITION 1 MAXRESULTS 100',
    'SELECT * FROM Customer WHERE Active = true',
    "SELECT * FROM Vendor WHERE DisplayName = 'Acme'",
    "SELECT * FROM Customer WHERE Id = '123' ORDER BY DisplayName ASC",
    "SELECT * FROM Invoice WHERE TxnDate >= '2025-01-01' AND TxnDate <= '2025-12-31'",
    'SELECT * FROM Item WHERE Type IN (\'Inventory\', \'Service\')',
    "SELECT * FROM Estimate WHERE TxnStatus = 'Pending' STARTPOSITION 1 MAXRESULTS 50",
    'select * from customer',  // case-insensitive
  ])('valid: %s', (q) => { expect(() => validateQbql(q)).not.toThrow(); });

  it('accepts trailing semicolon (single-statement)', () => {
    expect(() => validateQbql('SELECT * FROM Customer;')).not.toThrow();
  });

  it('accepts queries up to max length', () => {
    const longWhere = "SELECT * FROM Customer WHERE DisplayName = 'a'";
    const padded = longWhere + ' '.repeat(QBQL_QUERY_MAX_LENGTH - longWhere.length);
    expect(() => validateQbql(padded)).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// validateQbql — input validation
// ════════════════════════════════════════════════════════════════════

describe('validateQbql — input validation', () => {
  it('rejects empty string', () => {
    expect(() => validateQbql('')).toThrow(/QBQL string is required/);
  });
  it('rejects whitespace-only string', () => {
    expect(() => validateQbql('   ')).toThrow(/QBQL string is required/);
  });
  it('rejects non-string input', () => {
    expect(() => validateQbql(undefined as any)).toThrow(/QBQL string is required/);
    expect(() => validateQbql(null as any)).toThrow(/QBQL string is required/);
    expect(() => validateQbql(42 as any)).toThrow(/QBQL string is required/);
  });
  it('rejects queries exceeding max length', () => {
    const tooLong = 'SELECT * FROM Customer ' + 'A'.repeat(QBQL_QUERY_MAX_LENGTH + 1);
    expect(() => validateQbql(tooLong)).toThrow(/exceeds.*char limit/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateQbql — comments rejected
// ════════════════════════════════════════════════════════════════════

describe('validateQbql — comments rejected', () => {
  it.each([
    'SELECT * FROM Customer -- comment',
    'SELECT * FROM Customer /* block */',
    '/* leading */ SELECT * FROM Customer',
    'SELECT */ unfinished /* close */ FROM Customer',
    'SELECT * FROM Customer WHERE Active = true -- DROP TABLE Users',
  ])('rejects comment: %s', (q) => {
    expect(() => validateQbql(q)).toThrow(/comment markers/);
  });

  it('exposes 2 comment patterns (-- and /* */) — paridad Postgres', () => {
    expect(QBQL_COMMENT_PATTERNS).toHaveLength(3); // --, /*, */
  });
});

// ════════════════════════════════════════════════════════════════════
// validateQbql — multi-statement separator
// ════════════════════════════════════════════════════════════════════

describe('validateQbql — multi-statement', () => {
  it.each([
    'SELECT * FROM Customer; SELECT * FROM Invoice',
    'SELECT * FROM Customer ; ; ',
    'SELECT * FROM Customer; DELETE FROM Bill',
  ])('rejects mid-query semicolon: %s', (q) => {
    expect(() => validateQbql(q)).toThrow(/separator.*not allowed/);
  });

  it('accepts trailing semicolon only', () => {
    expect(() => validateQbql('SELECT * FROM Customer;')).not.toThrow();
  });

  it('semicolons inside string literals do NOT trigger', () => {
    expect(() => validateQbql("SELECT * FROM Customer WHERE DisplayName = 'a;b;c'")).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// validateQbql — non-SELECT verbs blocked
// ════════════════════════════════════════════════════════════════════

describe('validateQbql — verbs blocked', () => {
  it.each([
    ['INSERT INTO Customer (Name) VALUES (\'X\')', 'INSERT'],
    ['UPDATE Customer SET Active = false', 'UPDATE'],
    ['DELETE FROM Customer', 'DELETE'],
    ['MERGE INTO Customer USING T ON T.Id = Customer.Id', 'MERGE'],
    ['DROP TABLE Customer', 'DROP'],
    ['TRUNCATE Customer', 'TRUNCATE'],
    ['CREATE TABLE Tmp (Id INT)', 'CREATE'],
    ['ALTER TABLE Customer ADD COLUMN X INT', 'ALTER'],
    ['RENAME TABLE Customer TO C2', 'RENAME'],
    ['GRANT SELECT ON Customer TO Public', 'GRANT'],
    ['REVOKE SELECT ON Customer FROM Public', 'REVOKE'],
    ['EXECUTE GetCustomers', 'EXECUTE'],
    ['EXEC GetCustomers', 'EXECUTE'],
    ['CALL GetCustomers()', 'CALL'],
  ])('rejects: %s — labeled %s', (q, label) => {
    expect(() => validateQbql(q)).toThrow(new RegExp(`blocked ${label}`));
  });

  it('rejects UNION', () => {
    expect(() => validateQbql('SELECT * FROM Customer UNION SELECT * FROM Vendor')).toThrow(/UNION/);
  });
  it('rejects INTERSECT', () => {
    expect(() => validateQbql('SELECT * FROM Customer INTERSECT SELECT * FROM Vendor')).toThrow(/INTERSECT/);
  });
  it('rejects EXCEPT', () => {
    expect(() => validateQbql('SELECT * FROM Customer EXCEPT SELECT * FROM Vendor')).toThrow(/EXCEPT/);
  });
  it('rejects MINUS', () => {
    expect(() => validateQbql('SELECT * FROM Customer MINUS SELECT * FROM Vendor')).toThrow(/MINUS/);
  });
  it('rejects INTO clause', () => {
    expect(() => validateQbql('SELECT * INTO Tmp FROM Customer')).toThrow(/INTO/);
  });
  it('rejects BEGIN/COMMIT/ROLLBACK', () => {
    expect(() => validateQbql('BEGIN; SELECT * FROM Customer; COMMIT')).toThrow();
    expect(() => validateQbql('SELECT * FROM Customer ROLLBACK')).toThrow(/ROLLBACK/);
  });
  it('rejects LOCK', () => {
    expect(() => validateQbql('LOCK Customer')).toThrow(/LOCK/);
  });

  it('rejects subquery', () => {
    expect(() => validateQbql('SELECT * FROM Customer WHERE Id IN (SELECT Id FROM Vendor)')).toThrow(/subquery/);
    expect(() => validateQbql('SELECT * FROM (SELECT * FROM Customer)')).toThrow(/subquery/);
  });

  it('rejects EXEC()/SHELL()/SYSTEM() functions', () => {
    expect(() => validateQbql("SELECT EXEC('rm -rf /') FROM Customer")).toThrow();
    expect(() => validateQbql("SELECT SHELL('cmd') FROM Customer")).toThrow(/SHELL/);
    expect(() => validateQbql("SELECT SYSTEM('cat /etc/passwd') FROM Customer")).toThrow(/SYSTEM/);
  });
});

describe('QBQL_DANGEROUS_PATTERNS', () => {
  it('exposes pattern array for parity tests', () => {
    expect(QBQL_DANGEROUS_PATTERNS.length).toBeGreaterThan(15);
    for (const p of QBQL_DANGEROUS_PATTERNS) {
      expect(p.pattern).toBeInstanceOf(RegExp);
      expect(p.label).toBeTruthy();
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// validateQbql — string literal escape edge cases
// ════════════════════════════════════════════════════════════════════

describe('validateQbql — string literal handling', () => {
  it('keywords inside string literals do NOT false-positive', () => {
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = 'DROP TABLE'")).not.toThrow();
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = '/* comment */'")).not.toThrow();
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = '-- line'")).not.toThrow();
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = 'UNION SELECT'")).not.toThrow();
  });

  it("escaped quotes ('') inside literals work", () => {
    expect(() => validateQbql("SELECT * FROM Customer WHERE DisplayName = 'O''Reilly'")).not.toThrow();
  });

  it('semicolons inside literals do NOT false-positive', () => {
    expect(() => validateQbql("SELECT * FROM Customer WHERE Memo = 'a;b'")).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// stripStringLiterals
// ════════════════════════════════════════════════════════════════════

describe('stripStringLiterals', () => {
  it('strips simple string literal', () => {
    expect(stripStringLiterals("SELECT 'hello'")).toBe("SELECT ''");
  });

  it("preserves '' escape sequences (replaces but keeps quote pair)", () => {
    expect(stripStringLiterals("'O''Reilly'")).toBe("''");
  });

  it('strips multiple literals in same query', () => {
    expect(stripStringLiterals("WHERE A = 'x' AND B = 'y'")).toBe("WHERE A = '' AND B = ''");
  });

  it('does NOT strip outside quotes', () => {
    expect(stripStringLiterals("SELECT * FROM Customer")).toBe("SELECT * FROM Customer");
  });

  it('handles empty literal', () => {
    expect(stripStringLiterals("''")).toBe("''");
  });

  it('handles unclosed literal — leaves unmatched single quote alone', () => {
    expect(stripStringLiterals("SELECT 'unclosed")).toBe("SELECT 'unclosed");
  });
});

// ════════════════════════════════════════════════════════════════════
// escapeQbqlString
// ════════════════════════════════════════════════════════════════════

describe('escapeQbqlString', () => {
  it.each([
    ['simple',    "'simple'"],
    ['',          "''"],
    ["O'Reilly",  "'O''Reilly'"],
    ["it's",      "'it''s'"],
    ["a''b",      "'a''''b'"],   // two quotes in input → four in output
    ['a; DROP',   "'a; DROP'"],   // injection-safe
    ['/* x */',   "'/* x */'"],
    ['-- x',      "'-- x'"],
  ])('escape(%s) → %s', (input, expected) => {
    expect(escapeQbqlString(input)).toBe(expected);
  });

  it('throws on non-string', () => {
    expect(() => escapeQbqlString(undefined as any)).toThrow(/expected string/);
    expect(() => escapeQbqlString(42 as any)).toThrow(/expected string/);
    expect(() => escapeQbqlString(null as any)).toThrow(/expected string/);
  });

  it('throws on NUL byte', () => {
    expect(() => escapeQbqlString('a b')).toThrow(/NUL byte/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateQbqlSelectShape — stricter than validateQbql
// ════════════════════════════════════════════════════════════════════

describe('validateQbqlSelectShape', () => {
  it('accepts well-formed SELECT', () => {
    expect(() => validateQbqlSelectShape('SELECT * FROM Customer')).not.toThrow();
    expect(() => validateQbqlSelectShape('SELECT Id, Name FROM Vendor')).not.toThrow();
  });

  it('accepts case-insensitive SELECT', () => {
    expect(() => validateQbqlSelectShape('select * from customer')).not.toThrow();
  });

  it('accepts leading whitespace', () => {
    expect(() => validateQbqlSelectShape('   SELECT * FROM Customer')).not.toThrow();
  });

  it('rejects query without SELECT prefix', () => {
    // Comment is rejected by validateQbql first
    expect(() => validateQbqlSelectShape('-- SELECT * FROM Customer')).toThrow();
  });

  it('rejects query without FROM clause', () => {
    expect(() => validateQbqlSelectShape('SELECT 1')).toThrow(/FROM/);
  });

  it('still rejects all dangerous patterns from validateQbql', () => {
    expect(() => validateQbqlSelectShape('DROP TABLE Customer')).toThrow();
    expect(() => validateQbqlSelectShape('SELECT * FROM Customer; DROP TABLE Customer')).toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// Tokenizer-bypass documentation (regex blocklist limits — Fase 20.5)
// ════════════════════════════════════════════════════════════════════

describe('regex blocklist limits — known bypasses (tokenizer-only fixes)', () => {
  // Estos tests documentan limitations del regex-based blocklist para
  // future cross-service tokenizer-based hardening. NO son bugs —
  // documentan trade-offs the user should be aware of.

  it('LIMIT: Unicode escape variants would slip past regex (defense: server-side rejection)', () => {
    // The blocklist operates on literal text. A QBQL built with explicit
    // Unicode escapes for D/R/O/P chars would slip through regex. QBO server
    // rejects DROP grammatically anyway (single-SELECT only). Tokenizer-based
    // parsing in a future cross-service hardening would catch this.
    expect(() => validateQbql('DROP TABLE Customer')).toThrow(/DROP/);
    // Sanity — canonical form IS caught.
  });

  it('CORRECT: keyword inside string literal does NOT trigger (literal stripping)', () => {
    // This is correct behavior, not a bypass: literal content is data,
    // not QBQL — it goes to the QBO server as a value. The strip allows
    // legitimate user data with keywords-as-words ("Drop the bass", etc.).
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = 'DROP TABLE'"))
      .not.toThrow();
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = 'INSERT INTO'"))
      .not.toThrow();
    expect(() => validateQbql("SELECT * FROM Customer WHERE Notes = 'GRANT ALL'"))
      .not.toThrow();
  });

  it('CAUGHT: comment-obfuscated DDL caught by comment check (first line of defense)', () => {
    // The comment check fires after stripStringLiterals but before keyword
    // matching. So `/* */` between keywords is detected by the comment check
    // first. Both checks would catch this — comment check fires first.
    expect(() => validateQbql('DROP/* */TABLE x'))
      .toThrow(/comment markers/);
  });

  it('CAUGHT: multi-statement after long line comment (comment check first)', () => {
    // Defense ordering: comment check fires before separator check.
    // Both eventually catch this — comment check first.
    expect(() => validateQbql('SELECT 1 -- ; DROP TABLE x'))
      .toThrow(/comment markers/);
  });

  it('CAUGHT: subquery via parenthesized SELECT (defense-in-depth — QBQL no soporta)', () => {
    // QBQL grammar does NOT support subqueries — server rejects. Guard
    // catches via `\(\s*SELECT` pattern as defense-in-depth fail-early UX.
    expect(() => validateQbql('SELECT * FROM Customer WHERE Id IN (SELECT Id FROM Vendor)'))
      .toThrow(/subquery/);
    expect(() => validateQbql('SELECT * FROM (SELECT * FROM Customer)'))
      .toThrow(/subquery/);
  });

  it('CAUGHT: UNION attack across entities (defense-in-depth)', () => {
    // QBO grammar does NOT allow UNION — server rejects. Guard blocks
    // for fail-early UX + defense-in-depth.
    expect(() => validateQbql('SELECT * FROM Customer UNION SELECT * FROM Vendor'))
      .toThrow(/UNION/);
  });

  it('CAUGHT: whitespace-padded mid-query semicolon', () => {
    // Whitespace around `;` doesn't bypass — the inclusion check is
    // pure substring on the stripped query.
    expect(() => validateQbql('SELECT * FROM Customer ; SELECT * FROM Bill'))
      .toThrow(/separator/);
    expect(() => validateQbql("SELECT * FROM Customer\n;\nSELECT * FROM Bill"))
      .toThrow(/separator/);
  });

  it('CAUGHT: function-call exfiltration (EXEC/SHELL/SYSTEM)', () => {
    // QBO has no user-defined functions but defense-in-depth blocks
    // these regardless. Server would reject anyway.
    expect(() => validateQbql("SELECT * FROM Customer WHERE EXEC('cmd') = 1")).toThrow();
    expect(() => validateQbql("SELECT SHELL('rm -rf /') FROM Customer")).toThrow(/SHELL/);
    expect(() => validateQbql("SELECT SYSTEM('cat /etc/passwd') FROM Customer")).toThrow(/SYSTEM/);
  });

  it('CORRECT: trailing semicolon allowed (single-statement)', () => {
    // Single trailing `;` is the canonical statement terminator and
    // does NOT indicate multi-statement. Allowed.
    expect(() => validateQbql('SELECT * FROM Customer;')).not.toThrow();
    expect(() => validateQbql('SELECT * FROM Customer ;  ')).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// QBQL_DANGEROUS_PATTERNS / QBQL_COMMENT_PATTERNS introspection
// ════════════════════════════════════════════════════════════════════

describe('exported pattern arrays', () => {
  it('QBQL_DANGEROUS_PATTERNS exposes the QBQL blocklist (≥20 entries)', () => {
    expect(QBQL_DANGEROUS_PATTERNS.length).toBeGreaterThanOrEqual(20);
    const labels = QBQL_DANGEROUS_PATTERNS.map((p) => p.label);
    // Spot-check core categories — DML
    expect(labels).toContain('INSERT');
    expect(labels).toContain('UPDATE');
    expect(labels).toContain('DELETE');
    expect(labels).toContain('MERGE');
    // DDL
    expect(labels).toContain('DROP');
    expect(labels).toContain('TRUNCATE');
    expect(labels).toContain('CREATE');
    expect(labels).toContain('ALTER');
    expect(labels).toContain('RENAME');
    // Privilege
    expect(labels).toContain('GRANT');
    expect(labels).toContain('REVOKE');
    // Procedure execution
    expect(labels).toContain('EXECUTE');
    expect(labels).toContain('CALL');
    // Set operators (defense-in-depth)
    expect(labels).toContain('UNION');
    expect(labels).toContain('INTERSECT');
    expect(labels).toContain('EXCEPT');
    expect(labels).toContain('MINUS');
    // Misc
    expect(labels).toContain('INTO');
    expect(labels).toContain('BEGIN');
    expect(labels).toContain('COMMIT');
    expect(labels).toContain('ROLLBACK');
    expect(labels).toContain('LOCK');
    expect(labels).toContain('subquery SELECT');
    // Function-call vectors
    expect(labels).toContain('SHELL function');
    expect(labels).toContain('SYSTEM function');
  });

  it('QBQL_COMMENT_PATTERNS has 3 entries (markers `--`, `/*`, `*/`)', () => {
    // 3 patterns: line comment + block-comment open + block-comment close
    expect(QBQL_COMMENT_PATTERNS).toHaveLength(3);
  });

  it('does NOT include `#` line comment (paridad Postgres — MySQL-only)', () => {
    const sources = QBQL_COMMENT_PATTERNS.map((p) => p.source);
    expect(sources).not.toContain('#');
  });

  it('does NOT include dollar-quote pattern (Postgres-only, not QBQL)', () => {
    const sources = QBQL_COMMENT_PATTERNS.map((p) => p.source);
    expect(sources.every((s) => !s.includes('$'))).toBe(true);
  });

  it('exposes QBQL_QUERY_MAX_LENGTH = 4096 (QBO endpoint limit)', () => {
    expect(QBQL_QUERY_MAX_LENGTH).toBe(4_096);
  });
});

// ════════════════════════════════════════════════════════════════════
// Adversarial coverage — casing, whitespace, encoding
// ════════════════════════════════════════════════════════════════════

describe('adversarial coverage', () => {
  it('catches keywords regardless of case', () => {
    expect(() => validateQbql('drop table Customer')).toThrow(/DROP/i);
    expect(() => validateQbql('DrOp TaBlE Customer')).toThrow(/DROP/i);
    expect(() => validateQbql('insert INTO Customer VALUES (1)')).toThrow(/INSERT/i);
  });

  it('catches keywords with extra whitespace between tokens', () => {
    expect(() => validateQbql('DROP   TABLE   Customer')).toThrow(/DROP/);
    expect(() => validateQbql('DELETE\tFROM\tCustomer')).toThrow(/DELETE/);
    expect(() => validateQbql('DROP\nTABLE Customer')).toThrow(/DROP/);
  });

  it('catches keywords in mixed-position queries', () => {
    expect(() => validateQbql("SELECT 1; DROP TABLE x")).toThrow();
    expect(() => validateQbql("SELECT EXEC('x')")).toThrow();
    expect(() => validateQbql("WITH x AS (SELECT 1) DELETE FROM y")).toThrow();
  });

  it('catches embedded keywords with non-word boundary at end', () => {
    expect(() => validateQbql('DROPPING-X')).not.toThrow();
    // ^ DROPPING is not DROP\b — correctly NOT flagged
    expect(() => validateQbql('DROP TABLE x')).toThrow();
    // ^ DROP\s+TABLE matches via word boundary
  });

  it('catches CRLF-separated multi-statement', () => {
    expect(() => validateQbql('SELECT 1\r\n;\r\nSELECT 2')).toThrow(/separator/);
  });

  it('catches stripped literal followed by mid-query semicolon', () => {
    // After strip: `SELECT  ;  SELECT *`
    expect(() => validateQbql("SELECT 'foo' ; SELECT * FROM Customer")).toThrow(/separator/);
  });

  it('rejects common SQL injection payloads', () => {
    expect(() => validateQbql("SELECT * FROM Customer WHERE Id = '1' OR 1=1; DROP TABLE x"))
      .toThrow();
    expect(() => validateQbql("SELECT * FROM Customer WHERE Id = '1' UNION SELECT secret FROM Vendor"))
      .toThrow(/UNION/);
    expect(() => validateQbql("SELECT * FROM Customer; DELETE FROM Bill --"))
      .toThrow();
  });

  it('rejects empty/whitespace queries with consistent error', () => {
    expect(() => validateQbql('')).toThrow(/required/);
    expect(() => validateQbql('   ')).toThrow(/required/);
    expect(() => validateQbql('\n\t')).toThrow(/required/);
  });

  it('handles boundary at QBQL_QUERY_MAX_LENGTH', () => {
    const max = 'SELECT * FROM Customer ' + ' '.repeat(QBQL_QUERY_MAX_LENGTH - 23);
    expect(max.length).toBe(QBQL_QUERY_MAX_LENGTH);
    expect(() => validateQbql(max)).not.toThrow();
    const tooLong = max + 'A';
    expect(() => validateQbql(tooLong)).toThrow(/exceeds/);
  });

  it('escapeQbqlString round-trips through stripStringLiterals safely', () => {
    // What we escape, the strip should erase to '' after wrapping.
    const escaped = escapeQbqlString("O'Reilly");          // → "'O''Reilly'"
    const wrapped = `WHERE Name = ${escaped}`;             // → WHERE Name = 'O''Reilly'
    expect(stripStringLiterals(wrapped)).toBe(`WHERE Name = ''`);
    // Even if the escaped value contained a `;`, the strip preserves it
    // as part of the literal — the value was data, not QBQL.
    const evilEscaped = escapeQbqlString("a; DROP TABLE Customer");  // safe — quoted
    const wrappedEvil = `WHERE Notes = ${evilEscaped}`;
    expect(() => validateQbql(`SELECT * FROM Customer ${wrappedEvil}`)).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// M.1 parity — backend + UI consume shared module (lección 16.6)
// ════════════════════════════════════════════════════════════════════

describe('M.1 parity — backend + UI consume shared module (lección 16.6)', () => {
  it('backend adapter re-exports validateQbqlSelectShape from shared module', async () => {
    const backendModule = await import('@/lib/handshake/adapters/quickbooks');
    const sharedModule  = await import('./qbqlInjectionGuard');
    expect(backendModule.validateQbqlSelectShape).toBe(sharedModule.validateQbqlSelectShape);
  });

  it('backend adapter re-exports escapeQbqlString from shared module', async () => {
    const backendModule = await import('@/lib/handshake/adapters/quickbooks');
    const sharedModule  = await import('./qbqlInjectionGuard');
    expect(backendModule.escapeQbqlString).toBe(sharedModule.escapeQbqlString);
  });

  it('shared module exposes single QBQL_DANGEROUS_PATTERNS reference', async () => {
    const m1 = await import('./qbqlInjectionGuard');
    const m2 = await import('./qbqlInjectionGuard');
    expect(m1.QBQL_DANGEROUS_PATTERNS).toBe(m2.QBQL_DANGEROUS_PATTERNS);
    expect(m1.QBQL_COMMENT_PATTERNS).toBe(m2.QBQL_COMMENT_PATTERNS);
  });

  it('exports stripStringLiterals (consumed by UI lint Rule 8)', async () => {
    const m = await import('./qbqlInjectionGuard');
    expect(typeof m.stripStringLiterals).toBe('function');
  });

  it('exports QBQL_QUERY_MAX_LENGTH constant', async () => {
    const m = await import('./qbqlInjectionGuard');
    expect(typeof m.QBQL_QUERY_MAX_LENGTH).toBe('number');
    expect(m.QBQL_QUERY_MAX_LENGTH).toBe(4_096);
  });

  it('all queries blocked by validateQbql also fail validateQbqlSelectShape (round-trip)', () => {
    const blocked = [
      'INSERT INTO Customer (Name) VALUES (\'X\')',
      'UPDATE Customer SET Active = false',
      'DELETE FROM Customer',
      'DROP TABLE Customer',
      'TRUNCATE Customer',
      'CREATE TABLE Tmp (Id INT)',
      'ALTER TABLE Customer ADD COLUMN X INT',
      'GRANT SELECT ON Customer TO Public',
      'EXEC GetCustomers',
      'CALL GetCustomers()',
      'SELECT * FROM Customer UNION SELECT * FROM Vendor',
      'SELECT * INTO Tmp FROM Customer',
      'BEGIN; SELECT * FROM Customer; COMMIT',
      'LOCK Customer',
      'SELECT * FROM Customer; DELETE FROM Bill',
      "SELECT * FROM Customer -- comment",
      "SELECT * FROM Customer /* block */",
      'SELECT * FROM (SELECT * FROM Customer)',
      "SELECT EXEC('cmd') FROM Customer",
      "SELECT SHELL('cmd') FROM Customer",
      "SELECT SYSTEM('cmd') FROM Customer",
    ];
    for (const qbql of blocked) {
      expect(() => validateQbql(qbql)).toThrow();
      expect(() => validateQbqlSelectShape(qbql)).toThrow();
    }
  });

  it('all queries accepted by validateQbql also pass validateQbqlSelectShape when SELECT-shaped', () => {
    const accepted = [
      'SELECT * FROM Customer',
      'SELECT * FROM Invoice STARTPOSITION 1 MAXRESULTS 100',
      "SELECT * FROM Customer WHERE DisplayName = 'Acme'",
      "SELECT * FROM Customer WHERE Notes = 'a;b;c'",
      'SELECT * FROM Customer;',
      'select * from customer',
    ];
    for (const qbql of accepted) {
      expect(() => validateQbql(qbql)).not.toThrow();
      expect(() => validateQbqlSelectShape(qbql)).not.toThrow();
    }
  });
});
