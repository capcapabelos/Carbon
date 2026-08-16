// scripts/warehouse/n4-0-censo-de-regimenes.ts
//
// ⭐⭐ N·4·0 · EL CENSO DE REGÍMENES — qué hay que consolidar, y si se PUEDE.
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/n4-0-censo-de-regimenes.ts
//
// Antes de mover una sola tabla hay que contestar tres cosas, y ninguna se puede
// razonar desde el código:
//
//   ① ¿CUÁNTOS regímenes hay, con cuántas tablas cada uno, y cuáles están VIVAS?
//      Un censo por `iceberg_namespace` cuenta filas de Index. Una fila de Index no
//      demuestra que la tabla exista en el catálogo — ése es justo el fantasma que
//      `compensateIfPhantom` persigue. ⇒ se pregunta al CATÁLOGO por cada una.
//
//   ② ¿Se puede CREAR un warehouse nuevo en Gravitino? De eso depende que el entorno
//      pueda subir al nivel del warehouse (que es donde lo pone el estándar) o tenga
//      que seguir viviendo dentro del nombre del namespace.
//      ⚠️ El handoff avisa de que la API de gestión da 404. Si es así, no es un
//      detalle: cambia el diseño, no la implementación.
//
//   ③ ¿Funciona `renameTable` ENTRE NAMESPACES? Es el único mecanismo que el estándar
//      da para esto —Iceberg REST no tiene `renameNamespace` (apache/iceberg#13023) y
//      Unity Catalog tampoco renombra un catálogo: obliga a crear y mover—. Si el
//      `renameTable` de Gravitino está roto como lo estaba `createTable`, la
//      consolidación no se hace moviendo, y hay que saberlo ANTES.
//
// ⛔ Este script NO MUEVE NADA. Cuenta y sondea. La migración es N·4·1.

import supabaseAdmin from '../../lib/db/client';
import { upstreamBase, upstreamToken, upstreamPrefix } from '../../lib/governance/catalog-upstream';
import { tenantUpstreamPrefix } from '../../lib/storage/tenant-warehouse';

const linea = (s = '') => console.log(s);
const titulo = (s: string) => { linea(); linea('═'.repeat(78)); linea(s); linea('═'.repeat(78)); };

/**
 * Un namespace de Index → el segmento de URL que espera Iceberg REST.
 *
 * ⛔⛔ **El separador es `%1F`** (unit separator, 0x1F), que es lo que dice la spec y
 * lo que ya sabía `catalog-route.ts`. La primera versión de este censo los unió con
 * cadena vacía —`main.default` → `maindefault`— y contestó **«0 tablas vivas de 131»**
 * sin un solo error: exactamente la forma de contar mal que este repo lleva pagando.
 * Que el resultado fuera absurdo es lo único que lo delató.
 */
const nsUrl = (ns: string): string =>
  ns.split(/[.␟]/).filter(Boolean).map(encodeURIComponent).join('%1F');

/** Nombre FÍSICO. El catálogo destino sólo conoce `ds_<uuid sin guiones>`. */
const fisicoDe = (id: string): string => `ds_${id.replace(/-/g, '')}`;

async function main() {
  const base = upstreamBase();
  if (!base) { console.error('⛔ GRAVITINO_CATALOG_URI sin configurar'); process.exit(2); }
  const token = await upstreamToken();
  const cab = { authorization: `Bearer ${token}` };

  // ── ① EL CENSO, y qué está VIVO ────────────────────────────────────────────
  titulo('① LOS REGÍMENES — filas de Index, y cuáles existen de verdad en el catálogo');

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, workspace_id, iceberg_namespace, service, created_at')
    .limit(5000);
  if (error) { console.error(`⛔ Index: ${error.message}`); process.exit(2); }

  const porRegimen = new Map<string, Array<Record<string, unknown>>>();
  for (const d of data ?? []) {
    const ns = ((d as Record<string, unknown>).iceberg_namespace as string | null) ?? '(sin namespace)';
    if (!porRegimen.has(ns)) porRegimen.set(ns, []);
    porRegimen.get(ns)!.push(d as Record<string, unknown>);
  }

  const prefijo = await upstreamPrefix();
  linea(`warehouse upstream: «${prefijo}»   ·   ${porRegimen.size} regímenes   ·   ${data?.length} datasets`);
  linea();
  linea('régimen'.padEnd(44) + 'niv'.padEnd(5) + 'Index'.padEnd(7) + 'en el catálogo');

  const informe: Array<{ ns: string; total: number; vivas: number; ids: string[] }> = [];
  for (const [ns, filas] of [...porRegimen.entries()].sort((a, b) => b[1].length - a[1].length)) {
    let vivas = 0;
    const ids: string[] = [];
    if (ns !== '(sin namespace)') {
      // ⚠️ Se pregunta al CATÁLOGO tabla a tabla. Contar filas de Index y llamarlo
      // censo es exactamente cómo se cuenta mal: W5·c encontró 20 fantasmas así.
      // ⭐ El nombre físico es `ds_<hex>` (el catálogo sólo conoce ése), no `name`.
      for (const f of filas) {
        // ⭐⛔ EL BUG DE LA PRIMERA VERSIÓN, y es la lección: el prefijo se resuelve
        // **POR INQUILINO**. Este workspace tiene warehouse PROPIO upstream
        // (`w_<hex>`), y preguntar por el compartido devuelve 404 — así fue como el
        // censo contó «0 vivas de 131» sin un solo error. Que el número fuera
        // absurdo fue lo único que lo delató.
        const propio = await tenantUpstreamPrefix(String(f.workspace_id)).catch(() => null);
        const url = `${base}/v1/${propio ?? prefijo}/namespaces/${nsUrl(ns)}/tables/${fisicoDe(String(f.id))}`;
        try {
          const r = await fetch(url, { headers: cab, signal: AbortSignal.timeout(20_000) });
          if (r.ok) { vivas++; ids.push(String(f.id)); }
        } catch { /* se cuenta como no viva; el detalle se ve en el resumen */ }
      }
    }
    const niv = ns === '(sin namespace)' ? '-' : String(ns.split(/[.␟]/).filter(Boolean).length);
    linea(ns.padEnd(44) + niv.padEnd(5) + String(filas.length).padEnd(7) + (ns === '(sin namespace)' ? '(no aplica)' : String(vivas)));
    informe.push({ ns, total: filas.length, vivas, ids });
  }

  // ── ② ¿SE PUEDE CREAR UN WAREHOUSE? ────────────────────────────────────────
  titulo('② ¿ESTÁ VIVA LA API DE GESTIÓN DE GRAVITINO? (decide dónde vive el ENTORNO)');
  linea('Si contesta, el entorno puede subir al WAREHOUSE, que es donde lo pone el estándar');
  linea('(Polaris: un catálogo por entorno · Unity: un metastore/catálogo · Lakekeeper:');
  linea('project→warehouse). Si da 404, el entorno tiene que seguir DENTRO del nombre.');
  linea();

  const raiz = base.replace(/\/iceberg\/?$/, '');
  for (const ruta of ['/api/metalakes', '/api/metalakes/carbon/catalogs']) {
    try {
      const r = await fetch(`${raiz}${ruta}`, { headers: cab, signal: AbortSignal.timeout(20_000) });
      const cuerpo = (await r.text()).slice(0, 200).replace(/\s+/g, ' ');
      linea(`${r.status === 200 ? '✅' : '⛔'} GET ${ruta.padEnd(34)} ${r.status} ${cuerpo}`);
    } catch (e) {
      linea(`⚠️ GET ${ruta.padEnd(34)} ${(e as Error).message}`);
    }
  }

  // ── ③ ¿FUNCIONA `renameTable` ENTRE NAMESPACES? ────────────────────────────
  titulo('③ ¿MUEVE `renameTable` UNA TABLA ENTRE NAMESPACES?');
  linea('Es el ÚNICO mecanismo del estándar: Iceberg REST no tiene `renameNamespace`');
  linea('(apache/iceberg#13023) y no mueve bytes — sólo el puntero de metadata.');
  linea();
  linea('⚠️ NO se sondea aquí con una tabla real: un `rename` a medias dejaría una tabla');
  linea('   que Index no encuentra. Lo prueba N·4·1 sobre una tabla NACIDA para eso, y');
  linea('   con vuelta atrás. Lo que sí se comprueba ahora es que la RUTA existe:');
  try {
    // Un rename deliberadamente imposible: si la ruta no existiera daría 404 de ruta;
    // si existe, dará un error de NEGOCIO (tabla no encontrada), que es lo que se busca.
    const r = await fetch(`${base}/v1/${prefijo}/tables/rename`, {
      method: 'POST',
      headers: { ...cab, 'content-type': 'application/json' },
      body: JSON.stringify({
        source: { namespace: ['n4_sonda_no_existe'], name: 'no_existe' },
        destination: { namespace: ['n4_sonda_no_existe'], name: 'tampoco' },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const cuerpo = (await r.text()).slice(0, 220).replace(/\s+/g, ' ');
    // 404 con cuerpo de NoSuchTable = la ruta existe y contestó de negocio.
    const rutaViva = r.status !== 405 && !/not found.*\/v1\//i.test(cuerpo);
    linea(`${rutaViva ? '✅' : '⛔'} POST /v1/${prefijo}/tables/rename → ${r.status} ${cuerpo}`);
  } catch (e) {
    linea(`⚠️ POST rename → ${(e as Error).message}`);
  }

  // ── RESUMEN ────────────────────────────────────────────────────────────────
  titulo('LO QUE HAY QUE MOVER');
  const aMover = informe.filter(i => i.ns !== '(sin namespace)' && i.vivas > 0);
  const total = aMover.reduce((n, i) => n + i.vivas, 0);
  for (const i of aMover) linea(`  ${i.ns.padEnd(44)} ${i.vivas} tabla(s) viva(s)`);
  linea();
  linea(`  TOTAL A MOVER: ${total} tablas vivas en ${aMover.length} regímenes.`);
  const muertas = informe.filter(i => i.ns !== '(sin namespace)').reduce((n, i) => n + (i.total - i.vivas), 0);
  linea(`  ⚠️ ${muertas} filas de Index SIN tabla en el catálogo (fantasmas) — no se mueven: se reconcilian aparte.`);
}

main().catch(e => { console.error(e); process.exit(2); });
