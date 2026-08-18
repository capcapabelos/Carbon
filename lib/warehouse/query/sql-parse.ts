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

import { qIdent, type PlanDialect } from './ident';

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
 *  is touched, never columns.
 *
 *  ⭐ C1 (2026-08-11) · TOMA EL DIALECTO, y no es cosmético: el caso
 *  `information_schema` **cita**, y con comillas dobles ese identificador es un
 *  LITERAL en Spark (`doubleQuotedIdentifiers=false`) ⇒ ParseException. El citado
 *  tiene que ser el MISMO que el de la CTE que emite el plan, o la referencia no
 *  casa con su relación. Por eso los dos pasan por `ident.ts`. */
/** Quita las comillas de UN segmento (`` `a` `` o `"a"` → `a`). Misma regla que
 *  `coordenada.ts`, aplicada segmento a segmento en vez de al nombre entero. */
export function descitar(s: string): string {
  if (s.startsWith('`') && s.endsWith('`')) return s.slice(1, -1).replace(/``/g, '`');
  if (s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1).replace(/""/g, '"');
  return s;
}

/**
 * Un segmento de coordenada: pelado, con backticks o con comillas dobles.
 *
 * ⭐ El backtick DOBLE (`` ` ` ``) es el escape de un backtick dentro del nombre, y
 * hay que reconocerlo aquí: `descitar` ya sabía deshacerlo (`.replace(/``/g, …)`)
 * pero este patrón no sabía casarlo, así que un nombre con backtick **partía la
 * referencia por la mitad** — el escáner registraba un prefijo como si fuera la
 * tabla. Lo cazó el test de ida y vuelta de `federation-sql`, no un usuario.
 */
export const SEGMENTO = String.raw`(?:[A-Za-z_]\w*|\`(?:[^\`]|\`\`)+\`|\"[^\"]+\")`;
const REF_CUALIFICADA = new RegExp(
  String.raw`(\b(?:FROM|JOIN)\s+)(${SEGMENTO}(?:\.${SEGMENTO})+)`, 'gi',
);

export function rewriteDottedFromRefs(sql: string, dialect: PlanDialect): string {
  // ⚠️ N·5 · el patrón admite segmentos CITADOS, y no es un detalle: con
  // `[A-Za-z_]\w*` a secas, `main.default.\`mi tabla\`` casaba sólo hasta
  // `main.default` y la referencia salía PARTIDA — el escáner registraba
  // `main.default` como si fuera la tabla. Lo cazó `check:plan-diferencial`
  // comparando contra lo que el motor lee del plan, que es para lo que existe.
  return sql.replace(REF_CUALIFICADA, (_m, kw, ref) => {
    // ⭐ M5 · N5 · `information_schema.<rel>` NO se colapsa al último segmento: se
    // colapsa al nombre ENTERO, citado. Aquí el prefijo no es una coordenada de
    // catálogo que se pueda ignorar —`tables` a secas no es nada—, es parte del
    // nombre de la relación. Citado, casa con la CTE que el plan emite con ese mismo
    // nombre (`catalog-sql/inline-relation.ts`), igual que una FQN entrecomillada
    // casa con su clave del catálogo.
    if (/^information_schema\./i.test(ref)) return `${kw}${qIdent(ref.toLowerCase(), dialect)}`;

    // ⭐⭐⭐ N·5 (2026-08-12) · **LA COORDENADA YA NO SE TIRA.**
    //
    // Esto colapsaba `a.b.c` → `c`, y el motivo era mecánico, no de diseño: el nombre
    // tenía que quedar pelado para casar con la CTE homónima que el plan antepone. El
    // precio era que el escáner **nunca veía la coordenada**, así que la clave
    // CUALIFICADA del catálogo (`"main.default.diets"`) era inalcanzable y con dos
    // tablas homónimas ganaba el orden del `Map`. Medido con los dos `diets` reales
    // (`n4-la-coordenada-desambigua.ts`): `main.default.diets` devolvía la de
    // `main.test` según qué entrada hubiera ocupado la clave pelada.
    //
    // Ahora se conserva ENTERO y citado — exactamente lo que la rama de arriba lleva
    // haciendo en producción para `information_schema`, que es la prueba de que el
    // mecanismo funciona. El citado hace tres cosas a la vez: llega intacto a
    // `resolveCatalogRef` (que prueba la clave exacta ANTES del último segmento), casa
    // con el alias de la CTE que emite el plan, y el escáner lo lee como UN nombre
    // gracias a la rama del backtick de C1.
    //
    // ⚠️ Esto NO decide qué pasa cuando la coordenada es falsa: eso lo decide el
    // régimen (`regimenDeCoordenada`). En `permisiva` sigue cayendo al último segmento
    // igual que siempre; en `estricta` no resuelve. Aquí sólo se deja de destruir el
    // dato antes de que nadie pueda decidir con él.
    //
    // ⚠️⚠️ **Y sólo para SPARK.** DuckDB resuelve el nombre PELADO con su propio AST
    // (M2c) — no sabe nada de nuestras coordenadas lógicas, así que un
    // `"main.default.ventas"` citado sería para él un nombre de tabla que no existe.
    // Acotarlo al motor que de verdad lee (`elegirMotorDeLectura` devuelve `spark` en
    // sus dos ramas) deja el camino de DuckDB **byte a byte como estaba**.
    // Los segmentos se DESCITAN antes de recomponer: la coordenada es UN identificador
    // lógico (`main.default.mi tabla`), no una cadena con comillas dentro. Así el
    // nombre que ve el catálogo es el mismo que emite el lector del plan del motor.
    const segmentos = (ref.match(new RegExp(SEGMENTO, 'g')) ?? [ref]).map(descitar);

    if (dialect !== 'spark') return `${kw}${segmentos[segmentos.length - 1]}`;
    return `${kw}${qIdent(segmentos.join('.'), dialect)}`;
  });
}

/** Collect the user's own CTE names (`WITH a AS (...), b AS (...)`) so they're
 *  NOT treated as warehouse tables. Heuristic but covers the common shapes.
 *
 *  ⭐ C1 · reconoce el nombre CITADO además del pelado. Carbon SQL declara el backtick
 *  como su identificador (§4·2 del contrato), así que un `` WITH `x` AS (…) `` es la
 *  forma que el usuario tiene delante — y sin esto su CTE se tomaba por una tabla del
 *  Warehouse y la puerta la rechazaba por no resolver. */
export function extractCteNames(sql: string): Set<string> {
  const names = new Set<string>();
  const re = /(?:\bWITH\b|,)\s*(?:RECURSIVE\s+)?(?:`([^`]+)`|"([^"]+)"|([A-Za-z_]\w*))\s+AS\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const nombre = m[1] ?? m[2] ?? m[3];
    if (nombre) names.add(nombre.toLowerCase());
  }
  return names;
}

// ── H5 · Lo que ocupa una POSICIÓN DE TABLA y no es una tabla ─────────────────
//
// `extractTableNames` sólo mira tras `FROM`/`JOIN`, así que en
// `FROM ventas, read_parquet('s3://…')` extraía únicamente `ventas`: el segundo
// item no entraba en `plan.baseTables` y la validación de tenencia de la puerta no
// lo miraba nunca. Con la SECRET de R2 sin `SCOPE`, eso era leer el object store
// con la llave compartida a través de una query que la puerta daba por buena.
//
// La puerta YA rechaza todo token que VE y no resuelve (`duck-plan.ts:136`). El
// hueco no era la política, era la VISIÓN. Esto la completa: recorre las listas de
// tablas de verdad —incluidos los items tras coma— y separa lo que es un nombre de
// lo que es una llamada a función de tabla, para que la puerta pueda negarla.

/** Neutraliza literales de cadena y comentarios conservando las posiciones, para
 *  que un `FROM` dentro de `'…'` o de `-- …` no cuente como cláusula. */
function maskNoise(sql: string): string {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (ch === "'") {
      out += ' '; i++;
      while (i < n) {
        if (sql[i] === "'" && sql[i + 1] === "'") { out += '  '; i += 2; continue; }
        if (sql[i] === "'") { out += ' '; i++; break; }
        out += ' '; i++;
      }
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      out += '  '; i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) { out += ' '; i++; }
      if (i < n) { out += '  '; i += 2; }
      continue;
    }
    out += ch; i++;
  }
  return out;
}

/** Palabras que CIERRAN una lista de tablas (lo que venga después ya no está en
 *  posición de tabla). `ON`/`USING` cierran el item pero no la lista de JOINs — da
 *  igual, porque un `JOIN` posterior la reabre. */
const CLAUSE_ENDERS = new Set([
  'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'UNION', 'INTERSECT',
  'EXCEPT', 'ON', 'USING', 'WINDOW', 'QUALIFY', 'RETURNING', 'SET', 'VALUES',
  'SELECT', 'INTO', 'FETCH', 'DISTRIBUTE', 'CLUSTER', 'SORT', 'TABLESAMPLE',
]);

/** Modificadores que pueden preceder al nombre dentro de un item de la lista. */
const ITEM_LEAD = new Set(['LATERAL', 'ONLY', 'UNNEST']);

/**
 * Las ÚNICAS funciones de tabla admitidas en el SQL Editor. Lista BLANCA a
 * propósito: son generadores puros, sin acceso al sistema de ficheros ni al
 * catálogo. Todo lo demás —`read_parquet`, `read_csv`, `glob`, `duckdb_tables`,
 * `iceberg_scan`, y cualquiera que salga en una versión futura de DuckDB— se
 * rechaza sin tener que enumerarlo.
 */
export const ALLOWED_TABLE_FUNCTIONS = new Set(['generate_series', 'range', 'unnest', 'repeat']);

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ F·1 · LAS REFERENCIAS CUALIFICADAS, CON SU POSICIÓN — para la federación
// ═══════════════════════════════════════════════════════════════════
//
// `scanTableRefs` **colapsa al último segmento** (`pg.public.ventas` → `ventas`),
// porque está pensado para correr DESPUÉS de `rewriteDottedFromRefs`. La federación
// necesita lo contrario: la coordenada ENTERA, porque su primer segmento es el que
// puede ser una conexión.
//
// ⛔⛔ Y necesita reemplazarla en el texto — que es justo lo que M2c prohibió. La
// diferencia, y es toda la diferencia:
//
//   · M2c sustituía un nombre PELADO por todo el SQL, así que `SELECT 'ventas' FROM
//     ventas` reescribía **también el literal**. No fallaba: MENTÍA.
//   · Esto localiza la referencia sobre el texto **ENMASCARADO** (`maskNoise`, que
//     neutraliza literales y comentarios **conservando las posiciones**) y devuelve
//     el RANGO. El reemplazo es por posición, no por búsqueda de texto — así que un
//     literal no puede ser alcanzado ni por accidente.
//
// ⭐ Medido: `SELECT 'pg.public.ventas' AS s FROM main.default.t` no reporta ninguna
// referencia federada, sólo la del `FROM`.

export interface RefCualificada {
  /** El texto tal cual aparece, con sus comillas si las tenía. */
  texto: string;
  /** Los segmentos ya descitados: `['pg_ventas','public','ventas']`. */
  segmentos: string[];
  inicio: number;
  fin: number;
}

/**
 * Las referencias de DOS O MÁS segmentos en posición de tabla (tras `FROM`/`JOIN`),
 * con el rango que ocupan en el SQL original.
 */
export function refsCualificadas(sql: string): RefCualificada[] {
  const enmascarado = maskNoise(sql);
  const out: RefCualificada[] = [];
  const re = new RegExp(REF_CUALIFICADA.source, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(enmascarado)) !== null) {
    const inicio = m.index + m[1]!.length;
    const fin = inicio + m[2]!.length;
    // ⚠️ El texto se corta del ORIGINAL: el enmascarado sólo sirve para SABER DÓNDE.
    const texto = sql.slice(inicio, fin);
    out.push({
      texto,
      segmentos: (texto.match(new RegExp(SEGMENTO, 'g')) ?? []).map(descitar),
      inicio,
      fin,
    });
  }
  return out;
}

/**
 * Reemplaza rangos del SQL. **Por posición**, y de atrás hacia delante para que un
 * reemplazo no desplace los siguientes.
 *
 * ⚠️ No hay ninguna búsqueda de texto aquí, y es deliberado: es lo que hace imposible
 * el fallo de M2c.
 */
export function reemplazarRangos(
  sql: string,
  cambios: Array<{ inicio: number; fin: number; texto: string }>,
): string {
  let out = sql;
  for (const c of [...cambios].sort((a, b) => b.inicio - a.inicio)) {
    out = out.slice(0, c.inicio) + c.texto + out.slice(c.fin);
  }
  return out;
}

export interface TableRefScan {
  /** Nombres en posición de tabla, incluidos los que van tras una coma. */
  names: string[];
  /** Llamadas a FUNCIÓN DE TABLA en posición de tabla (`read_parquet(…)`,
   *  `duckdb_tables()`, `glob(…)`, …). Es el vector de H5: la puerta las rechaza. */
  functions: string[];
}

/**
 * Recorre el SQL y devuelve TODO lo que ocupa una posición de tabla.
 *
 * No es un parser de SQL y no pretende serlo: es un reconocedor de la POSICIÓN.
 * Ante la duda añade el token a `names` —donde la puerta ya lo rechaza si no
 * resuelve en el catálogo del principal— en vez de callárselo, que era el fallo.
 */
export function scanTableRefs(sql: string): TableRefScan {
  const s = maskNoise(sql);
  const names: string[] = [];
  const functions: string[] = [];
  const n = s.length;

  let depth = 0;
  let listDepth = -1;   // profundidad de la lista de tablas abierta (-1 = ninguna)
  let expectItem = false;
  let i = 0;

  const skipSpace = (j: number) => { while (j < n && /\s/.test(s[j])) j++; return j; };

  while (i < n) {
    const ch = s[i];

    if (ch === '(') {
      depth++; i++;
      // `(` en posición de item = subconsulta o join anidado: su propio FROM se ve
      // al seguir recorriendo. El item queda consumido.
      expectItem = false;
      continue;
    }
    if (ch === ')') {
      depth--; i++;
      if (listDepth > depth) { listDepth = -1; expectItem = false; }
      continue;
    }
    if (ch === ',') {
      i++;
      if (listDepth === depth) expectItem = true;   // otro item de la MISMA lista
      continue;
    }
    // ⭐ C1 · el BACKTICK entra aquí, y no era cosmético: Carbon SQL declara el
    // backtick como su identificador y el plan ya emite CTEs con él. Sin esta rama,
    // `` FROM `mi tabla` `` no se veía como posición de tabla — el escáner se comía
    // los backticks de uno en uno y registraba `mi` como nombre. Fallaba CERRADO (la
    // puerta rechaza lo que no resuelve), pero con el mensaje equivocado.
    if (ch === '"' || ch === '`') {                  // identificador citado
      const q = ch;
      let j = i + 1, buf = '';
      while (j < n) {
        if (s[j] === q && s[j + 1] === q) { buf += q; j += 2; continue; }
        if (s[j] === q) { j++; break; }
        buf += s[j]; j++;
      }
      if (expectItem && buf) { names.push(buf); expectItem = false; }
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < n && /[\w$]/.test(s[j])) j++;
      const word = s.slice(i, j);
      const upper = word.toUpperCase();
      i = j;

      if (upper === 'FROM' || upper === 'JOIN') {
        listDepth = depth; expectItem = true;
        continue;
      }
      if (expectItem) {
        if (ITEM_LEAD.has(upper)) continue;          // `LATERAL x` → el nombre viene después
        const k = skipSpace(i);
        if (s[k] === '(') { functions.push(word); expectItem = false; continue; }  // función de tabla
        // Nombre cualificado `a.b.c` → interesa el ÚLTIMO segmento (el que resuelve
        // el catálogo), igual que `rewriteDottedFromRefs`.
        let last = word;
        let p = skipSpace(i);
        while (s[p] === '.') {
          let q = skipSpace(p + 1);
          // ⭐ C1 · el segmento citado puede venir con backtick (`main.default.`t``),
          // que es la forma que emite el propio plan y la que escribe un usuario de
          // Spark. Antes sólo se reconocía con comillas dobles.
          if (s[q] === '"' || s[q] === '`') {
            const qc = s[q];
            let r = q + 1, buf = '';
            while (r < n) {
              if (s[r] === qc && s[r + 1] === qc) { buf += qc; r += 2; continue; }
              if (s[r] === qc) { r++; break; }
              buf += s[r]; r++;
            }
            last = buf; p = skipSpace(r); i = r;
          } else {
            let r = q; while (r < n && /[\w$]/.test(s[r])) r++;
            if (r === q) break;
            last = s.slice(q, r); p = skipSpace(r); i = r;
          }
        }
        // ¿Es en realidad una función cualificada? (`schema.read_parquet(…)`)
        if (s[skipSpace(i)] === '(') { functions.push(last); expectItem = false; continue; }
        names.push(last);
        expectItem = false;
        continue;
      }
      if (CLAUSE_ENDERS.has(upper)) { listDepth = -1; expectItem = false; }
      continue;
    }
    i++;
  }

  return {
    names: names.filter((v, k) => names.indexOf(v) === k),
    functions: functions.filter((v, k) => functions.indexOf(v) === k),
  };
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

/** Lo que devuelve `locateDmlCommand`: dónde empieza el comando y qué hay a cada lado. */
export interface DmlCommandSite {
  /** Índice del verbo. Todo lo anterior es prólogo (típicamente `WITH …`). */
  index: number;
  /** Todo hasta el final del verbo, incluido el espacio: `WITH x AS (…) DELETE FROM `. */
  head: string;
  /** Lo que sigue al verbo, que empieza por el destino. */
  rest: string;
}

/**
 * ⭐ DÓNDE EMPIEZA EL COMANDO de un DML, saltando el prólogo de CTEs.
 *
 * Busca el verbo a profundidad de paréntesis 0 y fuera de literales, porque
 * `WITH … INSERT INTO x` es una escritura aunque no empiece por el verbo, y un
 * `'DELETE FROM x'` dentro de una cadena es un dato.
 *
 * ⚠️ **Existe como pieza COMPARTIDA por una razón medida.** Esta localización estaba
 * duplicada: `extractDmlTarget` la hacía bien —sabía saltar el `WITH`— y
 * `qualifyWriteTarget`, en la puerta, anclaba el verbo a `^`. Mientras el plan no
 * antepuso nada, la diferencia no se veía; en cuanto el plan de Spark empezó a emitir
 * CTEs (B6), la segunda **dejó de encontrar el destino y devolvió el SQL intacto en
 * silencio** — el destino sin cualificar lo capturaba el CTE homónimo. Reconocer y
 * cualificar tienen que localizar el comando en el MISMO sitio, o vuelven a divergir.
 *
 * Devuelve `null` ante cualquier ambigüedad: quien llama decide, y los dos llamantes
 * son fail-closed.
 */
export function locateDmlCommand(sql: string): DmlCommandSite | null {
  let depth = 0;
  let i = 0;
  const n = sql.length;
  // ⚠️ Esta lista tiene DOS consumidores con necesidades distintas, y conviene no
  // confundirlas al tocarla:
  //
  //   · `extractDmlTarget` — DESCUBRE el destino. Desde P·3 ya no es la fuente: el
  //     destino lo da el plan del motor, que no tiene lista de verbos.
  //   · `qualifyWriteTarget` — REESCRIBE el destino por su FQN física. Eso es
  //     manipulación de texto por naturaleza: hay que saber DÓNDE está el nombre en la
  //     cadena, y ningún plan te lo dice.
  //
  // ⇒ `ALTER TABLE` entra por el SEGUNDO motivo. Sin él, un `ALTER TABLE p4_fx_a ADD
  // COLUMN …` salía al motor con el nombre lógico pelado y moría con
  // `TABLE_OR_VIEW_NOT_FOUND` (medido en el canary de P·5). El descubrimiento sigue
  // viniendo del plan.
  const verbos = /^(INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO|ALTER\s+TABLE|CREATE\s+(?:OR\s+REPLACE\s+)?TABLE)\s+/i;

  while (i < n) {
    const c = sql[i];
    // ⚠️ El backtick va con las comillas: Spark cita con él, y sin esto un
    // `` `tabla rara` `` en el cuerpo de un CTE podría descolocar la cuenta.
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i++;
      while (i < n && sql[i] !== quote) i += sql[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '(') { depth++; i++; continue; }
    if (c === ')') { depth--; i++; continue; }
    if (depth === 0 && /[A-Za-z]/.test(c) && (i === 0 || /[\s;)]/.test(sql[i - 1]!))) {
      const m = sql.slice(i).match(verbos);
      if (m) return { index: i, head: sql.slice(0, i) + m[0], rest: sql.slice(i + m[0].length) };
    }
    i++;
  }
  return null;
}

/**
 * ⭐ W4·4 · Parte un `CREATE TABLE … AS SELECT …` en su CABECERA y su CUERPO.
 *
 * ── POR QUÉ HACE FALTA PARTIRLO ─────────────────────────────────────────────
 *
 * El plan de lectura da coordenada a los nombres pelados **anteponiendo un prólogo**
 * (`WITH tabla AS (SELECT * FROM ns.tabla) …`). Para un `SELECT` eso vale; para un
 * CTAS, **no**, y está medido contra Spark:
 *
 * ```
 * WITH … CREATE TABLE x AS SELECT …   →  ParseException
 * CREATE TABLE x AS WITH … SELECT …   →  SUCCEEDED
 * ```
 *
 * El `WITH` de un CTAS va **dentro**, después del `AS`. ⇒ Se planifica sólo el cuerpo
 * y se recompone. Y sale una propiedad de regalo: **el destino no pasa por el plan**,
 * así que no hay forma de que se lo cualifique por accidente.
 *
 * ── CÓMO ENCUENTRA EL `AS` CORRECTO ────────────────────────────────────────
 *
 * Un CTAS tiene más `AS` de los que parece: `CREATE TABLE x (a INT) USING iceberg AS
 * SELECT c AS alias FROM …`. El que separa es el **primero a profundidad de paréntesis
 * 0 seguido de `SELECT`, `WITH` o `(`** — la definición de columnas `(a INT)` sube
 * profundidad, y los alias de columna vienen después, ya dentro del cuerpo.
 *
 * Devuelve `null` si no es un CTAS (un `CREATE TABLE` con definición de columnas y sin
 * `AS` lo es), y ante cualquier ambigüedad también: el llamante manda el SQL tal cual,
 * que es el comportamiento de antes.
 */
export function splitCtas(sql: string): { head: string; body: string } | null {
  const site = locateDmlCommand(sql);
  if (!site || !/^\s*CREATE\b/i.test(site.head.slice(site.index))) return null;

  let depth = 0;
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      i++;
      while (i < n && sql[i] !== quote) i += sql[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '(') { depth++; i++; continue; }
    if (c === ')') { depth--; i++; continue; }
    if (
      depth === 0 &&
      (c === 'A' || c === 'a') &&
      (i === 0 || /[\s)]/.test(sql[i - 1]!))
    ) {
      const m = sql.slice(i).match(/^AS\s+(?=SELECT\b|WITH\b|\()/i);
      if (m) {
        const body = sql.slice(i + m[0].length);
        // Un cuerpo vacío no es un CTAS: es un SQL roto, y partirlo produciría un
        // `head` que el motor recibiría sin su `SELECT`.
        if (!body.trim()) return null;
        return { head: sql.slice(0, i + m[0].length), body };
      }
    }
    i++;
  }
  return null;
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
 * Ante cualquier ambigüedad devuelve null y la query cae al gate de solo-lectura
 * (fail-closed).
 */
export function extractDmlTarget(sql: string): string | null {
  const site = locateDmlCommand(sql);
  if (!site) return null;
  const tok = site.rest.match(/^("([^"]+)"|`([^`]+)`|[A-Za-z_][\w$]*(?:\.[A-Za-z_][\w$]*)*)/);
  return tok ? (tok[2] ?? tok[3] ?? tok[1]!) : null;
}
