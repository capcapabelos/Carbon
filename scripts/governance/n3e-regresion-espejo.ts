#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ N·3·e — ¿SIGUE FUNCIONANDO EL RÉGIMEN VIEJO? (regresión del espejo)
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n3e-regresion-espejo.ts
//   … N3E_TABLA=caretakers N3E_NS=main.default   para elegir otra
//
// ── POR QUÉ ESTE GATE Y NO OTRO ─────────────────────────────────────────────
//
// N·3·c dejó verde el régimen NUEVO y N·3·d probó que el canary está acotado. Falta
// la comprobación que de verdad puede morder: **hoy se cambió la resolución del
// destino de escritura PARA TODOS** (`entry.name` en vez de recortar el token), y eso
// sólo se probó contra una tabla del régimen nuevo.
//
// ⇒ Una tabla que nació con el ESPEJO (`main.default`, `main.test`) es el control que
// falta. Si el arreglo de N·3·c rompiera algo, es aquí donde se vería.
//
// ── LO QUE HACE, Y LO QUE NO ────────────────────────────────────────────────
//
//   ① la lee por su nombre PELADO
//   ② la lee por su COORDENADA completa
//   ③ ⭐ un `UPDATE … SET col = col` — NO-OP semántico, pero recorre el camino de
//      escritura entero: destino, ledger, firma y commit
//   ④ ⭐ vuelve a contar: **si el conteo cambia, el no-op no era no-op**
//
// ⚠️ ③ escribe un snapshot nuevo en una tabla REAL. Es reversible (Iceberg conserva
// el anterior) y no cambia ningún valor, pero se dice: un gate que toca datos de
// usuario sin anunciarlo es exactamente lo que este repo no hace.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const TABLA = process.env.N3E_TABLA ?? 'caretakers';
const NS = process.env.N3E_NS ?? 'main.default';

async function main(): Promise<void> {
  console.log(`\n⭐⭐ N·3·e · regresión del régimen VIEJO   ${NS}.${TABLA}\n`);
  const fallos: string[] = [];
  const preexistentes: string[] = [];

  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('id, name, iceberg_namespace, workspace_id, created_by, row_count')
    .eq('name', TABLA).eq('iceberg_namespace', NS).maybeSingle()) as any;
  if (!ds) { console.error(`⛔ no existe ${NS}.${TABLA} en Index`); process.exit(3); }
  if (!ds.created_by) { console.error('⛔ el dataset no tiene autor del que tomar identidad'); process.exit(3); }

  const principal = { userId: ds.created_by, workspaceId: ds.workspace_id };
  console.log(`  dataset : ${ds.id}`);
  console.log(`  ns      : ${ds.iceberg_namespace}   ⇐ el ESPEJO, no el opaco`);
  console.log(`  columnas: (se descubren abajo)\n`);

  // Una columna cualquiera para el `SET col = col`. Se PREGUNTA al esquema en vez de
  // suponer un nombre: suponerlo es como se escribe un gate que sólo pasa en una tabla.
  const { data: conSchema } = (await supabaseAdmin
    .from('datasets').select('schema').eq('id', ds.id).maybeSingle()) as any;
  const cols: string[] = Array.isArray(conSchema?.schema)
    ? conSchema.schema.map((c: any) => c?.name).filter((n: unknown) => typeof n === 'string')
    : [];
  if (!cols.length) { console.error('⛔ el dataset no declara columnas en Index'); process.exit(3); }
  const col = cols[0]!;
  console.log(`  columna elegida para el no-op: \`${col}\`  (de ${cols.length})\n`);

  const cuenta = async (etiqueta: string): Promise<number | null> => {
    try {
      const r = await runQuery(`SELECT COUNT(*) AS n FROM ${NS}.${TABLA}`, principal, { maxRows: 1 });
      const fila: any = (r.rows ?? [])[0] ?? {};
      const n = Number(Object.values(fila)[0]);
      console.log(`  ${etiqueta} ${Number.isFinite(n) ? n : '?'} filas`);
      return Number.isFinite(n) ? n : null;
    } catch (e) {
      console.log(`  ${etiqueta} ⛔ ${String((e as Error).message).slice(0, 110)}`);
      return null;
    }
  };

  // ── ⓪ ⚠️ ¿HAY COLISIÓN DE NOMBRE? Se pregunta ANTES de acusar a nadie ─────
  //
  // La primera corrida de este gate marcó «REGRESIÓN» porque ① y ② fallaban… y la
  // causa no era el cambio de hoy: hay DOS datasets llamados `caretakers` en el mismo
  // workspace, y el nombre pelado resuelve al FANTASMA (ns=null, 0 filas) mientras la
  // escritura, que va por la clave CUALIFICADA, resuelve a la buena.
  //
  // ⇒ Un gate que llama «regresión» a un defecto preexistente manda a revisar el
  // commit equivocado. Distinguirlo es parte de su trabajo, no un extra.
  const { data: homonimos } = (await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace, row_count')
    .eq('workspace_id', ds.workspace_id).eq('name', TABLA)) as any;
  const colision = (homonimos ?? []).length > 1;
  if (colision) {
    console.log(`  ⓪ ⚠️ COLISIÓN DE NOMBRE: ${homonimos.length} datasets se llaman \`${TABLA}\``);
    for (const h of homonimos) {
      console.log(`       ${h.id}  ns=${JSON.stringify(h.iceberg_namespace)}  filas=${h.row_count ?? '?'}`);
    }
    console.log('       ⇒ el nombre PELADO resuelve a UNO de ellos, y cuál es arbitrario.\n');
  }

  // ── ① y ② las dos formas de nombrarla ────────────────────────────────────
  for (const [etq, sql] of [
    ['① por el nombre PELADO .........', `SELECT * FROM ${TABLA}`],
    ['② por su COORDENADA ............', `SELECT * FROM ${NS}.${TABLA}`],
  ] as Array<[string, string]>) {
    try {
      const r = await runQuery(sql, principal, { maxRows: 5 });
      console.log(`  ${etq} ✅ (${r.totalRows} filas)`);
    } catch (e) {
      const m = e instanceof QueryRejectedError ? e.code : (e as Error).message.split('\n')[0];
      console.log(`  ${etq} ⛔ ${String(m).slice(0, 100)}`);
      (colision ? preexistentes : fallos).push(etq.trim());
    }
  }

  // ── ③ el camino de ESCRITURA entero, con un no-op ────────────────────────
  const antes = await cuenta('   antes del UPDATE .............');
  try {
    await runQuery(
      `UPDATE ${NS}.${TABLA} SET \`${col}\` = \`${col}\``,
      principal, { writeTarget: `${NS}.${TABLA}`, maxRows: 1 },
    );
    console.log('  ③ ⭐ UPDATE (no-op) en el régimen viejo ✅');
  } catch (e) {
    const m = e instanceof QueryRejectedError ? `${e.code}: ${e.message}` : (e as Error).message.split('\n')[0];
    console.log(`  ③ ⭐ UPDATE (no-op) ................... ⛔ ${String(m).slice(0, 160)}`);
    fallos.push('③ el UPDATE del régimen viejo falló — REGRESIÓN de N·3·c');
  }

  // ── ④ el control: un no-op que cambia el conteo no era un no-op ──────────
  const despues = await cuenta('   después del UPDATE ...........');
  if (antes !== null && despues !== null && antes !== despues) {
    fallos.push(`④ el conteo cambió (${antes} → ${despues}): el "no-op" tocó datos`);
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log(fallos.length
    ? `  ⛔ REGRESIÓN:\n${fallos.map((f) => `     · ${f}`).join('\n')}`
    : '  🏁 SIN REGRESIÓN — el régimen del espejo sigue leyendo y escribiendo igual.');
  if (preexistentes.length) {
    console.log('\n  ⚠️ Y un defecto PREEXISTENTE, que no es de hoy:');
    for (const f of preexistentes) console.log(`     · ${f} — resolvió al homónimo equivocado`);
    console.log('\n     ⭐ La coordenada te habría salvado… si sobreviviera: `rewriteDottedFromRefs`');
    console.log('        la borra antes de resolver, así que escribirla NO AYUDA. Es N·5 —');
    console.log('        con daño sobre datos de usuario, no sobre una tabla de prueba.');
  }
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
