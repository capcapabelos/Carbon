#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/w4-gate-create-table.ts
//
// ⭐⭐⭐ GATE W4 — «¿SE PUEDE CREAR UNA TABLA DESDE EL EDITOR?»
// Spec: docs/architecture/w4-create-table.md §4
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/w4-gate-create-table.ts
//
// ── QUÉ AFIRMA, Y POR QUÉ NO BASTA «EL CREATE NO FALLÓ» ─────────────────────
//
// Un `CREATE TABLE` que devuelve SUCCEEDED y deja la tabla física SIN dataset en
// Index es exactamente el fallo que W4 existe para no cometer: sería una huérfana
// más, de las 55 que W5·c censó. Y al revés —dataset sin tabla— es un fantasma, de
// los 20. ⇒ **El veredicto es que existan LAS DOS COSAS y se refieran a la misma.**
//
//   ① la puerta ACEPTA el verbo                    (antes: `verb-not-allowed`)
//   ② nace el dataset en INDEX, con su esquema      (la cara materializa)
//   ③ existe la tabla FÍSICA, y es `ds_<uuid>`      (el catálogo la tiene)
//   ④ el nombre LÓGICO resuelve                     (`SELECT` por el nombre del usuario)
//   ⑤ ⛔ crear la MISMA otra vez → AlreadyExists     (no un `ventas (2)` silencioso)
//   ⑥ ⛔ `CREATE OR REPLACE` sigue prohibido         (no crea: destruye)
//
// ⚠️ LIMPIA LO QUE CREA. Un gate que deja tablas detrás ensucia el censo que otro
// gate mide — y este repo acaba de pasar una jornada contando huérfanas.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { datasetTableName } from '../../lib/warehouse/query/fqn';
import { getTableStatus } from '../../lib/lakehouse/table-status-client';

const NS = 'main.default';
const fatal = (m: string, c: number): never => { console.error(`\n⛔ ${m}`); process.exit(c); };

async function main(): Promise<void> {
  console.log('═══ GATE W4 · ¿SE PUEDE CREAR UNA TABLA DESDE EL EDITOR? ═══\n');
  const fallos: string[] = [];

  // Un dataset cualquiera del workspace sólo para tomar prestada su identidad: el
  // gate necesita un `userId` y un `workspaceId` reales, no inventados.
  const { data: refs } = (await supabaseAdmin
    .from('datasets')
    .select('workspace_id, created_by')
    .not('created_by', 'is', null)
    .limit(1)) as any;
  const ref = (refs ?? [])[0];
  if (!ref) fatal('no hay ningún dataset del que tomar identidad para el gate', 3);

  const nombre = `__w4_gate_${Date.now()}`;
  const principal = { userId: ref.created_by, workspaceId: ref.workspace_id };
  console.log(`workspace : ${ref.workspace_id}`);
  console.log(`tabla     : ${NS}.${nombre}\n`);

  let datasetId: string | null = null;

  try {
    // ── ① LA PUERTA ACEPTA ──────────────────────────────────────────────────
    console.log('① la puerta acepta el verbo CREATE');
    const t0 = Date.now();
    try {
      await runQuery(`CREATE TABLE ${NS}.${nombre} (id INT, nombre STRING) USING iceberg`, principal as any);
      console.log(`   ✅ aceptado en ${Date.now() - t0} ms`);
    } catch (e: any) {
      if (e instanceof QueryRejectedError) fatal(`la puerta RECHAZÓ el CREATE (${(e as any).reason}): ${e.message}`, 2);
      fatal(`el CREATE falló: ${String(e.message).slice(0, 400)}`, 2);
    }

    // ── ② EL DATASET EN INDEX ───────────────────────────────────────────────
    console.log('\n② nace el dataset en Index, con su esquema');
    const { data: ds } = (await supabaseAdmin
      .from('datasets')
      .select('id, name, schema, schema_id, project_id, file_id, service, iceberg_namespace, created_by')
      .eq('workspace_id', ref.workspace_id)
      .eq('name', nombre)
      .maybeSingle()) as any;
    if (!ds) {
      fallos.push('no hay dataset en Index: la tabla física quedaría HUÉRFANA, que es lo que W4 evita');
    } else {
      datasetId = ds.id;
      const cols = (ds.schema ?? []) as Array<{ name: string; type: string }>;
      console.log(`   ${ds.id} · service=${ds.service} · ns=${ds.iceberg_namespace}`);
      console.log(`   esquema: ${cols.map((c) => `${c.name}:${c.type}`).join(', ')}`);
      console.log(`   project_id=${ds.project_id ?? 'NULL'} file_id=${ds.file_id ?? 'NULL'}`);
      if (cols.length !== 2) fallos.push(`el dataset registró ${cols.length} columnas y el CREATE declaraba 2`);
      if (cols[0]?.type !== 'Integer') fallos.push(`la 1ª columna es '${cols[0]?.type}' y el DDL decía INT ⇒ Integer`);
      if (ds.project_id !== null) fallos.push(`el dataset nació con project_id=${ds.project_id}: una tabla del editor no tiene proyecto (W4·1a)`);
      if (ds.iceberg_namespace !== NS) fallos.push(`iceberg_namespace='${ds.iceberg_namespace}' y debía ser '${NS}': la resolución de nombres no la encontrará`);
    }

    // ── ③ LA TABLA FÍSICA ───────────────────────────────────────────────────
    console.log('\n③ existe la tabla FÍSICA, con el nombre del catálogo');
    if (!datasetId) {
      fallos.push('sin dataset no se puede comprobar la tabla física');
    } else {
      const st = await getTableStatus(datasetId).catch((e: any) => ({ error: e.message } as any));
      console.log(`   ${st.identifier ?? '—'} · existe=${st.tableExists ?? false}${st.error ? ` · ${String(st.error).slice(0, 90)}` : ''}`);
      if (!st.tableExists) {
        fallos.push('el dataset existe pero la tabla física NO: es un FANTASMA, y la compensación debería haberlo borrado');
      } else if (!String(st.identifier).endsWith(datasetTableName(datasetId))) {
        fallos.push(`la tabla física se llama ${st.identifier} y debía ser ${datasetTableName(datasetId)}`);
      }
    }

    // ── ④ EL NOMBRE LÓGICO RESUELVE ─────────────────────────────────────────
    console.log('\n④ el nombre LÓGICO resuelve — el usuario nombra, el catálogo identifica');
    try {
      const r = await runQuery(`SELECT * FROM ${NS}.${nombre}`, principal as any);
      console.log(`   SELECT → ${r.columns.length} columnas · ${r.totalRows} filas`);
      if (r.columns.length !== 2) fallos.push(`el SELECT devolvió ${r.columns.length} columnas y la tabla tiene 2`);
    } catch (e: any) {
      fallos.push(`el SELECT por nombre lógico falló: ${String(e.message).slice(0, 180)}`);
    }

    // ── ⑤ EL NEGATIVO · CREAR LA MISMA OTRA VEZ ─────────────────────────────
    console.log('\n⑤ NEGATIVO · crear la MISMA tabla otra vez debe fallar');
    try {
      await runQuery(`CREATE TABLE ${NS}.${nombre} (id INT) USING iceberg`, principal as any);
      fallos.push(
        '⛔⛔ crear dos veces la misma tabla NO falló. El trigger `datasets_name_unique` ' +
          'renombraría a "… (2)" en silencio y la sentencia siguiente del usuario no la encontraría.',
      );
    } catch (e: any) {
      const msg = String(e.message);
      console.log(`   ✅ rechazado: ${msg.slice(0, 130)}`);
      if (!/already|existe/i.test(msg)) {
        fallos.push(`el rechazo no dice que ya existe (dijo: ${msg.slice(0, 90)}): el usuario no sabrá qué hacer`);
      }
    }

    // ── ⑥ EL NEGATIVO · CREATE OR REPLACE ───────────────────────────────────
    console.log('\n⑥ NEGATIVO · `CREATE OR REPLACE` sigue prohibido');
    try {
      await runQuery(`CREATE OR REPLACE TABLE ${NS}.${nombre} (id INT) USING iceberg`, principal as any, {
        writeTarget: nombre,
      });
      fallos.push('⛔⛔ `CREATE OR REPLACE` pasó: abrir el CREATE abrió también el replace DESTRUCTIVO');
    } catch (e: any) {
      console.log(`   ✅ rechazado: ${String(e.message).slice(0, 130)}`);
    }
    // ── ⑦ ⭐ CTAS CON FUENTE SIN CUALIFICAR (W4·4) ──────────────────────────
    // El caso que fallaba: `CREATE TABLE x AS SELECT * FROM diets` llegaba al motor
    // con el nombre pelado y moría con TABLE_OR_VIEW_NOT_FOUND. Con la fuente ya
    // cualificada funcionaba, así que lo que se prueba aquí es exactamente que la
    // puerta le da la coordenada — planificando SÓLO el cuerpo, porque el prólogo
    // `WITH` delante de un CTAS no parsea.
    console.log('\n⑦ ⭐ CTAS con la fuente SIN cualificar — la puerta le da la coordenada');
    const nombreCtas = `${nombre}_ctas`;
    let dsCtas: string | null = null;
    try {
      // `${nombre}` a secas: nombre pelado, sin namespace. Es lo que escribe un usuario.
      await runQuery(`CREATE TABLE ${NS}.${nombreCtas} USING iceberg AS SELECT * FROM ${nombre}`, principal as any);
      const { data: d } = (await supabaseAdmin
        .from('datasets').select('id, schema').eq('workspace_id', ref.workspace_id).eq('name', nombreCtas).maybeSingle()) as any;
      dsCtas = d?.id ?? null;
      const cols = (d?.schema ?? []) as Array<{ name: string }>;
      console.log(`   ✅ creada · ${cols.length} columnas heredadas del SELECT`);
      if (cols.length !== 2) {
        fallos.push(`el CTAS registró ${cols.length} columnas y la fuente tiene 2: el esquema no se derivó del SELECT`);
      }
    } catch (e: any) {
      fallos.push(`el CTAS con fuente sin cualificar falló: ${String(e.message).split('\n')[0].slice(0, 190)}`);
    } finally {
      if (dsCtas) await supabaseAdmin.from('datasets').delete().eq('id', dsCtas);
    }
  } finally {
    // ── LIMPIEZA ────────────────────────────────────────────────────────────
    if (datasetId) {
      const { error } = await supabaseAdmin.from('datasets').delete().eq('id', datasetId);
      console.log(`\n🧹 limpieza · dataset ${datasetId.slice(0, 8)} ${error ? `NO borrado: ${error.message}` : 'borrado'}`);
      console.log('   ⚠️ la tabla FÍSICA se queda: soltarla exige `TABLE_DROP`, que el editor no tiene (W0).');
      console.log('   ⇒ queda como huérfana conocida y contable — el censo W5·c la verá.');
    }
  }

  if (fallos.length) {
    console.error('\n⛔ GATE W4 EN ROJO');
    fallos.forEach((f) => console.error(`   · ${f}`));
    process.exit(2);
  }
  console.log('\n🏁 GATE W4 VERDE — la tabla nace en Index Y en el catálogo, y el nombre lógico resuelve.');
}

main().catch((e) => fatal(`el gate no pudo completarse: ${(e as Error).message}`, 70));
