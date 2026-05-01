// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/qbqlInjectionGuard.ts — Fase 20.2
//   (lecciones 16.6 M.1 + 17.5 + 18.5 + 19.5 — single source desde día 1)
//
// Single source of truth para el QBQL injection guard de QuickBooks
// Online. Consumido por backend adapter + UI mirror. Pattern paridad con
// `postgresInjectionGuard.ts` (Fase 19.5) — incorporado desde Fase 20.0,
// no como retrofit.
//
// Threat model — diferenciador CRITICAL vs SQL services
// ──────────────────────────────────────────────────────
// QBQL es read-only por diseño — el endpoint `/v3/company/{realmId}/query`
// SOLO acepta `SELECT * FROM Entity ...`. INSERT/UPDATE/DELETE/DDL no son
// gramaticalmente válidos en QBQL → server rejection. PERO el guard sigue
// rejection-by-pattern porque:
//   1. Defense-in-depth (ataques pueden explotar bugs server-side)
//   2. Validar antes de roundtrip (UX faster, no queme rate limit)
//   3. Bloquear function calls QBO-internal expuestas (SCOREDIST, etc.)
//
// QBQL es STRING-BASED (no parametrized binding nativo). Cualquier user
// input concatenado al WHERE clause requiere `escapeQbqlString` ANTES de
// llegar al adapter assembler.
//
// Categorías QBO-specific bloqueadas:
//   · Multi-statement separator `;` (QBO endpoint single-statement only,
//     pero defense-in-depth)
//   · Comment markers `--`, `/*`, `*/` (vector clásico de injection,
//     QBQL no soporta comments)
//   · Non-SELECT verbs (INSERT, UPDATE, DELETE, DROP, ALTER, CREATE,
//     TRUNCATE, RENAME, GRANT, REVOKE, EXECUTE, MERGE, CALL)
//   · UNION (cross-entity exfiltration en SQL — no aplica a QBQL pero
//     defense bloqueado)
//   · Subqueries con SELECT anidados (no soportadas por QBQL — fail-early)
//
// Diferenciadores vs Postgres/Mssql/MySQL/Oracle
// ──────────────────────────────────────────────
//   · Comment styles: 2 (--, /* */) — paridad Postgres
//   · String literals: 1 style (`'...'` con `''` doubling) — vs PG 3 styles
//   · NO dollar-quote (`$tag$`), NO E-string (`E'..'`)
//   · NO multi-statement allowed por server (vs PG driver default-allow)
//   · NO parametrized binding nativo — escape obligatorio en interpolation
//   · Identifier escape: NO necessary — entity/field names son cerrados
//     al catálogo (validados via isValidQuickBooksField/isValidQuickBooksEntity)
//
// Tokenizer-bypass — known regex blocklist limits (Fase 20.5 docs)
// ────────────────────────────────────────────────────────────────────
// El guard usa regex sobre el SQL post-strip-literals (1 style en QBQL).
// Eso cubre el 99% de threats prácticos pero deja documentados estos
// trade-offs (no son bugs — son consecuencias del approach regex-based):
//
//   1. Unicode escape variants — `DROP TABLE x` slip-by porque
//      regex opera sobre literal text. Tokenizer-based parsing en futuro
//      cross-service hardening (declarado priority en cliente roadmap)
//      catcharía esto. QBQL accepta DROP de todas formas → server rejects.
//
//   2. Keyword inside string literal — `WHERE Notes = 'DROP TABLE'`
//      correctly does NOT trigger (literal stripping erases content).
//      Esto NO es bypass — es comportamiento correcto: literal values
//      van como data al server, NO se interpretan como SQL/QBQL.
//
//   3. Comment-obfuscated DDL — `DROP/* */TABLE x` caught by comment
//      check (fires antes que keyword check). Defense ordering correct.
//
//   4. Multi-statement con comment-prefix — `SELECT 1 -- ; DROP TABLE x`
//      caught by comment check primero (la línea entera incluye `--`).
//      Si el attacker eliminate el comment marker, fall back a `;`
//      separator check que CRITICAL es para QBO server (single-statement
//      only).
//
//   5. Subquery via UNION/INTERSECT en mid-position — `SELECT 1 UNION
//      SELECT 2` caught por UNION blocklist entry (defense-in-depth aún
//      cuando QBQL no soporta UNION grammatically — server rejects).
//
//   6. Whitespace-padded separator — `SELECT 1 ; SELECT 2` caught after
//      stripStringLiterals + trim normalization. Tested explicitly.
//
//   7. Function-call vector — `SELECT EXEC('rm -rf /')` caught by
//      EXEC()/SHELL()/SYSTEM() pattern entries. QBO no soporta function
//      calls user-defined → server rejects, but defense-in-depth holds.
//
//   8. Realm-scoped path injection — N/A. Realm IDs validados via
//      `isValidRealmId` (digit-only, len ≤ 20) en schema layer ANTES
//      de URL construction. No es responsabilidad del QBQL guard.
//
// Para casos 1 y 5+, la defensa final es server-side (QBO endpoint
// strict-parses QBQL). Guard provides fail-early UX + defense-in-depth.
//
// Fase 20.5 (esta phase)
// ───────────────────────
// Test suite exhaustivo (~130 tests) + tokenizer-bypass docs + parity
// test backend↔UI verifican single-source-of-truth (lección 16.6 M.1).
// ═══════════════════════════════════════════════════════════════════

/**
 * Regex con label human-readable. Se exporta el array para que ambos
 * adapters (backend + UI) lo consuman idéntico — parity test garantiza
 * el sync.
 */
export const QBQL_DANGEROUS_PATTERNS: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  // ── Non-SELECT verbs (entire SQL/QBQL DML/DDL universe) ─────
  { pattern: /\bINSERT\b/i,    label: 'INSERT' },
  { pattern: /\bUPDATE\b/i,    label: 'UPDATE' },
  { pattern: /\bDELETE\b/i,    label: 'DELETE' },
  { pattern: /\bMERGE\b/i,     label: 'MERGE' },
  { pattern: /\bUPSERT\b/i,    label: 'UPSERT' },
  { pattern: /\bREPLACE\b/i,   label: 'REPLACE' },
  { pattern: /\bDROP\b/i,      label: 'DROP' },
  { pattern: /\bTRUNCATE\b/i,  label: 'TRUNCATE' },
  { pattern: /\bCREATE\b/i,    label: 'CREATE' },
  { pattern: /\bALTER\b/i,     label: 'ALTER' },
  { pattern: /\bRENAME\b/i,    label: 'RENAME' },

  // ── Privilege management ────────────────────────────────────
  { pattern: /\bGRANT\b/i,    label: 'GRANT' },
  { pattern: /\bREVOKE\b/i,   label: 'REVOKE' },

  // ── Procedure / function execution ──────────────────────────
  { pattern: /\bEXEC(UTE)?\b/i, label: 'EXECUTE' },
  { pattern: /\bCALL\b/i,        label: 'CALL' },

  // ── UNION (cross-entity exfil — defense-in-depth) ───────────
  { pattern: /\bUNION\b/i,     label: 'UNION' },
  { pattern: /\bINTERSECT\b/i, label: 'INTERSECT' },
  { pattern: /\bEXCEPT\b/i,    label: 'EXCEPT' },
  { pattern: /\bMINUS\b/i,     label: 'MINUS' },

  // ── INTO clauses (data exfiltration via SELECT INTO) ────────
  { pattern: /\bINTO\b/i, label: 'INTO' },

  // ── Locking / transactions (no aplica QBQL pero defense) ────
  { pattern: /\bBEGIN\b/i,    label: 'BEGIN' },
  { pattern: /\bCOMMIT\b/i,   label: 'COMMIT' },
  { pattern: /\bROLLBACK\b/i, label: 'ROLLBACK' },
  { pattern: /\bLOCK\b/i,     label: 'LOCK' },

  // ── Subquery / nested SELECT (QBQL no soporta — fail-early) ─
  // Match `(SELECT` anywhere — QBQL allows only top-level SELECT.
  { pattern: /\(\s*SELECT\b/i, label: 'subquery SELECT' },

  // ── Dangerous functions (QBO has no eval but defense) ───────
  { pattern: /\bEXEC(UTE)?\s*\(/i, label: 'EXECUTE function' },
  { pattern: /\bSHELL\s*\(/i,      label: 'SHELL function' },
  { pattern: /\bSYSTEM\s*\(/i,     label: 'SYSTEM function' },
];

/**
 * Comment markers blocked — 2 styles QBQL (paridad Postgres, sin `#`).
 */
export const QBQL_COMMENT_PATTERNS: ReadonlyArray<RegExp> = [
  /--/,       // line comment
  /\/\*/,     // block comment open
  /\*\//,     // block comment close
];

/** Max query length — QBO limit es ~4096 chars; bound a 4K para defense. */
export const QBQL_QUERY_MAX_LENGTH = 4_096;

/**
 * Strip string literals para que `;` separator check + verb-keyword check
 * no false-positive sobre quoted strings. QBQL soporta sólo 1 style:
 * `'...'` standard SQL con `''` doubling (sin dollar-quote, sin E-string).
 */
export function stripStringLiterals(qbql: string): string {
  return qbql.replace(/'(?:[^']|'')*'/g, "''");
}

/**
 * Escape un string literal para safe interpolation en WHERE clause.
 *
 *   escapeQbqlString("O'Reilly")    → "'O''Reilly'"
 *   escapeQbqlString("simple")      → "'simple'"
 *   escapeQbqlString("a; DROP --")  → "'a; DROP --'"   (literal-safe)
 *
 * El value retorna SIEMPRE quoted (incluyendo single-quotes) — listo para
 * inyectar al WHERE como `WHERE Field = 'foo'`. Caller NO debe envolverlo
 * adicionalmente.
 *
 * Throws cuando value contiene NUL byte (0x00) — QBQL no permite, y es
 * vector de string termination en algunos parsers.
 */
export function escapeQbqlString(value: string): string {
  if (typeof value !== 'string') {
    throw new Error(`QBQL escapeString: expected string, got ${typeof value}`);
  }
  if (value.includes(' ')) {
    throw new Error(`QBQL escapeString: NUL byte (0x00) not allowed in literal`);
  }
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Validate user-supplied QBQL contra non-SELECT verbs + comments +
 * multi-statement separator + UNION + subqueries.
 * Throws Error con mensaje human-readable.
 *
 * QBQL es read-only — todo lo que no sea `SELECT` es bloqueado. El server
 * QBO rejecta también, pero this guard es defense-in-depth para fail-early
 * antes de roundtrip + bloquear vectores tokenizer-based.
 */
export function validateQbql(qbql: string): void {
  if (typeof qbql !== 'string' || qbql.trim().length === 0) {
    throw new Error('quickbooks query: QBQL string is required');
  }
  if (qbql.length > QBQL_QUERY_MAX_LENGTH) {
    throw new Error(
      `quickbooks query: QBQL exceeds ${QBQL_QUERY_MAX_LENGTH}-char limit (got ${qbql.length})`,
    );
  }

  // Strip literals first so comments/separators/keywords inside quoted
  // strings (legitimate user data: notes, descriptions) no false-positive.
  const stripped = stripStringLiterals(qbql).trim();

  // Comment patterns (2 styles — paridad Postgres). Run on stripped.
  for (const pattern of QBQL_COMMENT_PATTERNS) {
    if (pattern.test(stripped)) {
      throw new Error(
        `quickbooks query: comment markers ('--', '/*', '*/') are not allowed — ` +
        `they are common SQL injection vectors. QBQL does not support comments.`,
      );
    }
  }

  // Statement separator `;` mid-query — defense-in-depth (QBO server
  // rejects multi-statement, but block aquí para fail-early UX).
  const lastChar = stripped.charAt(stripped.length - 1);
  const withoutTrailingSemicolon = lastChar === ';' ? stripped.slice(0, -1) : stripped;
  if (withoutTrailingSemicolon.includes(';')) {
    throw new Error(
      `quickbooks query: statement separator ';' is not allowed mid-query — ` +
      `QBQL accepts a single SELECT statement only.`,
    );
  }

  // Verb keywords + UNION + subquery (run on stripped qbql)
  for (const { pattern, label } of QBQL_DANGEROUS_PATTERNS) {
    if (pattern.test(stripped)) {
      throw new Error(
        `quickbooks query: QBQL contains blocked ${label} keyword. ` +
        `Allowed: SELECT * FROM <Entity> [WHERE ...] [ORDER BY ...] ` +
        `[STARTPOSITION n] [MAXRESULTS n]. ` +
        `Blocked: INSERT, UPDATE, DELETE, MERGE, DROP, ALTER, CREATE, TRUNCATE, ` +
        `GRANT, REVOKE, EXEC, CALL, UNION, INTERSECT, EXCEPT, INTO, BEGIN, COMMIT, ` +
        `ROLLBACK, LOCK, subqueries, EXEC/SHELL/SYSTEM functions.`,
      );
    }
  }
}

/**
 * Validate that a QBQL query is well-formed at structural level (Fase 20.2
 * scope — entity assembler-built queries). Checks:
 *   1. Starts with `SELECT` (case-insensitive, leading whitespace allowed)
 *   2. Contains `FROM <ValidEntity>`
 *
 * Stricter than `validateQbql` — used in adapter when interpolating
 * deterministic queries to detect drift (snapshot stale, etc.).
 */
export function validateQbqlSelectShape(qbql: string): void {
  validateQbql(qbql);
  const stripped = stripStringLiterals(qbql).trim();
  if (!/^\s*SELECT\b/i.test(stripped)) {
    throw new Error('quickbooks query: QBQL must start with SELECT');
  }
  if (!/\bFROM\s+\w+/i.test(stripped)) {
    throw new Error('quickbooks query: QBQL must include FROM <Entity> clause');
  }
}
