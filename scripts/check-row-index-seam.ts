// scripts/check-row-index-seam.ts
//
// P·1 guardrail — the `__row_index` ratchet (third of three).
//
// Siblings: `check:dataset-rows-seam` (no new raw `dataset_rows` access) and
// `check:dataset-births` (no new dataset-creation site). This one guards the OTHER
// half of the legacy plane: the synthetic row identity.
//
// `__row_index` is not a column, it is a PROTOCOL — a monotonic counter emulated on
// an object store (2**40 range reservation per partition) purely to preserve the
// pagination semantics of the Postgres table it replaced. Every file that names it
// is a file that has to be rewritten before the legacy plane can be dropped, so the
// count is the size of the remaining debt. See
// docs/architecture/legacy-plane-removal.md · docs/architecture/p1-pagination-of-the-result.md.
//
// The ratchet: each file's occurrence count is PINNED below. A count that RISES (or
// a new file) fails — you are deepening the coupling. A count that FALLS warns, so
// the baseline is tightened in the same commit that earned it. Regenerate with:
//   ROW_INDEX_BASELINE_REPORT=1 npm run check:row-index-seam

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['app', 'lib', 'components', 'services', 'scripts'];
const EXTS = ['.ts', '.tsx', '.py'];

// The name in every form it travels under: the literal, the Node constant, and the
// Python constant. `row_index` unqualified is deliberately NOT matched — that is the
// legacy Postgres COLUMN, which `check:dataset-rows-seam` already guards.
const HIT_RE = /__row_index|RESERVED_ROW_INDEX|ROW_INDEX_COL/g;

/**
 * Cuenta SÓLO código. Un trinquete que contara prosa penalizaría explicar la retirada:
 * la primera versión de este script marcó P·3 en rojo porque los comentarios que
 * documentan el borrado nombran más veces `__row_index` que el código borrado. Se
 * saltan las líneas que son comentario entero (`//`, `*`, `#`) y los bloques de
 * docstring de Python. Un comentario al final de una línea de código sí cuenta —
 * es raro para este token y no merece un parser.
 */
function countCode(src: string, isPy: boolean): number {
  let n = 0;
  let inDocstring: string | null = null;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    if (isPy) {
      if (inDocstring) {
        if (line.includes(inDocstring)) inDocstring = null;
        continue;
      }
      const opener = ['"""', "'''"].find((d) => line.startsWith(d));
      if (opener) {
        // Docstring de una sola línea (abre y cierra) → no abre bloque.
        if (!(line.length > 3 && line.endsWith(opener))) inDocstring = opener;
        continue;
      }
      if (line.startsWith('#')) continue;
    } else if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) {
      continue;
    }
    n += (line.match(HIT_RE) ?? []).length;
  }
  return n;
}

// ── The baseline — occurrences per file. Only ever goes DOWN. ──
// ✅ CERO (2026-07-30, D·4). La identidad sintética de fila —`__row_index`, `__row_id`,
// `__created_at`— ya no aparece en ninguna línea de código del repo. El trinquete pasa
// de vigilar una retirada a vigilar que NO VUELVA: cualquier fichero que la nombre en
// código hace fallar el check.
//
// Recorrido: 47·185 (prosa incluida) → 28·94 al recalibrar a sólo-código → 22·75 tras
// P·2 → 0·0.
const BASELINE: Record<string, number> = {};

// ── El CATÁLOGO — el instrumental de la propia demolición ─────────────────────
//
// `BASELINE` llegó a `0·0`: la deuda se pagó entera. Pero quedan ficheros que
// NOMBRAN `__row_index` sin acoplarse a él — son las herramientas que lo miden y
// lo borran. Un script llamado `drop-legacy-identity-columns` tiene que nombrar
// lo que borra; un censo que cuenta cuántas tablas aún lo llevan, también.
//
// Meterlos en `BASELINE` haría que el número mintiera: diría «11 de deuda
// pendiente» donde no queda ninguna. Por eso van aparte, con el mismo idioma que
// `check-namespace-resolution` (ALLOWED) y `check-storage-perimeter` (CATALOGUED):
// exentos, pero con el conteo PINEADO y el motivo por escrito.
//
// ⚠️ Exento NO es invisible. Si el conteo de un fichero catalogado SUBE, el
//    trinquete falla igual: estar en esta lista te permite seguir midiendo la
//    retirada, no empezar a acoplarte dentro del fichero.
const CATALOGUED: Record<string, { hits: number; why: string }> = {
  'scripts/duckdb/carbon-sql-conformance.ts': {
    hits: 1,
    why: 'prueba de conformidad SQL: `SELECT * EXCLUDE (…)` cita las sintéticas para proyectar sin ellas.',
  },
  'scripts/duckdb/drop-legacy-identity-columns.ts': {
    hits: 1,
    why: 'ES el script que las borra — `CARRIERS` enumera lo que va a soltar.',
  },
  'scripts/duckdb/m2c-resolution-differential.ts': {
    hits: 1,
    why: 'diferencial M2c: el probe las EXCLUYE para comparar sólo columnas de usuario.',
  },
  'scripts/duckdb/m5-column-drift.ts': {
    hits: 1,
    why: '`SINTETICAS` — las aparta para que la deriva de columnas no las cuente.',
  },
  'scripts/duckdb/m5-n1-gate.ts': {
    hits: 1,
    why: '`SINTETICAS` — idem, en la puerta N·1.',
  },
  'scripts/duckdb/m6-verb-matrix.ts': {
    hits: 1,
    why: 'prosa dentro de un template literal del informe que emite; `countCode` no ve dentro de las plantillas.',
  },
  'scripts/duckdb/probe-drop-column.ts': {
    hits: 3,
    why: 'mide el comportamiento de DuckDB al DROPear la columna: la crea y la suelta a propósito.',
  },
  'scripts/storage/censo-plano-bytes.ts': {
    hits: 2,
    why: 'el censo: cuenta cuántas tablas la llevan todavía en el esquema. Medir la retirada no es acoplarse.',
  },
};

function walk(dir: string, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.next' || name === '__pycache__') continue;
      walk(full, out);
    } else if (EXTS.some((e) => name.endsWith(e)) && !name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
}

function rel(p: string): string {
  return relative(ROOT, p).split(sep).join('/');
}

const files: string[] = [];
for (const d of SCAN_DIRS) walk(join(ROOT, d), files);

// El propio trinquete nombra lo que vigila — no se cuenta a sí mismo.
const SELF = 'scripts/check-row-index-seam.ts';

const counts: Record<string, number> = {};
for (const f of files) {
  const r = rel(f);
  if (r === SELF) continue;
  const n = countCode(readFileSync(f, 'utf8'), f.endsWith('.py'));
  if (n > 0) counts[r] = n;
}

const sorted = Object.keys(counts).sort();

if (process.env.ROW_INDEX_BASELINE_REPORT) {
  const total = sorted.reduce((s, k) => s + counts[k], 0);
  console.log(`// ${sorted.length} ficheros · ${total} ocurrencias`);
  for (const k of sorted) console.log(`  '${k}': ${counts[k]},`);
  process.exit(0);
}

const risen: string[] = [];
const appeared: string[] = [];
const fallen: string[] = [];
const gone: string[] = [];

for (const k of sorted) {
  // Un fichero catalogado se mide contra SU conteo pineado, no contra el baseline.
  const cat = CATALOGUED[k];
  const base = cat ? cat.hits : BASELINE[k];
  if (base === undefined) appeared.push(`${k} (${counts[k]})`);
  else if (counts[k] > base) risen.push(`${k}: ${base} → ${counts[k]}${cat ? ' [catalogado]' : ''}`);
  else if (counts[k] < base) fallen.push(`${k}: ${base} → ${counts[k]}${cat ? ' [catalogado]' : ''}`);
}
for (const k of [...Object.keys(BASELINE), ...Object.keys(CATALOGUED)]) {
  if (counts[k] === undefined) gone.push(k);
}

const nFiles = sorted.length;
const nHits = sorted.reduce((s, k) => s + counts[k], 0);
const baseFiles = Object.keys(BASELINE).length;
const baseHits = Object.values(BASELINE).reduce((s, n) => s + n, 0);
const catFiles = Object.keys(CATALOGUED).length;
const catHits = Object.values(CATALOGUED).reduce((s, c) => s + c.hits, 0);

console.log(
  `[row-index-ratchet] ${nFiles} ficheros · ${nHits} ocurrencias ` +
    `(deuda: ${baseFiles} · ${baseHits} — catalogado: ${catFiles} · ${catHits})`,
);

if (fallen.length || gone.length) {
  console.log('\n↓ Bajó — aprieta el baseline (o el catalogo) en este mismo commit:');
  for (const f of fallen) console.log(`   ${f}`);
  for (const g of gone) console.log(`   ${g}: eliminado`);
}

if (risen.length || appeared.length) {
  console.error('\n✗ El acoplamiento con `__row_index` CRECIÓ.');
  if (risen.length) {
    console.error('\n  Subió el conteo:');
    for (const r of risen) console.error(`   ${r}`);
  }
  if (appeared.length) {
    console.error('\n  Ficheros nuevos que lo tocan:');
    for (const a of appeared) console.error(`   ${a}`);
  }
  console.error(
    '\n  `__row_index` está en RETIRADA (P·1/P·3 de docs/architecture/legacy-plane-removal.md).\n' +
      '  La paginación es del RESULTADO (offset/orderBy) y la identidad de fila va a la\n' +
      '  clave primaria. Si de verdad hace falta, sube el número aquí a propósito.\n',
  );
  process.exit(1);
}

console.log('✓ El trinquete aguanta.');
