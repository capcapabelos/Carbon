// lib/compute/feature-probes.ts
// ============================================================================
// F3.1 — el corpus de SONDAS de features + el capability-check determinista.
// ============================================================================
//
// F2 dejó `capabilities().features: []` en los 4 motores A PROPÓSITO: declarar a
// mano qué SQL soporta cada motor es exactamente el "por fe" que junction.md §9·11
// prohíbe. Esto aporta el mecanismo para DERIVARLO:
//
//    SQL_FEATURE_PROBES ──(harness F3.3, ejecución real)──► features[]
//                                                             │
//                        capabilities() ◄─────────────────────┘
//                             │
//                             ▼   capability-check DETERMINISTA (capa-3)
//                        selectEngine(query) — sin intentar-y-medir
//
// Cada sonda es autónoma: NO toca ninguna tabla del Warehouse (usa VALUES/literales),
// así que se puede correr contra cualquier motor sin datos previos, sin permisos de
// tenencia y sin ensuciar nada. Y trae su `expected`, de modo que la sonda no solo
// comprueba "¿parsea?" sino "¿da el resultado CORRECTO?" — un motor que acepta la
// sintaxis y computa mal es peor que uno que la rechaza.
//
// Ver docs/architecture/junction-f3-equivalence.md §3.
// ============================================================================

import type { Engine } from './contract';
import { getEngineAdapter } from './engines';
import type { TabularResult } from './equivalence';

/** Identificador ESTABLE de una capacidad SQL. Es lo que acaba en `features[]`, así
 *  que renombrarlo invalida las whitelists ya derivadas — tratarlo como un contrato. */
export type SqlFeature =
  | 'cte'
  | 'cte-recursive'
  | 'window-function'
  | 'window-frame'
  | 'qualify'
  | 'grouping-sets'
  | 'lateral-join'
  | 'full-outer-join'
  | 'except-intersect'
  | 'case-expression'
  | 'string-functions'
  | 'regex'
  | 'json-access'
  | 'array-functions'
  | 'struct-access'
  | 'timestamp-arithmetic'
  | 'timezone-cast'
  | 'decimal-precision'
  | 'distinct-on'
  | 'aggregate-filter'
  | 'subquery-scalar'
  | 'exists-predicate'
  | 'union-all'
  | 'order-by-expression'
  | 'limit-offset'
  // ⭐ B5 (2026-08-09) · NO tiene sonda propia en `SQL_FEATURE_PROBES`, y es
  // deliberado: no es una capacidad que un motor tenga o no tenga, es **cómo
  // ordena los NULL**. La destapó la sonda `grouping-sets` de rebote, porque su
  // resultado esperado incluye una fila NULL.
  //
  // Existe como `SqlFeature` para poder nombrarla en `DIVERGENCES` — que es donde
  // sí importa, porque afecta a CUALQUIER query ordenada con columna nullable.
  | 'null-ordering';

export interface FeatureProbe {
  feature: SqlFeature;
  /** SQL AUTÓNOMO — no referencia ninguna tabla del catálogo (VALUES/literales).
   *  Así la sonda corre contra cualquier motor sin datos ni permisos previos. */
  sql: string;
  /** El resultado CORRECTO. Una sonda que solo mira "¿no lanzó?" deja pasar motores
   *  que parsean y computan mal — el fallo más caro de todos. */
  expected: TabularResult;
  /** Para qué sirve, en una línea (aparece en el informe del harness). */
  why: string;
}

const R = (columns: string[], rows: Record<string, unknown>[]): TabularResult => ({
  columns: columns.map((name) => ({ name })),
  rows,
});

/**
 * EL CORPUS. Ordenado de lo más básico a lo más exótico: si falla `cte`, lo que
 * venga después importa poco. Cubre lo que las superficies live-SQL de Carbon
 * realmente producen (sql-editor, dashboards, pipeline-preview).
 */
export const SQL_FEATURE_PROBES: readonly FeatureProbe[] = [
  {
    feature: 'cte',
    why: 'CTEs: la base de la expansión de VISTAS a CTE que hace duck-plan',
    sql: 'WITH t AS (SELECT 1 AS n) SELECT n FROM t',
    expected: R(['n'], [{ n: 1 }]),
  },
  {
    feature: 'cte-recursive',
    why: 'jerarquías (ontología, lineage); Substrait NO la modela con fidelidad',
    sql:
      'WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 3) ' +
      'SELECT sum(n) AS s FROM c',
    expected: R(['s'], [{ s: 6 }]),
  },
  {
    feature: 'union-all',
    why: 'unión de particiones/fuentes',
    sql: 'SELECT 1 AS n UNION ALL SELECT 2',
    expected: R(['n'], [{ n: 1 }, { n: 2 }]),
  },
  {
    feature: 'except-intersect',
    why: 'diffs de conjuntos (reconciliación, checks de calidad)',
    sql: 'SELECT n FROM (VALUES (1),(2),(3)) AS t(n) EXCEPT SELECT n FROM (VALUES (2)) AS u(n)',
    expected: R(['n'], [{ n: 1 }, { n: 3 }]),
  },
  {
    feature: 'window-function',
    why: 'ranking/row_number — omnipresente en dashboards',
    sql:
      'SELECT n, row_number() OVER (ORDER BY n) AS rn FROM (VALUES (10),(20)) AS t(n) ORDER BY n',
    expected: R(['n', 'rn'], [{ n: 10, rn: 1 }, { n: 20, rn: 2 }]),
  },
  {
    feature: 'window-frame',
    why: 'running totals / medias móviles (series temporales)',
    sql:
      'SELECT sum(n) OVER (ORDER BY n ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running ' +
      'FROM (VALUES (1),(2),(3)) AS t(n) ORDER BY n',
    expected: R(['running'], [{ running: 1 }, { running: 3 }, { running: 6 }]),
  },
  {
    feature: 'qualify',
    why: 'filtrar por el resultado de una ventana sin subquery — NO es estándar SQL',
    sql:
      'SELECT n FROM (VALUES (1),(2),(3)) AS t(n) QUALIFY row_number() OVER (ORDER BY n) = 1',
    expected: R(['n'], [{ n: 1 }]),
  },
  {
    feature: 'grouping-sets',
    why: 'sub-totales en dashboards; roundtrip de Substrait incompleto (junction.md §10)',
    sql:
      'SELECT g, count(*) AS c FROM (VALUES (1),(1),(2)) AS t(g) ' +
      'GROUP BY GROUPING SETS ((g), ()) ORDER BY g',
    expected: R(['g', 'c'], [{ g: 1, c: 2 }, { g: 2, c: 1 }, { g: null, c: 3 }]),
  },
  {
    feature: 'aggregate-filter',
    why: 'agregados condicionales (KPIs) sin CASE anidado',
    sql: 'SELECT count(*) FILTER (WHERE n > 1) AS c FROM (VALUES (1),(2),(3)) AS t(n)',
    expected: R(['c'], [{ c: 2 }]),
  },
  {
    feature: 'lateral-join',
    why: 'top-N por grupo (correlated); soporte muy desigual entre motores',
    sql:
      'SELECT t.n, l.d FROM (VALUES (1),(2)) AS t(n), LATERAL (SELECT t.n * 2 AS d) AS l ORDER BY t.n',
    expected: R(['n', 'd'], [{ n: 1, d: 2 }, { n: 2, d: 4 }]),
  },
  {
    feature: 'full-outer-join',
    why: 'reconciliación de dos fuentes (el join que más motores cojean)',
    sql:
      'SELECT a.n AS l, b.n AS r FROM (VALUES (1)) AS a(n) ' +
      'FULL OUTER JOIN (VALUES (2)) AS b(n) ON a.n = b.n ORDER BY l NULLS LAST',
    expected: R(['l', 'r'], [{ l: 1, r: null }, { l: null, r: 2 }]),
  },
  {
    feature: 'distinct-on',
    why: 'primera fila por grupo — extensión, no estándar',
    sql: 'SELECT DISTINCT ON (g) g, v FROM (VALUES (1,10),(1,20)) AS t(g,v) ORDER BY g, v',
    expected: R(['g', 'v'], [{ g: 1, v: 10 }]),
  },
  {
    feature: 'case-expression',
    why: 'derivadas condicionales (el 90% de las columnas calculadas)',
    sql: "SELECT CASE WHEN 1 = 1 THEN 'y' ELSE 'n' END AS r",
    expected: R(['r'], [{ r: 'y' }]),
  },
  {
    feature: 'subquery-scalar',
    why: 'subconsulta escalar en el SELECT',
    sql: 'SELECT (SELECT max(n) FROM (VALUES (1),(5)) AS t(n)) AS m',
    expected: R(['m'], [{ m: 5 }]),
  },
  {
    feature: 'exists-predicate',
    why: 'semi-join; roundtrip de Substrait incompleto (junction.md §10)',
    sql: 'SELECT 1 AS r WHERE EXISTS (SELECT 1)',
    expected: R(['r'], [{ r: 1 }]),
  },
  {
    feature: 'string-functions',
    why: 'limpieza de texto en pipelines',
    sql: "SELECT upper(trim('  ab  ')) AS s, length('abc') AS n",
    expected: R(['s', 'n'], [{ s: 'AB', n: 3 }]),
  },
  {
    feature: 'regex',
    why: 'extracción/validación por patrón (sintaxis divergente entre motores)',
    sql: "SELECT regexp_replace('a1b2', '[0-9]', 'X', 'g') AS s",
    expected: R(['s'], [{ s: 'aXbX' }]),
  },
  {
    feature: 'json-access',
    why: 'las columnas JSON_ENCODED del overlay de Carbon (12 tipos complejos)',
    sql: `SELECT json_extract_string('{"a":"v"}', '$.a') AS s`,
    expected: R(['s'], [{ s: 'v' }]),
  },
  {
    feature: 'array-functions',
    why: 'columnas Array del BASE_TYPE de Carbon',
    sql: 'SELECT len([1, 2, 3]) AS n',
    expected: R(['n'], [{ n: 3 }]),
  },
  {
    feature: 'struct-access',
    why: 'columnas Object/Map del BASE_TYPE de Carbon',
    sql: "SELECT {'a': 1}.a AS n",
    expected: R(['n'], [{ n: 1 }]),
  },
  {
    feature: 'timestamp-arithmetic',
    why: 'ventanas temporales en dashboards',
    sql: "SELECT DATE '2026-01-02' - DATE '2026-01-01' AS d",
    expected: R(['d'], [{ d: 1 }]),
  },
  {
    feature: 'timezone-cast',
    why: 'la fuente #1 de divergencia silenciosa entre motores',
    sql: "SELECT CAST(TIMESTAMP '2026-01-01 00:00:00' AS VARCHAR) AS s",
    expected: R(['s'], [{ s: '2026-01-01 00:00:00' }]),
  },
  {
    feature: 'decimal-precision',
    why: 'importes: DECIMAL vs double decide si las sumas cuadran',
    sql: "SELECT CAST('0.1' AS DECIMAL(10,2)) + CAST('0.2' AS DECIMAL(10,2)) AS d",
    expected: R(['d'], [{ d: 0.3 }]),
  },
  {
    feature: 'order-by-expression',
    why: 'ordenar por una expresión, no por una columna',
    sql: 'SELECT n FROM (VALUES (1),(2)) AS t(n) ORDER BY -n',
    expected: R(['n'], [{ n: 2 }, { n: 1 }]),
  },
  {
    feature: 'limit-offset',
    why: 'paginación de la vista previa',
    sql: 'SELECT n FROM (VALUES (1),(2),(3)) AS t(n) ORDER BY n LIMIT 1 OFFSET 1',
    expected: R(['n'], [{ n: 2 }]),
  },
] as const;

/** Índice por feature (para el informe del harness y los lookups). */
export const PROBE_BY_FEATURE: ReadonlyMap<SqlFeature, FeatureProbe> = new Map(
  SQL_FEATURE_PROBES.map((p) => [p.feature, p]),
);

// ── El capability-check determinista (el consumidor de la whitelist) ──────────

export interface FeatureCheck {
  supported: boolean;
  /** Las que el motor NO declara cubrir. */
  missing: SqlFeature[];
  /** true si el motor aún no ha declarado NINGUNA feature (whitelist sin derivar):
   *  no se puede afirmar soporte, pero tampoco es un rechazo informado. */
  undeclared: boolean;
}

/**
 * ¿Puede este motor con estas features? Consulta determinista contra la whitelist
 * DERIVADA (no un intento-y-mide).
 *
 * Contrato deliberado: con la whitelist **vacía** (hoy, los 4 motores) responde
 * `supported:false` **y** `undeclared:true`. Es la respuesta honesta —"no consta"—
 * y obliga al llamante a distinguirla de un "no sabe" informado. Devolver `true`
 * ante una whitelist vacía sería justamente declarar por fe.
 */
export function supportsFeatures(engine: Engine, needed: readonly SqlFeature[]): FeatureCheck {
  const declared = getEngineAdapter(engine).capabilities().features;
  const undeclared = declared.length === 0;
  if (needed.length === 0) {
    // Nada que exigir: soportado trivialmente, incluso sin whitelist.
    return { supported: true, missing: [], undeclared };
  }
  const set = new Set(declared);
  const missing = needed.filter((f) => !set.has(f));
  return { supported: !undeclared && missing.length === 0, missing, undeclared };
}
