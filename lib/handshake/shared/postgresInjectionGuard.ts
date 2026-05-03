// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/postgresInjectionGuard.ts — Fase 19.2
//   (lecciones 16.6 M.1 + 17.5 + 18.5 — single source desde día 1)
//
// Single source of truth para el SQL injection guard de PostgreSQL.
// Consumido por backend adapter + UI mirror. Pattern paridad con
// `oracleInjectionGuard.ts` — incorporado desde Fase 19.0, no como
// retrofit.
//
// Threat model — diferenciador CRITICAL vs Oracle/MySQL/Mssql
// ──────────────────────────────────────────────────────────
// pg driver PERMITE multi-statement por default (`client.query("a; b")`
// runs ambas statements). NO existe equivalente a MySQL `multipleStatements:
// false` ni rejection driver-level como Oracle/Mssql. **Multi-statement
// `;` mid-query es la única defensa** — fortalecida en este guard.
//
// Otras categorías Postgres-specific:
//   · `COPY ... PROGRAM '<cmd>'` — arbitrary command execution (RCE pre-superuser)
//   · `COPY ... FROM/TO '<path>'` — file I/O
//   · `pg_read_file`, `pg_read_binary_file`, `pg_ls_dir`, `pg_stat_file`
//   · `lo_*` large object functions (file I/O variant)
//   · `dblink*` family — network exfiltration via foreign DB connect
//   · `CREATE FOREIGN TABLE`, `CREATE FOREIGN DATA WRAPPER`
//   · `CREATE EXTENSION` — load native code (e.g. plperlu, plpython3u → RCE)
//   · `pg_advisory_lock*` (DoS via session locks)
//   · `pg_sleep` (DoS)
//   · `pg_terminate_backend`, `pg_cancel_backend`
//   · `DO $$ BEGIN ... END $$;` — anonymous PL/pgSQL blocks
//   · `EXECUTE '<dyn>'` (PL/pgSQL dynamic SQL)
//   · `CREATE FUNCTION ... LANGUAGE plperlu/plpython3u/plsh/plr` (untrusted)
//   · `REINDEX CONCURRENTLY` / `CREATE INDEX CONCURRENTLY` (DoS abuse)
//
// Diferenciadores vs Mssql/MySQL/Oracle
// ────────────────────────────────────
//   · Comment styles: 2 (--, /* */) — NO `#` (es MySQL-only)
//   · String literals: 3 styles
//       · `'...'` standard con `''` doubling
//       · `$$tag$$ ... $$tag$$` dollar-quoted (NO escape needed inside)
//       · `E'...'` escape string with backslash escapes (PG-specific)
//   · Multi-statement: ALLOWED by driver default — guard mandatory
//   · Identifier escape: `"name"` case-preserved (vs Oracle uppercase)
//   · `RETURNING <col>` clause is legitimate INSERT/UPDATE/DELETE — must
//     NOT block (vs SELECT-only restrictions in some guards)
//
// Fase 19.5 expansion
// ───────────────────
// Test suite exhaustivo (~150+ tests) + tokenizer-bypass docs +
// parity test backend↔UI vienen en Fase 19.5. Este module ya es
// production-grade en 19.2.
//
// Fase 24.2 — AST tier (Layer 3) wired
// ─────────────────────────────────────
// Pre-Fase 24, regex blocklist (L4) + `;` separator (L5) era la única
// estructural defense. Fase 24.2 añade Layer 3 entre L2 (comments) y
// L4 (regex): `parseAndValidate` + `enforceStatementWhitelist` +
// `inspectDangerousFunctionCalls`. Beneficios:
//   · Statement-type whitelist categorical (replaces ~15 DDL regex pat)
//   · Class 2 closure: current_setting('password.*') ahora caught
//     vía AST function-arg inspection BEFORE stripStringLiterals
//   · Multi-statement detection via AST array.length > 1 (cleaner)
//
// Fail-soft: si AST parse fails (Postgres extension syntax — COPY..PROGRAM,
// DO blocks, ALTER SYSTEM, VACUUM, REINDEX), L3 NO throws — caller falls
// through a L4 regex blocklist (defense-in-depth, parse failure ≠
// security failure). Verified Fase 24.0 coverage matrix — 0 gaps.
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
 * adapters (backend + UI) lo consuman idéntico — parity test garantiza
 * el sync.
 */
export const SQL_DANGEROUS_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  // ── DDL — full Postgres families ─────────────────────────────
  { pattern: /\bDROP\s+(TABLE|VIEW|MATERIALIZED\s+VIEW|INDEX|SEQUENCE|TRIGGER|FUNCTION|PROCEDURE|DATABASE|SCHEMA|USER|ROLE|TABLESPACE|TYPE|DOMAIN|EXTENSION|FOREIGN\s+TABLE|FOREIGN\s+DATA\s+WRAPPER|SERVER|PUBLICATION|SUBSCRIPTION|RULE|CAST|AGGREGATE|OPERATOR|LANGUAGE|TEXT\s+SEARCH|EVENT\s+TRIGGER|POLICY|COLLATION)\b/i,
    label: 'DROP' },
  { pattern: /\bTRUNCATE\b/i,
    label: 'TRUNCATE' },
  { pattern: /\bCREATE\s+(TABLE|VIEW|MATERIALIZED\s+VIEW|INDEX|SEQUENCE|TRIGGER|FUNCTION|PROCEDURE|DATABASE|SCHEMA|USER|ROLE|TABLESPACE|TYPE|DOMAIN|EXTENSION|FOREIGN\s+TABLE|FOREIGN\s+DATA\s+WRAPPER|SERVER|PUBLICATION|SUBSCRIPTION|RULE|CAST|AGGREGATE|OPERATOR|LANGUAGE|TEXT\s+SEARCH|EVENT\s+TRIGGER|POLICY|COLLATION|TEMP\s+TABLE|TEMPORARY\s+TABLE|UNLOGGED\s+TABLE)\b/i,
    label: 'CREATE' },
  { pattern: /\bALTER\s+(TABLE|VIEW|MATERIALIZED\s+VIEW|INDEX|SEQUENCE|TRIGGER|FUNCTION|PROCEDURE|DATABASE|SCHEMA|USER|ROLE|TABLESPACE|TYPE|DOMAIN|EXTENSION|FOREIGN\s+TABLE|SERVER|PUBLICATION|SUBSCRIPTION|RULE|AGGREGATE|OPERATOR|LANGUAGE|EVENT\s+TRIGGER|POLICY|COLLATION|SYSTEM|DEFAULT\s+PRIVILEGES|LARGE\s+OBJECT)\b/i,
    label: 'ALTER' },
  { pattern: /\bRENAME\s+/i,
    label: 'RENAME' },

  // ── COPY (CRITICAL — RCE + file I/O) ─────────────────────────
  // COPY ... FROM PROGRAM '<cmd>' es arbitrary command execution.
  // COPY ... FROM/TO '<file>' es file I/O. Ambos blocked.
  { pattern: /\bCOPY\b[^;]*\bFROM\s+PROGRAM\b/i,
    label: 'COPY FROM PROGRAM (RCE)' },
  { pattern: /\bCOPY\b[^;]*\bTO\s+PROGRAM\b/i,
    label: 'COPY TO PROGRAM (RCE)' },
  { pattern: /\bCOPY\b[^;]*\b(FROM|TO)\s+'/i,
    label: 'COPY FROM/TO file (file I/O)' },

  // ── PL/pgSQL anonymous blocks (multi-statement bypass) ─────
  // DO $$ BEGIN ... END $$;
  // DO 'BEGIN ... END';
  // DO LANGUAGE plpgsql $$...$$;
  // After stripStringLiterals, dollar-quoted body becomes ''. Pattern
  // matches BOTH raw `DO $...` and post-stripped `DO ''`.
  { pattern: /\bDO\s+(?:LANGUAGE\s+\w+\s+)?(?:'|\$)/i,
    label: 'DO anonymous block' },
  // EXECUTE '<dynamic SQL>' inside PL/pgSQL functions.
  // Negative lookahead: skip legitimate `EXECUTE FUNCTION/PROCEDURE` calls.
  // Word boundary `\b` after FUNCTION/PROCEDURE prevents accidentally
  // skipping things like EXECUTE FUNCTIONALITY (not a real keyword).
  { pattern: /\bEXECUTE\s+(?!FUNCTION\b|PROCEDURE\b)\S/i,
    label: 'EXECUTE dynamic SQL' },

  // ── pg_* dangerous functions ─────────────────────────────────
  { pattern: /\bpg_read_file\s*\(/i,        label: 'pg_read_file' },
  { pattern: /\bpg_read_binary_file\s*\(/i, label: 'pg_read_binary_file' },
  { pattern: /\bpg_ls_dir\s*\(/i,           label: 'pg_ls_dir' },
  { pattern: /\bpg_stat_file\s*\(/i,        label: 'pg_stat_file' },
  { pattern: /\bpg_sleep\s*\(/i,            label: 'pg_sleep (DoS)' },
  { pattern: /\bpg_advisory_(xact_)?lock(_shared)?\s*\(/i, label: 'pg_advisory_lock' },
  { pattern: /\bpg_terminate_backend\s*\(/i, label: 'pg_terminate_backend' },
  { pattern: /\bpg_cancel_backend\s*\(/i,    label: 'pg_cancel_backend' },
  { pattern: /\bpg_reload_conf\s*\(/i,       label: 'pg_reload_conf' },

  // ── lo_* large object functions (file I/O variant) ─────────
  { pattern: /\blo_(import|export|create|unlink|read|write|open|close)\s*\(/i,
    label: 'lo_* large object' },

  // ── dblink family (network exfiltration) ────────────────────
  { pattern: /\bdblink(_exec|_connect|_send_query|_get_result|_open|_fetch|_close)?\s*\(/i,
    label: 'dblink (network exfil)' },

  // ── Foreign data wrappers (network access) ─────────────────
  { pattern: /\bCREATE\s+FOREIGN\s+TABLE\b/i,
    label: 'CREATE FOREIGN TABLE' },
  { pattern: /\bCREATE\s+FOREIGN\s+DATA\s+WRAPPER\b/i,
    label: 'CREATE FOREIGN DATA WRAPPER' },
  { pattern: /\bCREATE\s+SERVER\b/i,
    label: 'CREATE SERVER' },

  // ── Extensions (RCE via untrusted languages) ────────────────
  { pattern: /\bCREATE\s+EXTENSION\b/i,
    label: 'CREATE EXTENSION' },
  { pattern: /\bCREATE\s+(OR\s+REPLACE\s+)?(FUNCTION|PROCEDURE)\b[^;]*\bLANGUAGE\s+(plperlu|plpython3u|plpython2u|plr|plsh|pltcl|plv8|c)\b/i,
    label: 'untrusted language function' },

  // ── Privilege management ────────────────────────────────────
  { pattern: /\bGRANT\s+/i,    label: 'GRANT' },
  { pattern: /\bREVOKE\s+/i,   label: 'REVOKE' },
  { pattern: /\bSET\s+ROLE\s+/i, label: 'SET ROLE' },
  { pattern: /\bRESET\s+ROLE\b/i, label: 'RESET ROLE' },

  // ── User management / password change ───────────────────────
  { pattern: /\b(WITH\s+)?PASSWORD\s+'/i,
    label: 'PASSWORD literal (role creation/modification)' },

  // ── Concurrent index ops (DoS abuse) ────────────────────────
  // Covers: CREATE [UNIQUE] INDEX CONCURRENTLY, REINDEX INDEX/TABLE/SCHEMA/
  // DATABASE/SYSTEM CONCURRENTLY (the latter forms PG12+).
  { pattern: /\b(CREATE\s+(?:UNIQUE\s+)?INDEX|REINDEX\s+(?:INDEX|TABLE|SCHEMA|SYSTEM|DATABASE))\s+CONCURRENTLY\b/i,
    label: 'INDEX CONCURRENTLY (DoS)' },

  // ── System control ──────────────────────────────────────────
  { pattern: /\bALTER\s+SYSTEM\b/i,
    label: 'ALTER SYSTEM' },

  // ── Lock / VACUUM (DoS vector) ──────────────────────────────
  // LOCK [TABLE] <name>[, <name>...] IN <mode> MODE — supports multi-table
  // and TABLE keyword optional. Match LOCK followed by anything until IN <mode>.
  { pattern: /\bLOCK\s+(?:TABLE\s+)?[\w".,\s]+?\bIN\s+(?:ACCESS\s+EXCLUSIVE|EXCLUSIVE|ROW\s+EXCLUSIVE|ROW\s+SHARE|SHARE\s+ROW\s+EXCLUSIVE|SHARE\s+UPDATE\s+EXCLUSIVE|SHARE)/i,
    label: 'LOCK TABLE IN MODE' },
  // VACUUM FULL — supports both `VACUUM FULL t` and `VACUUM (FULL[, ...]) t` syntax (PG9.0+).
  { pattern: /\bVACUUM\s*(?:\([^)]*?\b(?:FULL|FREEZE)\b|\b(?:FULL|FREEZE)\b)/i,
    label: 'VACUUM FULL/FREEZE' },

  // ── Security functions (read passwords from pg_authid) ──────
  { pattern: /\bpg_authid\b/i,
    label: 'pg_authid (password hash exposure)' },
  // NOTE: current_setting('password.*') access is a known regex blocklist
  // limit — string literal stripping removes the password content before
  // the keyword check runs. Documented in tokenizer-bypass section of
  // postgresInjectionGuard.test.ts and resolved in Fase 20+ tokenizer-based
  // hardening (cross-service).
];

/**
 * Comment markers blocked — 2 styles Postgres (vs 3 MySQL with `#`).
 */
export const SQL_COMMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /--/,       // line comment
  /\/\*/,     // block comment open
  /\*\//,     // block comment close
];

/** Max query length — DoS prevention. */
export const SQL_QUERY_MAX_LENGTH = 100_000;

/**
 * Strip string literals para que `;` separator check + DDL keyword check
 * no false-positive sobre quoted strings. Postgres soporta 3 styles:
 *
 *   1. `'...'` standard SQL con `''` doubling
 *   2. `$$tag$$ ... $$tag$$` dollar-quoted (Postgres-specific)
 *      Tag puede estar vacío (`$$ ... $$`) o named (`$tag$ ... $tag$`).
 *      NO escape needed inside — closing tag debe matchear opening.
 *   3. `E'...'` escape string with backslash escapes (PG-specific)
 *      `E'foo\'bar'` requires special handling.
 *
 * Pattern matters: dollar-quote detection must come FIRST porque tags
 * pueden contain `'` characters legítimamente.
 */
export function stripStringLiterals(sql: string): string {
  let stripped = sql;

  // 1. Dollar-quoted strings: $tag$...$tag$ (tag = optional identifier)
  // Match: $tag$ ANYTHING $tag$ where tag is the same on both ends.
  // Use a non-greedy capture group that matches the full delimiter.
  stripped = stripped.replace(/\$([A-Za-z_]\w*)?\$[\s\S]*?\$\1\$/g, "''");

  // 2. E'...' escape strings (PG-specific) — handle backslash escapes
  // E'foo\'bar' → \' is escaped quote, NOT end of literal.
  // E'foo\\bar' → \\ is escaped backslash, NOT escape of next char.
  // Conservative: match E' followed by any chars (with escape sequences)
  // until unescaped closing '.
  stripped = stripped.replace(/[Ee]'(?:[^'\\]|\\.|'')*'/g, "''");

  // 3. Standard single-quoted with `''` doubling
  stripped = stripped.replace(/'(?:[^']|'')*'/g, "''");

  return stripped;
}

/**
 * Validate user-supplied SQL contra DDL/control keywords + comments +
 * multi-statement separator + COPY PROGRAM + dblink + extensions.
 * Throws Error con mensaje human-readable.
 *
 * **CRITICAL** — Postgres driver permite multi-statement por default,
 * por lo que el `;` mid-query check es la primary defense.
 *
 * 4-tier defense (Fase 24.2):
 *   L1 length cap → L2 comment markers → L3 AST tier (NEW) →
 *   L4 stripStringLiterals + regex blocklist → L5 `;` separator
 */
export function validateExecuteQuery(query: string): void {
  if (typeof query !== 'string' || query.trim().length === 0) {
    throw new Error('postgres query:execute: query string is required');
  }
  if (query.length > SQL_QUERY_MAX_LENGTH) {
    throw new Error(`postgres query:execute: query exceeds ${SQL_QUERY_MAX_LENGTH / 1000}K char limit`);
  }

  // Comment patterns (2 styles — no `#`)
  for (const pattern of SQL_COMMENT_PATTERNS) {
    if (pattern.test(query)) {
      throw new Error(
        `postgres query:execute: comment markers ('--', '/*', '*/') are not allowed in queries — ` +
        `they are common SQL injection vectors. Strip comments before binding.`,
      );
    }
  }

  // L3 AST tier — Fase 24.2
  // Parse + enforce statement-type whitelist + inspect dangerous fn calls.
  // Parse failures fall through to L4 regex blocklist (defense-in-depth —
  // Postgres extension syntax COPY..PROGRAM/DO/ALTER SYSTEM doesn't parse
  // but is caught at L4).
  const astResult = parseAndValidate(query, 'postgres');
  if (astResult.ok) {
    try {
      enforceStatementWhitelist(astResult.statementTypes, 'postgres');
      inspectDangerousFunctionCalls(astResult.ast, 'postgres');
    } catch (e) {
      if (e instanceof AstValidationError) {
        throw new Error(formatAstError('postgres query:execute', e));
      }
      throw e;
    }
  }

  // Statement separator `;` mid-query — CRITICAL for Postgres (driver
  // allows multi-statement by default, unlike Oracle/MySQL/Mssql).
  // Strip 3 literal styles first so quoted `;` don't false-positive.
  const stripped = stripStringLiterals(query).trim();
  const lastChar = stripped.charAt(stripped.length - 1);
  const withoutTrailingSemicolon = lastChar === ';' ? stripped.slice(0, -1) : stripped;
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error(
      `postgres query:execute: statement separator ';' is not allowed mid-query — ` +
      `multi-statement queries are blocked (Postgres driver allows them by default; ` +
      `defense-in-depth required). Use a single SELECT/INSERT/UPDATE/DELETE.`,
    );
  }

  // DDL / control / package keywords (run on stripped sql)
  for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
    if (pattern.test(stripped)) {
      throw new Error(
        `postgres query:execute: query contains blocked ${label} keyword. ` +
        `Allowed: SELECT, INSERT, UPDATE, DELETE, MERGE (PG15+), WITH (CTE), ` +
        `RETURNING. Blocked: DROP, TRUNCATE, CREATE, ALTER, RENAME, COPY ` +
        `FROM/TO PROGRAM/file, DO anonymous blocks, EXECUTE dynamic SQL, ` +
        `pg_read_file/pg_sleep/pg_advisory_lock, lo_* large objects, dblink*, ` +
        `CREATE FOREIGN TABLE/EXTENSION, untrusted languages (plperlu/plpython3u), ` +
        `GRANT/REVOKE/SET ROLE, ALTER SYSTEM, LOCK TABLE IN MODE, VACUUM FULL.`,
      );
    }
  }
}
