#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ W·8 · ¿ES EL CTAS, O ES CREAR? — la pregunta que decide el arreglo
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/w8-create-sin-ctas.ts
//
// W·6·c aisló dos defectos del hook `importTable` de Gravitino, y el CTAS choca con los
// dos. Pero **un `CREATE TABLE` a secas NO es staged**: `stage-create` sólo lo usan
// `CTAS` y `RTAS`, porque son los que necesitan atomicidad (o nace con datos, o no nace).
//
// ⇒ Si un `CREATE TABLE (cols)` pasa, el diagnóstico se afina muchísimo:
//   · **crear tablas NO está roto** — lo está el CTAS;
//   · y el arreglo puede ser descomponer `CTAS` en `CREATE` + `INSERT`, sin tocar el
//     catálogo ni esperar a una versión nueva.
//
// Si NO pasa, el defecto A (el aplanado del namespace) muerde también aquí y el arreglo
// tiene que estar en la cara o en el namespace.
//
// ⚠️ **ESCRIBE.** Crea una tabla `w8_plain_*` de una columna, sin datos. El editor no
// tiene `TABLE_DROP`, así que **se queda** — se nombra para poder barrerla.
// ⚠️ Y recuerda la trampa de hoy: **un 500 no significa que no se haya escrito.** Por eso
// esto no se cree el código de estado: va a MIRAR si la tabla existe después.
// ═══════════════════════════════════════════════════════════════════

import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { upstreamBase, upstreamToken } from '../../lib/governance/catalog-upstream';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const WORKSPACE = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.W8_TABLA ?? `w8_plain_${Date.now().toString(36)}`;
const NIVEL = '\x1F';

async function corre(sql: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await runQuery(sql, { userId: USER, workspaceId: WORKSPACE }, { maxRows: 5 });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof QueryRejectedError ? e.message : (e as Error)?.message ?? String(e);
    return { ok: false, error: msg.replace(/\s+/g, ' ').slice(0, 240) };
  }
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ W·8 · ¿es el CTAS, o es CREAR?\n');

  // ── ① el CREATE pelado, por el camino del producto ──────────────────────────
  console.log('── ① `CREATE TABLE (cols)` — sin `AS SELECT`, así que SIN stage-create');
  const sql = `CREATE TABLE ${TABLA} (id BIGINT, nombre STRING)`;
  const r = await corre(sql);
  console.log(`   ${r.ok ? '✅' : '⛔'} \`${sql}\``);
  if (!r.ok) console.log(`        ${r.error}`);

  // ── ② ¿existe de verdad? El código de estado no lo contesta ─────────────────
  //
  // Regla del día: el catálogo devuelve 500 habiendo creado la tabla (defecto A). Así
  // que la única pregunta honesta es si está, no qué contestó.
  console.log('\n── ② ⭐ ¿EXISTE la tabla? (no lo que dijo, lo que hay)');
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('id, name, iceberg_namespace')
    .eq('workspace_id', WORKSPACE)
    .eq('name', TABLA)
    .maybeSingle();
  const fisico = data?.id ? `ds_${String(data.id).replace(/-/g, '').toLowerCase()}` : '';
  console.log(`   Index: ${fisico ? `${fisico} en ${data?.iceberg_namespace}` : '⛔ sin fila (rollback de W4·3)'}`);

  let enCatalogo = false;
  if (fisico && data?.iceberg_namespace) {
    const base = upstreamBase();
    const cat = prefijoDeCara(WORKSPACE.replace(/-/g, '').toLowerCase());
    const ns = String(data.iceberg_namespace).split('.').join(NIVEL);
    const res = await fetch(
      `${base}/v1/${cat}/namespaces/${encodeURIComponent(ns)}/tables`,
      { headers: { authorization: `Bearer ${await upstreamToken()}` } },
    );
    if (res.ok) {
      const ids: Array<{ name: string }> = ((await res.json()) as any).identifiers ?? [];
      enCatalogo = ids.some((i) => i.name?.toLowerCase() === fisico);
    }
    console.log(`   Catálogo: ${enCatalogo ? '✅ la tabla ESTÁ' : '⛔ no está'}`);
  }

  // ── ③ y si está, ¿se puede escribir en ella? ────────────────────────────────
  //
  // Es la mitad que convierte «se creó» en «sirve»: una tabla que nace y no admite
  // datos no resuelve el problema del usuario.
  let escribible = false;
  if (enCatalogo) {
    console.log('\n── ③ ⭐⭐ ¿admite datos? (`INSERT` está vetado en Junction ⇒ se prueba `MERGE`)');
    const m = await corre(
      `MERGE INTO ${TABLA} t USING (SELECT 1L AS id, 'x' AS nombre) s ON t.id = s.id ` +
      `WHEN NOT MATCHED THEN INSERT *`,
    );
    escribible = m.ok;
    console.log(`   ${m.ok ? '✅' : '⛔'} MERGE${m.ok ? '' : ` · ${m.error}`}`);
  }

  console.log('\n── VEREDICTO');
  if (r.ok && enCatalogo) {
    console.log('\n⭐⭐⭐ CREAR NO ESTÁ ROTO: lo está el CTAS (por `stage-create`).');
    console.log('   ⇒ El arreglo puede ser DESCOMPONER el CTAS en `CREATE` + relleno,');
    console.log('      sin tocar el catálogo ni esperar versión nueva.');
    console.log(`   ⇒ Y la tabla admite datos: ${escribible ? 'SÍ' : 'NO — mirar ③ antes de nada'}`);
  } else if (!r.ok && enCatalogo) {
    console.log('\n🟡 El catálogo contestó ERROR pero la tabla EXISTE — defecto A también aquí.');
    console.log('   ⇒ El arreglo vive en la CARA: tras un 500, comprobar si se creó');
    console.log('      antes de deshacer. Hoy el rollback borra algo que sí nació.');
  } else {
    console.log('\n⛔ Crear tampoco funciona por esta vía. Quedan: namespace de UN nivel');
    console.log('   (medido en W·6·c: `directo + un nivel` → 200 limpio) o versión nueva.');
  }
  console.log(`\n⚠️ Si se creó, queda \`${TABLA}\` (el editor no tiene \`TABLE_DROP\`).\n`);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
