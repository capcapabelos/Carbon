#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ N·3 — ¿FUNCIONA UN CATÁLOGO/ESQUEMA NUEVO DE VERDAD?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n3-namespace-nuevo.ts
//
// LA PREGUNTA, LITERAL: si alguien crea el catálogo `test` con el esquema `test1`
// y mete ahí la tabla `item`, ¿se puede hacer `UPDATE test.test1.item SET …`?
//
// Hoy sólo hay indicios, y se CONTRADICEN:
//   · `main.my_first_project` está estampado en Index y NO existe físicamente
//     ⇒ crear la coordenada en Index no crea el namespace en el catálogo;
//   · `test.p3_gate` y `test.w_7b50…` SÍ existen como namespaces de 2 niveles
//     ⇒ los namespaces nuevos se pueden crear.
//
// ⇒ Ninguno de los dos contesta la pregunta. Esto la contesta ejecutándola.
//
// ── LO QUE SE COMPRUEBA, EN ORDEN ──────────────────────────────────────────
//   ① la puerta acepta `CREATE TABLE <ns nuevo>.<tabla>`
//   ② el dataset nace en Index con `iceberg_namespace` = el ns NUEVO
//   ③ existe la tabla FÍSICA (no un fantasma)
//   ④ ⭐ el namespace nuevo existe FÍSICAMENTE en el catálogo Iceberg
//   ⑤ ⭐⭐ `UPDATE <ns nuevo>.<tabla> SET …` — LA PREGUNTA DEL OWNER
//   ⑥ el `SELECT` devuelve el dato después del UPDATE
//
// ⚠️ ④ es el que separa las dos hipótesis. Sin él, un ⑤ verde no distinguiría
// «el namespace se creó» de «Lakekeeper lo aceptó implícitamente».
//
// ⚠️ DEJA UNA TABLA DETRÁS: el editor no tiene `TABLE_DROP` a propósito, así que
// esto añade una huérfana al censo. Se declara, no se disimula.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { datasetTableName } from '../../lib/warehouse/query/fqn';
import { opaqueNamespaceFor } from '../../lib/lakehouse/opaque-namespace';

const CAT = process.env.N3_CATALOGO ?? 'test';
const SCH = process.env.N3_ESQUEMA ?? 'test1';
const NS = `${CAT}.${SCH}`;

async function main(): Promise<void> {
  console.log(`\n⭐⭐⭐ N·3 · ¿funciona un catálogo/esquema NUEVO?   ns = ${NS}\n`);
  const fallos: string[] = [];

  const { data: refs } = (await supabaseAdmin
    .from('datasets').select('workspace_id, created_by')
    .not('created_by', 'is', null).limit(1)) as any;
  const ref = (refs ?? [])[0];
  if (!ref) { console.error('⛔ no hay dataset del que tomar identidad'); process.exit(3); }

  const nombre = `n3_item_${Date.now()}`;
  const principal = { userId: ref.created_by, workspaceId: ref.workspace_id };
  console.log(`  workspace : ${ref.workspace_id}`);
  console.log(`  tabla     : ${NS}.${nombre}\n`);

  let datasetId: string | null = null;

  // ── ⓪ EL CATÁLOGO Y EL ESQUEMA, EN INDEX ─────────────────────────────────
  //
  // ⚠️⚠️ La primera versión de este gate NO hacía esto, y por eso midió mal: el error
  // `«el namespace test.test1 no existe en este Warehouse»` **no venía de Lakekeeper**,
  // lo produce `materializeTable` cuando `schemaIdFromNamespace` no encuentra el
  // esquema **en Index**. Sin crear las filas, el gate se paraba un paso ANTES del
  // interesante y se concluyó que el fallo era físico cuando era de metadata.
  // ⇒ crear catálogo y esquema **es parte del escenario del owner**, no un preámbulo.
  {
    const { data: cat } = await supabaseAdmin
      .from('catalogs').select('id').eq('workspace_id', ref.workspace_id).eq('name', CAT).maybeSingle() as any;
    let catId = cat?.id ?? null;
    if (!catId) {
      const { data, error } = await supabaseAdmin
        .from('catalogs').insert({ workspace_id: ref.workspace_id, name: CAT, created_by: ref.created_by })
        .select('id').single() as any;
      if (error) { console.error(`⛔ no se pudo crear el catálogo ${CAT}: ${error.message}`); process.exit(3); }
      catId = data.id;
    }
    const { data: sch } = await supabaseAdmin
      .from('schemas').select('id').eq('catalog_id', catId).eq('name', SCH).maybeSingle() as any;
    if (!sch?.id) {
      const { error } = await supabaseAdmin
        .from('schemas').insert({ catalog_id: catId, workspace_id: ref.workspace_id, name: SCH, created_by: ref.created_by });
      if (error) { console.error(`⛔ no se pudo crear el esquema ${SCH}: ${error.message}`); process.exit(3); }
    }
    console.log(`  ⓪ catálogo ${CAT} + esquema ${SCH} existen en Index ....... ✅`);
  }

  // ── ① CREATE en el namespace NUEVO ───────────────────────────────────────
  try {
    await runQuery(
      `CREATE TABLE ${NS}.${nombre} (id INT, calories_per_day INT)`,
      principal, { maxRows: 1 },
    );
    console.log('  ① la puerta ACEPTA el CREATE en el ns nuevo ......... ✅');
  } catch (e) {
    const m = e instanceof QueryRejectedError ? `${e.code}: ${e.message}` : String((e as Error).message);
    console.log(`  ① la puerta acepta el CREATE ....................... ⛔ ${m.slice(0, 150)}`);
    fallos.push('① el CREATE no pasó');
  }

  // ── ② el dataset en Index, con el namespace que TOCA según el régimen ────
  //
  // ⚠️⚠️ La primera versión exigía `ns === NS` (`test.test1`) SIEMPRE, y eso medía el
  // régimen VIEJO: con N·3·b encendido lo correcto es justo lo contrario — el
  // namespace estampado debe ser el OPACO. El gate marcaba ⛔ un sistema que hacía
  // exactamente lo que se le había pedido. ⇒ **lo esperado se deriva del régimen**,
  // preguntándole al mismo acuñador que usa la cara, no de una constante.
  //
  // ⚠️ Y se compara contra lo que acuñaría el ENTORNO DE LA CARA (`prod`), no el mío
  // (`test` en .env.local): el que estampa es el runtime desplegado.
  const nsEsperado = opaqueNamespaceFor(ref.workspace_id, {
    ...process.env, LAKEHOUSE_ENV: 'prod', LAKEHOUSE_OPAQUE_NS_WORKSPACES: ref.workspace_id,
  } as never) ?? NS;
  {
    const { data } = (await supabaseAdmin
      .from('datasets').select('id, iceberg_namespace')
      .eq('workspace_id', ref.workspace_id).eq('name', nombre).maybeSingle()) as any;
    datasetId = data?.id ?? null;
    const ns = data?.iceberg_namespace ?? null;
    const ok = Boolean(datasetId) && ns === nsEsperado;
    console.log(`  ② el dataset nace con iceberg_namespace=${JSON.stringify(ns)} ${ok ? '✅' : '⛔'}   (esperado ${JSON.stringify(nsEsperado)})`);
    if (!ok) fallos.push(`② el namespace estampado es ${JSON.stringify(ns)}, no ${nsEsperado}`);
  }

  // ── ③ + ④ lo FÍSICO: la tabla y el namespace ─────────────────────────────
  {
    const { listarNamespacesFisicos, existeTablaFisica } = await import('./n3-lib');
    const nss = await listarNamespacesFisicos().catch((e) => { console.log(`  (censo físico falló: ${e.message})`); return null; });
    if (nss) {
      const existeNs = nss.some((n) => n.join('.') === nsEsperado);
      console.log(`  ④ el namespace ${nsEsperado} existe FÍSICAMENTE ... ${existeNs ? '✅' : '⛔'}`);
      if (!existeNs) fallos.push('④ el namespace no se creó en el catálogo Iceberg');
    }
    if (datasetId) {
      const fisico = datasetTableName(datasetId);
      const hay = await existeTablaFisica(nsEsperado, fisico).catch(() => false);
      console.log(`  ③ la tabla física ${fisico} existe ......... ${hay ? '✅' : '⛔'}`);
      if (!hay) fallos.push('③ la tabla física no existe (fantasma)');
    }
  }

  // ── ⑤ ⭐⭐ LA PREGUNTA: el UPDATE ────────────────────────────────────────
  try {
    await runQuery(
      `UPDATE ${NS}.${nombre} SET calories_per_day = calories_per_day`,
      principal, { writeTarget: `${NS}.${nombre}`, maxRows: 1 },
    );
    console.log('  ⑤ ⭐ UPDATE en el ns nuevo ......................... ✅');
  } catch (e) {
    const m = e instanceof QueryRejectedError ? `${e.code}: ${e.message}` : String((e as Error).message);
    console.log(`  ⑤ ⭐ UPDATE en el ns nuevo ......................... ⛔ ${m.slice(0, 200)}`);
    fallos.push('⑤ el UPDATE falló — LA PREGUNTA DEL OWNER');
  }

  // ── ⑥ y el SELECT sigue resolviendo ──────────────────────────────────────
  try {
    const r = await runQuery(`SELECT * FROM ${NS}.${nombre}`, principal, { maxRows: 5 });
    console.log(`  ⑥ el SELECT resuelve por el nombre lógico ......... ✅ (${r.totalRows} filas)`);
  } catch (e) {
    console.log(`  ⑥ el SELECT resuelve .............................. ⛔ ${String((e as Error).message).slice(0, 150)}`);
    fallos.push('⑥ el SELECT no resuelve');
  }

  console.log(`\n${'─'.repeat(72)}`);
  if (fallos.length === 0) {
    console.log(`  🏁 SÍ · un catálogo/esquema nuevo funciona de punta a punta (${NS}).`);
  } else {
    console.log('  ⛔ NO del todo. Lo que falla:');
    for (const f of fallos) console.log(`     · ${f}`);
  }
  console.log(`${'─'.repeat(72)}`);
  console.log(`  ⚠️ deja detrás: dataset ${datasetId ?? '(ninguno)'} — el editor no tiene TABLE_DROP.\n`);
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
