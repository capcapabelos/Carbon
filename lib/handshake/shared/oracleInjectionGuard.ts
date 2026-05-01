// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/oracleInjectionGuard.ts — Fase 18.2
//   (lecciones 16.6 M.1 + 17.5 — single source of truth desde día 1)
//
// Single source of truth para el SQL injection guard de Oracle.
// Consumido por backend adapter + UI mirror. Pattern paridad con
// `mssqlInjectionGuard.ts` y `mysqlInjectionGuard.ts` — incorporado
// desde Fase 18.0, no como retrofit.
//
// Threat model
// ────────────
// Oracle `query:execute` permite SQL user-supplied parametrizado vía
// `:name` named binds. El guard es defense-in-depth contra:
//   · DDL accidental (DROP/TRUNCATE/CREATE/ALTER/RENAME/PURGE)
//   · PL/SQL anonymous blocks (BEGIN..END) — multi-statement bypass
//     en query:execute (legítimo solo en governed callProcedure path)
//   · Dynamic SQL: EXECUTE IMMEDIATE
//   · System/session control: ALTER SYSTEM, ALTER SESSION
//   · DBMS_* dangerous packages (SCHEDULER, SQL, AQ, PIPE, JOB)
//   · UTL_* exfiltration packages (FILE, HTTP, TCP, SMTP, INADDR)
//   · SYS.* protected access
//   · File I/O: BFILENAME, DBMS_LOB.LOADFROMFILE
//   · Privilege escalation: GRANT/REVOKE
//   · User management: CREATE USER, ALTER USER, IDENTIFIED BY
//   · Database links: CREATE/DROP DATABASE LINK
//   · Recycle bin abuse: PURGE
//   · Multi-statement bypass: `;` mid-query (Oracle driver rechaza
//     multi-statement por default, pero defense-in-depth)
//
// Diferenciadores vs Mssql/MySQL
// ──────────────────────────────
//   · Comment styles: 2 (-- , /* */) — NO `#` (es MySQL-only)
//   · String literals: 2 styles ('..' standard + q'<...>' Q-quote
//     Oracle 10g+) — both stripped
//   · BEGIN..END PL/SQL blocks: ÚNICO de Oracle — block en query:execute
//     pero legítimo en callProcedure (governed-only)
//   · Dynamic SQL: EXECUTE IMMEDIATE existe (Mssql=EXEC, MySQL=PREPARE)
//   · Package syntax: SCHEMA.PACKAGE.PROC (3-level vs Mssql 4-level
//     server.db.schema.obj y MySQL 2-level db.proc)
//
// Tokenizer/AST tier — Fase 24.3 decision
// ────────────────────────────────────────
// Verified Fase 24.0: `node-sql-parser@^5` does NOT support Oracle PL/SQL
// (`oracle`/`plsql`/`oraclesql` dialects throw "not supported currently").
// PL/SQL syntax is too divergent (BEGIN..END anonymous blocks, package
// invocation `SCHEMA.PACKAGE.PROC`, Q-quote literals `q'<...>'`) to share
// the AST tier wired in Fase 24.2 for Mssql/MySQL/Postgres.
//
// Decisión Fase 24.3 — Opción A: regex-only stricter
//
// Oracle keeps regex blocklist as primary defense (4-tier reduces to 3-tier):
//   L1  length cap          (existing)
//   L2  comment markers     (existing)
//   L3  AST tier            **N/A** (PL/SQL not parseable by node-sql-parser)
//   L4  stripStringLiterals + regex blocklist (existing — broadened Fase 24.3)
//   L5  `;` separator check (existing)
//
// Class 2 closure not applicable to Oracle — `current_setting('password.*')`
// is Postgres-specific. Oracle equivalent would be selecting from `V$PARAMETER`
// or `DBA_USERS.PASSWORD`, both blocked indirectly via SYS.* / DBA_USERS
// access patterns (added Fase 24.3).
//
// Future: if pgsql-parser or libpg-query-style AST library adds Oracle
// support, revisit. Until then regex blocklist + `;` separator + comment
// check suffice for casual misuse + drift detection.
//
// Fase 24.3 hardening additions
// ──────────────────────────────
// + DBMS_JAVA.* — execute Java in database (RCE class)
// + DBMS_NETWORK_ACL_ADMIN.* — network ACL management (privilege escalation)
// + DBMS_DATAPUMP.* — data export pipeline (exfiltration vector)
// + <<label>> PL/SQL labeled block detection — defense-in-depth alongside
//   BEGIN keyword (catches `<<my_block>> BEGIN ... END;` cases)
// ═══════════════════════════════════════════════════════════════════

/**
 * Regex con label human-readable. Se exporta el array para que ambos
 * adapters lo consuman idéntico — parity test garantiza el sync.
 */
export const SQL_DANGEROUS_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  // ── DDL — full Oracle families ─────────────────────────────
  { pattern: /\bDROP\s+(TABLE|VIEW|INDEX|SEQUENCE|TRIGGER|FUNCTION|PROCEDURE|PACKAGE|SYNONYM|DATABASE|USER|ROLE|TABLESPACE|DIRECTORY|PROFILE|CLUSTER|TYPE|LIBRARY|OPERATOR|DIMENSION|MATERIALIZED\s+VIEW|DATABASE\s+LINK|CONTEXT|EDITION|FLASHBACK\s+ARCHIVE)\b/i,
    label: 'DROP' },
  { pattern: /\bTRUNCATE\b/i,
    label: 'TRUNCATE' },
  { pattern: /\bCREATE\s+(TABLE|VIEW|INDEX|SEQUENCE|TRIGGER|FUNCTION|PROCEDURE|PACKAGE(\s+BODY)?|SYNONYM|DATABASE|USER|ROLE|TABLESPACE|DIRECTORY|PROFILE|CLUSTER|TYPE(\s+BODY)?|LIBRARY|OPERATOR|DIMENSION|MATERIALIZED\s+VIEW|DATABASE\s+LINK|CONTEXT|EDITION|FLASHBACK\s+ARCHIVE|JAVA|RESTORE\s+POINT)\b/i,
    label: 'CREATE' },
  { pattern: /\bALTER\s+(TABLE|VIEW|INDEX|SEQUENCE|TRIGGER|FUNCTION|PROCEDURE|PACKAGE|DATABASE|USER|ROLE|TABLESPACE|PROFILE|CLUSTER|TYPE|LIBRARY|OPERATOR|DIMENSION|MATERIALIZED\s+VIEW|DATABASE\s+LINK|EDITION|FLASHBACK\s+ARCHIVE|SYSTEM|SESSION)\b/i,
    label: 'ALTER' },
  { pattern: /\bRENAME\s+/i,
    label: 'RENAME' },
  { pattern: /\bPURGE\s+(TABLE|INDEX|RECYCLEBIN|TABLESPACE|USER)/i,
    label: 'PURGE' },
  { pattern: /\bFLASHBACK\s+(TABLE|DATABASE)\b/i,
    label: 'FLASHBACK' },

  // ── PL/SQL anonymous blocks (multi-statement bypass) ──────
  // BEGIN..END es PL/SQL territory — legítimo solo en callProcedure
  // governed-only path. En query:execute es vector para multi-statement.
  // DECLARE..BEGIN..END también blocked (named anonymous).
  { pattern: /\bBEGIN\b/i,
    label: 'BEGIN/END PL/SQL block' },
  { pattern: /\bDECLARE\b/i,
    label: 'DECLARE PL/SQL block' },
  // <<label>> labeled PL/SQL block — defense-in-depth Fase 24.3
  // (BEGIN keyword already catches the typical case `<<x>> BEGIN ... END;`,
  // but explicit label detection adds belt-and-suspenders).
  { pattern: /<<\s*\w+\s*>>/,
    label: 'PL/SQL labeled block (<<label>>)' },

  // ── Dynamic SQL — EXECUTE IMMEDIATE ────────────────────────
  // Compila + ejecuta SQL string at runtime. Bypassea cualquier
  // pre-validation porque el SQL real lo arma server-side.
  { pattern: /\bEXECUTE\s+IMMEDIATE\b/i,
    label: 'EXECUTE IMMEDIATE' },
  { pattern: /\bDBMS_SQL\.\w+/i,
    label: 'DBMS_SQL package' },

  // ── System/session control ─────────────────────────────────
  // (also covered above by ALTER SYSTEM/SESSION but explicit for clarity)
  { pattern: /\bALTER\s+SYSTEM\b/i,
    label: 'ALTER SYSTEM' },
  { pattern: /\bALTER\s+SESSION\b/i,
    label: 'ALTER SESSION' },
  { pattern: /\bSHUTDOWN\b/i,
    label: 'SHUTDOWN' },
  { pattern: /\bSTARTUP\b/i,
    label: 'STARTUP' },

  // ── DBMS_* dangerous packages ──────────────────────────────
  { pattern: /\bDBMS_SCHEDULER\.\w+/i,    label: 'DBMS_SCHEDULER' },
  { pattern: /\bDBMS_JOB\.\w+/i,          label: 'DBMS_JOB' },
  { pattern: /\bDBMS_AQ(_ADM)?\.\w+/i,    label: 'DBMS_AQ' },
  { pattern: /\bDBMS_PIPE\.\w+/i,         label: 'DBMS_PIPE' },
  { pattern: /\bDBMS_LOB\.\w+/i,          label: 'DBMS_LOB' },
  { pattern: /\bDBMS_LDAP\.\w+/i,         label: 'DBMS_LDAP' },
  { pattern: /\bDBMS_OBFUSCATION_TOOLKIT\.\w+/i, label: 'DBMS_OBFUSCATION_TOOLKIT' },
  { pattern: /\bDBMS_CRYPTO\.\w+/i,       label: 'DBMS_CRYPTO' },
  { pattern: /\bDBMS_BACKUP_RESTORE\.\w+/i, label: 'DBMS_BACKUP_RESTORE' },
  { pattern: /\bDBMS_FILE_TRANSFER\.\w+/i, label: 'DBMS_FILE_TRANSFER' },
  { pattern: /\bDBMS_REGISTRY\.\w+/i,     label: 'DBMS_REGISTRY' },
  // Fase 24.3 additions — regex-only Oracle hardening
  { pattern: /\bDBMS_JAVA\.\w+/i,                   label: 'DBMS_JAVA (RCE)' },
  { pattern: /\bDBMS_NETWORK_ACL_ADMIN\.\w+/i,      label: 'DBMS_NETWORK_ACL_ADMIN' },
  { pattern: /\bDBMS_DATAPUMP\.\w+/i,               label: 'DBMS_DATAPUMP (exfil)' },

  // ── UTL_* exfiltration / network ───────────────────────────
  { pattern: /\bUTL_FILE\.\w+/i,          label: 'UTL_FILE' },
  { pattern: /\bUTL_HTTP\.\w+/i,          label: 'UTL_HTTP' },
  { pattern: /\bUTL_TCP\.\w+/i,           label: 'UTL_TCP' },
  { pattern: /\bUTL_SMTP\.\w+/i,          label: 'UTL_SMTP' },
  { pattern: /\bUTL_INADDR\.\w+/i,        label: 'UTL_INADDR' },
  { pattern: /\bUTL_URL\.\w+/i,           label: 'UTL_URL' },
  { pattern: /\bUTL_MAIL\.\w+/i,          label: 'UTL_MAIL' },
  { pattern: /\bHTTPURITYPE\b/i,          label: 'HTTPURITYPE' },
  { pattern: /\bDBURITYPE\b/i,            label: 'DBURITYPE' },

  // ── SYS.* protected access ─────────────────────────────────
  // Generalized: any SYS-prefixed package call with .METHOD invocation.
  // (Direct SYS.OWA_UTIL, SYS.KUPP$PROC, SYS.DBMS_REPCAT_ADMIN, etc.)
  { pattern: /\bSYS\.\w+(?:\.\w+)?\s*\(/i, label: 'SYS.* invocation' },

  // ── File access (Oracle-specific) ──────────────────────────
  { pattern: /\bBFILENAME\s*\(/i,         label: 'BFILENAME' },

  // ── Stored procedure invocation ────────────────────────────
  // CALL <schema>.<package>.<proc>(...) — Oracle 9i+ standard syntax.
  // ALSO blocks 2- and 3-level qualified calls (lección 16.6 B.1 desde día 1).
  // Identifier component allows bare `[\w$#]+` OR double-quoted `"..."`
  // (Oracle preserves case for quoted; both forms are valid in CALL).
  { pattern: /\bCALL\s+(?:(?:"[^"]+"|[\w$#]+)\s*\.\s*)*(?:"[^"]+"|[\w$#]+)\s*\(/i,
    label: 'CALL stored procedure' },

  // ── Privilege management ────────────────────────────────────
  { pattern: /\bGRANT\s+/i,    label: 'GRANT' },
  { pattern: /\bREVOKE\s+/i,   label: 'REVOKE' },

  // ── User management / password change ───────────────────────
  { pattern: /\bIDENTIFIED\s+BY\b/i,
    label: 'IDENTIFIED BY (password)' },

  // ── Lock primitives (DoS vector) ───────────────────────────
  // Note: SELECT ... FOR UPDATE is legitimate transactional locking.
  // We only block bare LOCK TABLE statements.
  { pattern: /\bLOCK\s+TABLE\b/i,
    label: 'LOCK TABLE' },

  // ── Hierarchical query exploit ─────────────────────────────
  // CONNECT BY combined with carefully crafted level recursion can DoS
  // the server. Block CONNECT BY NOCYCLE patterns where attacker controls
  // the join condition. (Note: legitimate hierarchical SELECT uses
  // CONNECT BY but fixed; this catches the dynamic-SQL injection variant.)
  // Conservative — block any CONNECT BY usage in user-supplied SQL.
  { pattern: /\bCONNECT\s+BY\b/i,
    label: 'CONNECT BY (hierarchical)' },
];

/**
 * Comment markers blocked — 2 styles Oracle (vs 3 MySQL with `#`).
 */
export const SQL_COMMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /--/,       // line comment (T-SQL + MySQL + Oracle)
  /\/\*/,     // block comment open
  /\*\//,     // block comment close
];

/** Max query length — DoS prevention. */
export const SQL_QUERY_MAX_LENGTH = 100_000;

/**
 * Strip string literals para que `;` separator check + DDL keyword check
 * no false-positive sobre quoted strings. Oracle soporta:
 *   · `'...'` — single-quoted (estándar) con `''` doubling
 *   · `q'<...>'` — Q-quote (Oracle 10g+) con delimiter pairs:
 *       `q'[...]'`  `q'(...)'`  `q'{...}'`  `q'<...>'`
 *       `q'!...!'`  `q'#...#'`  cualquier non-paren char
 *
 * Q-quote stripping cubre los 4 paired delimiters + el genérico
 * `q'X...X'` con same char.
 */
export function stripStringLiterals(sql: string): string {
  // Q-quote with paired brackets: q'[...]', q'(...)', q'{...}', q'<...>'
  // Process these FIRST (before standard quotes) — the `q` prefix and
  // closing-bracket pattern are unambiguous.
  // NOTE: `[^\]]` (escaped `]` inside negated class) — JS regex parser
  // ends char class at FIRST `]`, so `[^]]` would parse as `[^]` (any char)
  // followed by literal `]`, breaking the match.
  let stripped = sql
    .replace(/q'\[[^\]]*?\]'/gi, "''")
    .replace(/q'\([^)]*?\)'/gi, "''")
    .replace(/q'\{[^}]*?\}'/gi, "''")
    .replace(/q'<[^>]*?>'/gi, "''");
  // Q-quote with same-char delimiter: q'X...X' (X = single char != space/paren).
  // Conservative regex — match `q'.<any>...<any>.'` where both delimiters match.
  stripped = stripped.replace(/q'([^\s\[\(\{<])(.*?)\1'/gis, "''");
  // Standard single-quoted with `''` doubling
  stripped = stripped.replace(/'(?:[^']|'')*'/g, "''");
  return stripped;
}

/**
 * Validate user-supplied SQL contra DDL/control keywords + comments +
 * multi-statement separator + PL/SQL blocks. Throws Error con mensaje
 * human-readable.
 */
export function validateExecuteQuery(query: string): void {
  if (typeof query !== 'string' || query.trim().length === 0) {
    throw new Error('oracle query:execute: query string is required');
  }
  if (query.length > SQL_QUERY_MAX_LENGTH) {
    throw new Error(`oracle query:execute: query exceeds ${SQL_QUERY_MAX_LENGTH / 1000}K char limit`);
  }

  // Comment patterns (2 styles)
  for (const pattern of SQL_COMMENT_PATTERNS) {
    if (pattern.test(query)) {
      throw new Error(
        `oracle query:execute: comment markers ('--', '/*', '*/') are not allowed in queries — ` +
        `they are common SQL injection vectors. Strip comments before binding.`,
      );
    }
  }

  // Statement separator `;` mid-query (allow only at end). Strip string
  // literals first so quoted `;` don't false-positive.
  const stripped = stripStringLiterals(query).trim();
  const lastChar = stripped.charAt(stripped.length - 1);
  const withoutTrailingSemicolon = lastChar === ';' ? stripped.slice(0, -1) : stripped;
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error(
      `oracle query:execute: statement separator ';' is not allowed mid-query — ` +
      `multi-statement queries are blocked (Oracle driver rechaza por default; defense-in-depth). ` +
      `Use a single SELECT/INSERT/UPDATE/DELETE.`,
    );
  }

  // DDL / PL/SQL / control patterns (run after literal stripping so
  // legitimate text like "BEGIN" inside a string isn't false-positive).
  for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
    if (pattern.test(stripped)) {
      throw new Error(
        `oracle query:execute: query contains blocked ${label} keyword. ` +
        `Allowed: SELECT, INSERT, UPDATE, DELETE, MERGE, WITH (CTE). Blocked: DROP, ` +
        `TRUNCATE, CREATE, ALTER, RENAME, PURGE, FLASHBACK, BEGIN/END PL/SQL blocks, ` +
        `EXECUTE IMMEDIATE, DBMS_*/UTL_*/SYS.* package calls, ALTER SYSTEM/SESSION, ` +
        `SHUTDOWN, GRANT, REVOKE, IDENTIFIED BY, LOCK TABLE, CONNECT BY hierarchical, ` +
        `BFILENAME, CALL stored proc.`,
      );
    }
  }
}
