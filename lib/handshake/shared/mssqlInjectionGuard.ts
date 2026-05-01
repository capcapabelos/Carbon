// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/mssqlInjectionGuard.ts — Fase 16.6 (mini-hardening)
//
// Single source of truth para el SQL injection guard de Microsoft SQL.
// Consumido por ambos adapters (backend + UI mirror) — fix audit M.1
// (drift gap entre las dos capas).
//
// Threat model
// ────────────
// `query:execute` es contract `inbound` con SQL user-supplied. El guard
// es defense-in-depth contra mistakes accidentales (user pega query con
// DDL) + mitigación contra abuse activo (RCE via xp_cmdshell, file
// exfiltration via OPENROWSET, OLE Automation via sp_OACreate, etc.).
//
// NO es un sandbox completo — la responsabilidad final del SQL execution
// recae en el contract governance + permisos de la credencial SQL Server.
//
// Bypass classes addressed (Fase 16.6)
// ─────────────────────────────────────
//   B.1: schema-qualified `sp_/xp_` invocation
//        `EXEC dbo.sp_executesql`, `EXEC master..xp_cmdshell`,
//        `EXECUTE [dbo].[sp_executesql]` — ahora bloqueados via
//        regex generalizada con qualifier prefix optional.
//
//   B.2: `OPENROWSET` / `OPENQUERY` / `OPENDATASOURCE` / `BULK INSERT`
//        Ad-hoc remote connections (data exfiltration), arbitrary local
//        file reads (`OPENROWSET BULK SINGLE_CLOB`), `BULK INSERT`
//        (read-from-file). Añadidos al blocklist.
//
// Fase 24.2 — AST tier (Layer 3) wired
// ─────────────────────────────────────
// node-sql-parser@^5 supporta `transactsql` dialect — añadimos Layer 3
// entre L2 (comments) y L4 (regex). Statement-type whitelist categorical,
// multi-statement detection via AST. Fail-soft: parse failures (EXEC
// sp_/xp_, BULK INSERT) caen a L4 regex (defense-in-depth — verified
// Fase 24.0 coverage matrix, 0 gaps).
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
  // ── DDL ─────────────────────────────────────────────────────
  { pattern: /\bDROP\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW|FUNCTION|PROCEDURE|TRIGGER|USER|LOGIN)\b/i, label: 'DROP' },
  { pattern: /\bTRUNCATE\s+TABLE\b/i,                                                                label: 'TRUNCATE' },
  { pattern: /\bCREATE\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW|FUNCTION|PROCEDURE|TRIGGER|USER|LOGIN)\b/i, label: 'CREATE' },
  { pattern: /\bALTER\s+(TABLE|DATABASE|SCHEMA|INDEX|VIEW|FUNCTION|PROCEDURE|TRIGGER|USER|LOGIN)\b/i,  label: 'ALTER' },

  // ── Dynamic SQL / OS shell — Fase 16.6 B.1 fix ──────────────
  // Generalizada para capturar schema-qualified invocations:
  //   EXEC dbo.sp_executesql
  //   EXEC master.dbo.xp_cmdshell
  //   EXEC master..xp_cmdshell           (empty schema)
  //   EXEC [dbo].[sp_executesql]
  //   EXECUTE [master]..[xp_cmdshell]
  //
  // Pattern decomposed:
  //   \bEXEC(?:UTE)?\s+         → EXEC or EXECUTE + whitespace
  //   (?:\[?[\w@#$]*\]?\s*\.)*  → zero or more qualifiers like
  //                                'dbo.', '[master].', 'master.', '[X]..'
  //   \s*\[?                    → optional whitespace + optional '['
  //   (?:sp_|xp_)               → the system procedure prefix
  { pattern: /\bEXEC(?:UTE)?\s+(?:\[?[\w@#$]*\]?\s*\.)*\s*\[?(?:sp_|xp_)/i, label: 'EXEC sp_/xp_' },

  // ── Remote / file access — Fase 16.6 B.2 fix ────────────────
  // OPENROWSET enables ad-hoc connections to remote servers + arbitrary
  // file reads (`BULK ... SINGLE_CLOB`). OPENQUERY runs queries on linked
  // servers. OPENDATASOURCE is the inline equivalent. BULK INSERT reads
  // local files into tables.
  { pattern: /\bOPEN(?:ROWSET|QUERY|DATASOURCE)\b/i, label: 'OPENROWSET/OPENQUERY/OPENDATASOURCE' },
  { pattern: /\bBULK\s+INSERT\b/i,                    label: 'BULK INSERT' },

  // ── Permissions / privilege ─────────────────────────────────
  { pattern: /\bGRANT\s+/i,                                                                            label: 'GRANT' },
  { pattern: /\bREVOKE\s+/i,                                                                           label: 'REVOKE' },
  { pattern: /\bDENY\s+/i,                                                                             label: 'DENY' },

  // ── Backup / restore (data exfiltration vectors) ────────────
  { pattern: /\bBACKUP\s+(DATABASE|LOG)\b/i,                                                           label: 'BACKUP' },
  { pattern: /\bRESTORE\s+(DATABASE|LOG)\b/i,                                                          label: 'RESTORE' },

  // ── Server control / diagnostics ────────────────────────────
  { pattern: /\bDBCC\b/i,                                                                              label: 'DBCC' },
  { pattern: /\bSHUTDOWN\b/i,                                                                          label: 'SHUTDOWN' },
  { pattern: /\bKILL\b/i,                                                                              label: 'KILL' },
];

/**
 * Comment markers blocked — common SQL injection vectors. Strip al SQL
 * legitimate queries rarely necesitan comments at this layer.
 */
export const SQL_COMMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /--/,        // line comment
  /\/\*/,      // block comment open
  /\*\//,      // block comment close
];

/** Max query length — prevents DoS via huge query strings. */
export const SQL_QUERY_MAX_LENGTH = 100_000;

/**
 * Strip string literals (single-quoted) before checking for `;` separator
 * — un literal `'a;b'` es válido, un `;` mid-statement es no.
 */
export function stripStringLiterals(sql: string): string {
  return sql.replace(/'(?:[^']|'')*'/g, "''");
}

/**
 * Validate user-supplied SQL contra DDL/control keywords + comments +
 * multi-statement separator. Throws Error con mensaje human-readable
 * en cada rejection — same message shape backend ↔ UI.
 *
 * 4-tier defense (Fase 24.2):
 *   L1 length cap → L2 comment markers → L3 AST tier (NEW) →
 *   L4 stripStringLiterals + regex blocklist → L5 `;` separator
 */
export function validateExecuteQuery(query: string): void {
  if (typeof query !== 'string' || query.trim().length === 0) {
    throw new Error('mssql query:execute: query string is required');
  }
  if (query.length > SQL_QUERY_MAX_LENGTH) {
    throw new Error(`mssql query:execute: query exceeds ${SQL_QUERY_MAX_LENGTH / 1000}K char limit`);
  }

  // Comment patterns
  for (const pattern of SQL_COMMENT_PATTERNS) {
    if (pattern.test(query)) {
      throw new Error(
        `mssql query:execute: comment markers ('--', '/*', '*/') are not allowed in queries — ` +
        `they are common SQL injection vectors. Strip comments before binding.`,
      );
    }
  }

  // L3 AST tier — Fase 24.2
  // Parse + enforce statement-type whitelist + inspect dangerous fn calls.
  // Parse failures (EXEC sp_/xp_, BULK INSERT — T-SQL extensions not in
  // node-sql-parser grammar) fall through to L4 regex blocklist
  // (defense-in-depth — regex catches B.1/B.2 cleanly).
  const astResult = parseAndValidate(query, 'mssql');
  if (astResult.ok) {
    try {
      enforceStatementWhitelist(astResult.statementTypes, 'mssql');
      inspectDangerousFunctionCalls(astResult.ast, 'mssql');
    } catch (e) {
      if (e instanceof AstValidationError) {
        throw new Error(formatAstError('mssql query:execute', e));
      }
      throw e;
    }
  }

  // Statement separator `;` — block when present mid-query (allow only
  // at end of trimmed query). Strip string literals first so quoted `;`
  // don't false-positive.
  const stripped = stripStringLiterals(query).trim();
  const lastChar = stripped.charAt(stripped.length - 1);
  const withoutTrailingSemicolon = lastChar === ';' ? stripped.slice(0, -1) : stripped;
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error(
      `mssql query:execute: statement separator ';' is not allowed mid-query — ` +
      `multi-statement queries are blocked. Use a single SELECT/INSERT/UPDATE/DELETE.`,
    );
  }

  // DDL / control patterns
  for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
    if (pattern.test(query)) {
      throw new Error(
        `mssql query:execute: query contains blocked ${label} keyword. ` +
        `Allowed: SELECT, INSERT, UPDATE, DELETE, MERGE, WITH (CTE). Blocked: DROP, ` +
        `TRUNCATE, CREATE, ALTER, EXEC sp_/xp_ (incl. schema-qualified), GRANT, ` +
        `REVOKE, BACKUP, RESTORE, DBCC, SHUTDOWN, KILL, OPENROWSET/OPENQUERY/` +
        `OPENDATASOURCE, BULK INSERT.`,
      );
    }
  }
}
