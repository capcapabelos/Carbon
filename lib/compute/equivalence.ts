// lib/compute/equivalence.ts
// ============================================================================
// F3 — EL COMPARADOR (paridad query-semántica cross-engine). Núcleo PURO.
// ============================================================================
//
// Junction promete que motores plurales sobre la MISMA cintura (Lakekeeper + FQN
// física) devuelven LO MISMO. Esto es lo que demuestra —o refuta— esa promesa.
//
// Es un núcleo PURO: dos resultados tabulares entran, un veredicto sale. Cero red,
// cero env, cero motor. Por eso es testeable al 100% sin servicios vivos y reusable
// por el harness e2e (F3.3), por el canary, por el shadow de F4 y por el
// capability-probe. La I/O es la parte fácil de la paridad; **la parte difícil es la
// NORMALIZACIÓN**, y vive aquí, escrita una vez.
//
// El veredicto es TERNARIO, no booleano, y esa es la decisión de diseño central:
// un diff causado por `now()` o por un `LIMIT` sin `ORDER BY` **no es un bug**.
// Un harness que grita en falso se acaba ignorando, y entonces no protege nada.
// Ver docs/architecture/junction-f3-equivalence.md.
// ============================================================================

import type { Row } from './contract';

// ── El resultado tabular que se compara (mínimo común de todo motor) ──────────

/** Lo que cualquier motor emite y esta pieza sabe comparar. Deliberadamente
 *  estructural: `QueryResult` (Junction), `DuckQueryResult` (duck-client) y una
 *  página de `read-client` encajan sin adaptador. */
export interface TabularResult {
  columns: Array<{ name: string }>;
  rows: Row[];
}

export type EquivalenceVerdict = 'MATCH' | 'MISMATCH' | 'UNCOMPARABLE';

export interface EquivalenceDiff {
  /** Qué falló primero (la causa raíz, no una lista de síntomas). */
  kind:
    | 'column-set'
    | 'column-order'
    | 'row-count'
    | 'cell-value'
    | 'non-deterministic';
  message: string;
  /** Columnas solo en A / solo en B (kind='column-set'). */
  onlyInA?: string[];
  onlyInB?: string[];
  /** Índice de fila (ya normalizada) y columna del primer desajuste. */
  rowIndex?: number;
  column?: string;
  valueA?: unknown;
  valueB?: unknown;
  /** Cuántas celdas discrepan en total (para saber si es un borde o un incendio). */
  mismatchedCells?: number;
}

export interface EquivalenceReport {
  verdict: EquivalenceVerdict;
  /** Etiquetas de los dos lados (p.ej. 'duckdb' / 'mlrunner') — observabilidad. */
  a: string;
  b: string;
  rowsA: number;
  rowsB: number;
  /** Presente sii verdict !== 'MATCH'. */
  diff?: EquivalenceDiff;
  /** Por qué se consideró incomparable (verdict='UNCOMPARABLE'). */
  nonDeterminism?: string[];
}

export interface EquivalenceOptions {
  /** Etiquetas de los lados (default 'A'/'B'). */
  labelA?: string;
  labelB?: string;
  /**
   * ¿El ORDEN de las filas es parte del contrato? Solo cuando la query trae un
   * `ORDER BY` de nivel superior. Default false → sort-before-compare canónico.
   * `analyzeSql()` lo deriva del SQL; pasarlo a mano es el escape hatch.
   */
  orderSignificant?: boolean;
  /** ¿El ORDEN de las columnas importa? Default false (los motores proyectan
   *  igual pero no siempre emiten el mismo orden en `SELECT *`). */
  columnOrderSignificant?: boolean;
  /** Tolerancia RELATIVA para floats (default 1e-9). Relativa, no absoluta:
   *  una tolerancia fija miente en cuanto cambia la magnitud del dato. */
  floatTolerance?: number;
  /** No-determinismo ya detectado aguas arriba (p.ej. por `analyzeSql`). Si trae
   *  algo, el veredicto es UNCOMPARABLE sin comparar. */
  nonDeterminism?: string[];
  /**
   * Cap de filas que aplicó el CALLER (p.ej. `maxRows`/`max_rows` del motor).
   *
   * ⚠️ Sin esto el comparador es CIEGO a la fuente de no-determinismo más común en
   * la práctica: el truncado NO viaja en el SQL, lo impone quien llama. Dos
   * ejecuciones independientes de `SELECT * FROM <vista>` con cap 100 devuelven
   * CIEN filas cada una — pero no necesariamente LAS MISMAS, porque sin orden total
   * qué cien vuelven es arbitrario. Comparar eso produce un MISMATCH que no prueba
   * absolutamente nada. Medido en vivo (2026-07-28): la MISMA ruta, ejecutada tres
   * veces sobre la misma vista, devolvió tres subconjuntos distintos.
   *
   * Si se da y algún lado llegó al cap SIN orden total ⇒ UNCOMPARABLE.
   */
  rowCap?: number;
  /** Tope de celdas discrepantes a contar antes de parar (default 1000). */
  maxDiffScan?: number;
}

// ── 1 · Normalización de VALOR (el problema del formato de cable) ─────────────

/**
 * Lleva un valor a su forma canónica comparable.
 *
 * El caso que motiva esto: duck-server serializa **BIGINT / DECIMAL / binary como
 * string** para no perder precisión, mientras PG y ml-runner devuelven `number`.
 * Comparar `5` con `"5"` daría mismatch espurio en cada fila. La canonicalización
 * es por VALOR (¿esta string ES un número exacto?), no por el tipo declarado —
 * porque el tipo declarado es justo lo que difiere entre motores.
 *
 * NB: una string numérica que NO round-trippea (p.ej. un BIGINT que excede
 * `Number.MAX_SAFE_INTEGER`) se deja como string: convertirla perdería precisión y
 * haría que dos valores DISTINTOS parecieran iguales — un falso MATCH es mucho peor
 * que un falso MISMATCH.
 */
export function canonicalizeValue(v: unknown): unknown {
  if (v === undefined) return null; // undefined ≡ null ≡ columna ausente
  if (v === null) return null;

  if (typeof v === 'string') {
    const t = v.trim();
    const ts = canonicalTimestamp(t);
    if (ts !== null) return ts;
    if (t === '' || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return v;
    const n = Number(t);
    if (!Number.isFinite(n)) return v;
    // Notación exponencial: nunca es un código de negocio, siempre un número.
    if (/[eE]/.test(t)) return n;
    // RELLENO CON CEROS ⇒ es un CÓDIGO ('007' = un SKU/ZIP), no el número 7.
    // Numerizarlo daría un falso MATCH entre una columna VARCHAR y una INT.
    if (/^[+-]?0\d/.test(t)) return v;
    const sn = String(n);
    // Sin bignum no se puede verificar el round-trip de un exponente → conservar
    // la string (falso MISMATCH es recuperable; falso MATCH autoriza un flip malo).
    if (/[eE]/.test(sn)) return v;
    // Se numeriza sii NO se pierde precisión. La comparación es sobre la forma
    // decimal canónica, así que la ESCALA de un DECIMAL ('1.50' ≡ 1.5 — puro
    // detalle de serialización) no cuenta, pero un BIGINT que no cabe en un
    // double ('…993' → '…992') sí se detecta y se conserva como string.
    return canonicalDecimal(t) === canonicalDecimal(sn) ? n : v;
  }

  if (typeof v === 'bigint') {
    return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  }

  if (v instanceof Date) return canonicalTimestamp(v.toISOString()) ?? v.toISOString();

  if (Array.isArray(v)) return v.map(canonicalizeValue);

  if (typeof v === 'object') {
    // Objeto → claves ordenadas, para que el orden de serialización no cuente.
    const src = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(src).sort()) out[k] = canonicalizeValue(src[k]);
    return out;
  }

  return v;
}

/** ¿Dos valores canónicos son equivalentes, con tolerancia RELATIVA en floats? */
export function valuesEqual(a: unknown, b: unknown, floatTolerance: number): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;

  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    if (a === b) return true;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    // Relativa a la magnitud mayor; con denominador 0 solo entra si ambos son 0
    // (ya cubierto por a === b), así que no hay división por cero silenciosa.
    const scale = Math.max(Math.abs(a), Math.abs(b));
    return Math.abs(a - b) <= floatTolerance * scale;
  }

  if (typeof a !== typeof b) return false;
  if (typeof a === 'object') return stableKey(a) === stableKey(b);
  return a === b;
}

/** `YYYY-MM-DD`, separador `T` o espacio, hora, fracción opcional, offset opcional. */
const TIMESTAMP_RE =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|z|[+-]\d{2}:?\d{2})?$/;

/**
 * Forma canónica de un timestamp, o `null` si la string no lo es.
 *
 * ⚠️ ESTO NORMALIZA **GRAFÍA, NUNCA SEMÁNTICA** — la distinción es la que decide si
 * el harness sirve o miente. Lo descubrió la primera ejecución en vivo (2026-07-28):
 * DuckDB devuelve `2017-09-19 09:45:35+00:00` y ml-runner `2017-09-19T09:45:35+00:00`
 * para EL MISMO instante de la MISMA tabla física. Sin esto, **toda columna de
 * timestamp daba MISMATCH** y el harness era inservible (991 celdas en un dataset).
 *
 * Se normaliza (puro deletreo, valor idéntico):
 *   · el separador `espacio` ↔ `T`
 *   · `Z` ↔ `+00:00` ↔ `-00:00`  (los tres son UTC)
 *   · los ceros finales de la fracción (`.960000` ≡ `.96`)
 *
 * NO se normaliza (sería tapar un bug de verdad):
 *   · un offset NO-cero a UTC — que `+02:00` y `Z` denoten el mismo instante no
 *     significa que dos motores puedan discrepar en la zona: eso es EXACTAMENTE la
 *     divergencia más cara y hay que verla.
 *   · una fecha sin hora, ni una hora sin fecha (demasiado ambiguo para arriesgar
 *     un falso MATCH sobre una columna de texto).
 */
export function canonicalTimestamp(s: string): string | null {
  const m = TIMESTAMP_RE.exec(s);
  if (!m) return null;
  const [, date, time, frac, offRaw] = m;

  let fraction = '';
  if (frac) {
    const digits = frac.slice(1).replace(/0+$/, '');
    if (digits) fraction = `.${digits}`;
  }

  let offset = '';
  if (offRaw) {
    if (offRaw === 'Z' || offRaw === 'z') offset = 'Z';
    else {
      const withColon = offRaw.length === 5 ? `${offRaw.slice(0, 3)}:${offRaw.slice(3)}` : offRaw;
      offset = /^[+-]00:00$/.test(withColon) ? 'Z' : withColon;
    }
  }

  return `${date}T${time}${fraction}${offset}`;
}

/** Forma decimal canónica de una string numérica SIN exponente: sin `+`, sin ceros
 *  de relleno a la izquierda, sin ceros finales en la fracción, `-0` ≡ `0`. Es lo
 *  que permite distinguir "misma cantidad, otra escala" (`1.50` ≡ `1.5`) de
 *  "cantidad distinta" (`…993` ≠ `…992`). */
function canonicalDecimal(s: string): string {
  let sign = '';
  let t = s;
  if (t.startsWith('+')) t = t.slice(1);
  else if (t.startsWith('-')) { sign = '-'; t = t.slice(1); }
  const dot = t.indexOf('.');
  let int = dot === -1 ? t : t.slice(0, dot);
  let frac = dot === -1 ? '' : t.slice(dot + 1);
  int = int.replace(/^0+(?=\d)/, '');
  if (int === '') int = '0';
  frac = frac.replace(/0+$/, '');
  const body = frac ? `${int}.${frac}` : int;
  return body === '0' ? '0' : sign + body;
}

/** Serialización estable de un valor canónico (clave de ordenación/igualdad). */
function stableKey(v: unknown): string {
  return JSON.stringify(v, (_k, val) => (typeof val === 'bigint' ? val.toString() : val));
}

// ── 2 · Detección de NO-DETERMINISMO (el guard anti-falso-positivo) ───────────

/** Funciones cuyo valor cambia entre ejecuciones — un diff aquí no prueba nada. */
const NON_DETERMINISTIC_FNS = [
  'now', 'current_timestamp', 'current_date', 'current_time', 'localtime',
  'localtimestamp', 'transaction_timestamp', 'statement_timestamp', 'clock_timestamp',
  'random', 'rand', 'uuid', 'gen_random_uuid', 'uuidv4', 'nextval', 'currval',
  'version', 'current_setting',
];

export interface SqlAnalysis {
  /** El orden de las filas es parte del contrato (hay ORDER BY de nivel superior). */
  orderSignificant: boolean;
  /** Razones por las que el resultado NO es comparable de forma estable. */
  nonDeterminism: string[];
}

/** Quita literales de string y comentarios, para no detectar `now()` dentro de un
 *  texto ni de un comentario. Barato y suficiente: no somos un parser. */
function stripNoise(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\$\$[\s\S]*?\$\$/g, ' ');
}

/**
 * Analiza el SQL para saber (a) si el orden importa y (b) si el resultado es
 * comparable. Es HEURÍSTICO a propósito y **sesgado a la seguridad**: ante la duda
 * marca no-determinismo (peor un feature de menos en la whitelist que un MATCH
 * falso que autorice un flip incorrecto).
 */
export function analyzeSql(sql: string): SqlAnalysis {
  const clean = stripNoise(sql);
  const lower = clean.toLowerCase();
  const nonDeterminism: string[] = [];

  for (const fn of NON_DETERMINISTIC_FNS) {
    // `now()` con o sin paréntesis (CURRENT_TIMESTAMP es un literal sin paréntesis).
    const re = new RegExp(`\\b${fn}\\b\\s*(\\(|$|[^\\w(])`, 'i');
    if (re.test(clean)) nonDeterminism.push(`función no determinista: ${fn}`);
  }

  // ORDER BY de nivel superior: el último, y no dentro de una función de ventana
  // (`OVER (... ORDER BY ...)`), que ordena la ventana, no el resultado.
  const orderSignificant = hasTopLevelOrderBy(clean);

  // LIMIT/FETCH sin orden total ⇒ QUÉ filas vuelven es arbitrario entre motores.
  if (/\b(limit|fetch\s+first|fetch\s+next)\b/i.test(lower) && !orderSignificant) {
    nonDeterminism.push('LIMIT sin ORDER BY: el subconjunto de filas es arbitrario');
  }

  return { orderSignificant, nonDeterminism };
}

/** ¿Hay un ORDER BY que ordena el RESULTADO (no una ventana ni un agregado)? */
function hasTopLevelOrderBy(sql: string): boolean {
  const re = /\border\s+by\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    // Un ORDER BY dentro de `OVER (...)` / `WITHIN GROUP (...)` / un agregado va
    // precedido por un paréntesis ABIERTO sin cerrar respecto al inicio.
    const before = sql.slice(0, m.index);
    const opens = (before.match(/\(/g) ?? []).length;
    const closes = (before.match(/\)/g) ?? []).length;
    if (opens <= closes) return true; // profundidad 0 → ordena el resultado
  }
  return false;
}

// ── 3 · Normalización de FILAS (proyección + orden canónico) ──────────────────

/** Proyecta una fila al conjunto de columnas dado, canonicalizando cada celda.
 *  Una columna ausente se materializa a `null` (≡ undefined ≡ null, §1). */
function normalizeRow(row: Row, columns: string[]): unknown[] {
  return columns.map((c) => canonicalizeValue(row[c]));
}

/** Orden total y ESTABLE sobre filas normalizadas: permite comparar conjuntos de
 *  filas cuando el orden no es parte del contrato. Determinista y sin depender de
 *  la localización (compara la serialización canónica, no strings de usuario). */
function sortRows(rows: unknown[][]): unknown[][] {
  return [...rows].sort((x, y) => {
    const kx = stableKey(x);
    const ky = stableKey(y);
    return kx < ky ? -1 : kx > ky ? 1 : 0;
  });
}

// ── 4 · LA COMPARACIÓN ────────────────────────────────────────────────────────

/**
 * Compara dos resultados tabulares y emite un veredicto TERNARIO.
 *
 * Orden de comprobación deliberado — se reporta la CAUSA RAÍZ, no el síntoma:
 *   no-determinismo → conjunto de columnas → orden de columnas → nº de filas → celdas.
 * (Si faltan columnas, listar mil celdas distintas no informa de nada.)
 */
export function compareResults(
  a: TabularResult,
  b: TabularResult,
  opts: EquivalenceOptions = {},
): EquivalenceReport {
  const labelA = opts.labelA ?? 'A';
  const labelB = opts.labelB ?? 'B';
  const tolerance = opts.floatTolerance ?? 1e-9;
  const base = { a: labelA, b: labelB, rowsA: a.rows.length, rowsB: b.rows.length };

  // 0 · No-determinismo → no se compara. Ni prueba ni refuta.
  const nd = [...(opts.nonDeterminism ?? [])];
  // Truncado por el cap del caller SIN orden total: qué filas vuelven es arbitrario.
  // Se comprueba AQUÍ y no en `analyzeSql` porque el cap no está en el SQL.
  if (
    opts.rowCap != null &&
    !opts.orderSignificant &&
    (a.rows.length >= opts.rowCap || b.rows.length >= opts.rowCap)
  ) {
    nd.push(
      `resultado truncado al cap de ${opts.rowCap} filas sin ORDER BY: el subconjunto devuelto es arbitrario`,
    );
  }
  if (nd.length > 0) {
    return {
      ...base,
      verdict: 'UNCOMPARABLE',
      nonDeterminism: nd,
      diff: { kind: 'non-deterministic', message: `resultado no comparable: ${nd.join('; ')}` },
    };
  }

  // 1 · Conjunto de columnas.
  const colsA = a.columns.map((c) => c.name);
  const colsB = b.columns.map((c) => c.name);
  const setB = new Set(colsB);
  const setA = new Set(colsA);
  const onlyInA = colsA.filter((c) => !setB.has(c));
  const onlyInB = colsB.filter((c) => !setA.has(c));
  if (onlyInA.length || onlyInB.length) {
    return {
      ...base,
      verdict: 'MISMATCH',
      diff: {
        kind: 'column-set',
        message: `conjuntos de columnas distintos (solo en ${labelA}: [${onlyInA}]; solo en ${labelB}: [${onlyInB}])`,
        onlyInA,
        onlyInB,
      },
    };
  }

  // 2 · Orden de columnas (solo si se declara significativo).
  if (opts.columnOrderSignificant && colsA.join(' ') !== colsB.join(' ')) {
    return {
      ...base,
      verdict: 'MISMATCH',
      diff: {
        kind: 'column-order',
        message: `orden de columnas distinto: ${labelA}=[${colsA}] vs ${labelB}=[${colsB}]`,
      },
    };
  }

  // 3 · Nº de filas. Se comprueba ANTES que las celdas: con cardinalidades
  //     distintas, comparar por índice mezclaría filas que no se corresponden.
  if (a.rows.length !== b.rows.length) {
    return {
      ...base,
      verdict: 'MISMATCH',
      diff: {
        kind: 'row-count',
        message: `nº de filas distinto: ${labelA}=${a.rows.length} vs ${labelB}=${b.rows.length}`,
      },
    };
  }

  // 4 · Celdas. Se proyecta por el orden de columnas de A (los conjuntos ya son
  //     iguales) y, si el orden de filas no es contractual, se ordena canónicamente.
  const projection = colsA;
  let rowsA = a.rows.map((r) => normalizeRow(r, projection));
  let rowsB = b.rows.map((r) => normalizeRow(r, projection));
  if (!opts.orderSignificant) {
    rowsA = sortRows(rowsA);
    rowsB = sortRows(rowsB);
  }

  const maxScan = opts.maxDiffScan ?? 1000;
  let mismatchedCells = 0;
  let first: EquivalenceDiff | null = null;

  for (let i = 0; i < rowsA.length; i++) {
    for (let j = 0; j < projection.length; j++) {
      if (valuesEqual(rowsA[i][j], rowsB[i][j], tolerance)) continue;
      mismatchedCells++;
      if (!first) {
        first = {
          kind: 'cell-value',
          message: `valor distinto en fila ${i}, columna "${projection[j]}"`,
          rowIndex: i,
          column: projection[j],
          valueA: rowsA[i][j],
          valueB: rowsB[i][j],
        };
      }
      if (mismatchedCells >= maxScan) break;
    }
    if (mismatchedCells >= maxScan) break;
  }

  if (first) {
    return { ...base, verdict: 'MISMATCH', diff: { ...first, mismatchedCells } };
  }
  return { ...base, verdict: 'MATCH' };
}

/**
 * Azúcar para el caso normal del harness: analiza el SQL (orden + no-determinismo)
 * y compara en un paso. Es la forma que deberían usar los call-sites — evita que
 * cada uno decida a mano si el orden importa, que es justo donde se cuelan los
 * falsos positivos.
 */
export function compareForQuery(
  sql: string,
  a: TabularResult,
  b: TabularResult,
  opts: Omit<EquivalenceOptions, 'orderSignificant' | 'nonDeterminism'> = {},
): EquivalenceReport {
  const analysis = analyzeSql(sql);
  return compareResults(a, b, {
    ...opts,
    orderSignificant: analysis.orderSignificant,
    nonDeterminism: analysis.nonDeterminism,
  });
}
