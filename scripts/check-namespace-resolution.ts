/**
 * Ratchet · el namespace físico NUNCA se asume, se RESUELVE.
 *
 * N·0 de docs/architecture/index-n0-n2-approach.md.
 *
 * POR QUÉ EXISTE — el mismo error ha mordido TRES veces, y las tres con la misma
 * forma: alguien tomó el default global en vez de preguntar dónde vive la tabla.
 *   · F3.2 — `fqn.ts` ignoraba `LAKEHOUSE_NAMESPACE` ⇒ DuckDB y ml-runner podían
 *     apuntar a tablas físicas DISTINTAS, en silencio.
 *   · el cliente de atribución — respondía `tableExists:false` sobre una tabla con
 *     99.441 filas porque miraba en `datasets` y la tabla vive en `main.test`. Un
 *     `ratify` con ese bug habría marcado `aborted` una transacción BUENA.
 *   · el cliente de retención — barría el namespace equivocado y reportaba
 *     «0 tablas», que se lee como «nada que expirar» y no como «miré donde no era».
 *
 * Ninguno dio error. Los tres apuntaron a otro sitio y siguieron adelante — que es
 * lo que hace a esta clase de bug cara: no falla, miente.
 *
 * LA REGLA: `defaultIcebergNamespace()` sólo puede llamarse desde los sitios que
 * legítimamente representan el SUELO (el fallback legacy), nunca desde un cliente
 * que tiene un `datasetId` a mano. Si tienes el dataset, resuelve:
 * `resolveDatasetNamespace()` / `resolvePhysicalIdentity()`.
 *
 * El conteo por fichero es un trinquete: sólo puede BAJAR. Subirlo exige editar
 * este fichero, que es exactamente la fricción que se busca.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['app', 'lib', 'services'];
const CALL_RE = /defaultIcebergNamespace\s*\(/g;
/** La DEFINICIÓN no es una llamada. */
const DEF_RE = /export\s+function\s+defaultIcebergNamespace\s*\(/g;

/** Quita comentarios de línea y de bloque antes de contar. Sin esto el ratchet
 *  contaría la PROSA que explica la regla —hay menciones en JSDoc— y un trinquete
 *  que cuenta comentarios da falsos positivos y acaba desactivado. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * Los únicos sitios autorizados a tomar el default, con el número de llamadas
 * pineado. Cada entrada lleva su motivo: una allowlist sin motivos se convierte
 * en una lista de la compra.
 */
const ALLOWED: Record<string, { calls: number; why: string }> = {
  'lib/warehouse/query/fqn.ts': {
    calls: 1,
    why: '`datasetFqn` lo usa como suelo cuando el llamante no trae namespace (la definición no cuenta).',
  },
  'lib/lakehouse/dataset-namespace.ts': {
    calls: 1,
    why: 'ES el resolvedor: el default es su fallback cuando el dataset no lo tiene estampado.',
  },
  'lib/lakehouse/iceberg-native-write.ts': {
    calls: 1,
    why: 'el camino de NACIMIENTO de la tabla — el suelo legacy del que parte `resolveWriteNamespace`. N·1 lo sustituye.',
  },
  'lib/compute/junction.ts': {
    calls: 1,
    why: 'último recurso de `resolveIdentity` cuando el dataset no tiene `iceberg_namespace` (tablas pre-D3).',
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
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

const offenders: string[] = [];
const tightenable: string[] = [];
const seen = new Set<string>();
let scanned = 0;

for (const dir of SCAN_DIRS) {
  for (const file of walk(join(ROOT, dir))) {
    scanned++;
    const rel = relative(ROOT, file).split(sep).join('/');
    const code = stripComments(readFileSync(file, 'utf8'));
    const calls =
      (code.match(CALL_RE) ?? []).length - (code.match(DEF_RE) ?? []).length;
    if (calls === 0) continue;
    seen.add(rel);
    const allowed = ALLOWED[rel];
    if (!allowed) {
      offenders.push(
        `    ${rel} — ${calls} llamada(s) a defaultIcebergNamespace(). ` +
          'Si tienes el datasetId, usa resolveDatasetNamespace()/resolvePhysicalIdentity().',
      );
    } else if (calls > allowed.calls) {
      offenders.push(`    ${rel} — ${calls} llamadas > ${allowed.calls} pineadas. El trinquete sólo baja.`);
    } else if (calls < allowed.calls) {
      tightenable.push(`    ${rel} — ${calls} < ${allowed.calls} pineadas (aprieta: pon ${calls}).`);
    }
  }
}

for (const rel of Object.keys(ALLOWED)) {
  if (!seen.has(rel)) tightenable.push(`    ${rel} — 0 llamadas: la entrada sobra, bórrala.`);
}

if (tightenable.length) {
  console.log('\n⚠ el trinquete puede apretarse:\n');
  console.log(tightenable.join('\n'));
}

if (offenders.length) {
  console.error('\n✗ el namespace se ASUMIÓ donde debía resolverse:\n');
  console.error(offenders.join('\n'));
  console.error(
    '\n  Ver docs/architecture/index-n0-n2-approach.md §2. Si el sitio es de verdad' +
      '\n  un suelo legítimo (no tiene datasetId), añádelo a ALLOWED CON SU MOTIVO.\n',
  );
  process.exit(1);
}

console.log(
  `\n✓ resolución de namespace — ${scanned} ficheros escaneados, ` +
    `${Object.keys(ALLOWED).length} suelos autorizados, 0 asunciones.\n`,
);
