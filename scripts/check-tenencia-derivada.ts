#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ D·6 · TRINQUETE · `check:tenencia-derivada`
//
//   npm run check:tenencia-derivada
//
// Approach: docs/architecture/tenencia-derivada-approach.md
//
// ── QUÉ IMPIDE ───────────────────────────────────────────────────────────────
// Que alguien vuelva a **componer a mano** una de las codificaciones del inquilino
// en vez de derivarla:
//
//     carbon-{env}-w-{hex}   ·   {env}/w_{hex}   ·   w_{hex}   ·   {env}.w_{hex}
//
// Porque componerlas por separado, en sitios distintos y en momentos distintos, es
// **exactamente** cómo cuatro filas acabaron diciendo `carbon-prod-w-…` y
// `test/w_…` a la vez (§1·2 del approach).
//
// ── ⭐ POR QUÉ ES UN TRINQUETE Y NO UNA PROHIBICIÓN ──────────────────────────
// Hoy hay composición a mano en sitios REALES, y exigir que desaparezca toda de
// golpe haría que este check naciera rojo — es decir, ignorado. Un trinquete no
// pide la migración: **congela la superficie para que no crezca**, y deja la lista
// a la vista para que D·5 la vaya vaciando.
//
// Falla si:
//   · un fichero que NO está en la deuda compone una de las formas, o
//   · un fichero de la deuda compone MÁS veces de las registradas.
//
// Nunca falla porque un fichero componga MENOS: eso es progreso, y el check lo
// dice para que se actualice la lista.
// ═══════════════════════════════════════════════════════════════════

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const RAIZ = process.cwd();
const CARPETAS = ['lib', 'app', 'components', 'scripts', 'services'];
const EXT = /\.(ts|tsx)$/;

/**
 * ⭐ EL ÚNICO SITIO DONDE COMPONER ES CORRECTO. No es una excepción: es la pieza.
 */
const EL_DERIVADOR = ['lib/storage/tenant-coordinates.ts', 'lib/storage/tenant-coordinates.test.ts'];

/**
 * ⛔ LA DEUDA, con su cuenta exacta. Cada línea es un sitio que compone a mano y
 * que D·5 tiene que redirigir al derivador. **Bajar estos números es el trabajo;
 * subirlos es lo que este trinquete impide.**
 *
 * Los cuatro de `lib/` son los que importan: son los que corren en producción.
 * Los de `scripts/` son sondas y gates — menos peligrosos, pero cuentan igual,
 * porque una sonda que compone su propia coordenada puede medir la equivocada.
 */
const DEUDA: Record<string, number> = {
  // ── lib · el plano que corre en producción ──
  //
  // ⭐ SON CINCO, uno por codificación, y ésa es la foto del problema: el mismo
  // hecho compuesto en cinco sitios distintos, cada uno con su propia lectura del
  // entorno. El trinquete no los prohíbe hoy — los CUENTA, para que D·5 los vacíe
  // y para que no aparezca un sexto.
  'lib/storage/tenant-warehouse.ts': 2,      // warehouseName + keyPrefix
  'lib/storage/tenant-bucket.ts': 1,         // warehouseName (el bucket por inquilino)
  'lib/lakehouse/opaque-namespace.ts': 1,    // el segmento del namespace opaco
  'lib/governance/catalog-tenant.ts': 1,     // el prefijo de la cara
  // ── scripts · sondas, gates y canaries ──
  'scripts/governance/w5-b-reconciliacion-forense.ts': 1,
  'scripts/governance/w5-0-reconocimiento.ts': 1,
  'scripts/governance/w4-0-gate-no-esta.ts': 2,
  'scripts/governance/w2-gate-escritura-firmada.ts': 1,
  'scripts/governance/w1-repair-cycle.ts': 1,
  'scripts/dataspaces/f2-canary.ts': 1,
  'scripts/warehouse/n2-que-es-w-uuid.ts': 1,
  'scripts/storage/d3-donde-estan-los-bytes.ts': 0,
};

interface Forma { nombre: string; re: RegExp }

/**
 * Las formas, y la precisión importa: `w_${Date.now()}` en un id de widget NO es
 * una coordenada, y un trinquete que lo marque se desactiva a la semana. Por eso
 * la del prefijo de cara exige que la interpolación **huela a workspace**
 * (`replace(` de guiones, o un nombre tipo hex/bare/ws/workspace).
 */
const FORMAS: Forma[] = [
  { nombre: 'warehouseName', re: /carbon-\$\{[^}]+\}-w-/ },
  { nombre: 'warehouseName', re: /carbon-[a-z][a-z0-9]*-w-\$\{/ },
  { nombre: 'keyPrefix', re: /\$\{[^}]+\}\/w_\$\{/ },
  { nombre: 'opaqueNamespace', re: /\$\{[^}]+\}\.w_\$\{/ },
  { nombre: 'facePrefix', re: /w_\$\{[^}]*(?:replace\(|hex|bare|\bws\b|workspace)[^}]*\}/i },
  { nombre: 'facePrefix', re: /['"`]w_['"`]\s*\+/ },
];

function* ficheros(dir: string): Generator<string> {
  let entradas: string[];
  try { entradas = readdirSync(dir); } catch { return; }
  for (const e of entradas) {
    if (e === 'node_modules' || e === '.next' || e === 'dist' || e.startsWith('.')) continue;
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) yield* ficheros(p);
    else if (EXT.test(e)) yield p;
  }
}

function main(): void {
  console.log('\n⭐⭐ check:tenencia-derivada — nadie compone la coordenada a mano\n');

  const encontrado: Record<string, { linea: number; forma: string; texto: string }[]> = {};

  for (const carpeta of CARPETAS) {
    for (const abs of ficheros(join(RAIZ, carpeta))) {
      const rel = relative(RAIZ, abs).split(sep).join('/');
      if (EL_DERIVADOR.includes(rel)) continue;
      // ⭐ Los TESTS se saltan, y no por comodidad: un test que afirma
      // `carbon-prod-w-${HEX}` está **pineando la forma**, que es lo contrario de
      // dejarla derivar. Meterlos en la deuda la llenaría de ruido y escondería
      // los sitios que sí importan — los que componen para PRODUCCIÓN.
      if (/\.test\.tsx?$/.test(rel)) continue;
      const lineas = readFileSync(abs, 'utf8').split('\n');
      lineas.forEach((l, i) => {
        // Un comentario que NOMBRA la forma no la compone. Distinguirlo es lo que
        // separa un trinquete que se respeta de uno que se silencia.
        const limpia = l.trim();
        if (limpia.startsWith('//') || limpia.startsWith('*') || limpia.startsWith('/*')) return;
        for (const f of FORMAS) {
          if (f.re.test(l)) {
            (encontrado[rel] ??= []).push({ linea: i + 1, forma: f.nombre, texto: limpia.slice(0, 96) });
            return;
          }
        }
      });
    }
  }

  const nuevos: string[] = [];
  const crecidos: string[] = [];
  const menguados: string[] = [];

  for (const [rel, hits] of Object.entries(encontrado)) {
    const permitido = DEUDA[rel];
    if (permitido === undefined) { nuevos.push(rel); continue; }
    if (hits.length > permitido) crecidos.push(`${rel}  ${permitido} → ${hits.length}`);
    else if (hits.length < permitido) menguados.push(`${rel}  ${permitido} → ${hits.length}`);
  }
  for (const rel of Object.keys(DEUDA)) {
    if (!encontrado[rel] && DEUDA[rel]! > 0) menguados.push(`${rel}  ${DEUDA[rel]} → 0  (¡fuera!)`);
  }

  const totalDeuda = Object.values(encontrado).reduce((a, h) => a + h.length, 0);
  console.log(`  sitios que componen a mano: ${totalDeuda} en ${Object.keys(encontrado).length} ficheros`);
  console.log(`  (el derivador —${EL_DERIVADOR[0]}— no cuenta: es la pieza)\n`);

  if (nuevos.length) {
    console.log('  ⛔ NUEVOS — componen la coordenada a mano y no estaban en la deuda:\n');
    for (const rel of nuevos) {
      for (const h of encontrado[rel]!) {
        console.log(`     ${rel}:${h.linea}  [${h.forma}]`);
        console.log(`        ${h.texto}`);
      }
    }
    console.log('\n     ⇒ usa `coordenadasDeInquilino(workspaceId, env)` de');
    console.log('        lib/storage/tenant-coordinates.ts. Si de verdad hace falta componer');
    console.log('        aquí, añádelo a DEUDA con su motivo — pero eso es una decisión, no');
    console.log('        un descuido.\n');
  }

  if (crecidos.length) {
    console.log('  ⛔ CRECIDOS — un fichero de la deuda compone más veces que antes:\n');
    for (const c of crecidos) console.log(`     ${c}`);
    console.log('');
  }

  if (menguados.length) {
    console.log('  ⭐ MENGUADOS — progreso. Baja el número en DEUDA:\n');
    for (const m of menguados) console.log(`     ${m}`);
    console.log('');
  }

  const rojo = nuevos.length > 0 || crecidos.length > 0;
  console.log('─'.repeat(72));
  console.log(rojo
    ? '  ⛔ ROJO — la superficie de composición a mano ha CRECIDO.'
    : `  ✅ VERDE — congelada en ${totalDeuda} sitios. D·5 los vacía; nada nuevo entra.`);
  console.log('─'.repeat(72) + '\n');
  process.exit(rojo ? 1 : 0);
}

main();
