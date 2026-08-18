#!/usr/bin/env tsx
// scripts/check-storage-perimeter.ts
//
// EL TRINQUETE DEL PERÍMETRO — quién puede tocar los bytes del warehouse.
//
// La regla, de docs/architecture/storage-perimeter.md:
//
//     El storage tiene un PERÍMETRO: sólo el CÓMPUTO entra.
//     Todo lo demás —Next, la UI, la SDK, los workers— pide por la puerta.
//
// Como los otros tres trinquetes de esta plataforma, no impide crecer: impide
// **crecer sin decidirlo**. Un fichero nuevo que lea credenciales de R2 falla el
// check; meterlo en la allowlist es una línea que se ve en la revisión.
//
// ── Por qué escanea .sh, .yml y .json, no sólo código ──────────────────────────
// Al censar el perímetro a mano, la primera pasada filtró por *.ts/*.py y dio
// `edc-service` por limpio. No lo estaba: dos scripts .sh entregan la credencial
// PLENA de R2 en el payload de un transfer EDC. Las credenciales no viven sólo en
// el código de aplicación — viven en scripts, en YAML de despliegue y en payloads.
//
// ── Y por qué busca DOS formas del mismo nombre ────────────────────────────────
// `duck-server` no cita `LAKEHOUSE_S3_ACCESS_KEY_ID` en ningún sitio: usa
// pydantic-settings, que mapea la env var al campo `lakehouse_s3_access_key_id`.
// Un trinquete que sólo mirase MAYÚSCULAS no vería al segundo servicio que toca R2.
//
// Run:  npm run check:storage-perimeter

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const SCAN_DIRS = ['app', 'lib', 'services', 'scripts', '.github', 'supabase'];
const EXTS = ['.ts', '.tsx', '.py', '.sh', '.yml', '.yaml', '.json', '.toml'];

// Las dos formas del mismo secreto + la construcción directa de un cliente S3.
const CREDENTIAL_RE = new RegExp(
  [
    'LAKEHOUSE_S3_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)',      // env var, MAYÚSCULAS
    'lakehouse_s3_(access_key_id|secret_access_key)',       // campo pydantic, snake
    'AWS_SECRET_ACCESS_KEY',                                // el nombre genérico
    's3\\.secret-access-key',                               // propiedad de pyiceberg
  ].join('|'),
);
const CREDENTIAL_RE_G = new RegExp(CREDENTIAL_RE.source, 'g');

// ── EL PERÍMETRO — los únicos que pueden tocar el storage ─────────────────────
// Son los servicios de CÓMPUTO, y sólo ellos. Cualquier otro fichero que aparezca
// aquí es una ampliación del perímetro y debe decidirse, no colarse.
const PERIMETER = [
  'services/ml-runner/app/lakehouse/',   // el writer del warehouse
  'services/duck-server/app/',           // el motor de consulta (credencial RO)
  // ⭐ Los TESTS de un componente que YA está dentro también están dentro. Era un
  //    hueco de RUTA, no una decisión: `services/duck-server/app/` entraba y
  //    `services/duck-server/tests/` no, cuando son el mismo componente. Los siete
  //    ficheros que caían aquí montan fixtures (`"k"`, `"s"`, `"ak"`) — no hay una
  //    sola credencial real. Un motor cuyo test no puede nombrar su propia
  //    configuración es un motor que no se puede probar.
  'services/ml-runner/tests/',
  'services/duck-server/tests/',
];

// ── EL PLANO DE ACUÑACIÓN — quien EMITE las llaves, por fuerza sostiene la madre ──
//
// El perímetro decía «sólo el cómputo entra» y se dejaba fuera a la puerta misma.
// `storage-vending.ts` es literalmente «LA PUERTA ACUÑA LA LLAVE»: coge la credencial
// padre y emite una acotada a la tabla y con caducidad. Sostener el privilegio ALTO
// es su función, no su fuga — es el mecanismo que quitó la llave estática de todos
// los motores. Y `tenant-warehouse.ts` es la otra mitad: provisionar un warehouse
// exige acuñar, y por eso pide `LAKEHOUSE_S3_PROVISION_*` en vez de reutilizar la
// del cómputo.
//
// Van aparte del CATÁLOGO a propósito: un catalogado es deuda tolerada con fecha de
// caducidad; esto es arquitectura vigente. Confundirlos haría que la lista de deuda
// mintiera. Ver docs/architecture/storage-tenancy-approach.md §3-ter.
const MINTING: Record<string, string> = {
  'lib/governance/storage-vending.ts':
    'ES la puerta: acuña la credencial acotada y caduca que reciben los motores.',
  'lib/storage/tenant-warehouse.ts':
    'provisiona warehouses — crear uno exige acuñar, de ahí `LAKEHOUSE_S3_PROVISION_*`.',
};

// ── CATALOGADOS — fuera del perímetro, tolerados con fecha de caducidad ───────
// Cada uno con su razón. La lista sólo puede ENCOGER.
const CATALOGUED: Record<string, string> = {
  // ⚠️ LA GRIETA CONOCIDA. `run-cycle-r2.sh` entrega la credencial PLENA de R2 en el
  // payload `dataDestination` de un transfer EDC, para que una contraparte empuje
  // datos. Hoy es un ciclo E2E local, no producción — pero es el patrón que se está
  // ensayando para Gaia-X, y es el equivocado. Ver storage-perimeter.md §4.
  'services/edc-service/run-cycle-r2.sh': 'grieta EDC: credencial plena en el payload del transfer',
  'services/edc-service/diag-r2.sh': 'diagnóstico manual de R2 vía aws-cli en docker',
  // Scripts de operador que hablan con R2 directamente. Candidatos a pasar por la
  // puerta, o a llevar la credencial de SÓLO LECTURA.
  'scripts/dataspaces/edc-full-e2e.ts': 'e2e del connector EDC',
  'scripts/duckdb/f0_smoke.py': 'smoke de DuckDB contra R2',
  // Contratos de entorno: declaran los NOMBRES, nunca los valores.
  'services/ml-runner/.env.example': 'contrato de entorno (nombres, no valores)',
  'services/duck-server/.env.example': 'contrato de entorno (nombres, no valores)',

  // -- CONSUMIDORES DE LA CREDENCIAL VENDIDA ---------------------------------
  // No sostienen ninguna llave: leen `s3.secret-access-key` de lo que DEVUELVE el
  // catalogo tras pedirle `X-Iceberg-Access-Delegation: vended-credentials`. Son
  // el paradigma FUNCIONANDO — varios existen justo para comprobar que la puerta
  // vende temporal en vez de dar la llave larga. La aguja no distingue «sostiene
  // una llave» de «recibe la que le acunaron»; esa es su limitacion, no una fuga.
  'scripts/governance/w1-repair-cycle.ts': 'consume la credencial VENDIDA por el catalogo (W1), no una estatica.',
  'scripts/governance/w1-sort-order-repair.ts': 'consume la credencial VENDIDA por el catalogo (W1), no una estatica.',
  'scripts/storage/sts-aislamiento.ts': 'mide el AISLAMIENTO de la vendida: la usa para probar que no abre lo ajeno.',
  'scripts/storage/sts-escritura.ts': 'mide que la credencial vendida permite ESCRIBIR donde debe.',
  'scripts/storage/sts-gate.ts': 'puerta STS: comprueba que la respuesta TRAE las tres claves vendidas.',
  'scripts/warehouse/b2-vending-temporal.ts': 'B-2: verifica que el IRC vende credencial TEMPORAL en vez de la llave larga.',

  // -- LA DEUDA QUE QUEDA - llave ESTATICA fuera del perimetro ----------------
  // Estos cinco SI sostienen `process.env.LAKEHOUSE_S3_ACCESS_KEY_ID/_SECRET`.
  // Son scripts de operador, no camino servido, y por eso se toleran — pero son
  // lo unico de esta lista que es deuda de verdad. El destino de los cinco es
  // pasar por la puerta (pedir credencial acotada) o llevar la de SOLO LECTURA.
  // Mientras esten aqui, el perimetro tiene cinco puertas de servicio abiertas.
  'scripts/storage/d3-donde-estan-los-bytes.ts': 'DEUDA - diagnostico: llave estatica para censar donde estan los bytes.',
  'scripts/storage/d4b-purgar-residuo.ts': 'DEUDA - purga de residuo de ensayos: llave estatica con permiso de borrado.',
  'scripts/storage/duck-ro-credential-gate.ts': 'DEUDA - compara la RW con la RO: necesita ambas para probar que difieren.',
  'scripts/storage/reparar-credencial-compartido.ts': 'DEUDA - reparacion manual: reescribe la credencial compartida.',
  'scripts/warehouse/g1-irc-gate.ts': 'DEUDA - puerta G-1 del IRC: llave estatica para hablar con R2 directamente.',
};

function walk(dir: string, out: string[]): void {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.next' || name === '__pycache__') continue;
      walk(full, out);
    } else if (EXTS.some((e) => name.endsWith(e)) || name === '.env.example') {
      out.push(full);
    }
  }
}

const rel = (p: string): string => relative(ROOT, p).split(sep).join('/');

// El propio trinquete cita los patrones que busca, así que se detectaría a sí mismo.
const SELF = 'scripts/check-storage-perimeter.ts';

const files: string[] = [];
for (const d of SCAN_DIRS) walk(join(ROOT, d), files);

const violations: string[] = [];

/** Descarta las lineas que son comentario entero.
 *
 *  `p1-polaris-r2-gate.ts` caia como violacion por una linea `//` que documenta un
 *  `docker run ... -e AWS_SECRET_ACCESS_KEY=$R2_SECRET`. Penalizar el comentario que
 *  EXPLICA como se reprodujo un ensayo empuja justo a lo contrario de lo que este
 *  trinquete quiere: a no escribirlo. Mismo criterio que `check-row-index-seam`.
 *
 *  Un comentario al final de una linea de codigo si cuenta — es raro para estos
 *  tokens y no merece un parser. */
function codeOnly(src: string): string {
  return src
    .split(/\r?\n/)
    .filter((raw) => {
      const line = raw.trim();
      return !(line.startsWith('//') || line.startsWith('*') || line.startsWith('/*') || line.startsWith('#'));
    })
    .join('\n');
}

const seenCatalogued = new Set<string>();
let perimeterFiles = 0;
let mintingFiles = 0;

for (const file of files) {
  const r = rel(file);
  if (r === SELF) continue;
  let src: string;
  try { src = readFileSync(file, 'utf8'); } catch { continue; }
  src = codeOnly(src);
  if (!CREDENTIAL_RE.test(src)) continue;

  if (PERIMETER.some((p) => r.startsWith(p))) { perimeterFiles += 1; continue; }
  if (MINTING[r] !== undefined) { mintingFiles += 1; continue; }
  if (CATALOGUED[r] !== undefined) { seenCatalogued.add(r); continue; }

  const hits = (src.match(CREDENTIAL_RE_G) ?? []).length;
  violations.push(
    `${r} — ${hits} referencia(s) a credenciales de storage FUERA del perímetro.\n` +
      `    El storage sólo lo toca el cómputo (${PERIMETER.join(', ')}).\n` +
      `    Si de verdad hace falta: pásalo por la puerta, o catalógalo a propósito en\n` +
      `    CATALOGUED de este script — con su razón, para que se vea en la revisión.`,
  );
}

// Una entrada catalogada que ya no toca credenciales debe salir: la lista sólo encoge.
const stale = Object.keys(CATALOGUED).filter((k) => !seenCatalogued.has(k));

if (violations.length > 0) {
  console.error('\n✗ PERÍMETRO DEL STORAGE ROTO — credenciales de R2 fuera del cómputo:\n');
  for (const v of violations) console.error(`  · ${v}\n`);
  console.error('  docs/architecture/storage-perimeter.md\n');
  process.exit(1);
}

if (stale.length > 0) {
  console.log('\n⚠ entradas catalogadas que ya NO tocan credenciales (aprieta la lista):\n');
  for (const s of stale) console.log(`    ${s}`);
  console.log('');
}

console.log(
  `✓ perímetro del storage — ${files.length} ficheros escaneados · ` +
    `${perimeterFiles} dentro del perímetro · ${mintingFiles} en el plano de acuñación · ` +
    `${seenCatalogued.size} catalogados fuera.`,
);
