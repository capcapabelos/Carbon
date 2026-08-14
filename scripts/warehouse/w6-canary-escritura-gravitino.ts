#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ W·6 · CANARY DE ESCRITURA — ¿ESCRIBE EL EDITOR EN EL CATÁLOGO NUEVO?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w6-canary-escritura-gravitino.ts --dry
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w6-canary-escritura-gravitino.ts
//
// El gemelo de `e3-canary-editor-gravitino.ts`, que midió la LECTURA. El handoff del
// 2026-08-14 dejó la escritura marcada ⛔ «no se ha tocado ni verificado contra el
// catálogo nuevo». Esto es su gate.
//
// ── POR QUÉ NO BASTA CON «EL CTAS DEVOLVIÓ 200» ─────────────────────────────
// Regla 89: **un 200 no dice qué lleva dentro**, y aquí menos que nunca — hasta ayer
// convivían dos catálogos, y un CTAS que triunfa nace en ALGUNO de los dos. Un canary
// que sólo mire «¿creó?» pasaría en verde escribiendo íntegramente en Lakekeeper.
//
// Por eso el control es **CRUZADO**, la forma de `c1b-aislamiento-cruzado.ts`: se les
// pregunta a los DOS catálogos por la tabla recién nacida. Tiene que estar en el nuevo
// **y no estar** en el viejo. Una sola de las dos mitades no distingue nada (regla 87:
// enrutar no es aislar, y un 404 de control no separa las dos cosas).
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ①  la cara apunta al catálogo nuevo (`GRAVITINO_CATALOG_URI`)
//   ②  ⭐⭐ un CTAS real por `runQuery` — el camino del SQL Editor — crea la tabla
//   ③  ⭐ la tabla nueva se LEE de vuelta, con las filas que se escribieron
//   ④  ⭐ Index la conoce: nombre físico (`ds_<hex>`) y coordenada (`iceberg_namespace`)
//   ⑤  ⭐⭐⭐ CRUZADO: el físico ESTÁ en Gravitino y **NO** está en Lakekeeper
//
// ⚠️⚠️ **ESTO ESCRIBE, y lo que escribe SE QUEDA.** El principal del editor es
// `lakekeeper-spark-editor`, que por W·0 tiene `TABLE_WRITE_DATA` y **no** `TABLE_DROP`:
// el canary no puede recoger su propia mesa. Cada corrida deja una tabla `w6_canary_*`.
// Se nombran así para que se vean y se puedan barrer aparte.
//
// ── UNA DISTINCIÓN QUE EL SCRIPT NO SE PERMITE PERDER ───────────────────────
// Regla 80: un control negativo que sólo mira «¿no fue 200?» no controla nada. Aquí eso
// se traduce en no confundir jamás **«no está»** con **«no pude mirar»**: si el censo de
// un catálogo revienta, se dice, y ⑤ se declara NO CONCLUYENTE en vez de verde.
// ═══════════════════════════════════════════════════════════════════

import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { upstreamBase, upstreamToken } from '../../lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WORKSPACE = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
/** La tabla de la que se copia. Una de las 104 migradas. */
const ORIGEN = process.env.E3_TABLA ?? 'bronze_clientes';
/** Cuántas filas se copian. Pocas: esto mide el CAMINO, no el rendimiento. */
const FILAS = Number(process.env.W6_FILAS ?? 3);

/** El nombre lleva la marca y la hora: se ve de lejos y no choca con otra corrida. */
const TABLA = process.env.W6_TABLA ?? `w6_canary_${Date.now().toString(36)}`;

/**
 * ⭐ `--dry` · **valida el INSTRUMENTO sin escribir nada.**
 *
 * Regla 81: cuando algo no pasa, separa tu mitad de la suya. Si el canary se estrena
 * escribiendo y ⑤ sale rojo, hay dos explicaciones —la escritura fue al catálogo viejo,
 * o mi censo no sabe mirar— y ninguna forma de distinguirlas. En seco se censa una tabla
 * **que ya sabemos que está en el nuevo** (`ORIGEN`, una de las 104 migradas): si el
 * instrumento no la encuentra, el defecto es mío y todavía no he escrito en producción.
 *
 * No es hipotético: la primera corrida en seco dio **0 tablas** en Gravitino, y las tres
 * causas eran del censo, no de la plataforma. Están contadas en `censa` y en `w6b`.
 *
 * ⚠️ En seco NO se afirma la mitad negativa: `ORIGEN` se **re-registró** en el nuevo, no
 * se mudó, así que sigue estando también en el viejo. Esperar su ausencia sería exigirle
 * al control algo que la migración nunca prometió.
 */
const DRY = process.env.W6_DRY === '1' || process.argv.includes('--dry');

/** El separador de niveles de la spec en la URL. Invisible: por eso va escapado. */
const NIVEL = '\x1F';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function corre(sql: string): Promise<{ ok: boolean; filas?: number; error?: string }> {
  try {
    const r = await runQuery(sql, { userId: USER, workspaceId: WORKSPACE }, { maxRows: 50 });
    const filas = Array.isArray((r as { rows?: unknown[] })?.rows) ? (r as { rows: unknown[] }).rows.length : 0;
    return { ok: true, filas };
  } catch (e) {
    const msg = e instanceof QueryRejectedError ? e.message : (e as Error)?.message ?? String(e);
    return { ok: false, error: msg.slice(0, 260) };
  }
}

// ── El censo, con el mecanismo del CONSUMIDOR ──────────────────────
//
// Regla 84: se censa por el IRC, que es por donde mira un motor — no por la API de
// gestión de cada producto, que es otra superficie y puede contestar otra cosa.
//
// ⚠️⚠️ **LOS NAMESPACES NO SE DESCUBREN: SE PREGUNTAN A INDEX.** Tres cosas, medidas al
// estrenar este canary, que hacían que un censo «obvio» devolviera 0 sin un solo error:
//
//   ①  el separador de niveles en la URL es **0x1F**, no un punto;
//   ②  Gravitino **no enumera hijos** — `?parent=prod` devuelve `[["prod"]]`, el propio
//      namespace. El mismo código contra Lakekeeper descubre 174 tablas, así que el
//      recorrido heredado de `c3c`/`c3d` parecía bueno y no lo era aquí;
//   ③  las tablas del inquilino **no viven todas en el mismo sitio**: 7 en
//      `prod.w_<hex>` y 84 en `main.default`, el namespace de antes del paradigma opaco.
//
// Index gobierna esa lista (`datasets.iceberg_namespace`) y es la coordenada con la que
// la cara reenvía. Censar por ella es censar por donde de verdad se busca.
//
// Devuelve `null` cuando **no se pudo mirar**, que no es lo mismo que `false`.

type Censo = { encontrada: boolean; tablas: number } | null;

async function censa(
  base: string,
  headers: Record<string, string>,
  prefix: string,
  fisico: string,
  namespaces: readonly string[],
): Promise<Censo> {
  try {
    let tablas = 0;
    let encontrada = false;
    let mirados = 0;
    for (const ns of namespaces) {
      const url = `${base}/v1/${prefix}/namespaces/${encodeURIComponent(ns.split('.').join(NIVEL))}/tables`;
      const r = await fetch(url, { headers });
      // Un 404 aquí es «ese namespace no existe en ESTE catálogo», que es un dato
      // legítimo del cruce —no un fallo—. Cualquier otro error sí lo es.
      if (r.status === 404) continue;
      if (!r.ok) throw new Error(`${ns} → ${r.status}`);
      mirados++;
      const ids: Array<{ name: string }> = ((await r.json()) as any).identifiers ?? [];
      tablas += ids.length;
      if (ids.some((i) => i?.name?.toLowerCase() === fisico.toLowerCase())) encontrada = true;
    }
    if (!mirados) throw new Error('ningún namespace de Index existe en este catálogo');
    return { encontrada, tablas };
  } catch (e) {
    console.log(`      ⚠️ no se pudo censar: ${(e as Error)?.message ?? e}`);
    return null;
  }
}

/** El token de LAKEKEEPER — el viejo. Tiene credencial propia, distinta de la de la cara. */
async function tokenLakekeeper(): Promise<string> {
  const cred = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
  const i = cred.indexOf(':');
  if (i < 1 || !uri) throw new Error('sin LAKEHOUSE_CATALOG_CREDENTIAL / _OAUTH2_SERVER_URI');
  const r = await fetch(uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cred.slice(0, i),
      client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  if (!r.ok) throw new Error(`token lakekeeper: ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ W·6 · ¿escribe el editor en el catálogo nuevo?\n');
  console.log(DRY
    ? `   🔍 EN SECO · no se escribe nada; se censa \`${ORIGEN}\` para probar el instrumento\n`
    : `   origen  ${ORIGEN}   →   destino  ${TABLA}   (${FILAS} filas)\n`);

  // ── ① el destino ────────────────────────────────────────────────────────────
  const base = upstreamBase();
  check('la cara apunta al catálogo nuevo', base.length > 0, base || '(sin configurar)');
  if (!base) {
    console.log('\n⛔ Sin GRAVITINO_CATALOG_URI no hay nada que canarizar.\n');
    process.exit(1);
  }

  if (DRY) {
    console.log('── ②③ SALTADOS · en seco no se escribe (es justamente el punto)');
  } else {
    // ── ② el CTAS, por el camino del producto ─────────────────────────────────
    //
    // ⚠️ Un CTAS **no lleva `writeTarget`** y es a propósito: el destino no existe
    // todavía, así que no hay dataset que declarar. Junction lo trata en su propia rama
    // (`junction.ts:1649`) y el dataset nace en la cara durante este mismo commit.
    console.log('── ② ⭐⭐ el CTAS por `runQuery` (el camino del SQL Editor)');
    const ctas = `CREATE TABLE ${TABLA} AS SELECT * FROM ${ORIGEN} LIMIT ${FILAS}`;
    const w = await corre(ctas);
    check(`\`${ctas}\``, w.ok, w.ok ? 'creada' : w.error);
    if (!w.ok) {
      console.log('\n⛔ Sin CTAS no hay nada que rastrear: lo demás mediría el vacío.\n');
      process.exit(1);
    }

    // ── ③ la lectura de vuelta ────────────────────────────────────────────────
    //
    // No es redundante con ②: un CREATE puede dejar la tabla registrada y los ficheros
    // a medias. Leerla es lo único que prueba que los bytes llegaron a R2 y que la
    // credencial de escritura fue realmente de escritura.
    console.log('\n── ③ ⭐ la LECTURA de vuelta');
    const r = await corre(`SELECT * FROM ${TABLA}`);
    check(`\`SELECT * FROM ${TABLA}\``, r.ok, r.ok ? `${r.filas} filas` : r.error);
    check(`devuelve las ${FILAS} filas escritas`, r.ok && r.filas === FILAS,
      `esperadas ${FILAS}, vistas ${r.filas ?? 0}`);
  }

  // ── ④ ¿la conoce Index? ─────────────────────────────────────────────────────
  //
  // Y de paso, la lista de namespaces que Index gobierna: es lo que ⑤ va a censar.
  const BUSCADA = DRY ? ORIGEN : TABLA;
  console.log('\n── ④ ⭐ el dataset en Index (nombre FÍSICO y coordenada)');
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace')
    .eq('workspace_id', WORKSPACE)
    .limit(1000);
  if (error) console.log(`      ⚠️ Index: ${error.message}`);
  const filas = data ?? [];
  const diana = filas.find((d) => String(d.name).toLowerCase() === BUSCADA.toLowerCase());
  const fisico = diana?.id ? `ds_${String(diana.id).replace(/-/g, '').toLowerCase()}` : '';
  const namespaces = [...new Set(filas.map((d) => String(d.iceberg_namespace)))]
    .filter((ns) => ns && ns !== 'null');
  check(`Index conoce \`${BUSCADA}\``, Boolean(fisico),
    fisico ? `${fisico} en ${diana?.iceberg_namespace}` : '(sin fila en `datasets`)');
  console.log(`      ${namespaces.length} namespaces gobernados: ${namespaces.join(' · ')}`);

  // ── ⑤ EL CONTROL CRUZADO ────────────────────────────────────────────────────
  //
  // La mitad que decide. Sin ella, ② y ③ prueban que el editor escribe — no DÓNDE.
  console.log('\n── ⑤ ⭐⭐⭐ CONTROL CRUZADO · ¿en cuál de los dos catálogos nació?');
  if (!fisico) {
    console.log('      ⚠️ sin nombre físico no se puede preguntar por ella: ⑤ NO CONCLUYENTE');
    fallos++;
  } else {
    // ⚠️ El catálogo del inquilino se DERIVA con el derivador único de la casa
    // (`prefijoDeCara`), nunca componiendo `w_` + hex a mano: dos verdades que no
    // discuten hasta el día que discrepan.
    const catalogo = prefijoDeCara(WORKSPACE.replace(/-/g, '').toLowerCase());
    const nuevo = await censa(
      base, { authorization: `Bearer ${await upstreamToken()}` }, catalogo, fisico, namespaces,
    );

    const viejoBase = (process.env.LAKEHOUSE_REST_URI ?? '').replace(/\/$/, '');
    let viejo: Censo = null;
    if (!viejoBase) {
      console.log('      ⚠️ sin LAKEHOUSE_REST_URI no se puede preguntar al viejo');
    } else {
      const h = { authorization: `Bearer ${await tokenLakekeeper()}` };
      const cfg = await fetch(`${viejoBase}/v1/config?warehouse=lakehouse`, { headers: h })
        .then((x) => (x.ok ? x.json() : null))
        .catch(() => null);
      const p = String((cfg as any)?.overrides?.prefix ?? (cfg as any)?.defaults?.prefix ?? '')
        .replace(/^\/|\/$/g, '');
      viejo = await censa(viejoBase, h, p, fisico, namespaces);
    }

    // ⚠️ `null` es «no pude mirar», y NO cuenta como ausencia. Dar por bueno un censo
    // que no se hizo es exactamente la forma de canary que el handoff llama trampa.
    if (nuevo === null || viejo === null) {
      console.log('      ⚠️ uno de los dos censos no se pudo hacer ⇒ ⑤ NO CONCLUYENTE');
      console.log(`         nuevo=${nuevo ? `${nuevo.tablas} tablas` : 'sin censar'} · ` +
        `viejo=${viejo ? `${viejo.tablas} tablas` : 'sin censar'}`);
      fallos++;
    } else {
      check('ESTÁ en el catálogo nuevo (Gravitino)', nuevo.encontrada,
        `${catalogo} · ${nuevo.tablas} tablas censadas`);
      if (DRY) {
        // La mitad negativa NO se evalúa en seco, y decir por qué importa más que el
        // dato: `ORIGEN` se re-registró en el nuevo sin borrarse del viejo, así que su
        // presencia allí es lo ESPERADO. Contarla como fallo entrenaría a leer los rojos
        // como ruido.
        console.log(`   🔍 el viejo tiene ${viejo.tablas} tablas censadas · ` +
          `${BUSCADA} ${viejo.encontrada ? 'también está allí (esperado: se re-registró)' : 'no está'}`);
        console.log('   🔍 la mitad negativa sólo se afirma sobre una tabla NUEVA — corre sin --dry');
      } else {
        check('NO está en el viejo (Lakekeeper)', !viejo.encontrada,
          viejo.encontrada
            ? '⛔ apareció allí: la escritura sigue yendo al viejo'
            : `${viejo.tablas} tablas censadas`);
      }
    }
  }

  console.log('\n── VEREDICTO');
  if (DRY) {
    console.log(fallos === 0
      ? '\n🔍 EL INSTRUMENTO SIRVE: el censo cruzado encuentra lo que debe encontrar.\n' +
        '   Ya se puede correr de verdad (sin `--dry`) y creer el resultado.\n'
      : `\n⛔ ${fallos} fallo(s) EN SECO ⇒ el defecto es del canary, no de la escritura.\n` +
        '   Arreglarlo antes de escribir: si no, un rojo real no se sabría de quién es.\n');
  } else {
    console.log(fallos === 0
      ? '\n⭐ W·6 VERDE: el editor ESCRIBE por Gravitino, y lo escrito no aparece en el viejo.\n'
      : `\n⛔ W·6: ${fallos} comprobacion(es) — mirar antes de dar la escritura por buena.\n`);
    console.log(`⚠️ Queda la tabla \`${TABLA}\` (el editor no tiene \`TABLE_DROP\`).\n`);
  }
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
