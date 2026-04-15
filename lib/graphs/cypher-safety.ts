// lib/graphs/cypher-safety.ts
// ═══════════════════════════════════════════════════════════════════
// Defensive filter: rejects Cypher queries that contain destructive
// or dangerous keywords BEFORE they reach the engine.
//
// Scope: the explorer is intentionally read-only — users browse their
// imported graphs, they don't mutate them from Cypher. Imports are the
// only write path, and they go through the ETL worker.
//
// Design:
//   1. Strip string literals and comments so "SET" inside a user-
//      provided text literal is never treated as a clause.
//   2. Match each blacklisted keyword as a Cypher CLAUSE — i.e. not
//      preceded by `:` (label selector), `.` (property access) or a
//      word character (part of a longer identifier like `created_at`).
//   3. Return a typed reason on failure so the API layer can surface
//      a consistent error.
//
// This is NOT a parser. It's a conservative lint pass. A sufficiently
// creative attacker *may* still find a way around it. Layer it with
// session auth, rate limiting, and a Kuzu database opened in read-only
// mode (future hardening) for real defence-in-depth.
// ═══════════════════════════════════════════════════════════════════

/** Clauses that either mutate the graph or read the local filesystem. */
const DESTRUCTIVE_KEYWORDS = [
  // Graph mutation
  'CREATE', 'DELETE', 'REMOVE', 'SET', 'MERGE',
  // DDL
  'DROP', 'ALTER', 'USE',
  // I/O — Kuzu can read arbitrary files via COPY FROM and LOAD
  'COPY', 'LOAD', 'INSTALL', 'ATTACH',
  // Stored procedures — some are safe, but allow-list is future work.
  // For now, block any CALL and revisit when we need CALL db.schema().
  'CALL',
] as const;

export type CypherSafetyViolation = typeof DESTRUCTIVE_KEYWORDS[number];

export type CypherSafetyResult =
  | { safe: true }
  | { safe: false; keyword: CypherSafetyViolation; hint: string };

/** Removes both quote styles of string literal and both comment styles.
 *  String literals are replaced with empty strings (preserving overall
 *  structure) so a subsequent regex sees only the skeleton of the query. */
function stripLiteralsAndComments(cypher: string): string {
  return cypher
    .replace(/\/\*[\s\S]*?\*\//g, ' ')         // /* block comments */
    .replace(/\/\/[^\n]*/g, ' ')               // // line comments
    .replace(/'(?:\\.|[^'\\])*'/g, "''")       // 'single-quoted'
    .replace(/"(?:\\.|[^"\\])*"/g, '""');      // "double-quoted"
}

/** Case-insensitive check that `keyword` appears as a top-level Cypher
 *  clause in `cleaned`. Rejects false positives like `:Create` (label)
 *  and `created_at` (property name). */
function hasClauseKeyword(cleaned: string, keyword: string): boolean {
  // Negative lookbehind: not preceded by `:`, `.` or another word char.
  // Negative lookahead: not followed by another word char.
  const re = new RegExp(String.raw`(?<![:.\w])${keyword}(?!\w)`, 'i');
  return re.test(cleaned);
}

export function checkCypherSafe(cypher: string): CypherSafetyResult {
  const cleaned = stripLiteralsAndComments(cypher);
  for (const keyword of DESTRUCTIVE_KEYWORDS) {
    if (hasClauseKeyword(cleaned, keyword)) {
      return {
        safe: false,
        keyword,
        hint: `Cypher queries in the explorer are read-only. "${keyword}" is not allowed.`,
      };
    }
  }
  return { safe: true };
}
