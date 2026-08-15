#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ SUP·0 · EL CENSO DE LA SUPERFICIE — dónde estamos en la CARA, sin adivinar
//
//   npx tsx scripts/governance/sup0-censo-de-superficie.ts
//
// El sustrato está medido pantalla a pantalla; la superficie **no**. Y sin saber cuánta
// cara está viva, cuánta es maqueta y cuánta pide algo que no existe, cualquier plan para
// «ponerla a la par» sería una lista de deseos.
//
// ── QUÉ MIDE, Y POR QUÉ ESAS TRES SEÑALES ───────────────────────────────────
//
//   ①  **VIVA** — llama a una API real (`fetch('/api/…')`, `useQuery`, un hook de datos).
//   ②  **MAQUETA** — estado local sembrado (`SEED_`, `seedData`, `mock`), y normalmente
//      declarado en su cabecera («visual-only for this pass»). No es un defecto: es una
//      fase. Lo que sí es un defecto es no saber cuántas hay.
//   ③  **HUÉRFANA** — llama a una ruta de API que **no existe en el repo**. Es la peor de
//      las tres, porque parece viva y falla en producción.
//
// ⚠️ Lo que este censo NO puede decir: si una pantalla viva muestra datos CORRECTOS. Sólo
// dice si habla con alguien. La corrección se mide con un gate, no con un grep.
//
// ⚠️ Sólo LEE ficheros. No toca red ni base de datos.
// ═══════════════════════════════════════════════════════════════════

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const RAIZ = process.cwd();
const APP = join(RAIZ, 'app');

function ficheros(dir: string, filtro: (p: string) => boolean, acc: string[] = []): string[] {
  let entradas: string[];
  try { entradas = readdirSync(dir); } catch { return acc; }
  for (const e of entradas) {
    if (e === 'node_modules' || e === '.next' || e.startsWith('.')) continue;
    const p = join(dir, e);
    let s;
    try { s = statSync(p); } catch { continue; }
    if (s.isDirectory()) ficheros(p, filtro, acc);
    else if (filtro(p)) acc.push(p);
  }
  return acc;
}

/** Las rutas de API que EXISTEN, en la forma en que se escriben al llamarlas. */
function rutasDeApi(): Set<string> {
  const out = new Set<string>();
  for (const f of ficheros(join(APP, 'api'), (p) => p.endsWith('route.ts'))) {
    const rel = relative(APP, f).replace(/\\/g, '/').replace(/\/route\.ts$/, '');
    out.add('/' + rel);
  }
  return out;
}

/** ¿Casa una llamada con una ruta existente? Los `[param]` casan con cualquier segmento. */
function existeRuta(llamada: string, rutas: Set<string>): boolean {
  const partes = llamada.split('/').filter(Boolean);
  for (const r of rutas) {
    const rp = r.split('/').filter(Boolean);
    if (rp.length !== partes.length) continue;
    if (rp.every((seg, i) => seg.startsWith('[') || seg === partes[i])) return true;
  }
  return false;
}

interface Pantalla {
  ruta: string;
  estado: 'viva' | 'maqueta' | 'estática' | 'huérfana';
  apis: string[];
  huerfanas: string[];
  declara: boolean;
}

/**
 * ⚠️ LAS PANTALLAS NO SON LOS `page.tsx`, Y CENSAR SÓLO ESOS MIDE EL 5 %.
 *
 * La primera versión de esto encontró **14 pantallas para 501 rutas de API** — un
 * desbalance que no se sostenía. La causa: la app usa un SHELL CON PESTAÑAS, así que la
 * mayoría de las superficies son **componentes**, no rutas. `components/workspace/tabs/`
 * tiene ~20 secciones y ninguna aparecería.
 *
 * ⇒ Una «pantalla» aquí es: una ruta con `page.tsx`, **o** una sección del shell.
 */
function superficies(): string[] {
  const dirs: string[] = [];
  for (const pagina of ficheros(join(APP, '(app)'), (p) => p.endsWith('page.tsx'))) {
    dirs.push(pagina.replace(/[/\\]page\.tsx$/, ''));
  }
  for (const base of [join(RAIZ, 'components', 'workspace', 'tabs'), join(RAIZ, 'components', 'workspace-carbon')]) {
    if (!existsSync(base)) continue;
    for (const e of readdirSync(base)) {
      const p = join(base, e);
      try { if (statSync(p).isDirectory()) dirs.push(p); } catch { /* ignora */ }
    }
  }
  return dirs;
}

function main(): void {
  const rutas = rutasDeApi();

  const pantallas: Pantalla[] = [];
  for (const dir of superficies()) {
    // Una pantalla es su `page.tsx` + los ficheros de su carpeta (el Client suele estar al lado).
    const suyos = ficheros(dir, (p) => (p.endsWith('.tsx') || p.endsWith('.ts')) && !p.endsWith('.test.tsx') && !p.endsWith('.test.ts'));
    const texto = suyos.map((f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } }).join('\n');

    // ⚠️ LOS COMENTARIOS NO SON LLAMADAS, Y CONTARLOS INVENTA FALLOS.
    //
    // La primera versión marcó 3 huérfanas y **2 eran menciones en comentarios** — una
    // decía literalmente *«when `/api/bi/reports` lands, this is the only place that
    // changes»*, o sea, una nota de que la API **todavía no existe**, leída como si la
    // pantalla la llamara. ⇒ el censo acusaba a quien había hecho lo correcto.
    //
    // Se quitan comentarios de línea y de bloque antes de buscar. Un censo que grita donde
    // no hay nada se deja de leer, y entonces no sirve para lo que sí encuentra.
    const codigo = texto
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^[ \t]*\/\/[^\n]*$/gm, ' ');
    const llamadas = [...codigo.matchAll(/['"`](\/api\/[a-zA-Z0-9_\-/[\]]+)['"`]/g)].map((m) => m[1]!);
    const unicas = [...new Set(llamadas)];
    // ⚠️ Una llamada a un PREFIJO (`/api/iceberg`) que el código completa después no es
    // huérfana: la ruta real es `/api/iceberg/v1/[...path]`. Sin esto el censo inventaba
    // un fallo — y un censo que grita donde no hay nada se deja de leer.
    const huerfanas = unicas.filter((u) => {
      const limpio = u.split('?')[0]!;
      if (existeRuta(limpio, rutas)) return false;
      return ![...rutas].some((r) => r.startsWith(limpio + '/'));
    });

    const maqueta = /\bSEED_[A-Z]|seedData|visual-only|\bMOCK_|mockData/.test(texto);
    const viva = unicas.length > 0 || /useQuery\(|useMutation\(/.test(texto);

    const estado: Pantalla['estado'] = huerfanas.length > 0 ? 'huérfana'
      : maqueta && !viva ? 'maqueta'
      : viva ? 'viva'
      : 'estática';

    pantallas.push({
      ruta: '/' + relative(join(APP, '(app)'), dir).replace(/\\/g, '/'),
      estado, apis: unicas, huerfanas,
      declara: /visual-only|nothing fetched or persisted/i.test(texto),
    });
  }

  const por = (e: Pantalla['estado']) => pantallas.filter((p) => p.estado === e);

  console.log(`\n⭐⭐⭐ SUP·0 · censo de la superficie · ${pantallas.length} pantallas · ${rutas.size} rutas de API\n`);

  console.log('── ⛔ HUÉRFANAS — llaman a una API que NO existe en el repo');
  const h = por('huérfana');
  if (!h.length) console.log('   (ninguna)');
  for (const p of h) console.log(`   · ${p.ruta}\n        falta: ${p.huerfanas.join(', ')}`);

  console.log(`\n── 🟡 MAQUETAS — estado local sembrado, no hablan con nadie (${por('maqueta').length})`);
  for (const p of por('maqueta')) console.log(`   · ${p.ruta}${p.declara ? '  (lo declara ✅)' : '  ⚠️ NO lo declara'}`);

  console.log(`\n── ✅ VIVAS — llaman a API real (${por('viva').length})`);
  for (const p of por('viva').slice(0, 40)) console.log(`   · ${p.ruta}  [${p.apis.length} api]`);
  if (por('viva').length > 40) console.log(`   … y ${por('viva').length - 40} más`);

  console.log(`\n── ⚪ ESTÁTICAS — sin datos (${por('estática').length})`);
  for (const p of por('estática').slice(0, 25)) console.log(`   · ${p.ruta}`);
  if (por('estática').length > 25) console.log(`   … y ${por('estática').length - 25} más`);

  console.log('\n── RESUMEN');
  console.log(`   ✅ vivas     ${por('viva').length}`);
  console.log(`   🟡 maquetas  ${por('maqueta').length}   (de ellas, ${por('maqueta').filter((p) => p.declara).length} lo declaran)`);
  console.log(`   ⛔ huérfanas ${por('huérfana').length}`);
  console.log(`   ⚪ estáticas ${por('estática').length}`);
  console.log('\n⚠️ «Viva» sólo dice que habla con una API — no que muestre lo correcto.');
  console.log('   Eso lo dice un gate, no un grep.\n');

  // ── ⭐ EL TRINQUETE (`--trinquete`) ────────────────────────────────────────
  //
  // Una huérfana es una pantalla que **parece viva y falla en producción**. Se cerraron
  // las que había; esto impide que vuelvan sin que nadie se entere.
  //
  // ⚠️ Sólo vigila las huérfanas. Las maquetas NO fallan el trinquete: son una fase
  // legítima, y convertirlas en error empujaría a disimularlas — que es justo lo contrario
  // de lo que este censo persigue.
  if (process.argv.includes('--trinquete')) {
    const h = por('huérfana');
    if (h.length === 0) {
      console.log('🔒 trinquete de superficie: VERDE (0 huérfanas)\n');
      return;
    }
    console.error(`🔒 trinquete de superficie: ROJO — ${h.length} pantalla(s) llaman a una API que no existe:`);
    for (const p of h) console.error(`   · ${p.ruta} → ${p.huerfanas.join(', ')}`);
    console.error('\n   Crea la ruta (aunque sea un 501 que lo diga) o retira la llamada.\n');
    process.exit(1);
  }
}

main();
