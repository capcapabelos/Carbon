// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/mysqlInjectionGuard.ts — Fase 17.3 (lección 16.6 M.1 desde día 1)
//
// Single source of truth para el SQL injection guard de MySQL.
// Consumido por backend adapter + UI mirror — pattern paridad con
// `mssqlInjectionGuard.ts` (incorporado desde Fase 17.0, no como
// retrofit).
//
// Threat model
// ────────────
// MySQL `query:execute` permite SQL user-supplied parametrizado vía `?`.
// El guard es defense-in-depth contra:
//   · DDL accidental (DROP/TRUNCATE/CREATE/ALTER/RENAME)
//   · File access (5 vectors MySQL-specific): LOAD_FILE, INTO OUTFILE,
//     INTO DUMPFILE, LOAD DATA INFILE, LOAD XML INFILE
//   · Stored procedure abuse: CALL (incluye schema-qualified bypass —
//     lección 16.6 B.1 incorporada)
//   · Privilege escalation: GRANT/REVOKE
//   · Server control: SHUTDOWN/KILL/SET GLOBAL/SET PASSWORD
//   · Replication tampering: START/STOP SLAVE, RESET MASTER
//   · Multi-statement bypass: `;` mid-query (refuerzo de
//     `multipleStatements: false` connection-level)
//
// Diferenciadores vs Mssql (T-SQL)
// ────────────────────────────────
//   · Comment styles: 3 (--, #, /* */) vs 2 (--, /* */)
//   · String literals: 2 quote styles ('..' Y "..") vs 1 ('..)
//   · File access: LOAD_FILE/INTO OUTFILE/INTO DUMPFILE/LOAD DATA INFILE/
//     LOAD XML INFILE (5) vs OPENROWSET/OPENQUERY/OPENDATASOURCE/BULK
//     INSERT (4)
//   · Stored proc invocation: CALL vs EXEC sp_/xp_
//   · Lock primitives: LOCK TABLES / UNLOCK TABLES (DoS vector)
//
// Tokenizer-based guard
// ─────────────────────
// Audit Mssql 16.6 detectó regex blocklist es porous para malicia activa.
// MySQL inicia con regex similar (paridad pattern). Cross-service
// tokenizer/parser-based guard → Fase 18+ hardening (orthogonal a la
// elevación per-service).
//
// Fase 24.2 — AST tier (Layer 3) wired
// ─────────────────────────────────────
// node-sql-parser@^5 supporta `mysql` dialect — añadimos Layer 3 entre
// L2 (comments) y L4 (regex). Statement-type whitelist categorical,
// multi-statement detection via AST. Fail-soft: parse failures (HANDLER)
// caen a L4 regex (defense-in-depth, 0 gaps Fase 24.0 verified).
// ═══════════════════════════════════════════════════════════════════

import {
  AstValidationError,
  enforceStatementWhitelist,
  formatAstError,
  inspectDangerousFunctionCalls,
  parseAndValidate,
} from './sqlAstValidator';

/**
 * Regex con label human-readable. Se exporta el array para que ambos
 * adapters lo consuman idéntico — parity test garantiza el sync.
 */
export const SQL_DANGEROUS_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  // ── DDL — full families incluyendo MySQL-specific (EVENT/SERVER/etc.)
  { pattern: /\bDROP\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW|FUNCTION|PROCEDURE|TRIGGER|USER|EVENT|SERVER|TABLESPACE|ROLE|LOGFILE)\b/i,
    label: 'DROP' },
  { pattern: /\bTRUNCATE\b/i,
    label: 'TRUNCATE' },
  { pattern: /\bCREATE\s+(TEMPORARY\s+)?(TABLE|DATABASE|SCHEMA|INDEX|VIEW|FUNCTION|PROCEDURE|TRIGGER|USER|EVENT|SERVER|TABLESPACE|ROLE|LOGFILE)\b/i,
    label: 'CREATE' },
  { pattern: /\bALTER\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW|FUNCTION|PROCEDURE|TRIGGER|USER|EVENT|SERVER|TABLESPACE|ROLE|LOGFILE)\b/i,
    label: 'ALTER' },
  { pattern: /\bRENAME\s+(TABLE|USER)\b/i,
    label: 'RENAME' },

  // ── File access — MySQL-specific (5 vectors) ─────────────────
  // LOAD_FILE() returns content of a server-side file as string —
  // arbitrary local file read.
  { pattern: /\bLOAD_FILE\s*\(/i,                                label: 'LOAD_FILE' },
  // INTO OUTFILE / INTO DUMPFILE — write SELECT results to local file.
  { pattern: /\bINTO\s+(OUTFILE|DUMPFILE)\b/i,                   label: 'INTO OUTFILE/DUMPFILE' },
  // LOAD DATA INFILE / LOAD XML INFILE — read local file into table.
  // LOCAL keyword optional (different security context but still blocked).
  { pattern: /\bLOAD\s+(DATA|XML)\s+(LOCAL\s+)?INFILE\b/i,       label: 'LOAD DATA/XML INFILE' },

  // ── Stored procedure invocation (MySQL CALL) ─────────────────
  // Generalized for schema-qualified: `CALL dbname.procname()`,
  // `CALL `db`.`proc`(...)`, etc. Lección 16.6 B.1 desde día 1.
  // Note: ALL CALLs blocked, not just sp_/xp_ — MySQL doesn't reserve
  // those prefixes; system procs use names like `mysql.proc_*`.
  { pattern: /\bCALL\s+(?:[`\w$]+\s*\.)*\s*[`\w$]+\s*\(/i,        label: 'CALL stored procedure' },

  // ── Privilege management ────────────────────────────────────
  { pattern: /\bGRANT\s+/i,    label: 'GRANT' },
  { pattern: /\bREVOKE\s+/i,   label: 'REVOKE' },

  // ── Server / session control ────────────────────────────────
  // Fase 17.6 M.6 — added PERSIST/PERSIST_ONLY (MySQL 8.0+ persisted vars).
  { pattern: /\bSET\s+(GLOBAL|SESSION|PERSIST|PERSIST_ONLY|@@)/i, label: 'SET GLOBAL/SESSION/PERSIST' },
  { pattern: /\bSET\s+PASSWORD\b/i,           label: 'SET PASSWORD' },
  { pattern: /\bSHUTDOWN\b/i,                 label: 'SHUTDOWN' },
  { pattern: /\bKILL\b/i,                     label: 'KILL' },

  // ── Row-level access bypass — Fase 17.6 M.7 ─────────────────
  // HANDLER tab OPEN AS h; HANDLER h READ NEXT — bypasses optimizer/index
  // strategy, exposes row-level access patterns the adapter doesn't expect.
  // No requires `;` separator — single statement still grants raw access.
  { pattern: /\bHANDLER\s+/i,                 label: 'HANDLER' },

  // ── Replication tampering ──────────────────────────────────
  { pattern: /\b(START|STOP|RESET|CHANGE)\s+(SLAVE|MASTER|REPLICATION)\b/i, label: 'replication control' },

  // ── Locking (DoS vector) ───────────────────────────────────
  // Note: SELECT ... FOR UPDATE is legitimate transactional locking.
  // We only block bare LOCK TABLES / UNLOCK TABLES.
  { pattern: /\bLOCK\s+TABLES\b/i,   label: 'LOCK TABLES' },
  { pattern: /\bUNLOCK\s+TABLES\b/i, label: 'UNLOCK TABLES' },
];

/**
 * Comment markers blocked — 3 styles MySQL (vs 2 Mssql).
 * `#` is MySQL-specific line comment terminator.
 */
export const SQL_COMMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /--/,       // line comment (T-SQL + MySQL)
  /#/,        // line comment (MySQL-specific)
  /\/\*/,     // block comment open
  /\*\//,     // block comment close
];

/** Max query length — DoS prevention. */
export const SQL_QUERY_MAX_LENGTH = 100_000;

/**
 * Strip string literals para que `;` separator check no false-positive
 * sobre quoted strings. MySQL soporta 2 styles (a diferencia de Mssql 1):
 *   · `'...'` — single-quoted (estándar)
 *   · `"..."` — double-quoted (MySQL non-ANSI mode default)
 *   Ambos usan `''` / `""` doubling para escape.
 *
 * Note: backticks `` `...` `` son identifier syntax, no literal — no
 * stripping necesario.
 */
export function stripStringLiterals(sql: string): string {
  return sql
    .replace(/'(?:[^']|'')*'/g, "''")   // single-quoted
    .replace(/"(?:[^"]|"")*"/g, '""');  // double-quoted (MySQL non-ANSI)
}

/**
 * Validate user-supplied SQL contra DDL/control keywords + comments +
 * multi-statement separator. Throws Error con mensaje human-readable.
 *
 * 4-tier defense (Fase 24.2):
 *   L1 length cap → L2 comment markers → L3 AST tier (NEW) →
 *   L4 stripStringLiterals + regex blocklist → L5 `;` separator
 */
export function validateExecuteQuery(query: string): void {
  if (typeof query !== 'string' || query.trim().length === 0) {
    throw new Error('mysql query:execute: query string is required');
  }
  if (query.length > SQL_QUERY_MAX_LENGTH) {
    throw new Error(`mysql query:execute: query exceeds ${SQL_QUERY_MAX_LENGTH / 1000}K char limit`);
  }

  // Comment patterns (3 styles)
  for (const pattern of SQL_COMMENT_PATTERNS) {
    if (pattern.test(query)) {
      throw new Error(
        `mysql query:execute: comment markers ('--', '#', '/*', '*/') are not allowed in queries — ` +
        `they are common SQL injection vectors. Strip comments before binding.`,
      );
    }
  }

  // L3 AST tier — Fase 24.2
  // Parse + enforce statement-type whitelist + inspect dangerous fn calls.
  // Parse failures (HANDLER, exotic syntax) fall through to L4 regex
  // blocklist (defense-in-depth — regex catches what AST can't parse).
  const astResult = parseAndValidate(query, 'mysql');
  if (astResult.ok) {
    try {
      enforceStatementWhitelist(astResult.statementTypes, 'mysql');
      inspectDangerousFunctionCalls(astResult.ast, 'mysql');
    } catch (e) {
      if (e instanceof AstValidationError) {
        throw new Error(formatAstError('mysql query:execute', e));
      }
      throw e;
    }
  }

  // Statement separator `;` mid-query (allow only at end). Strip both
  // string literal styles first so quoted `;` don't false-positive.
  const stripped = stripStringLiterals(query).trim();
  const lastChar = stripped.charAt(stripped.length - 1);
  const withoutTrailingSemicolon = lastChar === ';' ? stripped.slice(0, -1) : stripped;
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error(
      `mysql query:execute: statement separator ';' is not allowed mid-query — ` +
      `multi-statement queries are blocked (multipleStatements:false enforced at connection level). ` +
      `Use a single SELECT/INSERT/UPDATE/DELETE.`,
    );
  }

  // DDL / control patterns
  for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
    if (pattern.test(query)) {
      throw new Error(
        `mysql query:execute: query contains blocked ${label} keyword. ` +
        `Allowed: SELECT, INSERT, UPDATE, DELETE, REPLACE, WITH (CTE). Blocked: DROP, ` +
        `TRUNCATE, CREATE, ALTER, RENAME, CALL stored proc, GRANT, REVOKE, SHUTDOWN, KILL, ` +
        `SET GLOBAL/SESSION/PASSWORD, replication control, LOCK/UNLOCK TABLES, file access ` +
        `(LOAD_FILE, INTO OUTFILE/DUMPFILE, LOAD DATA/XML INFILE).`,
      );
    }
  }
}
