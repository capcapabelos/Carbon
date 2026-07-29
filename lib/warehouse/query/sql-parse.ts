// lib/warehouse/query/sql-parse.ts
//
// Heurísticas de parsing SQL COMPARTIDAS entre la route del SQL Editor y el
// builder de plan DuckDB (duck-plan.ts). Son puras y sin dependencias — extraen
// nombres de tabla / CTE y normalizan los FROM cualificados.
//
// NO son el shim de dialecto (Spark→PG, JSONB) — ese vive/muere en dialect.ts.
// Estas sobreviven al retiro del shim porque DuckDB TAMBIÉN necesita que un FROM
// con FQN de namespace multi-nivel (`main.default.x`) se normalice a un nombre
// resoluble por el catálogo (los namespaces Iceberg llevan puntos y no se pueden
// deletrear sin comillas).

/**
 * Extract table names from a simple SELECT query.
 * Handles: FROM "table", FROM table, JOIN "table", JOIN table
 * Does NOT handle subqueries or CTEs (future enhancement).
 */
export function extractTableNames(sql: string): string[] {
  const tables: string[] = [];
  const reserved = new Set(['SELECT', 'WHERE', 'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'INTERSECT', 'EXCEPT', 'AS', 'ON', 'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'BETWEEN', 'LIKE', 'IS', 'NULL', 'TRUE', 'FALSE', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'FULL', 'NATURAL']);

  let match;

  // Schema-qualified quoted: FROM "public"."table_name"
  const schemaQuoted = /(?:FROM|JOIN)\s+"[^"]*"\."([^"]+)"/gi;
  while ((match = schemaQuoted.exec(sql)) !== null) {
    const name = match[1].trim();
    if (name && !tables.includes(name)) tables.push(name);
  }

  // Simple quoted: FROM "my table" (not preceded by "schema".)
  const simpleQuoted = /(?:FROM|JOIN)\s+"([^"]+)"/gi;
  while ((match = simpleQuoted.exec(sql)) !== null) {
    const name = match[1].trim();
    if (name && !tables.includes(name)) tables.push(name);
  }

  // Unquoted identifiers: FROM table_name
  const unquoted = /(?:FROM|JOIN)\s+([a-zA-Z_]\w*)/gi;
  while ((match = unquoted.exec(sql)) !== null) {
    const name = match[1].trim();
    if (!reserved.has(name.toUpperCase()) && !tables.includes(name)) tables.push(name);
  }

  return tables;
}

/** Rewrite `FROM/JOIN catalog.schema.table` (Databricks UNQUOTED FQN — not a
 *  valid Postgres/DuckDB identifier when the namespace carries dots) to its bare
 *  last segment, which the catalog resolves. Bare names and whole-quoted FQNs
 *  (`"a.b.c"`) are left untouched. Only the table position right after FROM/JOIN
 *  is touched, never columns. */
export function rewriteDottedFromRefs(sql: string): string {
  return sql.replace(/(\b(?:FROM|JOIN)\s+)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)/gi, (_m, kw, ref) => {
    const last = ref.split('.').pop();
    return `${kw}${last}`;
  });
}

/** Collect the user's own CTE names (`WITH a AS (...), b AS (...)`) so they're
 *  NOT treated as warehouse tables. Heuristic but covers the common shapes. */
export function extractCteNames(sql: string): Set<string> {
  const names = new Set<string>();
  const re = /(?:\bWITH\b|,)\s*(?:RECURSIVE\s+)?([A-Za-z_]\w*)\s+AS\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) names.add(m[1].toLowerCase());
  return names;
}

/**
 * Separa un prefijo `EXPLAIN [ANALYZE] [VERBOSE] [(opciones…)]` del cuerpo
 * SELECT/WITH, o `null` si no es un EXPLAIN de una lectura.
 *
 * Vivía inline en el SQL Editor; F4a lo trajo aquí porque EXPLAIN es una MODALIDAD
 * de la query —y normalizar su prefijo al dialecto de cada motor es asunto del
 * motor—, no una peculiaridad de una superficie. `duckExplainPrefix` (duck-plan)
 * es la mitad que traduce; esta es la que separa.
 */
export function extractExplainPrefix(sql: string): { prefix: string; rest: string } | null {
  const m = sql.match(/^\s*EXPLAIN\b(?:\s+ANALYZE\b)?(?:\s+VERBOSE\b)?\s*(?:\([^)]*\))?\s*/i);
  if (!m) return null;
  const rest = sql.slice(m[0].length).trim();
  // Solo se explica un SELECT/WITH; cualquier otra cosa no es este caso.
  if (!/^(?:SELECT|WITH)\b/i.test(rest)) return null;
  return { prefix: m[0].trim(), rest };
}

/**
 * El destino DECLARADO de un DML (F4b) — el nombre lógico que la superficie dice
 * que va a escribir.
 *
 * La superficie DECLARA, la puerta AUTORIZA, el motor IMPONE. Por eso esto puede
 * ser un reconocedor acotado y no un parser: si se equivocara de tabla,
 * duck-server rechaza (403) porque el `write_target` autorizado viaja aparte. Lo
 * único que se juega aquí es que la sentencia FUNCIONE, no que sea segura.
 *
 * Busca el verbo a profundidad de paréntesis 0 y fuera de literales — igual que
 * el clasificador de enrutado, y por el mismo motivo: `WITH … INSERT INTO x` es
 * una escritura aunque no empiece por el verbo. Ante cualquier ambigüedad
 * devuelve null y la query cae al gate de solo-lectura (fail-closed).
 */
export function extractDmlTarget(sql: string): string | null {
  let depth = 0;
  let i = 0;
  const n = sql.length;
  const verbos = /^(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO|CREATE\s+(?:OR\s+REPLACE\s+)?TABLE)\s+/i;

  while (i < n) {
    const c = sql[i];
    if (c === "'" || c === '"') {
      const quote = c;
      i++;
      while (i < n && sql[i] !== quote) i += sql[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '(') { depth++; i++; continue; }
    if (c === ')') { depth--; i++; continue; }
    if (depth === 0 && /[A-Za-z]/.test(c) && (i === 0 || /[\s;)]/.test(sql[i - 1]))) {
      const m = sql.slice(i).match(verbos);
      if (m) {
        const rest = sql.slice(i + m[0].length);
        const tok = rest.match(/^("([^"]+)"|[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)/);
        return tok ? (tok[2] ?? tok[1]) : null;
      }
    }
    i++;
  }
  return null;
}
