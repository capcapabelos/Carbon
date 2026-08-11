#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// P·4·bis — VALIDAR las 14 queries antes de dárselas al owner
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/p4bis-validar-queries.ts
//
// ── POR QUÉ EXISTE, Y POR QUÉ VA MARCADO ────────────────────────────────────
//
// Entregar SQL sin haberlo corrido es pedirle al owner que depure mis erratas. Pero
// correrlo tiene un peligro: cada forma nueva que el auditor ve se anota, y si esta
// validación no fuera **marcada**, mis 14 queries contarían como tráfico de USUARIO —
// y la condición ③ del criterio, que existe justo para probar que hay usuarios,
// quedaría satisfecha por mí.
//
// ⇒ `PLAN_AUDITOR_ORIGEN=validacion`. El gate sólo cuenta `forma:usuario`, es decir la
// que NO lleva marca. Se marca lo artificial; lo marcado nunca cuenta.
//
// ── LOS EJES: los compiladores de Carbon Flows ──────────────────────────────
//
// La diversidad no me la invento: sale de `lib/pipelines/compilers/` — aggregate,
// join, string, numeric, cast, date-time, boolean, series, split, structured,
// data-preparation. Un operador que el producto ofrece es una forma que un usuario
// va a escribir.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { QUERIES } from './p4bis-queries';

async function main(): Promise<void> {
  process.env.PLAN_AUDITOR = 'shadow';
  process.env.PLAN_AUDITOR_ORIGEN = 'validacion';

  const { data: refs } = (await supabaseAdmin
    .from('datasets').select('workspace_id, created_by')
    .eq('workspace_id', '7b500f4d-cd7b-44be-8850-f44eaae192d7')
    .not('created_by', 'is', null).limit(1)) as any;
  const ref = (refs ?? [])[0];
  if (!ref) { console.error('⛔ sin identidad'); process.exit(3); }
  const principal = { userId: ref.created_by, workspaceId: ref.workspace_id };

  console.log(`\n⭐ Validando ${QUERIES.length} queries (marcadas como \`validacion\`: NO cuentan para ③)\n`);
  let ok = 0;
  const rotas: string[] = [];
  for (const { eje, sql } of QUERIES) {
    const t0 = Date.now();
    try {
      const r = await runQuery(sql, principal, { maxRows: 20 });
      ok++;
      console.log(`  ✅ ${eje.padEnd(18)} ${String(Date.now() - t0).padStart(6)} ms · ${r.totalRows} filas`);
    } catch (e) {
      const m = e instanceof QueryRejectedError ? `${e.code}: ${e.message}` : (e as Error).message.split('\n')[0];
      console.log(`  ⛔ ${eje.padEnd(18)} ${String(m).slice(0, 90)}`);
      rotas.push(`${eje}: ${String(m).slice(0, 160)}`);
    }
  }

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  ${ok}/${QUERIES.length} corren contra tus tablas`);
  if (rotas.length) {
    console.log('\n  ⛔ hay que arreglarlas antes de entregarlas:');
    for (const r of rotas) console.log(`     · ${r}`);
  }
  console.log(`${'─'.repeat(72)}\n`);
  process.exit(rotas.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
