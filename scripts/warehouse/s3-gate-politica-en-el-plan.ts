#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ S·3 · GATE — ¿CAMBIA la política lo que el usuario ve?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/s3-gate-politica-en-el-plan.ts
//
// El gate de S·3 no es «el filtro se inyecta»: es **que se vean menos filas**. Una
// política que no cambia el resultado no es una política, es una fila en una tabla.
//
// ── LO QUE HACE ─────────────────────────────────────────────────────────────
//   ①  mide la tabla SIN política                        → la referencia
//   ②  crea un `row_filter` real y vuelve a medir        → ⭐ tienen que ser MENOS
//   ③  ⭐⭐ el control simétrico: retira la política       → vuelven TODAS
//   ④  ⭐⭐⭐ y una política SIN `expression` DENIEGA       → no se sirve sin filtrar
//
// ③ es el que impide el falso positivo más tonto: si la tabla se hubiera vaciado por
// cualquier otro motivo, ② saldría «verde» y no habría filtrado nada.
//
// ⚠️ **ESCRIBE en Index**: crea y borra políticas `s3_gate_*`. No toca ni un dato del
// lakehouse — una política es una fila de control, no un cambio en la tabla.
// ⚠️ Requiere `20261280_policy_celda.sql` aplicada (`v3-aplicar-migracion-celda.ts`).
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { runQuery } from '../../lib/compute/junction';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
/** El filtro del gate: deja pasar UNA fila de las tres. */
const EXPRESION = { type: 'eq', term: 'cliente_id', value: 1 };
const PREDICADO = 'cliente_id = 1';
/** El que el catálogo SÍ puede garantizar: ninguna fila casa ⇒ poda el fichero entero. */
const PODABLE = { type: 'gt', term: 'cliente_id', value: 1000 };

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function filas(): Promise<{ ok: boolean; n: number; error?: string }> {
  try {
    const r = await runQuery(`SELECT * FROM ${TABLA}`, { userId: USER, workspaceId: WS }, { maxRows: 50 });
    return { ok: true, n: (r as { rows?: unknown[] }).rows?.length ?? 0 };
  } catch (e) {
    return { ok: false, n: -1, error: (e as Error).message.replace(/\s+/g, ' ').slice(0, 200) };
  }
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const { rows: ds } = await c.query(
    'select id from datasets where workspace_id = $1 and name = $2 limit 1', [WS, TABLA]);
  const datasetId = ds[0]?.id as string | undefined;
  if (!datasetId) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }

  const marca = Date.now().toString(36);
  const crea = async (nombre: string, content: unknown): Promise<string> => {
    const { rows } = await c.query(
      `insert into policies (workspace_id, name, description, type, content, enabled)
       values ($1, $2, 'gate S·3', 'row_filter', $3, true) returning id`,
      [WS, nombre, JSON.stringify(content)]);
    const id = rows[0].id as string;
    await c.query(
      `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id)
       values ($1, 'dataset', $2, 'row_filter', $3)`, [id, datasetId, WS]);
    return id;
  };
  const borra = async (id: string): Promise<void> => {
    await c.query('delete from policy_attachments where policy_id = $1', [id]);
    await c.query('delete from policies where id = $1', [id]);
  };

  console.log(`\n⭐⭐⭐ S·3 · ¿cambia la política lo que se ve?\n   ${TABLA} → ${datasetId}\n`);

  const creadas: string[] = [];
  try {
    // ── ① la referencia ──────────────────────────────────────────────────────
    const antes = await filas();
    console.log('── ① sin política (la referencia)');
    check('la tabla se lee', antes.ok, antes.ok ? `${antes.n} filas` : antes.error);
    if (!antes.ok || antes.n < 2) {
      console.log('\n⛔ hace falta una tabla legible con al menos 2 filas para poder filtrar.\n');
      process.exit(1);
    }

    // ── ② la política que el catálogo SÍ puede garantizar (por poda) ─────────
    //
    // `cliente_id > 1000`: ninguna fila casa, así que el catálogo descarta el fichero
    // entero por sus estadísticas. El dato **no llega al motor**, y la política se cumple
    // pase lo que pase.
    const id1 = await crea(`s3_gate_poda_${marca}`, { predicate: 'cliente_id > 1000', expression: PODABLE });
    creadas.push(id1);
    console.log('\n── ② ⭐⭐ `row_filter` resoluble por PODA (`cliente_id > 1000`)');
    const con = await filas();
    check('la tabla sigue leyéndose', con.ok, con.ok ? `${con.n} filas` : con.error);
    check('⭐ se ven MENOS filas', con.ok && con.n < antes.n, `${antes.n} → ${con.n}`);

    // ── ②·b el caso que NO se puede garantizar ───────────────────────────────
    //
    // ⭐⭐⭐ Medido: con `cliente_id = 1` el fichero SÍ contiene la fila, así que el
    // catálogo devuelve la tarea con `residual-filter`… **y Spark no lo aplica** (dio las
    // 3 filas, incluidas las prohibidas). Servir ese plan sería el control decorativo
    // perfecto. Así que la cara lo DENIEGA.
    await borra(id1);
    creadas.pop();
    const id1b = await crea(`s3_gate_residual_${marca}`, { predicate: PREDICADO, expression: EXPRESION });
    creadas.push(id1b);
    console.log(`\n── ②·b ⭐⭐⭐ \`row_filter\` que dejaría RESIDUAL (${PREDICADO})`);
    const resid = await filas();
    check('el plan NO se sirve (el motor no aplicaría el residuo)', !resid.ok,
      resid.ok ? `⛔ devolvió ${resid.n} filas — habría enseñado las prohibidas` : (resid.error ?? '').slice(0, 110));

    // ── ③ el control simétrico ───────────────────────────────────────────────
    await borra(id1b);
    creadas.pop();
    console.log('\n── ③ ⭐⭐ retirada la política — el control que evita el falso positivo');
    const despues = await filas();
    check('vuelven TODAS las filas', despues.ok && despues.n === antes.n, `${con.n} → ${despues.n} (esperado ${antes.n})`);

    // ── ④ lo que no se sabe aplicar DENIEGA ──────────────────────────────────
    const id2 = await crea(`s3_gate_sinexpr_${marca}`, { predicate: PREDICADO });
    creadas.push(id2);
    console.log('\n── ④ ⭐⭐⭐ una política SIN `expression` — no se sabe aplicar en el plan');
    const denegado = await filas();
    check('el plan NO se sirve (deniega en vez de enseñar de más)', !denegado.ok,
      denegado.ok ? `⛔ devolvió ${denegado.n} filas SIN filtrar` : (denegado.error ?? '').slice(0, 120));
    await borra(id2);
    creadas.pop();
  } finally {
    for (const id of creadas) { try { await borra(id); } catch { /* limpieza best-effort */ } }
    await c.end();
  }

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ S·3 VERDE: la política viaja en el PLAN y cambia lo que el usuario ve.\n' +
      '   ⇒ y lo que no se sabe aplicar, deniega.\n'
    : `\n⛔ S·3: ${fallos} comprobación(es).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
