/**
 * Ratchet · un objeto del Warehouse NO puede NACER fuera de la puerta de Index.
 *
 * G·0 de docs/architecture/index-i2-i3-approach.md.
 *
 * POR QUÉ EXISTE. Index declara una puerta de LECTURA única (`loadItemForConsumption`)
 * y **ninguna de escritura**. El encuadre que ha tenido eso pendiente era el número:
 * «194 puntos de acceso a `datasets`» suena inabordable. Medido, es otro:
 *
 *   202 `from('datasets')`  →  70 escriben  →  **21 CREAN**  (7 ya por el chokepoint)
 *
 * La puerta no tiene que interceptar 194 sitios: tiene que interceptar el
 * **NACIMIENTO**. Las demás escrituras son UPDATE de estadística, y ésas las retira
 * el plan W, no éste.
 *
 * ⚠️ DOS UNIDADES, y conviene no confundirlas: el approach cuenta **21 sitios que
 * crean** (7 llamantes del chokepoint + 14 que insertan por su cuenta); este
 * trinquete cuenta **sentencias INSERT**, que son 15 (1 dentro del chokepoint + las
 * mismas 14). El número que manda —y el que este fichero hace bajar— es **14**.
 *
 * Y el drift ya ocurrió: cinco sitios **copiaron el cuerpo** de `createDatasetArtifact`
 * en vez de llamarla, y al copiarlo perdieron campos. Las tres derivaciones de
 * `transformPaths` no propagan el `tier`, así que un transform/join/split sobre una
 * tabla `gold_` produce un output SIN tier mientras el materialiser sí lo hereda.
 * **La regla del medallón se cumple por un camino y se incumple por el otro**, y la
 * causa es que hay dos cuerpos donde debería haber uno. Ese es el defecto que este
 * trinquete impide que se repita mientras I·2 lo retira.
 *
 * LA REGLA: crear un dataset es un acto de Index. Se hace por `createDatasetArtifact`
 * (que I·2b promueve a `createGovernedObject`). Todo lo demás está catalogado aquí
 * con su motivo y su conteo pineado — y el conteo **sólo puede BAJAR**.
 *
 * QUÉ NO CUBRE, dicho en voz alta para que nadie lo lea como una garantía:
 *  · `scripts/` — harnesses y canarios crean datasets a propósito. Mismo perímetro
 *    que `check:dataset-rows-seam`, y la misma limitación conocida.
 *  · Los nacimientos desde DENTRO de Postgres (funciones RPC). El trinquete escanea
 *    TypeScript; un `INSERT INTO datasets` dentro de una migración no lo ve.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['app', 'lib', 'services'];

/** SQL crudo (los caminos `pg`/`PoolClient`). */
const RAW_INSERT_RE = /INSERT\s+INTO\s+(?:public\.)?datasets\b/gi;
/**
 * supabase-js: `from('datasets')` … `.insert(` DENTRO DE LA MISMA sentencia.
 * El `[^;]` es lo que evita el falso positivo obvio — un `.select()` aquí y un
 * `.insert()` veinte líneas más abajo son dos sentencias, no un nacimiento.
 */
const SUPABASE_INSERT_RE = /from\(\s*['"]datasets['"]\s*\)[^;]{0,400}?\.insert\(/g;

/** Quita comentarios antes de contar. Un trinquete que cuenta PROSA da falsos
 *  positivos y acaba desactivado — la lección de N·0, ya pagada una vez. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * Los nacimientos que hoy ocurren fuera de la puerta, con su conteo pineado y su
 * motivo. Una allowlist sin motivos se convierte en una lista de la compra.
 *
 * `fase` dice a qué tramo de I·2 le toca cada uno — para que la lista se lea como
 * un plan de retirada y no como una amnistía.
 */
const ALLOWED: Record<string, { births: number; fase: string; why: string }> = {
  // El chokepoint mismo. Es el único que NO se retira: es la puerta.
  'lib/workers/pipelines/dataset-output-materialiser.ts': {
    births: 1, fase: 'la PUERTA',
    why: '`createDatasetArtifact` — el chokepoint declarado. I·2b lo promueve a `createGovernedObject`.',
  },

  // ── I·2a · los cinco cuerpos DUPLICADOS. Pasan a llamar al chokepoint. ──
  'lib/pipelines/transformPaths.ts': {
    births: 3, fase: 'I·2a',
    why: 'transform (:555), join (:983) y split (:1637) copian el cuerpo del chokepoint. ⚠️ NINGUNO propaga el `tier` ni estampa `schema_id`.',
  },
  'lib/pipelines/runtime.ts': {
    births: 1, fase: 'I·2a',
    why: 'transform legacy — copia del cuerpo, sin procedencia, sin tier, sin schema_id.',
  },
  'lib/workers/pipelines/checkpoint-ephemeral.ts': {
    births: 1, fase: 'I·2a',
    why: 'checkpoint efímero. Nace con `file_id NULL` — es el caso que obliga a admitir el nacimiento SIN satélite en la firma.',
  },

  // ── I·2b · los nacimientos por supabase directo. Se migran de uno en uno. ──
  'app/api/datasets/route.ts': {
    births: 2, fase: 'I·2b',
    why: 'creación Warehouse-native (`file_id: null`) + creación satelitada.',
  },
  'app/api/datasets/ingest/route.ts': { births: 1, fase: 'I·2b', why: 'ingest API.' },
  'app/api/datasets/parse/route.ts': { births: 1, fase: 'I·2b', why: 'parse de fichero.' },
  'app/api/notebooks/[id]/datasets/upload/route.ts': {
    births: 1, fase: 'I·2b', why: 'subida desde notebook — `file_id: null`.',
  },
  'app/api/sql-editor/execute/route.ts': {
    births: 1, fase: 'I·2b',
    why: '`CREATE VIEW` — `file_id: null` y metadata VACÍA, pese a que sus fuentes están en su propio `view_definition`. Es el caso de I·3c.',
  },
  'lib/projects/fileBackedDatasetUpload.ts': {
    births: 2, fase: 'I·2b', why: 'media sets y unstructured datasets — `fileRecord?.id ?? null`.',
  },
  'lib/workers/polling/dataset-writer.ts': {
    births: 1, fase: 'I·2b',
    why: 'el sink del polling. El más caliente del plan: va el ÚLTIMO.',
  },
};

function walk(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name === '.next' || name === '__pycache__') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (
      (name.endsWith('.ts') || name.endsWith('.tsx')) &&
      !name.endsWith('.test.ts') &&
      !name.endsWith('.test.tsx') &&
      !name.endsWith('.d.ts')
    ) {
      out.push(full);
    }
  }
  return out;
}

const offenders: string[] = [];
const tightenable: string[] = [];
const seen = new Set<string>();
let scanned = 0;
let total = 0;

for (const dir of SCAN_DIRS) {
  for (const file of walk(join(ROOT, dir))) {
    scanned++;
    const rel = relative(ROOT, file).split(sep).join('/');
    const code = stripComments(readFileSync(file, 'utf8'));
    const births =
      (code.match(RAW_INSERT_RE) ?? []).length + (code.match(SUPABASE_INSERT_RE) ?? []).length;
    if (births === 0) continue;
    total += births;
    seen.add(rel);
    const allowed = ALLOWED[rel];
    if (!allowed) {
      offenders.push(
        `    ${rel} — ${births} nacimiento(s) de dataset fuera de la puerta. ` +
          'Usa createDatasetArtifact() (lib/workers/pipelines/dataset-output-materialiser.ts).',
      );
    } else if (births > allowed.births) {
      offenders.push(
        `    ${rel} — ${births} nacimientos > ${allowed.births} pineados. El trinquete sólo baja.`,
      );
    } else if (births < allowed.births) {
      tightenable.push(`    ${rel} — ${births} < ${allowed.births} pineados (aprieta: pon ${births}).`);
    }
  }
}

for (const rel of Object.keys(ALLOWED)) {
  if (!seen.has(rel)) tightenable.push(`    ${rel} — 0 nacimientos: la entrada sobra, bórrala.`);
}

if (tightenable.length) {
  console.log('\n⚠ el trinquete puede apretarse:\n');
  console.log(tightenable.join('\n'));
}

if (offenders.length) {
  console.error('\n✗ un objeto del Warehouse nació fuera de la puerta de Index:\n');
  console.error(offenders.join('\n'));
  console.error(
    '\n  Ver docs/architecture/index-i2-i3-approach.md §2. Si el sitio de verdad no' +
      '\n  puede pasar por el chokepoint, añádelo a ALLOWED CON SU MOTIVO y su fase.\n',
  );
  process.exit(1);
}

const pendientes = Object.entries(ALLOWED)
  .filter(([, v]) => v.fase !== 'la PUERTA')
  .reduce((n, [, v]) => n + v.births, 0);

console.log(
  `\n✓ nacimientos de dataset — ${scanned} ficheros escaneados, ${total} nacimientos, ` +
    `${pendientes} aún fuera de la puerta (I·2a + I·2b).\n`,
);
