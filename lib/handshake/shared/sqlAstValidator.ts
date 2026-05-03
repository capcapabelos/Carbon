// ═══════════════════════════════════════════════════════════════════
// lib/handshake/shared/sqlAstValidator.ts — Fase 24.1
//
// Shared AST validation tier para los 3 SQL dialects soportados por
// `node-sql-parser@^5` (Mssql/MySQL/Postgres). Oracle queda fuera —
// PL/SQL no soportado por el parser, mantiene regex-only (Opción A
// confirmada Fase 24.0).
//
// Approach 4-tier defense-in-depth (Fase 24.0)
// ─────────────────────────────────────────────
// Este módulo provee Layer 3 (AST tier). NO reemplaza Layer 4 (regex
// blocklist + stripStringLiterals) — los AUMENTA. Layered:
//
//   L1  length cap          (per-guard module — existing)
//   L2  comment markers      (per-guard module — existing)
//   L3  AST tier             (THIS MODULE — Fase 24.1)
//        ├─ parseAndValidate(sql, dialect) → discriminated result
//        ├─ enforceStatementWhitelist(types) → throws on DDL/DCL/etc.
//        └─ inspectDangerousFunctionCalls(ast, dialect) → closes Class 2
//   L4  stripStringLiterals + regex blocklist  (per-guard — existing)
//   L5  `;` separator check                     (per-guard — existing)
//
// Discriminated parse result (L3 contract)
// ─────────────────────────────────────────
// `parseAndValidate` returns `AstParseResult`:
//   · `{ ok: true, ast, statementTypes }`  → caller runs whitelist + fn-call inspect
//   · `{ ok: false, error }`               → caller falls through to L4 regex
//                                            (defense-in-depth — parse failure
//                                             is NOT a security failure, dangerous
//                                             patterns that don't parse are caught
//                                             at L4 regex blocklist).
//
// Statement-type whitelist (single-source)
// ─────────────────────────────────────────
// `STATEMENT_WHITELIST = {select, insert, update, delete, with, merge, replace}`.
// Cualquier statement con type fuera de este set es denied al AST tier
// (cleaner categorical rejection vs ~30 regex DDL patterns).
// `replace` incluido por MySQL (REPLACE INTO equivalente a UPSERT).
//
// Class 2 closure — function-call argument inspection
// ────────────────────────────────────────────────────
// Pre-Fase 24, post-strip the `'password.*'` literal in `current_setting
// ('password.foo')` se elimina antes del regex check → bypass.
// AST tier walks `ast.columns[].expr` (function nodes), inspects
// `args.value[]` literal contents BEFORE strip → catches the bypass.
// Documented bypass class CAUGHT BY AST.
// ═══════════════════════════════════════════════════════════════════

import { Parser } from 'node-sql-parser';

export type SqlDialect = 'mssql' | 'mysql' | 'postgres';

/**
 * Translate Storely's dialect names to node-sql-parser keys.
 * Mssql → 'transactsql', MySQL → 'mysql', Postgres → 'postgresql'.
 * Oracle deliberately omitted — not supported by node-sql-parser v5.
 */
export function dialectKey(d: SqlDialect): 'transactsql' | 'mysql' | 'postgresql' {
  switch (d) {
    case 'mssql':    return 'transactsql';
    case 'mysql':    return 'mysql';
    case 'postgres': return 'postgresql';
  }
}

// ────────────────────────────────────────────────────────────────────
// Result types — discriminated union
// ────────────────────────────────────────────────────────────────────

export interface AstParseSuccess {
  ok: true;
  /** Raw AST from node-sql-parser. Single statement or array. */
  ast: unknown;
  /** Statement types extracted from AST (e.g. ['select'] or ['select', 'drop']). */
  statementTypes: string[];
}
export interface AstParseFailure {
  ok: false;
  /** Truncated parser error — diagnostic only, NOT exposed to query author. */
  error: string;
}
export type AstParseResult = AstParseSuccess | AstParseFailure;

// ────────────────────────────────────────────────────────────────────
// Errors
// ────────────────────────────────────────────────────────────────────

export type AstValidationCategory =
  | 'statement_type'      // DDL/DCL/etc. denied at AST tier
  | 'multi_statement'     // 2+ statements detected via AST array
  | 'function_arg';       // Dangerous function call (Class 2 closure)

export class AstValidationError extends Error {
  constructor(
    public readonly dialect:  SqlDialect,
    public readonly category: AstValidationCategory,
    public readonly detail:   string,
  ) {
    super(`SQL AST validation (${dialect}/${category}): ${detail}`);
    this.name = 'AstValidationError';
  }
}

// ────────────────────────────────────────────────────────────────────
// Statement-type whitelist
// ────────────────────────────────────────────────────────────────────

/**
 * Allowed statement types — DML + CTE only. Everything else (DDL/DCL/
 * stored-proc/lock/etc.) rejected at AST tier.
 *
 *   select  — SELECT (canonical read)
 *   insert  — INSERT
 *   update  — UPDATE
 *   delete  — DELETE
 *   with    — WITH ... (CTE wrapping any DML; node-sql-parser sometimes
 *             emits 'select' for top-level WITH SELECT — kept defensive)
 *   merge   — MERGE (Postgres 15+, Mssql, MySQL CTE-style)
 *   replace — REPLACE INTO (MySQL UPSERT)
 */
export const STATEMENT_WHITELIST: ReadonlySet<string> = new Set([
  'select', 'insert', 'update', 'delete', 'with', 'merge', 'replace',
]);

// ────────────────────────────────────────────────────────────────────
// Dangerous function-call patterns (Class 2 closure)
// ────────────────────────────────────────────────────────────────────

interface DangerousFnPattern {
  /** Function name (lowercase, exact match). */
  fnName:    string;
  /** If set, inspect first string-literal arg against this pattern. */
  argMatch?: RegExp;
  /** Human-readable reason (used in error message). */
  reason:    string;
}

/**
 * Function calls flagged at AST tier — focused on bypasses regex L4
 * cannot catch (post-strip literal access).
 *
 * Postgres `current_setting('password.foo')` is the canonical Class 2
 * bypass: post-strip the `'password.foo'` literal becomes empty, regex
 * looking for password keyword can't fire. AST inspection sees the
 * literal arg BEFORE strip — closes the bypass.
 *
 * Other dangerous fns (pg_read_file/dblink/lo_*) are already caught
 * cleanly by regex L4 patterns — we don't duplicate here. Add new
 * entries only when AST is the UNIQUE enabler.
 */
const DANGEROUS_FN_PATTERNS: Record<SqlDialect, ReadonlyArray<DangerousFnPattern>> = {
  postgres: [
    {
      fnName:   'current_setting',
      argMatch: /(?:^|\.)(password|secret|key|token|credential)/i,
      reason:   "current_setting() with secret-class arg ('password.*'/'secret.*'/etc.) — config secret read",
    },
  ],
  mysql:    [],
  mssql:    [],
};

// ────────────────────────────────────────────────────────────────────
// Parser — singleton (Parser instance is stateless across astify calls)
// ────────────────────────────────────────────────────────────────────

const parser = new Parser();

/**
 * Parse + extract statement types. Returns discriminated result —
 * caller decides whether to enforce or fall through to L4 regex.
 *
 * Parse failures are NOT security failures — they signal that
 * dialect-specific syntax isn't covered by node-sql-parser grammar
 * (e.g. Postgres `COPY..PROGRAM`, Mssql `EXEC sp_`, MySQL `HANDLER`).
 * In all such cases the L4 regex blocklist catches the dangerous
 * pattern (verified Fase 24.0 coverage matrix — 0 gaps).
 */
export function parseAndValidate(sql: string, dialect: SqlDialect): AstParseResult {
  if (typeof sql !== 'string' || sql.trim().length === 0) {
    return { ok: false, error: 'empty query' };
  }
  try {
    const ast = parser.astify(sql, { database: dialectKey(dialect) });
    const stmts = Array.isArray(ast) ? ast : [ast];
    const types: string[] = [];
    for (const s of stmts) {
      const t = (s as { type?: unknown })?.type;
      types.push(typeof t === 'string' ? t.toLowerCase() : 'unknown');
    }
    return { ok: true, ast, statementTypes: types };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e ?? '');
    return { ok: false, error: msg.slice(0, 200) };
  }
}

// ────────────────────────────────────────────────────────────────────
// Enforcement — statement-type whitelist + multi-statement
// ────────────────────────────────────────────────────────────────────

/**
 * Enforce DML+CTE whitelist + single-statement constraint.
 *
 * Throws `AstValidationError`:
 *   · category='multi_statement' when types.length > 1
 *   · category='statement_type'  when any type ∉ STATEMENT_WHITELIST
 *
 * No-op when types is empty (caller responsibility — only invoke after
 * a successful `parseAndValidate`).
 */
export function enforceStatementWhitelist(
  statementTypes: string[],
  dialect:        SqlDialect,
): void {
  if (!Array.isArray(statementTypes) || statementTypes.length === 0) return;

  if (statementTypes.length > 1) {
    throw new AstValidationError(
      dialect,
      'multi_statement',
      `${statementTypes.length} statements detected — multi-statement queries are not allowed. ` +
      `Use a single SELECT/INSERT/UPDATE/DELETE/WITH/MERGE.`,
    );
  }

  const t = statementTypes[0]!;
  if (!STATEMENT_WHITELIST.has(t)) {
    const upper = t.toUpperCase();
    const allowed = [...STATEMENT_WHITELIST].sort().map((s) => s.toUpperCase()).join('/');
    throw new AstValidationError(
      dialect,
      'statement_type',
      `${upper} statement is not in the DML whitelist (allowed: ${allowed}).`,
    );
  }
}

// ────────────────────────────────────────────────────────────────────
// AST walker — recursive visitor
// ────────────────────────────────────────────────────────────────────

/**
 * Pure recursive AST walker. Visits every plain-object node in the
 * AST tree (including array elements). Visitor is called once per
 * non-null/non-array object. Caller decides what to do per visit.
 *
 * Used by `inspectDangerousFunctionCalls` to find function-type nodes
 * regardless of nesting depth (function args, WHERE clauses, ORDER BY,
 * GROUP BY, JOIN ON, etc.).
 */
export function walkAst(ast: unknown, visitor: (node: any) => void): void {
  if (ast === null || ast === undefined) return;
  if (Array.isArray(ast)) {
    for (const item of ast) walkAst(item, visitor);
    return;
  }
  if (typeof ast !== 'object') return;
  visitor(ast);
  for (const key of Object.keys(ast as object)) {
    walkAst((ast as Record<string, unknown>)[key], visitor);
  }
}

// ────────────────────────────────────────────────────────────────────
// Function-call inspection — Class 2 closure
// ────────────────────────────────────────────────────────────────────

/**
 * Extract function name from AST function node. node-sql-parser shape:
 *   { type: 'function', name: { name: [{ value: 'current_setting' }] }, args: {...} }
 *
 * Returns lowercase name or null when the node isn't a function-call
 * shape we recognize.
 */
function extractFunctionName(node: any): string | null {
  if (!node || typeof node !== 'object' || node.type !== 'function') return null;
  // PostgreSQL ast may use either {name: [{value: ...}]} or {name: 'fn'} string
  const nameNode = node.name;
  if (typeof nameNode === 'string') return nameNode.toLowerCase();
  if (nameNode && Array.isArray(nameNode.name)) {
    const first = nameNode.name[0];
    if (first && typeof first.value === 'string') return first.value.toLowerCase();
  }
  return null;
}

/**
 * Extract first string-literal arg value. Returns null if first arg is
 * not a literal (e.g. column reference, expression). node-sql-parser shape:
 *   args.value[0] = { type: 'single_quote_string', value: 'password.foo' }
 */
function extractFirstStringArg(node: any): string | null {
  const args = node?.args;
  if (!args || !Array.isArray(args.value) || args.value.length === 0) return null;
  const first = args.value[0];
  if (!first || typeof first !== 'object') return null;
  const t = first.type;
  if (t === 'single_quote_string' || t === 'double_quote_string' || t === 'string') {
    return typeof first.value === 'string' ? first.value : null;
  }
  return null;
}

/**
 * Format an `AstValidationError` for guard-level Error throw, including
 * legacy-compatible phrasing so existing test patterns continue matching:
 *
 *   · multi_statement → prepend `"statement separator ';' detected — "`
 *     (matches `/separator/` regex assertion)
 *   · statement_type  → append `" (blocked statement keyword via AST tier)"`
 *     (matches `/blocked .+ keyword/` regex assertion)
 *   · function_arg    → use detail as-is (no legacy parity needed)
 *
 * Returns a string ready to be wrapped in `new Error('<prefix>: <msg>')`.
 */
export function formatAstError(prefix: string, err: AstValidationError): string {
  switch (err.category) {
    case 'multi_statement':
      return `${prefix}: statement separator ';' detected — ${err.detail} (blocked multi-statement keyword via AST tier).`;
    case 'statement_type':
      return `${prefix}: ${err.detail} (blocked statement keyword via AST tier).`;
    case 'function_arg':
      return `${prefix}: ${err.detail}`;
  }
}

/**
 * Walk AST, find function-call nodes, apply dialect blocklist. Throws
 * `AstValidationError(category='function_arg')` on first match.
 *
 * Cierra Class 2 bypass: function args inspected at AST level BEFORE
 * `stripStringLiterals` removes the literal content.
 */
export function inspectDangerousFunctionCalls(ast: unknown, dialect: SqlDialect): void {
  const patterns = DANGEROUS_FN_PATTERNS[dialect];
  if (!patterns || patterns.length === 0) return;

  // Map for O(1) lookup by lowercase fn name
  const byName = new Map<string, DangerousFnPattern>();
  for (const p of patterns) byName.set(p.fnName.toLowerCase(), p);

  walkAst(ast, (node) => {
    const fnName = extractFunctionName(node);
    if (!fnName) return;
    const pattern = byName.get(fnName);
    if (!pattern) return;

    if (pattern.argMatch) {
      const arg = extractFirstStringArg(node);
      if (arg !== null && pattern.argMatch.test(arg)) {
        throw new AstValidationError(dialect, 'function_arg', pattern.reason);
      }
      return;  // arg doesn't match pattern — allow
    }
    // No argMatch → any call to this fn is denied
    throw new AstValidationError(dialect, 'function_arg', pattern.reason);
  });
}
