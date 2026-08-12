#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ P·3 · CANARY — ¿le pregunta el destino AL MOTOR, de verdad?
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/p3-canary-plan-manda.ts
//
// Todo P·3 está probado con DOBLES. Una cosa es que los tests pasen y otra que el plan
// real de una escritura real declare el destino que esperamos. Esto lo comprueba contra
// el motor de producción.
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ① ⚠️ CONTROL · con `PLAN_MANDA` APAGADO y sin declarar destino → RECHAZA.
//      Sin esto, ② sólo probaría que la escritura funciona, no que la funcionó EL PLAN.
//   ② ⭐ con `PLAN_MANDA=on` y SIN declarar destino → PASA, y el destino sale del plan.
//   ③ ⭐ falla CERRADO contra el motor real: una sentencia cuyo plan no declara destino
//      NO se ejecuta (aquí el fallo es del sistema entero, no de un mock).
//   ④ un destino DECLARADO sigue ganando — el cambio hace la declaración opcional,
//      no la sustituye.
//
// ⚠️ Los UPDATE son **no-op**: `SET col = col WHERE 1 = 0`. Cero filas, por partida
// doble — la asignación es la identidad y el predicado es imposible.
//
// ⚠️ Y se marca el origen (`PLAN_AUDITOR_ORIGEN`): lo artificial se marca, y lo marcado
// nunca cuenta para ③ de P·4·bis. Un gate que no separa su propio ruido se aprueba solo.
// ═══════════════════════════════════════════════════════════════════

process.env.PLAN_AUDITOR_ORIGEN = 'canary-p3';

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const TABLA = process.env.P3_TABLA ?? 'p4_fx_a';

interface Principal { userId: string; workspaceId: string }

async function corre(sql: string, p: Principal, target?: string): Promise<{ ok: boolean; error?: string }> {
  try {
    await runQuery(sql, p, { ...(target ? { writeTarget: target } : {}), maxRows: 1 });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof QueryRejectedError ? `${e.message}` : (e as Error)?.message ?? String(e);
    return { ok: false, error: msg.slice(0, 150) };
  }
}

function veredicto(etiqueta: string, esperado: 'pasa' | 'rechaza', r: { ok: boolean; error?: string }): boolean {
  const bien = esperado === 'pasa' ? r.ok : !r.ok;
  console.log(`  ${bien ? '✅' : '⛔'} ${etiqueta}`);
  if (!r.ok) console.log(`        ↳ ${r.error}`);
  return bien;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ P·3 · canary — ¿manda el plan del motor?\n');

  const { data: ds } = (await supabaseAdmin
    .from('datasets')
    .select('id, name, schema, workspace_id, created_by, iceberg_namespace')
    .eq('name', TABLA).maybeSingle()) as any;
  if (!ds?.created_by) {
    console.error(`⛔ no existe la fixture "${TABLA}". Córrela antes con el arnés (--fixtures).`);
    process.exit(3);
  }
  const p: Principal = { userId: ds.created_by, workspaceId: ds.workspace_id };

  // La columna se LEE del esquema real: inventarla haría fallar el canary por el
  // motivo equivocado, y un gate que falla por su propio fixture no mide nada.
  const cols: any[] = Array.isArray(ds.schema) ? ds.schema : (ds.schema?.columns ?? []);
  const col = cols[0]?.name;
  if (!col) { console.error(`⛔ Index no tiene columnas para "${TABLA}"`); process.exit(3); }

  console.log(`  fixture ....... ${ds.iceberg_namespace ?? '(null)'}.${TABLA}  ·  columna \`${col}\``);
  console.log(`  no-op ......... UPDATE … SET ${col} = ${col} WHERE 1 = 0\n`);

  const NO_OP = `UPDATE ${TABLA} SET ${col} = ${col} WHERE 1 = 0`;
  let bien = 0, total = 0;
  const check = (e: string, esp: 'pasa' | 'rechaza', r: { ok: boolean; error?: string }) => {
    total++; if (veredicto(e, esp, r)) bien++;
  };

  // ── ① el control negativo ────────────────────────────────────────────────
  delete process.env.PLAN_MANDA;
  check('① CONTROL · apagado y sin destino declarado → RECHAZA', 'rechaza', await corre(NO_OP, p));

  // ── ② el canary ──────────────────────────────────────────────────────────
  process.env.PLAN_MANDA = 'on';
  check('② encendido y SIN destino declarado → pasa (lo dio el PLAN)', 'pasa', await corre(NO_OP, p));

  // ── ③ el fallo cerrado, contra el motor real ─────────────────────────────
  // Sintaxis que el motor no puede planificar ⇒ no hay destino ⇒ no se ejecuta.
  check('③ plan ilegible → RECHAZA (fallo cerrado de verdad)', 'rechaza',
    await corre(`UPDATE ${TABLA} SET ${col} = ((( WHERE 1 = 0`, p));

  // ── ④ el declarado sigue mandando ────────────────────────────────────────
  check('④ con destino DECLARADO → pasa igual (no lo sustituye)', 'pasa', await corre(NO_OP, p, TABLA));

  delete process.env.PLAN_MANDA;
  console.log(`\n${'─'.repeat(72)}`);
  console.log(bien === total
    ? `  🏁 ${bien}/${total} · el plan del motor MANDA, y falla cerrado.`
    : `  ⛔ ${bien}/${total} · arriba está cuál.`);
  console.log('─'.repeat(72) + '\n');
  process.exit(bien === total ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(2); });
