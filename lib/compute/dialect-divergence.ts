// lib/compute/dialect-divergence.ts
// ============================================================================
// LAS 8 DIVERGENCIAS DE DIALECTO — medidas, con su resolución DECIDIDA.
// ============================================================================
//
// ── ¿NO TIENE TRINO SU PROPIO DIALECTO MADURO? SÍ, Y ÉSE ES EL PROBLEMA ───────
//
// Trino tiene un dialecto y un parser perfectamente maduros. DuckDB también. **El
// problema no es una carencia: es que hay DOS dialectos maduros y no coinciden.**
//
//   · DuckDB habla **sabor PostgreSQL**: `QUALIFY`, `DISTINCT ON`, `[1,2,3]`,
//     `{'a':1}`, `json_extract_string`, `LIMIT n OFFSET m`.
//   · Trino habla **sabor ANSI/Presto**: subconsulta con `row_number()`,
//     `ARRAY[1,2,3]`, `ROW(...)`, `json_extract_scalar`, `OFFSET m LIMIT n`.
//
// Los dos son correctos. Ninguno es «el estándar» — el SQL estándar deja fuera casi
// todo lo interesante y cada motor lo extiende. ⇒ **esto no se arregla esperando a
// que Trino madure; se arregla decidiendo cuál es el dialecto de Carbon SQL y
// traduciendo en la frontera.** Este fichero es esa frontera.
//
// ── POR QUÉ ES URGENTE Y NO COSMÉTICO ─────────────────────────────────────────
//
// **Junction elige el motor; el usuario no lo ve.** Una query escrita contra DuckDB
// que acabe en Trino no falla por culpa del usuario, falla por una decisión interna.
// Sin esta pieza, la única defensa es que el motor dé error — y **una de las ocho no
// da error**.
//
// ── EL DETECTOR SOBRE-DETECTA A PROPÓSITO ─────────────────────────────────────
//
// `detectDivergentFeatures` es LÉXICO, no un parser. Es una decisión, no una
// limitación de tiempo: `node-sql-parser` no parsea `QUALIFY` ni `DISTINCT ON`, que
// es precisamente lo que hay que detectar — un parser que no conoce la sintaxis
// divergente no puede avisar de ella.
//
// Y la asimetría de errores manda el diseño:
//
//   · **falso NEGATIVO** ⇒ se enruta una query a un motor que no puede ⇒ rompe, o
//     peor, devuelve otro valor. Coste: un incidente.
//   · **falso POSITIVO** ⇒ se enruta a otro motor o se rechaza. Coste: una molestia.
//
// ⇒ **ante la duda, detecta.** Un literal de cadena que contenga la palabra
// `QUALIFY` disparará una detección espuria, y está bien que lo haga.

import type { SqlFeature } from './feature-probes';

/** Por qué difieren. Sólo el tercero es peligroso. */
export type DivergenceKind =
  /** Misma capacidad, otra forma de escribirla. */
  | 'dialecto'
  /** Trino no lo tiene, pero hay equivalente escribiendo la query de otro modo. */
  | 'capacidad'
  /** ⚠️ Misma sintaxis, OTRO VALOR. No da error. */
  | 'semantica';

/** Qué se hace con ella. La decisión, tomada, junto al hecho que la motiva. */
export type Resolution =
  /** El shim la reescribe al vuelo: el usuario no se entera. */
  | 'traducir'
  /** No hay traducción de una línea; la superficie tiene que emitir otra query. */
  | 'reescribir'
  /** No se enruta a Trino. Se queda en DuckDB. */
  | 'rechazar';

export interface Divergence {
  feature: SqlFeature;
  kind: DivergenceKind;
  /** Cómo se escribe en el dialecto que hoy emiten nuestras superficies. */
  duckdb: string;
  /** El equivalente en Trino, o null si no lo hay. */
  trino: string | null;
  resolution: Resolution;
  why: string;
  /** Marcador léxico. Sobre-detecta a propósito (ver cabecera). */
  detect: RegExp;
}

/**
 * LAS OCHO. Medidas el 2026-08-07 corriendo `SQL_FEATURE_PROBES` contra DuckDB
 * (25/25) y contra Trino (17/25) — `scripts/duckdb/f3-equivalence-harness.ts`.
 *
 * ⚠️ No se editan a ojo: si el harness vuelve a medir y cambia algo, se cambia aquí
 * con el número delante.
 */
export const DIVERGENCES: readonly Divergence[] = [
  // ── dialecto puro: Trino sí puede, se escribe distinto ────────────────────
  {
    feature: 'limit-offset',
    kind: 'dialecto',
    duckdb: 'ORDER BY n LIMIT 1 OFFSET 1',
    trino: 'ORDER BY n OFFSET 1 LIMIT 1',
    resolution: 'traducir',
    // Parece un fallo de Trino y no lo es: tiene OFFSET, pero exige que vaya ANTES
    // del LIMIT (o `FETCH FIRST`). Es puro orden de cláusulas.
    why: 'Trino exige OFFSET antes de LIMIT; DuckDB/PG lo aceptan después',
    detect: /\bLIMIT\b[\s\S]{0,120}?\bOFFSET\b/i,
  },
  {
    feature: 'array-functions',
    kind: 'dialecto',
    duckdb: 'len([1, 2, 3])',
    trino: 'cardinality(ARRAY[1, 2, 3])',
    resolution: 'traducir',
    why: 'literal de array con corchete pelado vs ARRAY[…]; y len() vs cardinality()',
    detect: /(?<![\w"'`\]])\[\s*(?:'[^']*'|-?\d)/,
  },
  {
    feature: 'struct-access',
    kind: 'dialecto',
    duckdb: "{'a': 1}.a",
    trino: "CAST(ROW(1) AS ROW(a INTEGER)).a",
    resolution: 'traducir',
    // ⚠️ La traducción NO es de una línea: ROW() en Trino es posicional y el tipo
    // hay que declararlo. Se marca `traducir` porque es mecánico, no porque sea
    // trivial — y por eso lleva su propia nota en el plan.
    why: 'literal de struct {clave: valor} vs ROW() posicional con CAST al tipo',
    detect: /\{\s*'[^']*'\s*:/,
  },
  {
    feature: 'regex',
    kind: 'dialecto',
    duckdb: "regexp_replace('a1b2', '[0-9]', 'X', 'g')",
    trino: "regexp_replace('a1b2', '[0-9]', 'X')",
    resolution: 'traducir',
    // Trino reemplaza TODAS las ocurrencias por defecto ⇒ el flag 'g' sobra. Ojo:
    // otros flags (i, s) SÍ cambian semántica y no se pueden tirar sin más — van
    // como `(?i)` embebido en el patrón.
    why: "Trino no toma flags como 4º argumento; 'g' es su comportamiento por defecto",
    detect: /\bregexp_(replace|matches|extract|full_match|split_to_array)\s*\(/i,
  },
  {
    feature: 'json-access',
    kind: 'dialecto',
    duckdb: `json_extract_string('{"a":"v"}', '$.a')`,
    trino: `json_extract_scalar('{"a":"v"}', '$.a')`,
    resolution: 'traducir',
    why: 'mismo JSONPath, otro nombre de función',
    detect: /\bjson_extract_string\s*\(|->>?\s*'/i,
  },

  // ── capacidad: Trino no lo tiene, pero hay equivalente ─────────────────────
  {
    feature: 'qualify',
    kind: 'capacidad',
    duckdb: 'SELECT n FROM t QUALIFY row_number() OVER (ORDER BY n) = 1',
    trino: 'SELECT n FROM (SELECT n, row_number() OVER (ORDER BY n) rn FROM t) WHERE rn = 1',
    resolution: 'reescribir',
    // Traducible en teoría, pero exige envolver la consulta y renombrar: no es una
    // sustitución de token. Lo emite la superficie o no se emite.
    why: 'QUALIFY es azúcar de DuckDB/Snowflake; en Trino es una subconsulta',
    detect: /\bQUALIFY\b/i,
  },
  {
    feature: 'distinct-on',
    kind: 'capacidad',
    duckdb: 'SELECT DISTINCT ON (g) g, v FROM t ORDER BY g, v',
    trino: 'SELECT g, v FROM (SELECT g, v, row_number() OVER (PARTITION BY g ORDER BY v) rn FROM t) WHERE rn = 1',
    resolution: 'reescribir',
    why: 'DISTINCT ON es de PostgreSQL/DuckDB; en Trino es row_number() = 1',
    detect: /\bDISTINCT\s+ON\b/i,
  },

  // ── ⚠️ semántica: LA PELIGROSA ────────────────────────────────────────────
  {
    feature: 'timestamp-arithmetic',
    kind: 'semantica',
    duckdb: "DATE '2026-01-02' - DATE '2026-01-01'   →  1",
    trino: "date_diff('day', DATE '2026-01-01', DATE '2026-01-02')  →  1",
    resolution: 'rechazar',
    // ⭐ LA ÚNICA DE LAS OCHO QUE NO DA ERROR. Restar dos fechas es sintaxis válida
    // en los dos motores y devuelve cosas distintas: DuckDB un ENTERO de días,
    // Trino un `interval day to second` ("1 00:00:00.000").
    //
    // Se marca `rechazar` y no `traducir` A PROPÓSITO, y es la decisión más
    // importante de este fichero: traducir exigiría saber que los dos operandos son
    // fechas, y eso **no se puede saber léxicamente** — dependen del tipo de las
    // columnas, que vive en el catálogo. Una traducción que acierta el 90 % de las
    // veces aquí es peor que no traducir: convierte un fallo ruidoso en uno
    // silencioso, que es exactamente el problema que se está resolviendo.
    why: 'MISMA sintaxis, OTRO VALOR: entero de días vs interval. No lanza. No avisa',
    detect: /\bDATE\s*'[^']+'\s*-|\bTIMESTAMP\s*'[^']+'\s*-|\bCURRENT_DATE\s*-/i,
  },
];

const BY_FEATURE = new Map(DIVERGENCES.map((d) => [d.feature, d]));

export const divergenceOf = (f: SqlFeature): Divergence | undefined => BY_FEATURE.get(f);

/**
 * Qué features divergentes usa este SQL. **Sobre-detecta a propósito** — ver la
 * cabecera: un falso negativo cuesta un incidente y un falso positivo una molestia.
 *
 * NO es una lista de features del SQL: es una lista de **riesgos de enrutado**.
 */
export function detectDivergentFeatures(sql: string): SqlFeature[] {
  return DIVERGENCES.filter((d) => d.detect.test(sql)).map((d) => d.feature);
}

/** Las que impiden enrutar a Trino: todo lo que no sea `traducir`. */
export function blockingForTrino(sql: string): Divergence[] {
  return detectDivergentFeatures(sql)
    .map((f) => BY_FEATURE.get(f)!)
    .filter((d) => d.resolution !== 'traducir');
}

/** Mensaje accionable: qué usa, por qué no va, y con qué se sustituye. */
export function explainDivergence(d: Divergence): string {
  return (
    `\`${d.feature}\` (${d.kind}): ${d.why}. ` +
    (d.trino ? `En Trino se escribe: ${d.trino}` : 'No tiene equivalente en Trino.')
  );
}
