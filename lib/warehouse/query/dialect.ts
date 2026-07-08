// lib/warehouse/query/dialect.ts
/**
 * Spark → Postgres dialect bridge (el "shim de dialecto" del SQL Editor).
 *
 * Traduce sintaxis/nombres de funciones Spark/Databricks a su equivalente
 * Postgres para que el motor-puente (CTE sobre `dataset_rows`) acepte queries
 * escritas con paridad Databricks. Es **traducción de dialecto, NO cómputo ni un
 * parser SQL** — la disciplina (ver `docs/warehouse-sql/engine.md §4`) es: shims
 * delgados para desbloquear las formas comunes, nunca un motor en regex.
 *
 * DESECHABLE POR DISEÑO: cuando **Karma** (motor nativo sobre Iceberg) sea el
 * ejecutor, habla Spark/SQL de forma nativa y este módulo se **borra entero**
 * (no se migra). Por eso vive aislado en un solo archivo, detrás de una única
 * función `rewriteDialect`, y las funciones se declaran como un **registro
 * tabular** (`DIALECT_FUNCS`) — añadir una función es añadir una fila de datos,
 * no código nuevo del parser.
 *
 * @module lib/warehouse/query/dialect
 */

// ── Parser de argumentos con paréntesis balanceados ─────────────────────────

/** Parte los argumentos separados por coma de una llamada cuyo `(` está en
 *  `open`, respetando paréntesis anidados **y literales de texto** `'...'` (con
 *  `''` escapado). Sin la conciencia de comillas, una coma dentro de un patrón
 *  regex como `'\d{1,3}'` partiría mal el argumento. Devuelve los argumentos +
 *  el índice justo tras el `)` de cierre, o null si no cierra. */
export function splitCallArgs(sql: string, open: number): { args: string[]; end: number } | null {
  let depth = 0; const args: string[] = []; let cur = ''; let inStr = false;
  for (let i = open; i < sql.length; i++) {
    const ch = sql[i];
    if (inStr) {
      cur += ch;
      if (ch === "'") {
        if (sql[i + 1] === "'") { cur += sql[i + 1]; i++; }  // '' escapado → sigue en string
        else inStr = false;
      }
      continue;
    }
    if (ch === "'") { inStr = true; cur += ch; continue; }
    if (ch === '(') { depth++; if (depth === 1) continue; }
    else if (ch === ')') { depth--; if (depth === 0) { args.push(cur); return { args, end: i + 1 }; } }
    else if (ch === ',' && depth === 1) { args.push(cur); cur = ''; continue; }
    cur += ch;
  }
  return null;
}

/** Reescritor genérico de llamadas: reemplaza `NAME(args…)` (paréntesis
 *  balanceados) por la salida de `transform(args)`. Deja el SQL intacto donde
 *  `transform` → null. Una pasada por nombre; re-escanea el string ya reescrito
 *  (así el anidamiento cross-nombre se resuelve). */
export function rewriteFuncCall(sql: string, name: string, transform: (args: string[]) => string | null): string {
  const re = new RegExp(`\\b${name}\\s*\\(`, 'gi');
  let out = ''; let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const open = m.index + m[0].length - 1;
    const parsed = splitCallArgs(sql, open);
    if (!parsed) continue;
    const args = parsed.args.map(a => a.trim());
    const repl = transform(args);
    if (repl == null) continue;
    out += sql.slice(last, m.index) + repl;
    last = parsed.end;
    re.lastIndex = parsed.end;
  }
  return out + sql.slice(last);
}

// ── DATEDIFF (variádico — caso especial, no encaja en el registro) ──────────

/** `DATEDIFF` Spark → Postgres. 3-arg `DATEDIFF(unit, start, end)` → expresión
 *  por unidad; 2-arg `DATEDIFF(end, start)` → días. Unidad desconocida → día. */
export function rewriteDatediff(sql: string): string {
  const re = /\bDATEDIFF\s*\(/gi;
  let out = ''; let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const open = m.index + m[0].length - 1;
    const parsed = splitCallArgs(sql, open);
    if (!parsed) continue;
    const args = parsed.args.map(a => a.trim());
    let repl: string | null = null;
    if (args.length === 3) {
      const unit = args[0].replace(/^['"]|['"]$/g, '').toLowerCase();
      const a = `(${args[1]})`, b = `(${args[2]})`;
      const ageMonths = `(EXTRACT(YEAR FROM age(${b}::timestamp, ${a}::timestamp))*12 + EXTRACT(MONTH FROM age(${b}::timestamp, ${a}::timestamp)))`;
      switch (unit) {
        case 'day': case 'days': repl = `(${b}::date - ${a}::date)`; break;
        case 'week': case 'weeks': repl = `((${b}::date - ${a}::date)/7)`; break;
        case 'month': case 'months': repl = ageMonths; break;
        case 'quarter': case 'quarters': repl = `FLOOR(${ageMonths}/3)`; break;
        case 'year': case 'years': repl = `EXTRACT(YEAR FROM age(${b}::timestamp, ${a}::timestamp))`; break;
        default: repl = `(${b}::date - ${a}::date)`;
      }
    } else if (args.length === 2) {
      repl = `((${args[0]})::date - (${args[1]})::date)`;
    }
    if (repl == null) continue;
    out += sql.slice(last, m.index) + repl;
    last = parsed.end;
    re.lastIndex = parsed.end;
  }
  return out + sql.slice(last);
}

// ── Semi-estructurado (JSON) — Bloque 2 · punto 12 ──────────────────────────

/** Convierte un JSONPath Spark (`'$.a.b'`, `'$.items[0].name'`) al literal de
 *  path `text[]` de Postgres (`'{"a","b"}'`, `'{"items","0","name"}'`) que
 *  consumen los operadores `#>>`/`#>`. Soporta el subconjunto común (`.clave` y
 *  `[n]` e `['clave']`); devuelve null si el path no casa (→ el shim deja la
 *  llamada intacta y el usuario ve un error claro en vez de un resultado falso). */
export function sparkJsonPathToPgPath(literal: string): string | null {
  const trimmed = literal.trim();
  const q = trimmed.match(/^'(.*)'$/s) || trimmed.match(/^"(.*)"$/s);
  const raw = q ? q[1] : trimmed;
  if (!raw.startsWith('$')) return null;
  let rest = raw.slice(1);
  const parts: string[] = [];
  const tok = /^(?:\.([A-Za-z_$][\w$]*)|\[(\d+)\]|\['([^']*)'\]|\["([^"]*)"\])/;
  while (rest.length) {
    const t = rest.match(tok);
    if (!t) return null;
    parts.push(t[1] ?? t[2] ?? t[3] ?? t[4] ?? '');
    rest = rest.slice(t[0].length);
  }
  if (!parts.length) return null;
  const elems = parts.map(p => `"${p.replace(/(["\\])/g, '\\$1')}"`).join(',');
  return `'${`{${elems}}`.replace(/'/g, "''")}'`;
}

// ── Regex — Bloque 2 · punto 13 ─────────────────────────────────────────────

/** Traduce backrefs Spark `$1` → Postgres `\1` en la cadena de reemplazo. */
function sparkBackrefToPg(repl: string): string {
  return repl.replace(/\$(\d)/g, '\\$1');
}

// ── Reemplazos simples (regex directo, sin argumentos) ──────────────────────

const SIMPLE_REPLACERS: Array<[RegExp, string]> = [
  [/\bCURRENT_TIMESTAMP\s*\(\s*\)/gi, 'now()'],
  [/\bCURRENT_DATE\s*\(\s*\)/gi, 'CURRENT_DATE'],
  [/\bRLIKE\b/gi, '~'],
  [/\bAS\s+STRING\b/gi, 'AS text'],
  [/\bAS\s+INT\b/gi, 'AS integer'],
  [/\bAS\s+DOUBLE\b/gi, 'AS double precision'],
];

// ── Registro de funciones con argumentos (el orden = orden de pasadas) ──────

/**
 * Cada fila es `{ name, transform }`. `transform(args)` recibe los argumentos ya
 * trimmeados (los literales del usuario — patrones regex, JSONPaths — se
 * splicean VERBATIM: no hay `$n` nuevos ni superficie de inyección más allá de
 * lo que el usuario ya tecleó). Devolver null deja la llamada intacta.
 *
 * Añadir una función Spark = añadir UNA fila. No se toca el motor de parsing.
 */
const DIALECT_FUNCS: Array<{ name: string; transform: (a: string[]) => string | null }> = [
  // Cardinalidad — exacto (ignora el error-rate de HLL de Spark).
  { name: 'APPROX_COUNT_DISTINCT', transform: a => `COUNT(DISTINCT ${a[0]})` },
  // Aritmética de fecha.
  { name: 'DATE_ADD', transform: a => `((${a[0]})::date + (${a[1]}))` },
  { name: 'DATE_SUB', transform: a => `((${a[0]})::date - (${a[1]}))` },
  { name: 'ADD_MONTHS', transform: a => `((${a[0]})::date + ((${a[1]}) * interval '1 month'))::date` },
  { name: 'MONTHS_BETWEEN', transform: a => `(EXTRACT(YEAR FROM age((${a[0]})::timestamp,(${a[1]})::timestamp))*12 + EXTRACT(MONTH FROM age((${a[0]})::timestamp,(${a[1]})::timestamp)))` },
  // Epoch.
  { name: 'UNIX_TIMESTAMP', transform: a => (!a[0] ? `EXTRACT(EPOCH FROM now())` : `EXTRACT(EPOCH FROM (${a[0]})::timestamp)`) },
  { name: 'FROM_UNIXTIME', transform: a => `to_timestamp(${a[0]})` },
  // Partes de fecha.
  { name: 'DAYOFWEEK', transform: a => `EXTRACT(DOW FROM (${a[0]})::timestamp)` },
  { name: 'WEEKOFYEAR', transform: a => `EXTRACT(WEEK FROM (${a[0]})::timestamp)` },
  { name: 'LAST_DAY', transform: a => `(date_trunc('month',(${a[0]})::date) + interval '1 month - 1 day')::date` },
  // Muestreo manual.
  { name: 'HASH', transform: a => `hashtext((${a[0]})::text)` },

  // ── Semi-estructurado (JSON) · punto 12 ──
  // El alias de una columna JSON ya llega como jsonb dentro de la query; el
  // `(col)::jsonb` defensivo es no-op para jsonb y parsea el caso text-serializado
  // (columnas Array/Map que el extractor saca como texto). `#>>` devuelve TEXT
  // (= el string de Spark). from_json/explode NO encajan aquí (schema DDL /
  // table-generating) → diferidos a Karma.
  {
    name: 'GET_JSON_OBJECT',
    transform: a => {
      if (a.length < 2) return null;
      const path = sparkJsonPathToPgPath(a[1]);
      if (!path) return null;
      return `((${a[0]})::jsonb #>> ${path})`;
    },
  },

  // ── Regex · punto 13 ──
  // REGEXP_EXTRACT(str, pat[, idx]): idx por defecto 1; idx=0 = match completo
  // (se envuelve el patrón en un grupo externo, si no `[1]` daría la 1ª captura
  // — mismo fix probado en lib/pipelines/compilers/string.ts). PG da NULL sin
  // match, Spark da '' → COALESCE(...,'').
  {
    name: 'REGEXP_EXTRACT',
    transform: a => {
      if (a.length < 2) return null;
      const idx = a.length >= 3 && a[2] !== '' ? a[2] : '1';
      return idx === '0'
        ? `COALESCE((regexp_match(${a[0]}, '(' || ${a[1]} || ')'))[1], '')`
        : `COALESCE((regexp_match(${a[0]}, ${a[1]}))[${idx}], '')`;
    },
  },
  // REGEXP_REPLACE(str, pat, repl): flag 'g' OBLIGATORIO — Spark reemplaza TODAS
  // por defecto (PG sin 'g' sólo la 1ª). Backrefs Spark `$1` → PG `\1`.
  {
    name: 'REGEXP_REPLACE',
    transform: a => {
      if (a.length < 3) return null;
      return `regexp_replace(${a[0]}, ${a[1]}, ${sparkBackrefToPg(a[2])}, 'g')`;
    },
  },
];

// ── Punto de entrada único ──────────────────────────────────────────────────

/**
 * Reescribe el dialecto Spark→Postgres de un fragmento SQL. Orden: primero los
 * reemplazos simples (para que un `UNIX_TIMESTAMP(CURRENT_TIMESTAMP())` resuelva
 * el `now()` anidado), luego DATEDIFF (variádico), luego el registro de funciones.
 */
export function rewriteDialect(sql: string): string {
  let s = sql;
  for (const [re, rep] of SIMPLE_REPLACERS) s = s.replace(re, rep);
  s = rewriteDatediff(s);
  for (const f of DIALECT_FUNCS) s = rewriteFuncCall(s, f.name, f.transform);
  return s;
}
