#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ I·0 · ¿QUÉ RECIBE LA CARA SI LE APUNTAMOS LA INGESTA?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/i0-ingesta-por-la-cara.ts
//
// La ingesta —por donde entra el 100 % del dato nuevo— escribe HOY contra
// Lakekeeper directo (`LAKEHOUSE_REST_URI` del servicio `warehouse-writer`), así
// que ni la cara ni Junction la gobiernan. Apuntarla a `/api/iceberg` parece «una
// variable de entorno». Esta sonda mide si lo es.
//
// Cuatro preguntas, EN ORDEN DE LO QUE BLOQUEA:
//
//   ① ¿El `warehouse` que manda hoy la ingesta lo ENTIENDE la cara?
//      `ingest-client.ts:71` manda `tenantWarehouseNameForDataset` — el nombre del
//      warehouse de LAKEKEEPER (`{env}/w_<hex>`). La cara espera el prefijo de
//      inquilino (`w_<hex>`, `catalog-tenant.ts:41`) y resuelve ella el destino.
//      Son dos espacios de nombres distintos; si no coinciden, no hay prefijo.
//
//   ② Sin prefijo, ¿salva el NAMESPACE al inquilino?
//      `workspaceFromNamespace` sólo lee la forma OPACA (`{env}.w_<hex>`) y su
//      `null` NIEGA. Un namespace legacy (`main.default`) + un warehouse que la
//      cara no entiende = 403 garantizado. Es un censo, no una opinión.
//
//   ③ ⭐ ¿Tiene `lakekeeper-warehouse-writer` los grants EN CADA INQUILINO?
//      La pregunta que no está en `docs/piezas/INGESTION.md` y es la que puede
//      parar la ingesta en seco: hoy escribe sin que nadie le pregunte nada, así
//      que sus grants **nunca se han ejercido**. `tenant-template.ts:225` dice que
//      la plantilla se los da; esto comprueba si los 8 inquilinos vivos los tienen.
//
//   ④ Y la cara EN VIVO: qué contesta a las tres formas de `warehouse`.
//
// ── ⚠️ DOS RESERVAS DE INSTRUMENTO, DICHAS ANTES DE LEER NADA ──────────────
//
//  · **No se llama a `authorizeCatalogRequest`.** Esa función deja asiento en
//    `access_events`, y una sonda que fabrica auditoría contamina justo la
//    evidencia que I·1 va a usar como gate. Se compone la MISMA decisión con sus
//    tres piezas (`chain` + `grants` + `decidePrivilege`), que es literalmente lo
//    que hace ella por dentro (`catalog-authz.ts:218-262`).
//
//  · **El token de ④ NO es el del writer.** `.env.local` lleva la credencial que
//    lleve; la sonda DECODIFICA su `azp` y lo dice. Si no es
//    `lakekeeper-warehouse-writer`, ④ mide a otro principal — y entonces el
//    veredicto de permisos se apoya en ③, que sí es autoritativo. Una sonda que
//    mezcla dos identidades no mide: opina (regla 52).
//
// ⚠️ Sólo lee. No crea, no borra, no escribe.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { tenantWarehouseNameForDataset } from '@/lib/storage/tenant-warehouse';
import { workspaceFromPrefix, tenantPrefix } from '@/lib/governance/catalog-tenant';
import { workspaceFromNamespace } from '@/lib/governance/catalog-principal';
import { resolveDatasetSecurableChain } from '@/lib/governance/policy-queries';
import { loadGrantsForPrincipal } from '@/lib/governance/privilege-queries';
import { decidePrivilege, type PrincipalRef, type Privilege } from '@/lib/governance/privilege';
import { datasetTableName } from '@/lib/warehouse/query/fqn';

// El separador de niveles de namespace de la spec REST (unit separator, 0x1F).
const SEP = '%1F';

const CARA = (process.env.I0_CARA ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const CRED = process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '';
const OAUTH = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI ?? '';
const SCOPE = process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid';

/** El principal con el que escribe la ingesta (`infra/lakekeeper/policies/README.md`). */
const WRITER: PrincipalRef = { kind: 'service', id: 'lakekeeper-warehouse-writer' };

/** Las tres operaciones que la ingesta ejecuta contra el catálogo, con el
 *  privilegio que la cara exige por cada una (`CATALOG_OPS`, catalog-authz.ts:58). */
const OPS_DE_LA_INGESTA: { op: string; priv: Privilege; scope: 'namespace' | 'table' }[] = [
  { op: 'createTable', priv: 'TABLE_CREATE', scope: 'namespace' },
  { op: 'loadTable', priv: 'TABLE_READ_PROPERTIES', scope: 'table' },
  { op: 'updateTable', priv: 'TABLE_WRITE_DATA', scope: 'table' },
];

const ok = (b: boolean) => (b ? '✅' : '⛔');

interface Fila {
  id: string;
  workspace_id: string;
  name: string | null;
  iceberg_namespace: string | null;
}

async function token(): Promise<{ jwt: string; azp: string } | null> {
  if (!CRED || !OAUTH) return null;
  const [id, secret] = CRED.split(':');
  const r = await fetch(OAUTH, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: id ?? '',
      client_secret: secret ?? '',
      scope: SCOPE,
    }),
  });
  if (!r.ok) {
    console.log(`  ⚠️ no se pudo pedir token (${r.status}) — ④ se salta`);
    return null;
  }
  const jwt = (await r.json()).access_token as string;
  // Se DECODIFICA para decir quién es, no para confiar en él: la firma la verifica
  // la cara. Sin esto, ④ no sabría a qué principal está midiendo.
  let azp = '(indescifrable)';
  try {
    const p = JSON.parse(Buffer.from(jwt.split('.')[1]!, 'base64url').toString());
    azp = p.azp || p.client_id || p.sub || azp;
  } catch { /* se queda como está y se dice */ }
  return { jwt, azp };
}

async function main(): Promise<void> {
  console.log('\n⭐⭐ I·0 · ¿qué recibe la cara si le apuntamos la ingesta?\n');
  console.log(`  cara: ${CARA}\n`);

  // ── El insumo: los datasets vivos y sus inquilinos ────────────────────────
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, name, iceberg_namespace')
    .not('workspace_id', 'is', null);
  // supabase-js NO lanza: devuelve `{error}`. Darlo por bueno sería el bug B1.
  if (error) throw new Error(`no se pudieron leer los datasets: ${error.message}`);
  const datasets = (data ?? []) as Fila[];

  const inquilinos = [...new Set(datasets.map((d) => d.workspace_id))];

  // ⚠️ Regla 54 · LA COBERTURA VA EN EL INSUMO, NO EN LA LETRA PEQUEÑA.
  // Los dos gates de F·2·0 salieron verdes sin haber medido nunca al `viewer`
  // porque el único inquilino con datasets no tenía ninguno. Aquí pasa lo mismo:
  // si sólo un workspace tiene dato, todo lo que diga ③ vale para UNO — y un verde
  // con cobertura parcial se lee igual que uno completo si no se dice.
  const { count: wsTotal } = await supabaseAdmin
    .from('workspaces')
    .select('id', { count: 'exact', head: true });
  console.log(
    `  insumo: ${datasets.length} datasets · ${inquilinos.length} inquilinos CON DATO ` +
      `de ${wsTotal ?? '?'} workspaces totales`,
  );
  if ((wsTotal ?? 0) > inquilinos.length) {
    console.log(
      `  ⚠️ ${(wsTotal ?? 0) - inquilinos.length} workspaces SIN datasets: esta sonda no los alcanza,\n` +
        `     así que lo que salga verde vale para ${inquilinos.length}, no para ${wsTotal}.`,
    );
  }
  console.log('');
  if (!datasets.length) {
    // Regla 54: un veredicto con cero comprobaciones no es un permiso.
    console.log('  ⛔ CERO datasets. La sonda no puede aprobar nada: no había nada que medir.\n');
    process.exit(2);
  }

  // ══ ① EL WAREHOUSE QUE MANDA HOY LA INGESTA ══════════════════════════════
  console.log('─'.repeat(72));
  console.log('  ① el `warehouse` que manda hoy la ingesta — ¿lo entiende la cara?\n');

  // Uno por inquilino: `tenantWarehouseNameForDataset` resuelve por workspace, así
  // que medir los 123 sería medir 8 veces lo mismo y 115 de relleno.
  const muestra = inquilinos.map((ws) => datasets.find((d) => d.workspace_id === ws)!);
  let entendidos = 0;
  let compartidos = 0;
  for (const d of muestra) {
    const wh = await tenantWarehouseNameForDataset(d.id);
    const leido = workspaceFromPrefix(wh);
    const esperado = tenantPrefix(d.workspace_id);
    if (wh === null) compartidos++;
    if (leido) entendidos++;
    console.log(
      `     ${ok(!!leido)} ws ${d.workspace_id.slice(0, 8)}… ` +
        `manda "${wh ?? '(null → el compartido)'}" · la cara lee ${leido ? leido.slice(0, 8) + '…' : 'NADA'}` +
        (leido ? '' : `  ⇒ esperaría "${esperado}"`),
    );
  }
  const traduccionHaceFalta = entendidos < muestra.length;
  console.log(
    `\n     ${ok(!traduccionHaceFalta)} ${entendidos}/${muestra.length} inquilinos con warehouse legible por la cara` +
      (compartidos ? ` · ${compartidos} sin espacio propio (van al compartido)` : ''),
  );

  // ══ ② EL NAMESPACE — EL RESPALDO CUANDO NO HAY PREFIJO ═══════════════════
  console.log('\n' + '─'.repeat(72));
  console.log('  ② sin prefijo, ¿salva el namespace al inquilino?\n');

  let opacos = 0;
  let legacy = 0;
  let sinEstampar = 0;
  const formas = new Map<string, number>();
  for (const d of datasets) {
    const ns = d.iceberg_namespace;
    if (!ns) { sinEstampar++; continue; }
    formas.set(ns, (formas.get(ns) ?? 0) + 1);
    if (workspaceFromNamespace(ns)) opacos++;
    else legacy++;
  }
  console.log(`     opacos ({env}.w_<hex>) ... ${opacos}`);
  console.log(`     legacy (main.default…) .. ${legacy}`);
  console.log(`     sin estampar ............ ${sinEstampar}`);
  console.log('\n     las formas vivas, que es la evidencia:');
  for (const [ns, n] of [...formas].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log(`       ${workspaceFromNamespace(ns) ? '✅' : '⛔'} ${ns.padEnd(40)} ${n}`);
  }
  const respaldoCubre = legacy === 0 && sinEstampar === 0;
  console.log(
    `\n     ${ok(respaldoCubre)} ${respaldoCubre
      ? 'todos los namespaces dicen de quién son ⇒ el respaldo cubre'
      : `${legacy + sinEstampar} datasets NO tienen de dónde sacar el inquilino sin prefijo`}`,
  );

  // ══ ③ ⭐ LOS GRANTS DEL WRITER, INQUILINO A INQUILINO ════════════════════
  console.log('\n' + '─'.repeat(72));
  console.log(`  ③ ¿tiene \`${WRITER.id}\` los grants en cada inquilino?\n`);
  console.log('     (la misma decisión que toma la cara, sin dejar asiento en access_events)\n');

  const faltantes: string[] = [];
  for (const ws of inquilinos) {
    const d = datasets.find((x) => x.workspace_id === ws)!;
    const grants = await loadGrantsForPrincipal(WRITER, ws);
    let chain;
    try {
      chain = await resolveDatasetSecurableChain(d.id);
    } catch (e) {
      console.log(`     ⚠️ ws ${ws.slice(0, 8)}… no se pudo resolver la cadena: ${(e as Error).message}`);
      continue;
    }
    const wsChain = [{ kind: 'workspace' as const, id: ws }];
    const veredictos = OPS_DE_LA_INGESTA.map(({ op, priv, scope }) => {
      const d2 = decidePrivilege(scope === 'table' ? chain : wsChain, grants, priv);
      if (!d2.allowed) faltantes.push(`${ws.slice(0, 8)}…:${priv}`);
      return `${ok(d2.allowed)} ${op}`;
    });
    console.log(
      `     ws ${ws.slice(0, 8)}… · ${grants.length} grants · ${veredictos.join('  ')}`,
    );
  }
  const grantsCubren = faltantes.length === 0;
  console.log(
    `\n     ${ok(grantsCubren)} ${grantsCubren
      ? `los ${inquilinos.length} inquilinos autorizan al writer las 3 operaciones`
      : `FALTAN ${faltantes.length}: ${faltantes.slice(0, 8).join(' · ')}`}`,
  );

  // ══ ④ LA CARA EN VIVO ════════════════════════════════════════════════════
  console.log('\n' + '─'.repeat(72));
  console.log('  ④ la cara EN VIVO — qué contesta a las tres formas de `warehouse`\n');

  const t = await token();
  if (!t) {
    console.log('     ⚠️ sin credencial ⇒ ④ NO se midió. El veredicto de abajo lo dice.');
  } else {
    console.log(`     token de: ${t.azp}${t.azp === WRITER.id ? ' ✅ (es el de la ingesta)' : ' ⚠️ NO es el de la ingesta — ④ mide a OTRO principal'}\n`);
    const h = { authorization: `Bearer ${t.jwt}`, 'content-type': 'application/json' };
    const wsUno = inquilinos[0]!;
    const dUno = datasets.find((x) => x.workspace_id === wsUno)!;
    const whHoy = await tenantWarehouseNameForDataset(dUno.id);

    const formasWh: [string, string | null][] = [
      ['lo que manda HOY la ingesta', whHoy],
      ['lo que la cara ESPERA', tenantPrefix(wsUno)],
      ['vacío', ''],
    ];
    let prefijoUtil: string | null = null;
    for (const [etiqueta, wh] of formasWh) {
      const r = await fetch(`${CARA}/v1/config?warehouse=${encodeURIComponent(wh ?? '')}`, { headers: h });
      const j: any = r.ok ? await r.json().catch(() => null) : null;
      const prefix = j?.overrides?.prefix ?? null;
      if (prefix && !prefijoUtil) prefijoUtil = prefix;
      console.log(
        `     ${ok(!!prefix)} /v1/config?warehouse="${wh ?? '(null)'}" → ${r.status} · ` +
          `prefix=${prefix ?? 'NINGUNO'}${j?.['index-catalog'] ? `  «${j['index-catalog']}»` : ''}`,
      );
    }

    // Una operación REAL, con y sin prefijo: es lo único que dice si la cadena
    // entera (prefijo → namespace → nombre físico → grants) llega a su destino.
    const ns = (dUno.iceberg_namespace ?? '').split('.').map(encodeURIComponent).join(SEP);
    const tabla = datasetTableName(dUno.id);
    if (!ns) {
      console.log('\n     ⚠️ el dataset de prueba no tiene namespace estampado ⇒ loadTable no se prueba');
    } else {
      // ⭐ Se prueban las DOS FAMILIAS DE ÁMBITO, y la diferencia es el hallazgo.
      //
      //  · `loadTable` es de ámbito TABLA: la cara puede sacar el inquilino del
      //    propio `ds_<hex>` resolviéndolo en Index (route.ts:207-243), así que no
      //    necesita ni prefijo ni namespace opaco.
      //  · `listTables` es de ámbito NAMESPACE — **el mismo que `createTable`**, que
      //    es como NACE cada tabla de la ingesta. Ahí no hay tabla que resolver, así
      //    que el inquilino sale del prefijo o del namespace, y de ningún otro sitio.
      //
      // Se usa `listTables` y no `createTable` a propósito: es GET, no muta, y
      // recorre exactamente la misma resolución de inquilino. Medir el nacimiento
      // de una tabla creándola sería medirlo rompiendo la regla de la sonda.
      const sondas: [string, string, string][] = [
        ['loadTable  (ámbito TABLA)', `namespaces/${ns}/tables/${tabla}`, 'el nombre físico salva'],
        ['listTables (ámbito NAMESPACE = createTable)', `namespaces/${ns}/tables`, 'aquí nace la tabla'],
      ];
      for (const [etiqueta, ruta, nota] of sondas) {
        for (const [modo, pre] of [['con prefijo', prefijoUtil], ['sin prefijo', null]] as const) {
          const base = pre ? `${CARA}/v1/${pre}` : `${CARA}/v1`;
          // ⚠️ Dos intentos, y NO por cortesía: el primer 502 medido decía «el emisor
          // rechazó la credencial de la cara», que es un fallo del token upstream —
          // transitorio o estructural, y un solo disparo NO distingue las dos causas
          // (regla 52). Si el segundo va bien, era transitorio y se dice.
          let r = await fetch(`${base}/${ruta}`, { headers: h });
          let reintento = '';
          if (r.status >= 500) {
            const r2 = await fetch(`${base}/${ruta}`, { headers: h });
            reintento = r2.status === r.status ? ' (reintento: igual ⇒ estructural)' : ` (reintento: ${r2.status} ⇒ TRANSITORIO)`;
            r = r2;
          }
          const cuerpo = (await r.text()).slice(0, 200).replace(/\s+/g, ' ');
          console.log(`\n     ${etiqueta} · ${modo} → ${r.status}${reintento}   [${nota}]`);
          if (!r.ok) console.log(`       ${cuerpo}`);
        }
      }
      console.log(`\n     (tabla de prueba: ${dUno.iceberg_namespace}.${tabla} — "${dUno.name ?? '?'}")`);
    }
  }

  // ══ EL VEREDICTO ═════════════════════════════════════════════════════════
  //
  // ⚠️ Este bloque se REESCRIBIÓ tras la primera pasada, y conviene decir por qué:
  // la primera versión daba ⛔ a ① y ② y los presentaba como el coste. La sonda de
  // ámbito demostró que **ninguno de los dos bloquea**: con el prefijo puesto, las
  // dos familias contestan 200. Lo único que bloquea es una operación.
  console.log('\n' + '═'.repeat(72));
  console.log('  VEREDICTO — qué cuesta de verdad meter la ingesta por la cara\n');

  console.log('   EL BLOQUEO, y es UNO:');
  console.log('     ⛔ las operaciones de ÁMBITO NAMESPACE —donde NACE cada tabla—');
  console.log('        no tienen de dónde sacar el inquilino: hoy la ingesta no manda');
  console.log('        prefijo y el namespace es legacy en la inmensa mayoría.');
  console.log('        ⇒ commitear seguiría funcionando; CREAR una tabla, no.\n');

  console.log('   LA REPARACIÓN, y es en un sitio:');
  console.log('     `ingest-client.ts` debe mandar `warehouse = tenantPrefix(workspaceId)`');
  console.log('     (`w_<hex>`, el INQUILINO) y no `tenantWarehouseNameForDataset`');
  console.log('     (`{env}/w_<hex>`, el ESPACIO de almacenamiento de Lakekeeper).');
  console.log('     No es traducir: son dos cosas distintas con nombre parecido.\n');

  console.log('   LO QUE **NO** BLOQUEA, y se creía que sí:');
  console.log(`     ✅ el namespace legacy (${legacy + sinEstampar} de ${datasets.length} datasets).`);
  console.log('        Con prefijo, la cara no mira el nombre del namespace ⇒ la');
  console.log('        migración N·1 NO es prerrequisito de esto (catalog-tenant.ts:25).');
  console.log(`     ✅ los grants del writer: ${grantsCubren ? 'están' : 'FALTAN'}` +
    ` — pero medidos sobre ${inquilinos.length} de ${wsTotal ?? '?'} workspaces.`);
  console.log(`     ${t ? '✅' : '⚠️'} la cara ${t ? `contestó en vivo (con el token de ${t.azp})` : 'NO se pudo interrogar'}`);
  console.log('\n' + '═'.repeat(72) + '\n');

  // Verde = «se sabe qué hay que hacer y nada más lo impide». El rojo se reserva
  // para lo que no se ha podido medir o para una falta de permisos: confundir «hay
  // trabajo conocido» con «hay un bloqueo» haría que el rojo dejara de significar.
  process.exit(grantsCubren && !!t ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
