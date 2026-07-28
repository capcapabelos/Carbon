// lib/compute/equivalence.test.ts
//
// F3.0 — el comparador. Lo que se prueba es que NO produce falsos positivos ni,
// mucho peor, falsos MATCH. Un harness que grita en falso se acaba ignorando; uno
// que dice MATCH cuando hay divergencia autoriza un flip incorrecto.
//
// Los 5 problemas de docs/architecture/junction-f3-equivalence.md §2 tienen bloque
// propio: orden · floats · formato de cable · no-determinismo · nulls.

import { describe, it, expect } from 'vitest';

import {
  compareResults,
  compareForQuery,
  analyzeSql,
  canonicalizeValue,
  canonicalTimestamp,
  valuesEqual,
  type TabularResult,
} from './equivalence';

const T = (columns: string[], rows: Record<string, unknown>[]): TabularResult => ({
  columns: columns.map((name) => ({ name })),
  rows,
});

describe('F3 · caso base', () => {
  it('resultados idénticos → MATCH', () => {
    const a = T(['id', 'name'], [{ id: 1, name: 'a' }, { id: 2, name: 'b' }]);
    const r = compareResults(a, structuredClone(a));
    expect(r.verdict).toBe('MATCH');
    expect(r.diff).toBeUndefined();
    expect(r.rowsA).toBe(2);
  });

  it('dos resultados vacíos → MATCH (no un falso mismatch)', () => {
    expect(compareResults(T(['id'], []), T(['id'], [])).verdict).toBe('MATCH');
  });
});

describe('F3 · problema 1 — ORDEN de filas', () => {
  const rowsA = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const rowsB = [{ id: 3 }, { id: 1 }, { id: 2 }];

  it('sin ORDER BY el orden NO cuenta → MATCH (sort-before-compare)', () => {
    const r = compareResults(T(['id'], rowsA), T(['id'], rowsB));
    expect(r.verdict).toBe('MATCH');
  });

  it('con ORDER BY el orden SÍ es contrato → MISMATCH', () => {
    const r = compareResults(T(['id'], rowsA), T(['id'], rowsB), { orderSignificant: true });
    expect(r.verdict).toBe('MISMATCH');
    expect(r.diff?.kind).toBe('cell-value');
  });

  it('compareForQuery deriva del SQL que el orden importa', () => {
    const q = 'SELECT id FROM t ORDER BY id';
    expect(compareForQuery(q, T(['id'], rowsA), T(['id'], rowsB)).verdict).toBe('MISMATCH');
    expect(compareForQuery('SELECT id FROM t', T(['id'], rowsA), T(['id'], rowsB)).verdict).toBe('MATCH');
  });

  it('el ORDER BY de una función de VENTANA no hace contractual el orden del resultado', () => {
    // `OVER (ORDER BY ...)` ordena la ventana, no las filas devueltas.
    const q = 'SELECT id, row_number() OVER (ORDER BY id) AS rn FROM t';
    expect(analyzeSql(q).orderSignificant).toBe(false);
  });

  it('detecta el ORDER BY de nivel superior aunque haya uno de ventana antes', () => {
    const q = 'SELECT id, rank() OVER (ORDER BY x) AS r FROM t ORDER BY id';
    expect(analyzeSql(q).orderSignificant).toBe(true);
  });

  it('el orden de COLUMNAS no cuenta salvo que se declare', () => {
    const a = T(['id', 'name'], [{ id: 1, name: 'a' }]);
    const b = T(['name', 'id'], [{ id: 1, name: 'a' }]);
    expect(compareResults(a, b).verdict).toBe('MATCH');
    expect(compareResults(a, b, { columnOrderSignificant: true }).diff?.kind).toBe('column-order');
  });
});

describe('F3 · problema 2 — FLOATS', () => {
  it('tolera el ruido de coma flotante', () => {
    const a = T(['v'], [{ v: 0.1 + 0.2 }]);   // 0.30000000000000004
    const b = T(['v'], [{ v: 0.3 }]);
    expect(compareResults(a, b).verdict).toBe('MATCH');
  });

  it('la tolerancia es RELATIVA: escala con la magnitud', () => {
    // Mismo error relativo (~1e-10) en dos magnitudes muy distintas: ambos MATCH.
    expect(compareResults(T(['v'], [{ v: 1e9 }]), T(['v'], [{ v: 1e9 + 0.1 }])).verdict).toBe('MATCH');
    expect(compareResults(T(['v'], [{ v: 1e-9 }]), T(['v'], [{ v: 1.0000000001e-9 }])).verdict).toBe('MATCH');
  });

  it('NO tapa una diferencia real, ni siquiera en magnitudes grandes', () => {
    // Una tolerancia ABSOLUTA de 1e-9 daría MATCH aquí; la relativa lo caza.
    const r = compareResults(T(['v'], [{ v: 1e9 }]), T(['v'], [{ v: 1e9 + 1000 }]));
    expect(r.verdict).toBe('MISMATCH');
    expect(r.diff?.column).toBe('v');
  });

  it('0 vs 1e-300 no es MATCH (no hay división por cero silenciosa)', () => {
    expect(compareResults(T(['v'], [{ v: 0 }]), T(['v'], [{ v: 1e-300 }])).verdict).toBe('MISMATCH');
  });

  it('NaN ≡ NaN, pero NaN ≠ número', () => {
    expect(valuesEqual(NaN, NaN, 1e-9)).toBe(true);
    expect(valuesEqual(NaN, 0, 1e-9)).toBe(false);
  });
});

describe('F3 · problema 3 — FORMATO DE CABLE (el caso duck-server)', () => {
  it('BIGINT serializado como string ≡ number', () => {
    // duck-server manda BIGINT/DECIMAL como string por precisión; ml-runner, number.
    const duck = T(['n'], [{ n: '42' }]);
    const runner = T(['n'], [{ n: 42 }]);
    expect(compareResults(duck, runner).verdict).toBe('MATCH');
  });

  it('un entero que EXCEDE la precisión segura se deja como string (nunca falso MATCH)', () => {
    const big = '9007199254740993'; // MAX_SAFE_INTEGER + 2 — no round-trippea
    expect(canonicalizeValue(big)).toBe(big);
    // Dos bigints distintos que colapsarían al mismo Number NO deben dar MATCH.
    const r = compareResults(T(['n'], [{ n: '9007199254740993' }]), T(['n'], [{ n: '9007199254740992' }]));
    expect(r.verdict).toBe('MISMATCH');
  });

  it('una string NO numérica se respeta como texto', () => {
    expect(canonicalizeValue('abc')).toBe('abc');
    expect(canonicalizeValue('')).toBe('');
  });

  it('un CÓDIGO con relleno de ceros NO se numeriza ("007" ≠ 7)', () => {
    // Si se numerizara, una columna VARCHAR de SKUs daría falso MATCH contra una INT.
    expect(canonicalizeValue('007')).toBe('007');
    expect(compareResults(T(['sku'], [{ sku: '007' }]), T(['sku'], [{ sku: 7 }])).verdict)
      .toBe('MISMATCH');
  });

  it('la ESCALA de un DECIMAL es serialización, no dato ("1.50" ≡ 1.5)', () => {
    expect(canonicalizeValue('1.50')).toBe(1.5);
    expect(compareResults(T(['d'], [{ d: '1.50' }]), T(['d'], [{ d: 1.5 }])).verdict)
      .toBe('MATCH');
    expect(compareResults(T(['d'], [{ d: '2.500' }]), T(['d'], [{ d: '2.5' }])).verdict)
      .toBe('MATCH');
  });

  // Divergencia REAL medida en vivo (2026-07-28): DuckDB manda el separador como
  // espacio y ml-runner como 'T', para el MISMO instante de la MISMA tabla física.
  // Sin normalizar la GRAFÍA, toda columna de timestamp daba MISMATCH.
  it('el separador espacio ≡ T (la divergencia DuckDB↔ml-runner)', () => {
    const duck = T(['ts'], [{ ts: '2017-09-19 09:45:35+00:00' }]);
    const runner = T(['ts'], [{ ts: '2017-09-19T09:45:35+00:00' }]);
    expect(compareResults(duck, runner).verdict).toBe('MATCH');
  });

  it('Z ≡ +00:00 ≡ -00:00 (los tres son UTC)', () => {
    expect(canonicalTimestamp('2026-01-01T00:00:00Z')).toBe(canonicalTimestamp('2026-01-01 00:00:00+00:00'));
    expect(canonicalTimestamp('2026-01-01T00:00:00-00:00')).toBe('2026-01-01T00:00:00Z');
  });

  it('los ceros finales de la fracción no cuentan (.960000 ≡ .96)', () => {
    expect(canonicalTimestamp('2025-12-09T21:54:11.960000+00:00'))
      .toBe(canonicalTimestamp('2025-12-09 21:54:11.96Z'));
    expect(canonicalTimestamp('2026-01-01T00:00:00.000Z')).toBe('2026-01-01T00:00:00Z');
  });

  it('⚠ un offset NO-cero NO se normaliza a UTC: esa divergencia hay que VERLA', () => {
    // +02:00 y Z pueden denotar el mismo instante, pero que dos motores discrepen
    // en la zona es la divergencia más cara de todas — taparla sería el peor fallo.
    const a = T(['ts'], [{ ts: '2026-01-01T02:00:00+02:00' }]);
    const b = T(['ts'], [{ ts: '2026-01-01T00:00:00Z' }]);
    expect(compareResults(a, b).verdict).toBe('MISMATCH');
  });

  it('no numeriza ni normaliza texto que solo PAREZCA una fecha', () => {
    expect(canonicalTimestamp('2026-01-01')).toBeNull();       // sin hora: ambiguo
    expect(canonicalTimestamp('09:45:35')).toBeNull();          // sin fecha
    expect(canonicalTimestamp('no es una fecha')).toBeNull();
    expect(canonicalizeValue('2026-01-01')).toBe('2026-01-01'); // se respeta el texto
  });

  it('Date ≡ su ISO string', () => {
    const d = new Date('2026-07-28T10:00:00.000Z');
    const r = compareResults(T(['t'], [{ t: d }]), T(['t'], [{ t: '2026-07-28T10:00:00.000Z' }]));
    expect(r.verdict).toBe('MATCH');
  });

  it('el orden de claves de un objeto JSON no cuenta', () => {
    const a = T(['j'], [{ j: { b: 2, a: 1 } }]);
    const b = T(['j'], [{ j: { a: 1, b: 2 } }]);
    expect(compareResults(a, b).verdict).toBe('MATCH');
  });

  it('pero un objeto con valores distintos SÍ cuenta', () => {
    const a = T(['j'], [{ j: { a: 1 } }]);
    const b = T(['j'], [{ j: { a: 2 } }]);
    expect(compareResults(a, b).verdict).toBe('MISMATCH');
  });
});

describe('F3 · problema 4 — NO-DETERMINISMO (el guard anti-falso-positivo)', () => {
  it('now() → UNCOMPARABLE, nunca MISMATCH', () => {
    const a = T(['t'], [{ t: '2026-07-28T10:00:00Z' }]);
    const b = T(['t'], [{ t: '2026-07-28T10:00:01Z' }]);
    const r = compareForQuery('SELECT now() AS t', a, b);
    expect(r.verdict).toBe('UNCOMPARABLE');
    expect(r.nonDeterminism?.[0]).toMatch(/now/);
  });

  it('CURRENT_TIMESTAMP (sin paréntesis) también se detecta', () => {
    expect(analyzeSql('SELECT CURRENT_TIMESTAMP').nonDeterminism.length).toBeGreaterThan(0);
  });

  it('random() y gen_random_uuid() se detectan', () => {
    expect(analyzeSql('SELECT random()').nonDeterminism.length).toBeGreaterThan(0);
    expect(analyzeSql('SELECT gen_random_uuid()').nonDeterminism.length).toBeGreaterThan(0);
  });

  it('LIMIT sin ORDER BY → UNCOMPARABLE (qué filas vuelven es arbitrario)', () => {
    const r = analyzeSql('SELECT * FROM t LIMIT 10');
    expect(r.nonDeterminism.some((n) => /LIMIT/.test(n))).toBe(true);
  });

  it('LIMIT CON ORDER BY sí es determinista', () => {
    expect(analyzeSql('SELECT * FROM t ORDER BY id LIMIT 10').nonDeterminism).toEqual([]);
  });

  it('NO se deja engañar por `now` dentro de un literal o un comentario', () => {
    // Falsos positivos aquí vaciarían la whitelist sin motivo.
    expect(analyzeSql("SELECT 'now()' AS s FROM t").nonDeterminism).toEqual([]);
    expect(analyzeSql('SELECT id FROM t -- now()').nonDeterminism).toEqual([]);
    expect(analyzeSql('SELECT id FROM t /* random() */').nonDeterminism).toEqual([]);
  });

  it('ni por una COLUMNA que se llame como una función no determinista', () => {
    // `now` como identificador (sin paréntesis y seguido de coma) no es la función.
    expect(analyzeSql('SELECT snow_depth, known_id FROM t').nonDeterminism).toEqual([]);
  });
});

describe('F3 · problema 5 — NULLS y columnas ausentes', () => {
  it('null ≡ undefined ≡ columna ausente', () => {
    const a = T(['id', 'x'], [{ id: 1, x: null }]);
    const b = T(['id', 'x'], [{ id: 1 }]); // 'x' ausente en la fila
    expect(compareResults(a, b).verdict).toBe('MATCH');
  });

  it('null NO es equivalente a cadena vacía ni a 0', () => {
    expect(compareResults(T(['x'], [{ x: null }]), T(['x'], [{ x: '' }])).verdict).toBe('MISMATCH');
    expect(compareResults(T(['x'], [{ x: null }]), T(['x'], [{ x: 0 }])).verdict).toBe('MISMATCH');
  });
});

describe('F3 · el veredicto reporta la CAUSA RAÍZ, no el síntoma', () => {
  it('columnas distintas → column-set (no mil cell-value)', () => {
    const a = T(['id', 'name'], [{ id: 1, name: 'a' }]);
    const b = T(['id', 'email'], [{ id: 1, email: 'a' }]);
    const r = compareResults(a, b, { labelA: 'duckdb', labelB: 'mlrunner' });
    expect(r.verdict).toBe('MISMATCH');
    expect(r.diff?.kind).toBe('column-set');
    expect(r.diff?.onlyInA).toEqual(['name']);
    expect(r.diff?.onlyInB).toEqual(['email']);
    expect(r.a).toBe('duckdb');
  });

  it('cardinalidad distinta → row-count (antes de comparar celdas)', () => {
    const a = T(['id'], [{ id: 1 }, { id: 2 }]);
    const b = T(['id'], [{ id: 1 }]);
    const r = compareResults(a, b);
    expect(r.diff?.kind).toBe('row-count');
    expect(r.rowsA).toBe(2);
    expect(r.rowsB).toBe(1);
  });

  it('cuenta cuántas celdas discrepan (borde vs incendio) y señala la primera', () => {
    const a = T(['x', 'y'], [{ x: 1, y: 1 }, { x: 2, y: 2 }]);
    const b = T(['x', 'y'], [{ x: 1, y: 9 }, { x: 2, y: 8 }]);
    const r = compareResults(a, b, { orderSignificant: true });
    expect(r.diff?.mismatchedCells).toBe(2);
    expect(r.diff?.column).toBe('y');
    expect(r.diff?.rowIndex).toBe(0);
  });

  it('el escaneo de diffs está acotado (no revienta con resultados enormes)', () => {
    const rows = (v: number) => Array.from({ length: 500 }, (_, i) => ({ id: i, v }));
    const r = compareResults(T(['id', 'v'], rows(1)), T(['id', 'v'], rows(2)), { maxDiffScan: 10 });
    expect(r.verdict).toBe('MISMATCH');
    expect(r.diff?.mismatchedCells).toBe(10);
  });
});

describe('F3 · problema 4·bis — TRUNCADO por el cap del CALLER (invisible en el SQL)', () => {
  // Hallazgo en vivo (2026-07-28): `SELECT * FROM <vista>` con cap 100 devuelve cien
  // filas cada vez, pero NO las mismas — la MISMA ruta ejecutada tres veces dio tres
  // subconjuntos distintos. El cap no está en el SQL, así que `analyzeSql` es ciego:
  // hay que declararlo.
  const cien = (base: number) => Array.from({ length: 100 }, (_, i) => ({ id: base + i }));

  it('dos lados truncados al cap SIN orden total → UNCOMPARABLE, no MISMATCH', () => {
    const r = compareResults(T(['id'], cien(0)), T(['id'], cien(500)), { rowCap: 100 });
    expect(r.verdict).toBe('UNCOMPARABLE');
    expect(r.nonDeterminism?.[0]).toMatch(/truncado/);
  });

  it('CON orden total el truncado SÍ es determinista → se compara de verdad', () => {
    const r = compareResults(T(['id'], cien(0)), T(['id'], cien(500)), {
      rowCap: 100, orderSignificant: true,
    });
    expect(r.verdict).toBe('MISMATCH'); // distintos de verdad, y se dice
  });

  it('si NINGÚN lado llegó al cap, no hay truncado y se compara', () => {
    const r = compareResults(T(['id'], [{ id: 1 }]), T(['id'], [{ id: 1 }]), { rowCap: 100 });
    expect(r.verdict).toBe('MATCH');
  });

  it('sin declarar `rowCap` el comparador sigue siendo ciego (por eso hay que pasarlo)', () => {
    // Documenta el contrato: es responsabilidad del caller declarar su cap.
    const r = compareResults(T(['id'], cien(0)), T(['id'], cien(500)), {});
    expect(r.verdict).toBe('MISMATCH');
  });
});
