#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ P·5 · CANARY — `ALTER TABLE … ADD COLUMN` de punta a punta
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/p5-canary-alter-add-column.ts
//
// El verbo que el editor rechazaba con «tu sentencia no declara un destino
// reconocible». Esto comprueba las DOS mitades, porque la primera sin la segunda es
// peor que nada:
//
//   ① el ALTER se EJECUTA (el plan da el destino; ya no hace falta declararlo)
//   ② ⭐⭐ **Index queda RECONCILIADO** — si Iceberg tiene N+1 columnas e Index
//      sigue diciendo N, los pickers, el linaje y la ontología enseñan un esquema
//      rancio SIN QUE NADA FALLE. Un verbo sin su reconciliación es una mentira nueva.
//   ③ ⚠️ CONTROL · con `PLAN_MANDA` apagado, el mismo ALTER se RECHAZA. Sin esto, ①
//      probaría que un ALTER funciona, no que lo hizo funcionar el plan.
//
// ⚠️ Va contra la fixture del arnés (`p4_fx_a`), NO contra datos de usuario. La
// columna se llama `zz_canary_<algo>` y se retira al final con un DROP COLUMN — que
// además ejercita el otro lado de la reconciliación (que la columna DESAPAREZCA de
// Index).
// ═══════════════════════════════════════════════════════════════════

process.env.PLAN_AUDITOR_ORIGEN = 'canary-p5';

import supabaseAdmin from '../../lib/db/client';
import { runQuery } from '../../lib/compute/junction';

const TABLA = process.env.P5_TABLA ?? 'p4_fx_a';
const COL = process.env.P5_COL ?? 'zz_canary_p5';

async function columnasEnIndex(id: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from('datasets').select('schema, column_count').eq('id', id).maybeSingle();
  const s = (data as any)?.schema;
  return Array.isArray(s) ? s.map((c: any) => String(c.name)) : [];
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ P·5 · canary — ALTER TABLE … ADD COLUMN de punta a punta\n');

  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('id, name, workspace_id, created_by, iceberg_namespace')
    .eq('name', TABLA).maybeSingle()) as any;
  if (!ds?.created_by) { console.error(`⛔ no existe la fixture "${TABLA}"`); process.exit(3); }
  const p = { userId: ds.created_by, workspaceId: ds.workspace_id };

  const antes = await columnasEnIndex(ds.id);
  console.log(`  fixture ....... ${ds.iceberg_namespace}.${TABLA}`);
  console.log(`  Index ANTES ... ${antes.length} columnas: [${antes.join(', ')}]\n`);
  if (antes.includes(COL)) { console.error(`⛔ la columna "${COL}" ya existe — límpiala antes`); process.exit(3); }

  let bien = 0, total = 0;
  const check = (etiqueta: string, ok: boolean, detalle = '') => {
    total++; if (ok) bien++;
    console.log(`  ${ok ? '✅' : '⛔'} ${etiqueta}${detalle ? `\n        ↳ ${detalle}` : ''}`);
  };

  // ── ③ el control negativo, primero ───────────────────────────────────────
  delete process.env.PLAN_MANDA;
  let err = '';
  try { await runQuery(`ALTER TABLE ${TABLA} ADD COLUMN ${COL} STRING`, p, { maxRows: 1 }); }
  catch (e) { err = (e as Error)?.message ?? String(e); }
  check('③ CONTROL · con PLAN_MANDA apagado → RECHAZA', Boolean(err), err.slice(0, 110));

  // ── ① el ALTER, por la puerta ────────────────────────────────────────────
  process.env.PLAN_MANDA = 'on';
  let ejecutó = false, errA = '';
  try {
    const r = await runQuery(`ALTER TABLE ${TABLA} ADD COLUMN ${COL} STRING`, p, { maxRows: 1 });
    ejecutó = true;
    console.log(`        ↳ destino resuelto por el plan: ${(r as any).writeTarget ?? '(no devuelto)'}`);
  } catch (e) { errA = (e as Error)?.message ?? String(e); }
  check('① el ALTER se EJECUTA (destino dado por el plan)', ejecutó, errA.slice(0, 140));

  // ── ② lo que de verdad importa ───────────────────────────────────────────
  const despues = await columnasEnIndex(ds.id);
  check(`② ⭐ Index RECONCILIADO — la columna aparece en su esquema`,
    despues.includes(COL),
    `Index ahora: ${despues.length} columnas: [${despues.join(', ')}]`);

  // ── limpieza · y de paso, el otro lado de la reconciliación ──────────────
  if (ejecutó) {
    try {
      await runQuery(`ALTER TABLE ${TABLA} DROP COLUMN ${COL}`, p, { maxRows: 1 });
      const final = await columnasEnIndex(ds.id);
      check('④ el DROP la quita — y también de Index', !final.includes(COL),
        `Index final: ${final.length} columnas`);
    } catch (e) {
      check('④ el DROP la quita — y también de Index', false, (e as Error)?.message?.slice(0, 120));
    }
  }

  delete process.env.PLAN_MANDA;
  console.log(`\n${'─'.repeat(72)}`);
  console.log(bien === total
    ? `  🏁 ${bien}/${total} · el verbo entra Y deja Index coherente.`
    : `  ⛔ ${bien}/${total} · arriba está cuál.`);
  console.log('─'.repeat(72) + '\n');
  process.exit(bien === total ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
