// services/kuzu-service/src/safety.ts
// ═══════════════════════════════════════════════════════════════════
// Defensive filter mirroring lib/graphs/cypher-safety.ts on the Vercel
// side. Duplicated intentionally so this service has zero runtime
// dependency on the main app; the two modules must stay in sync.
//
// Purpose: reject Cypher that mutates the graph or reads the local
// filesystem before it reaches Kuzu.
// ═══════════════════════════════════════════════════════════════════

const DESTRUCTIVE_KEYWORDS = [
  'CREATE', 'DELETE', 'REMOVE', 'SET', 'MERGE',
  'DROP', 'ALTER', 'USE',
  'COPY', 'LOAD', 'INSTALL', 'ATTACH',
  'CALL',
] as const;

export type CypherSafetyViolation = typeof DESTRUCTIVE_KEYWORDS[number];

export type CypherSafetyResult =
  | { safe: true }
  | { safe: false; keyword: CypherSafetyViolation; hint: string };

function stripLiteralsAndComments(cypher: string): string {
  return cypher
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

function hasClauseKeyword(cleaned: string, keyword: string): boolean {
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
