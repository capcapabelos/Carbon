// lib/compute/read-probes.ts
// ============================================================================
// ⭐⭐ C2 · EL CORPUS DE CONFORMIDAD DE **LECTURA** — todo el espectro.
// ============================================================================
//
// Approach: `docs/architecture/carbon-sql-contract-approach.md` §5.
// Lo ejecuta `scripts/bridge/c2-corpus-lectura.ts`.
//
// ── QUÉ ES ESTO Y QUÉ NO ES ──────────────────────────────────────────────────
//
// ⚠️ **No sustituye a `SQL_FEATURE_PROBES` (25 sondas), y no se fusionan**: aquélla
// existe para DERIVAR `features[]` y decidir a qué motor puede ir una query
// (capability-check). Ésta existe para contestar otra pregunta: **¿lo que Carbon SQL
// promete es lo que el motor hace?** Mismo aspecto, trabajos distintos — fusionarlas
// daría un fichero que hace dos cosas y ninguna del todo.
//
// ── LA REGLA QUE HACE COMPARABLE CADA SONDA ──────────────────────────────────
//
// Toda sonda es **AUTÓNOMA**: `VALUES` y literales, cero tablas del Warehouse. Así
// corre contra cualquier motor sin datos, sin permisos y sin ensuciar nada — que es
// lo que permite usar DuckDB como REFERENCIA independiente (§5·2: para lectura el
// *completion* de sqllogictest sí es legítimo; para escritura era una trampa).
//
// Y cada sonda trae su `espera`: no comprueba «¿parsea?» sino **«¿da el valor
// correcto?»**. Un motor que acepta la sintaxis y computa mal es peor que uno que la
// rechaza — es la lección que dejó `timestamp-arithmetic` en B5/F7.
//
// ── LAS CLASES, Y CUÁL DUELE ─────────────────────────────────────────────────
//
//   SOPORTADA     hace lo declarado
//   RUIDOSO       no corre                      → barato: se ve enseguida
//   ⛔ SILENCIOSO corre y devuelve OTRA COSA     → el caro: nadie se entera
//   INCOMPARABLE  esperado `provisional` en desacuerdo → NO es un aprobado
//
// `confianza` funciona igual que en el corpus de escritura, y por el mismo motivo
// medido: en C3, **tres esperados autorizados a mano estaban mal**. Un desacuerdo con
// un `provisional` no acusa al motor: pide autorizar el esperado.
//
// Pinneo contra el que se autoriza (C0, medido): Spark **4.1.2** · `ansi.enabled=true`
// · `storeAssignmentPolicy=ANSI` · `doubleQuotedIdentifiers=false` · `timeZone=GMT` ·
// `caseSensitive=false` · NULLs FIRST en ASC.

export type EjeLectura =
  | 'tipos' | 'cast' | 'aritmetica' | 'comparacion' | 'texto' | 'temporal'
  | 'agregacion' | 'agrupacion' | 'ventana' | 'join' | 'conjuntos'
  | 'subconsulta' | 'cte' | 'orden' | 'complejos' | 'json' | 'condicional' | 'lambda';

export interface ReadProbe {
  id: string;
  eje: EjeLectura;
  /** SQL AUTÓNOMO — sin tablas del Warehouse. */
  sql: string;
  /** El resultado esperado, `JSON.stringify` de las filas. `null` = debe LANZAR. */
  espera: string | null;
  confianza: 'estandar' | 'provisional';
  porque?: string;
}

const p = (
  id: string, eje: EjeLectura, sql: string, espera: string | null,
  confianza: ReadProbe['confianza'] = 'estandar', porque?: string,
): ReadProbe => ({ id, eje, sql, espera, confianza, porque });

export const READ_PROBES: ReadProbe[] = [
  // ── TIPOS Y LITERALES ─────────────────────────────────────────────────────
  p('tipo-int', 'tipos', 'SELECT 1', '[[1]]'),
  p('tipo-bigint', 'tipos', 'SELECT CAST(9223372036854775807 AS BIGINT)', '[[9223372036854775807]]', 'estandar',
    '⛔⛔ MEDIDO 2026-08-11: devuelve 9223372036854776000. Un BIGINT no cabe en el `number` '
    + 'de JS y `JSON.parse` lo redondea. NO es divergencia de Spark —ver la sonda de al '
    + 'lado— sino del TRANSPORTE, y llega igual al navegador: el usuario ve un número '
    + 'equivocado sin ningún error. Es la 3ª vez que esta causa muerde.'),
  p('tipo-bigint-como-texto', 'tipos', 'SELECT CAST(CAST(9223372036854775807 AS BIGINT) AS STRING)', '[["9223372036854775807"]]',
    'estandar', '⭐ La sonda que DIAGNOSTICA la anterior: si en texto llegan los dígitos exactos, '
    + 'el valor es correcto en Spark y se pierde al serializar ⇒ el arreglo es del transporte, no del motor.'),
  p('tipo-decimal', 'tipos', 'SELECT CAST(1.25 AS DECIMAL(10,2))', '[["1.25"]]',
    'estandar', '⭐ Un DECIMAL viaja como TEXTO, y está BIEN: es lo que preserva la precisión. '
    + 'Contrasta con el BIGINT de arriba, que viaja como número y se corrompe — la '
    + 'inconsistencia del transporte queda medida por el par.'),
  p('tipo-double', 'tipos', 'SELECT CAST(0.1 AS DOUBLE) + CAST(0.2 AS DOUBLE)', '[[0.30000000000000004]]', 'provisional',
    'Coma flotante IEEE-754. Si el motor redondea al serializar, hay que autorizar otro esperado.'),
  p('tipo-boolean', 'tipos', 'SELECT true, false', '[[true,false]]'),
  p('tipo-string-comilla-doble', 'tipos', 'SELECT "hola"', '[["hola"]]',
    'estandar', '⭐ D2: con doubleQuotedIdentifiers=false esto es un LITERAL, no una columna.'),
  p('tipo-null', 'tipos', 'SELECT NULL', '[[null]]'),
  p('tipo-array', 'tipos', 'SELECT array(1,2,3)', '[[[1,2,3]]]'),
  p('tipo-map', 'tipos', "SELECT map('a',1)['a']", '[[1]]'),
  p('tipo-struct', 'tipos', "SELECT named_struct('x',1).x", '[[1]]'),
  p('tipo-binary', 'tipos', "SELECT CAST(hex(CAST('AB' AS BINARY)) AS STRING)", '[["4142"]]', 'provisional'),

  // ── CAST · ANSI ───────────────────────────────────────────────────────────
  p('cast-texto-a-int-invalido', 'cast', "SELECT CAST('abc' AS INT)", null,
    'estandar', 'ANSI: lanza CAST_INVALID_INPUT. Sin ANSI daría NULL.'),
  p('cast-texto-a-int-valido', 'cast', "SELECT CAST('42' AS INT)", '[[42]]'),
  p('cast-try', 'cast', "SELECT try_cast('abc' AS INT)", '[[null]]',
    'estandar', 'La válvula de escape de ANSI: el usuario pide explícitamente el NULL.'),
  p('cast-double-a-int-trunca', 'cast', 'SELECT CAST(1.9 AS INT)', '[[1]]',
    'estandar', 'Truncamiento hacia cero, no redondeo. Es distinto del DECIMAL de C3.'),
  p('cast-bool-a-int', 'cast', 'SELECT CAST(true AS INT)', '[[1]]'),

  // ── ARITMÉTICA · ANSI ─────────────────────────────────────────────────────
  p('arit-div-cero-entero', 'aritmetica', 'SELECT 1/0', null, 'estandar', 'ANSI: DIVIDE_BY_ZERO.'),
  p('arit-div-entera', 'aritmetica', 'SELECT 7/2', '[[3.5]]',
    'estandar', '⭐ `/` en Spark da DOUBLE, no división entera. Quien viene de Postgres espera 3.'),
  p('arit-div-entera-explicita', 'aritmetica', 'SELECT 7 div 2', '[[3]]', 'provisional'),
  p('arit-modulo-negativo', 'aritmetica', 'SELECT -7 % 3', '[[-1]]',
    'estandar', 'El signo lo pone el dividendo. Varía entre motores.'),
  p('arit-overflow', 'aritmetica', 'SELECT CAST(2147483647 AS INT) + CAST(1 AS INT)', null, 'estandar'),
  p('arit-suma-null', 'aritmetica', 'SELECT 1 + NULL', '[[null]]'),
  p('arit-decimal-precision', 'aritmetica', 'SELECT CAST(1 AS DECIMAL(10,2)) / CAST(3 AS DECIMAL(10,2))', '[["0.3333333333333"]]', 'estandar',
    'La escala del cociente la decide el motor. ✅ MEDIDO: 13 decimales, y viaja como texto. Promovida.'),

  // ── COMPARACIÓN · lógica de TRES valores ──────────────────────────────────
  p('cmp-igual-null', 'comparacion', 'SELECT 1 = NULL', '[[null]]'),
  p('cmp-distinto-null', 'comparacion', "SELECT 'a' <> NULL", '[[null]]',
    'estandar', '⭐ El hermano de lectura del CORRUPTOR de C3: aquí es null, como debe.'),
  p('cmp-is-distinct-from', 'comparacion', 'SELECT 1 IS DISTINCT FROM NULL', '[[true]]'),
  p('cmp-null-safe', 'comparacion', 'SELECT NULL <=> NULL', '[[true]]',
    'estandar', '`<=>` es la igualdad null-safe de Spark; no existe en ANSI.'),
  p('cmp-not-in-null', 'comparacion', "SELECT 'b' NOT IN ('a', NULL)", '[[null]]',
    'estandar', '⭐ El clásico: NUNCA es TRUE. Quien lo escribe casi siempre cree que sí.'),
  p('cmp-in-simple', 'comparacion', "SELECT 'b' IN ('a','b')", '[[true]]'),
  p('cmp-between', 'comparacion', 'SELECT 5 BETWEEN 1 AND 10', '[[true]]'),
  p('cmp-and-null', 'comparacion', 'SELECT false AND NULL', '[[false]]',
    'estandar', 'FALSE AND UNKNOWN = FALSE. Un motor que dé null aquí rompe todo filtro.'),
  p('cmp-or-null', 'comparacion', 'SELECT true OR NULL', '[[true]]'),

  // ── TEXTO ─────────────────────────────────────────────────────────────────
  p('txt-substring-base-1', 'texto', "SELECT substring('abcdef', 2, 3)", '[["bcd"]]',
    'estandar', '⭐ SQL indexa desde 1. Un motor base-0 daría "cde" sin avisar.'),
  p('txt-concat', 'texto', "SELECT concat('a','b')", '[["ab"]]'),
  p('txt-concat-null', 'texto', "SELECT concat('a', NULL)", '[[null]]', 'provisional',
    'Spark propaga el null; Postgres con `||` también, pero `concat` de Postgres lo IGNORA.'),
  p('txt-length', 'texto', "SELECT length('añb')", '[[3]]', 'estandar', 'Caracteres, no bytes.'),
  p('txt-upper', 'texto', "SELECT upper('añb')", '[["AÑB"]]'),
  p('txt-trim', 'texto', "SELECT trim('  a  ')", '[["a"]]'),
  p('txt-like', 'texto', "SELECT 'abc' LIKE 'a%'", '[[true]]'),
  p('txt-like-escape', 'texto', "SELECT 'a%b' LIKE 'a\\\\%b'", '[[true]]', 'provisional'),
  p('txt-rlike', 'texto', "SELECT rlike('abc', '^a.c$')", '[[true]]'),
  p('txt-split', 'texto', "SELECT split('a,b', ',')[1]", '[["b"]]',
    'estandar', '⭐ El array SÍ indexa desde 0, aunque `substring` indexe desde 1. Es la incoherencia propia de Spark.'),
  p('txt-replace', 'texto', "SELECT replace('aaa','a','b')", '[["bbb"]]'),
  p('txt-lpad', 'texto', "SELECT lpad('7', 3, '0')", '[["007"]]'),
  p('txt-position', 'texto', "SELECT position('c' IN 'abc')", '[[3]]', 'provisional'),

  // ── TEMPORAL · timeZone=GMT · timeParserPolicy=CORRECTED ──────────────────
  p('tmp-date-literal', 'temporal', "SELECT CAST(DATE '2026-03-01' AS STRING)", '[["2026-03-01"]]'),
  p('tmp-fecha-invalida', 'temporal', "SELECT DATE '2026-02-29'", null,
    'estandar', '2026 no es bisiesto; CORRECTED debe lanzar en vez de deslizar al 1 de marzo.'),
  p('tmp-date-add', 'temporal', "SELECT CAST(date_add(DATE '2026-01-31', 1) AS STRING)", '[["2026-02-01"]]'),
  p('tmp-datediff', 'temporal', "SELECT datediff(DATE '2026-03-01', DATE '2026-02-01')", '[[28]]'),
  p('tmp-resta-fechas', 'temporal', "SELECT CAST((DATE '2026-03-01' - DATE '2026-02-01') AS STRING)", '[["INTERVAL \'28\' DAY"]]', 'provisional',
    '⭐ La divergencia medida en B5: Spark da un INTERVALO, DuckDB un entero. Misma sintaxis, otro tipo.'),
  p('tmp-date-trunc', 'temporal', "SELECT CAST(date_trunc('MONTH', DATE '2026-03-15') AS STRING)", '[["2026-03-01 00:00:00"]]', 'provisional'),
  p('tmp-extract', 'temporal', "SELECT extract(MONTH FROM DATE '2026-03-15')", '[[3]]'),
  p('tmp-ts-literal', 'temporal', "SELECT CAST(TIMESTAMP '2026-03-15 10:20:30' AS STRING)", '[["2026-03-15 10:20:30"]]',
    'estandar', 'Ida y vuelta con tz=GMT. Un desplazamiento aquí corre TODAS las fechas.'),
  p('tmp-interval', 'temporal', "SELECT CAST(DATE '2026-01-31' + INTERVAL 1 MONTH AS STRING)", '[["2026-02-28"]]', 'provisional',
    'El fin de mes al sumar meses: cada motor lo satura a su manera.'),

  // ── AGREGACIÓN ────────────────────────────────────────────────────────────
  p('agg-count-estrella', 'agregacion', 'SELECT count(*) FROM (VALUES (1),(NULL),(2)) t(x)', '[[3]]'),
  p('agg-count-columna', 'agregacion', 'SELECT count(x) FROM (VALUES (1),(NULL),(2)) t(x)', '[[2]]',
    'estandar', '⭐ `count(col)` NO cuenta NULLs; `count(*)` sí. Confundirlos cambia todo informe.'),
  p('agg-count-distinct', 'agregacion', 'SELECT count(DISTINCT x) FROM (VALUES (1),(1),(2)) t(x)', '[[2]]'),
  p('agg-sum-nulls', 'agregacion', 'SELECT sum(x) FROM (VALUES (1),(NULL),(2)) t(x)', '[[3]]',
    'estandar', 'SUM ignora NULLs; no los trata como 0.'),
  p('agg-sum-vacio', 'agregacion', 'SELECT sum(x) FROM (VALUES (1)) t(x) WHERE x > 99', '[[null]]',
    'estandar', '⭐ SUM de cero filas es NULL, no 0. Es la fuente clásica del «0» que en realidad es «no hay dato».'),
  p('agg-avg', 'agregacion', 'SELECT avg(x) FROM (VALUES (1),(2),(NULL)) t(x)', '[[1.5]]',
    'estandar', 'Divide entre 2, no entre 3.'),
  p('agg-min-max-null', 'agregacion', 'SELECT min(x), max(x) FROM (VALUES (1),(NULL),(3)) t(x)', '[[1,3]]'),
  p('agg-filter', 'agregacion', 'SELECT count(*) FILTER (WHERE x > 1) FROM (VALUES (1),(2),(3)) t(x)', '[[2]]', 'provisional'),
  p('agg-collect-list', 'agregacion', 'SELECT size(collect_list(x)) FROM (VALUES (1),(NULL),(2)) t(x)', '[[2]]', 'provisional'),

  // ── AGRUPACIÓN ────────────────────────────────────────────────────────────
  p('grp-having', 'agrupacion',
    'SELECT x FROM (VALUES (1),(1),(2)) t(x) GROUP BY x HAVING count(*) > 1', '[[1]]'),
  p('grp-grouping-sets', 'agrupacion',
    'SELECT count(*) FROM (VALUES (1,10),(2,20)) t(a,b) GROUP BY GROUPING SETS ((a),(b))', '[[1],[1],[1],[1]]', 'provisional'),
  p('grp-rollup', 'agrupacion',
    'SELECT count(*) AS n FROM (VALUES (1),(2)) t(a) GROUP BY ROLLUP(a) ORDER BY n', '[[1],[1],[2]]', 'estandar',
    '⭐ La 1ª versión no llevaba ORDER BY y falló por el ORDEN, no por el valor. Sin ORDER '
    + 'BY el orden no está garantizado: una sonda que lo asume mide el plan, no la semántica.'),
  p('grp-null-es-un-grupo', 'agrupacion',
    'SELECT count(*) FROM (VALUES (1),(NULL),(NULL)) t(x) GROUP BY x ORDER BY 1', '[[1],[2]]',
    'estandar', 'Los NULL forman UN grupo entre ellos, aunque NULL <> NULL.'),

  // ── VENTANA ───────────────────────────────────────────────────────────────
  p('win-row-number', 'ventana',
    'SELECT row_number() OVER (ORDER BY x) FROM (VALUES (2),(1)) t(x)', '[[1],[2]]'),
  p('win-rank-vs-dense', 'ventana',
    'SELECT rank() OVER (ORDER BY x), dense_rank() OVER (ORDER BY x) FROM (VALUES (1),(1),(2)) t(x)', '[[1,1],[1,1],[3,2]]'),
  p('win-lag', 'ventana',
    'SELECT lag(x) OVER (ORDER BY x) FROM (VALUES (1),(2)) t(x)', '[[null],[1]]'),
  p('win-frame-rows', 'ventana',
    'SELECT sum(x) OVER (ORDER BY x ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) FROM (VALUES (1),(2)) t(x)', '[[1],[3]]'),
  p('win-qualify', 'ventana',
    'SELECT x FROM (VALUES (1),(2)) t(x) QUALIFY row_number() OVER (ORDER BY x) = 1', null,
    'estandar', '⭐ Spark NO tiene QUALIFY (DuckDB sí). Divergencia de CAPACIDAD, medida en B5.'),

  // ── JOIN ──────────────────────────────────────────────────────────────────
  p('join-inner', 'join',
    'SELECT count(*) FROM (VALUES (1),(2)) a(x) JOIN (VALUES (1)) b(y) ON a.x = b.y', '[[1]]'),
  p('join-left', 'join',
    'SELECT count(*) FROM (VALUES (1),(2)) a(x) LEFT JOIN (VALUES (1)) b(y) ON a.x = b.y', '[[2]]'),
  p('join-full-outer', 'join',
    'SELECT count(*) FROM (VALUES (1)) a(x) FULL OUTER JOIN (VALUES (2)) b(y) ON a.x = b.y', '[[2]]'),
  p('join-cross', 'join',
    'SELECT count(*) FROM (VALUES (1),(2)) a(x) CROSS JOIN (VALUES (1),(2)) b(y)', '[[4]]'),
  p('join-semi', 'join',
    'SELECT count(*) FROM (VALUES (1),(2)) a(x) LEFT SEMI JOIN (VALUES (1)) b(y) ON a.x = b.y', '[[1]]', 'provisional'),
  p('join-anti', 'join',
    'SELECT count(*) FROM (VALUES (1),(2)) a(x) LEFT ANTI JOIN (VALUES (1)) b(y) ON a.x = b.y', '[[1]]', 'provisional'),
  p('join-null-no-casa', 'join',
    'SELECT count(*) FROM (VALUES (NULL)) a(x) JOIN (VALUES (NULL)) b(y) ON a.x = b.y', '[[0]]',
    'estandar', 'NULL no casa con NULL en un JOIN por igualdad.'),

  // ── CONJUNTOS ─────────────────────────────────────────────────────────────
  p('conj-union-dedup', 'conjuntos', 'SELECT count(*) FROM (SELECT 1 UNION SELECT 1)', '[[1]]'),
  p('conj-union-all', 'conjuntos', 'SELECT count(*) FROM (SELECT 1 UNION ALL SELECT 1)', '[[2]]'),
  p('conj-intersect', 'conjuntos', 'SELECT count(*) FROM (SELECT 1 INTERSECT SELECT 1)', '[[1]]'),
  p('conj-except', 'conjuntos', 'SELECT count(*) FROM (SELECT 1 EXCEPT SELECT 1)', '[[0]]'),
  p('conj-union-null-dedup', 'conjuntos', 'SELECT count(*) FROM (SELECT NULL UNION SELECT NULL)', '[[1]]',
    'estandar', '⭐ En UNION dos NULL SÍ se consideran iguales, al revés que en un JOIN.'),

  // ── SUBCONSULTA ───────────────────────────────────────────────────────────
  p('sub-escalar', 'subconsulta', 'SELECT (SELECT 1)', '[[1]]'),
  p('sub-escalar-vacia', 'subconsulta', 'SELECT (SELECT 1 WHERE false)', '[[null]]',
    'estandar', 'Una escalar sin filas es NULL, no un error.'),
  p('sub-exists', 'subconsulta', 'SELECT EXISTS (SELECT 1)', '[[true]]'),
  p('sub-correlacionada', 'subconsulta',
    'SELECT (SELECT count(*) FROM (VALUES (1)) b(y) WHERE b.y = a.x) FROM (VALUES (1)) a(x)', '[[1]]'),

  // ── CTE ───────────────────────────────────────────────────────────────────
  p('cte-simple', 'cte', 'WITH c AS (SELECT 1 AS n) SELECT n FROM c', '[[1]]'),
  p('cte-multiple', 'cte', 'WITH a AS (SELECT 1 AS n), b AS (SELECT n+1 AS m FROM a) SELECT m FROM b', '[[2]]'),
  p('cte-citada-backtick', 'cte', 'WITH `c x` AS (SELECT 1 AS n) SELECT n FROM `c x`', '[[1]]',
    'estandar', '⭐ El identificador de Carbon SQL es el backtick (§4·2). Es lo que emite el plan.'),
  p('cte-recursiva', 'cte',
    'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r WHERE n < 3) SELECT count(*) FROM r', '[[3]]', 'provisional'),

  // ── ORDEN ─────────────────────────────────────────────────────────────────
  p('ord-nulls-first-asc', 'orden',
    'SELECT x FROM (VALUES (1),(NULL),(2)) t(x) ORDER BY x ASC', '[[null],[1],[2]]',
    'estandar', '⭐ MEDIDO en C0: Spark pone los NULL PRIMERO en ASC. Es la divergencia más transversal que hay: afecta a CUALQUIER query ordenada por columna nullable.'),
  p('ord-nulls-last-explicito', 'orden',
    'SELECT x FROM (VALUES (1),(NULL)) t(x) ORDER BY x ASC NULLS LAST', '[[1],[null]]'),
  p('ord-desc', 'orden', 'SELECT x FROM (VALUES (1),(NULL),(2)) t(x) ORDER BY x DESC', '[[2],[1],[null]]', 'provisional'),
  p('ord-ordinal', 'orden', 'SELECT x FROM (VALUES (2),(1)) t(x) ORDER BY 1', '[[1],[2]]'),
  p('ord-limit-offset', 'orden',
    'SELECT x FROM (VALUES (1),(2),(3)) t(x) ORDER BY x LIMIT 1 OFFSET 1', '[[2]]',
    'estandar', 'Spark SÍ acepta LIMIT … OFFSET (Trino no lo hacía). Medido en B5.'),

  // ── COMPLEJOS ─────────────────────────────────────────────────────────────
  p('cplx-array-base-0', 'complejos', 'SELECT array(10,20,30)[0]', '[[10]]',
    'estandar', '⭐ Los arrays indexan desde 0 mientras `substring` indexa desde 1. Incoherencia real de Spark, y hay que publicarla.'),
  p('cplx-array-fuera-de-rango', 'complejos', 'SELECT array(1)[5]', null, 'provisional',
    'Con ANSI debería lanzar; sin ANSI daría NULL.'),
  p('cplx-map-ausente', 'complejos', "SELECT map('a',1)['z']", '[[null]]', 'provisional'),
  p('cplx-explode', 'complejos', 'SELECT count(*) FROM (SELECT explode(array(1,2,3)))', '[[3]]'),
  p('cplx-size-null', 'complejos', 'SELECT size(CAST(NULL AS ARRAY<INT>))', '[[null]]', 'estandar',
    '✅ MEDIDO: devuelve NULL, no -1. El folclore del -1 es de `legacy.sizeOfNull`, que en '
    + 'Spark 4 con ANSI está apagado. Promovida — y el -1 era MI esperado, no el motor.'),

  // ── JSON ──────────────────────────────────────────────────────────────────
  p('json-get', 'json', `SELECT get_json_object('{"a":1}', '$.a')`, '[["1"]]',
    'estandar', 'Devuelve STRING, no número: el que compare con 1 se lleva una sorpresa.'),
  p('json-ausente', 'json', `SELECT get_json_object('{"a":1}', '$.z')`, '[[null]]'),
  p('json-from-json', 'json', `SELECT from_json('{"a":1}', 'a INT').a`, '[[1]]', 'provisional'),

  // ── CONDICIONAL ───────────────────────────────────────────────────────────
  p('cond-case', 'condicional', "SELECT CASE WHEN 1=1 THEN 'x' ELSE 'y' END", '[["x"]]'),
  p('cond-case-sin-else', 'condicional', "SELECT CASE WHEN 1=2 THEN 'x' END", '[[null]]'),
  p('cond-coalesce', 'condicional', 'SELECT coalesce(NULL, NULL, 3)', '[[3]]'),
  p('cond-nullif', 'condicional', 'SELECT nullif(1, 1)', '[[null]]'),
  p('cond-if', 'condicional', "SELECT if(true, 'a', 'b')", '[["a"]]'),

  // ── LAMBDA / ORDEN SUPERIOR ───────────────────────────────────────────────
  p('lambda-transform', 'lambda', 'SELECT transform(array(1,2), x -> x * 2)', '[[[2,4]]]'),
  p('lambda-filter', 'lambda', 'SELECT filter(array(1,2,3), x -> x > 1)', '[[[2,3]]]'),
  p('lambda-aggregate', 'lambda', 'SELECT aggregate(array(1,2,3), 0, (acc, x) -> acc + x)', '[[6]]', 'provisional'),
];

/**
 * ⛔ Divergencias de LECTURA confirmadas y aceptadas. Misma función que en el corpus
 * de escritura: sin esta raya el gate sería un informe permanentemente rojo.
 * Se rellena con lo que la primera corrida confirme.
 */
export const DIVERGENCIAS_LECTURA_CONOCIDAS: Record<string, string> = {
  'tipo-bigint':
    '⛔⛔ 2026-08-11 · **UN BIGINT PIERDE PRECISIÓN AL LLEGAR AL CLIENTE.** '
    + '`9223372036854775807` → `9223372036854776000`. La sonda hermana '
    + '`tipo-bigint-como-texto` demuestra que **el valor es correcto en Spark**: se pierde '
    + 'al serializar, porque el `number` de JS no llega a 2^63 y `JSON.parse` redondea. '
    + '⇒ **NO es divergencia de dialecto: es defecto del TRANSPORTE**, y llega igual al '
    + 'navegador ⇒ el usuario ve un número equivocado **sin ningún error**. '
    + 'Es la 3ª vez que esta causa muerde (los snapshot-id del write path, el gate de C3·0 '
    + 'y ahora dato de usuario). Arreglo: que el puente serialice los enteros de 64 bits '
    + 'como texto —que es lo que YA hace con DECIMAL— y que la superficie los trate como '
    + 'tales. Se queda en la línea base hasta entonces.',
};
