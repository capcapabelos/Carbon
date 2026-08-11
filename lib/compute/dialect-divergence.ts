// lib/compute/dialect-divergence.ts
// ============================================================================
// LAS 9 DIVERGENCIAS DE DIALECTO — medidas contra SPARK, con su resolución.
// ============================================================================
//
// ⚠️ **B5·b (2026-08-09): este fichero se reescribió de Trino a Spark.** Trino se
// demolió el 2026-08-09 y su adaptador se retiró en B6. Las divergencias de abajo
// están medidas por `scripts/bridge/b5-dialecto.ts` contra el Spark 4.1.2 que sirve
// el puente — **16/25 sondas verdes, 7 ruidosas, 2 silenciosas**.
//
// ── ⭐ SPARK Y TRINO DIVERGEN CASI EN LOS MISMOS SITIOS ──────────────────────
//
// Comparado el corpus anterior (8, DuckDB↔Trino) con lo medido en Spark:
// **coinciden 7 de 8.** Sólo cambian tres cosas, y `dialect-divergence.test.ts` las
// congela para que la próxima reescritura no se haga a ojo:
//
//   · sale  `limit-offset`   — **Spark SÍ acepta `LIMIT n OFFSET m`** (Trino no)
//   · entra `timezone-cast`  — Spark exige longitud en VARCHAR; el tipo es STRING
//   · entra `null-ordering`  — ⭐ y es la más transversal de todas
//
// Porque los dos son de linaje **ANSI/JVM** y DuckDB habla **sabor PostgreSQL**:
//
//   · DuckDB: `QUALIFY`, `DISTINCT ON`, `[1,2,3]`, `{'a':1}`,
//     `json_extract_string`, `VARCHAR`, `date - date → entero`.
//   · Spark:  subconsulta con `row_number()`, `array(1,2,3)`, `named_struct(…)`,
//     `get_json_object`, `STRING`, `date - date → intervalo`.
//
// Los dos son correctos. Ninguno es «el estándar» — el SQL estándar deja fuera casi
// todo lo interesante y cada motor lo extiende. ⇒ **esto no se arregla esperando; se
// arregla decidiendo cuál es el dialecto de Carbon SQL y traduciendo en la
// frontera.** Este fichero es esa frontera.
//
// ── POR QUÉ ES URGENTE Y NO COSMÉTICO ─────────────────────────────────────────
//
// **Junction elige el motor; el usuario no lo ve.** Y desde B6 esa elección la hace
// `elegirMotorDeLectura()` a partir de **una variable de entorno**: la misma query
// puede ir a DuckDB o a Spark sin que nadie toque nada. Una query escrita contra
// DuckDB que acabe en Spark no falla por culpa del usuario: falla por una decisión
// interna que él no ve.
//
// Sin esta pieza, la única defensa es que el motor dé error — y **DOS de las nueve
// no dan error**: `timestamp-arithmetic` (devuelve "P1D" en vez de 1) y
// `null-ordering` (ordena los NULL al revés). Ésas son la razón de existir del
// fichero; las otras siete se delatan solas.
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
  /** Spark no lo tiene, pero hay equivalente escribiendo la query de otro modo. */
  | 'capacidad'
  /** ⚠️ Misma sintaxis, OTRO VALOR. No da error. */
  | 'semantica';

/** Qué se hace con ella. La decisión, tomada, junto al hecho que la motiva. */
export type Resolution =
  /** El shim la reescribe al vuelo: el usuario no se entera. */
  | 'traducir'
  /** No hay traducción de una línea; la superficie tiene que emitir otra query. */
  | 'reescribir'
  /** No se enruta a Spark. Se queda en DuckDB, o se rechaza. */
  | 'rechazar';

export interface Divergence {
  feature: SqlFeature;
  kind: DivergenceKind;
  /** Cómo se escribe en el dialecto que hoy emiten nuestras superficies. */
  duckdb: string;
  /** El equivalente en Spark SQL, o null si no lo hay. */
  spark: string | null;
  resolution: Resolution;
  /**
   * ⭐ La divergencia sólo existe **mientras dos motores puedan servir la misma
   * query**. Si sólo hay uno, su comportamiento no es «divergente»: es EL
   * comportamiento, y bloquear por él le quita al usuario una cláusula por un peligro
   * que ya no puede darse.
   */
  soloConDosMotores?: boolean;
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
  // ── dialecto puro: Spark sí puede, se escribe distinto ────────────────────
  {
    feature: 'array-functions',
    kind: 'dialecto',
    duckdb: 'len([1, 2, 3])',
    spark: 'size(array(1, 2, 3))',
    resolution: 'traducir',
    why: 'literal de array con corchete pelado vs array(…); y len() vs size()',
    detect: /(?<![\w"'`\]])\[\s*(?:'[^']*'|-?\d)/,
  },
  {
    feature: 'struct-access',
    kind: 'dialecto',
    duckdb: "{'a': 1}.a",
    spark: "named_struct('a', 1).a",
    resolution: 'traducir',
    why: 'literal de struct {clave: valor} vs named_struct(clave, valor)',
    detect: /\{\s*'[^']*'\s*:/,
  },
  {
    feature: 'regex',
    kind: 'dialecto',
    duckdb: "regexp_replace('a1b2', '[0-9]', 'X', 'g')",
    spark: "regexp_replace('a1b2', '[0-9]', 'X')",
    resolution: 'traducir',
    // ⚠️ Spark reemplaza TODAS las ocurrencias por defecto ⇒ el flag 'g' sobra, y
    // además su 4º argumento es la POSICIÓN inicial (un entero): por eso el error
    // medido no fue «argumento de más» sino `CAST_INVALID_INPUT: 'g' … to "INT"`.
    // Otros flags (i, s) SÍ cambian semántica y van como `(?i)` en el patrón.
    why: "el 4º argumento de Spark es la posición (INT), no flags; 'g' es su comportamiento por defecto",
    detect: /\bregexp_(replace|extract|extract_all|like|count|substr)\s*\(/i,
  },
  {
    feature: 'json-access',
    kind: 'dialecto',
    duckdb: `json_extract_string('{"a":"v"}', '$.a')`,
    spark: `get_json_object('{"a":"v"}', '$.a')`,
    resolution: 'traducir',
    why: 'mismo JSONPath, otro nombre de función',
    detect: /\bjson_extract_string\s*\(|->>?\s*'/i,
  },
  {
    feature: 'timezone-cast',
    kind: 'dialecto',
    duckdb: "CAST(TIMESTAMP '…' AS VARCHAR)",
    spark: "CAST(TIMESTAMP '…' AS STRING)",
    resolution: 'traducir',
    // Medido: `DATATYPE_MISSING_SIZE — DataType "VARCHAR" requires a length
    // parameter`. Spark acepta `VARCHAR(n)` pero no `VARCHAR` pelado; el tipo de
    // cadena sin longitud se llama STRING. Es la divergencia que Trino NO tenía.
    why: 'Spark exige longitud en VARCHAR; el tipo sin longitud es STRING',
    detect: /\bAS\s+VARCHAR\s*\)/i,
  },

  // ── capacidad: Spark no lo tiene, pero hay equivalente ─────────────────────
  {
    feature: 'qualify',
    kind: 'capacidad',
    duckdb: 'SELECT n FROM t QUALIFY row_number() OVER (ORDER BY n) = 1',
    spark: 'SELECT n FROM (SELECT n, row_number() OVER (ORDER BY n) rn FROM t) WHERE rn = 1',
    resolution: 'reescribir',
    // Traducible en teoría, pero exige envolver la consulta y renombrar: no es una
    // sustitución de token. Lo emite la superficie o no se emite.
    why: 'QUALIFY es azúcar de DuckDB/Snowflake; en Spark es una subconsulta',
    detect: /\bQUALIFY\b/i,
  },
  {
    feature: 'distinct-on',
    kind: 'capacidad',
    duckdb: 'SELECT DISTINCT ON (g) g, v FROM t ORDER BY g, v',
    spark: 'SELECT g, v FROM (SELECT g, v, row_number() OVER (PARTITION BY g ORDER BY v) rn FROM t) WHERE rn = 1',
    resolution: 'reescribir',
    // ⚠️ El error medido no dice «no soportado»: dice `UNRESOLVED_ROUTINE: Cannot
    // resolve routine \`ON\``. Spark parsea `DISTINCT ON (g)` como una llamada a una
    // función llamada ON. Buscar «DISTINCT ON no soportado» en sus mensajes no
    // encuentra nada.
    why: 'DISTINCT ON es de PostgreSQL/DuckDB; Spark lo lee como una función `ON`',
    detect: /\bDISTINCT\s+ON\b/i,
  },

  // ── ⚠️⚠️ semántica: LAS PELIGROSAS. Corren, no lanzan, y devuelven OTRA COSA ─
  {
    feature: 'timestamp-arithmetic',
    kind: 'semantica',
    duckdb: "DATE '2026-01-02' - DATE '2026-01-01'   →  1",
    spark: "datediff(DATE '2026-01-02', DATE '2026-01-01')  →  1",
    resolution: 'rechazar',
    // ⭐ Restar dos fechas es sintaxis válida en los dos motores y devuelve cosas
    // distintas: DuckDB un ENTERO de días, Spark un intervalo — medido: **"P1D"**.
    // (Trino daba "1 00:00:00.000": el mismo fallo, otra representación.)
    //
    // Se marca `rechazar` y no `traducir` A PROPÓSITO, y es la decisión más
    // importante de este fichero: traducir exigiría saber que los dos operandos son
    // fechas, y eso **no se puede saber léxicamente** — depende del tipo de las
    // columnas, que vive en el catálogo. Una traducción que acierta el 90 % de las
    // veces convierte un fallo ruidoso en uno silencioso, que es el problema que se
    // está resolviendo.
    why: 'MISMA sintaxis, OTRO VALOR: entero de días vs intervalo "P1D". No lanza. No avisa',
    detect: /\bDATE\s*'[^']+'\s*-|\bTIMESTAMP\s*'[^']+'\s*-|\bCURRENT_DATE\s*-/i,
  },
  {
    // ⭐⭐ LA QUE NO ESTABA, Y LA MÁS TRANSVERSAL DE TODAS.
    //
    // La destapó la sonda `grouping-sets`, **que no es el problema**: verificado
    // aparte, `GROUP BY GROUPING SETS` funciona perfectamente en Spark sin
    // `ORDER BY`. Lo que difiere es dónde va el NULL al ordenar:
    //
    //     ORDER BY x   DuckDB → [1, 2, null]   (NULLS LAST)
    //                  Spark  → [null, 1, 2]   (NULLS FIRST)
    //
    // El estándar SQL lo deja **definido por la implementación**, así que ninguno
    // de los dos está «mal» — y por eso no da error en ninguna parte.
    //
    // ⚠️ Y no se arregla por configuración: se preguntaron las **287** confs del
    // servidor (`SET -v`) y **ninguna** gobierna el orden de los NULL.
    //
    // ⇒ `rechazar` **mientras convivan dos motores**. El peligro no es la semántica
    // de Spark: es que `elegirMotorDeLectura` pueda mandar la MISMA query a uno o a
    // otro según una variable de entorno, y el usuario vea otro orden sin haber
    // cambiado nada. El día que Spark sea el único motor, esto deja de ser
    // divergencia y pasa a ser, sencillamente, el comportamiento.
    feature: 'null-ordering',
    kind: 'semantica',
    // ⭐⭐ Y ESE DÍA LLEGÓ. `elegirMotorDeLectura` devuelve `spark` en SUS DOS RAMAS
    // (lectura y escritura): DuckDB ya no puede servir una query de usuario. ⇒ el
    // peligro que justificaba `rechazar` —la misma query a un motor o a otro según una
    // variable de entorno— **no puede ocurrir**, y el precio que se pagaba era bloquear
    // CUALQUIER `ORDER BY` sin `NULLS` explícito: la cláusula más común de SQL después
    // de `WHERE`. Medido con las queries del owner: 4 de 15 rechazadas por esto.
    soloConDosMotores: true,
    duckdb: 'ORDER BY x           →  [1, 2, null]   (NULLS LAST por defecto)',
    spark: 'ORDER BY x NULLS LAST →  [1, 2, null]   (explícito; su defecto es FIRST)',
    resolution: 'rechazar',
    why: 'orden de los NULL: Spark NULLS FIRST, DuckDB NULLS LAST. Afecta a CUALQUIER query ordenada con columna nullable',
    // Sobre-detecta a propósito: cualquier ORDER BY sin `NULLS` explícito es
    // sospechoso. Un falso positivo es una molestia; un falso negativo es que el
    // usuario vea otro orden y no sepa por qué.
    detect: /\bORDER\s+BY\b(?![\s\S]*\bNULLS\s+(FIRST|LAST)\b)/i,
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

/** Las que impiden enrutar a Spark: todo lo que no sea `traducir`. */
export function blockingForSpark(sql: string): Divergence[] {
  return detectDivergentFeatures(sql)
    .map((f) => BY_FEATURE.get(f)!)
    .filter((d) => d.resolution !== 'traducir')
    // ⭐ Y las que sólo eran divergencia por CONVIVENCIA de motores dejan de bloquear:
    // con un único motor, su comportamiento ES el comportamiento. La entrada NO se
    // borra del catálogo —el conocimiento se conserva— y el día que entre un segundo
    // motor vuelve a bloquear sola, sin que nadie tenga que acordarse.
    .filter((d) => !d.soloConDosMotores);
}

/** Mensaje accionable: qué usa, por qué no va, y con qué se sustituye. */
export function explainDivergence(d: Divergence): string {
  return (
    `\`${d.feature}\` (${d.kind}): ${d.why}. ` +
    (d.spark ? `En Spark SQL se escribe: ${d.spark}` : 'No tiene equivalente en Spark SQL.')
  );
}
