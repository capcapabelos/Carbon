#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ N·5·d — LA ESCRITURA, GOBERNADA POR SU COORDENADA
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/n5d-gate-escritura-gobernada.ts
//
// N·5·b midió que el destino de escritura **conserva la coordenada** (viaja aparte,
// sin pasar por `rewriteDottedFromRefs`), así que el régimen estricto se puede aplicar
// hoy a la mitad que más duele: un `UPDATE`/`DELETE` con la coordenada equivocada toca
// **la tabla que no es**. Con 9 nombres duplicados en este workspace, no es hipotético.
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ① con SU coordenada, el UPDATE pasa                       (no se rompe lo bueno)
//   ② ⭐ con la coordenada de su HOMÓNIMO, se RECHAZA          (el daño que se cierra)
//   ③ ⭐ con una coordenada INVENTADA, se RECHAZA
//   ④ ⚠️ CONTROL: en `permisiva` ② y ③ PASAN — sin esto, ① y ② sólo probarían que
//      la puerta rechaza algo, no que rechaza **algo que hace daño** (lección de P·6)
//
// ⚠️ Los UPDATE son no-op (`SET col = col`) y van contra fixtures del arnés, no contra
// datos de usuario.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const TABLA = process.env.N5D_TABLA ?? 'p4_fx_a';

async function intenta(sql: string, target: string, p: { userId: string; workspaceId: string }): Promise<boolean> {
  try {
    await runQuery(sql, p, { writeTarget: target, maxRows: 1 });
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ N·5·d · ¿gobierna la coordenada el camino de ESCRITURA?\n');

  const { data: ds } = (await supabaseAdmin
    .from('datasets').select('id, name, iceberg_namespace, workspace_id, created_by, schema_id')
    .eq('name', TABLA).maybeSingle()) as any;
  if (!ds?.created_by) { console.error(`⛔ no existe ${TABLA} (corre antes el arnés con --fixtures)`); process.exit(3); }
  const p = { userId: ds.created_by, workspaceId: ds.workspace_id };

  // Su coordenada REAL sale de la jerarquía, no del namespace: desde N·3 son cosas
  // distintas, y usar el namespace daría la coordenada equivocada en el régimen opaco.
  const { data: s } = (await supabaseAdmin
    .from('schemas').select('name, catalogs(name)').eq('id', ds.schema_id).maybeSingle()) as any;
  const cat = Array.isArray(s?.catalogs) ? s.catalogs[0]?.name : s?.catalogs?.name;
  const suya = `${cat}.${s?.name}`;
  console.log(`  tabla          : ${TABLA}`);
  console.log(`  su coordenada  : ${suya}`);
  console.log(`  su namespace   : ${ds.iceberg_namespace}\n`);

  const casos: Array<[string, string]> = [
    ['① SU coordenada', `${suya}.${TABLA}`],
    ['② ⭐ otra coordenada REAL', `karma.test.${TABLA}`],
    ['③ ⭐ una coordenada INVENTADA', `noexiste.tampoco.${TABLA}`],
  ];

  const fallos: string[] = [];
  for (const regimen of ['estricta', 'permisiva'] as const) {
    process.env.NS_COORDENADA = regimen;
    console.log(`  ── ${regimen.toUpperCase()} ──`);
    const res: boolean[] = [];
    for (const [etq, target] of casos) {
      const paso = await intenta(`UPDATE ${target} SET v = v WHERE id = -999`, target, p);
      res.push(paso);
      console.log(`     ${etq.padEnd(32)} ${paso ? 'PASA' : 'rechaza'}`);
    }
    if (regimen === 'estricta') {
      if (!res[0]) fallos.push('① la coordenada CORRECTA se rechaza — estricta rompe lo bueno');
      if (res[1]) fallos.push('② una coordenada AJENA pasa — no gobierna');
      if (res[2]) fallos.push('③ una coordenada INVENTADA pasa — no gobierna');
    } else {
      // ⚠️ El control. Si en permisiva TAMBIÉN se rechazaran, el verde de estricta no
      // probaría nada: estaríamos midiendo otra cosa (que la tabla no existe, p.ej.).
      if (!res[1] && !res[2]) fallos.push('④ CONTROL: en permisiva también se rechazan ⇒ el gate no mide el régimen');
    }
  }
  delete process.env.NS_COORDENADA;

  console.log(`\n${'─'.repeat(72)}`);
  console.log(fallos.length
    ? `  ⛔ NO:\n${fallos.map((f) => `     · ${f}`).join('\n')}`
    : '  🏁 GOBERNADA — sólo la coordenada correcta escribe, y el control lo demuestra.');
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(fallos.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
