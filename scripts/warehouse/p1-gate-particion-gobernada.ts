#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ P·1 · GATE — la MISMA política, dos tablas, distinto desenlace
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/p1-gate-particion-gobernada.ts
//
// P·0 midió la premisa contra el catálogo. Este gate la mide **por el camino del
// producto** (`runQuery`), que es lo único que cuenta: lo que ve el usuario.
//
// ── EL CONTROL, Y POR QUÉ ES ÉSTE ───────────────────────────────────────────
// La misma política —`cliente_id = 1`, con la misma `expression`— sobre dos tablas con
// los mismos datos y una sola diferencia: una está PARTICIONADA por esa columna.
//
//   sobre la particionada   →  ⭐ SE SIRVE y devuelve UNA fila de tres
//   sobre la plana          →  ⭐ DENIEGA (es el caso de S·3, sin cambios)
//
// Eso es un control que **distingue** (regla 80): no mira «¿no falló?», mira que el
// desenlace cambie por la única variable que se movió. Si las dos sirvieran, la partición
// no sería la causa; si las dos denegaran, no habría salida.
//
// ⚠️ **ESCRIBE en Index**: crea y borra políticas `p1_gate_*`. No toca ni un dato.
// ⚠️ Requiere `p0-premisa-particion.ts` corrido antes (crea las dos tablas).
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { runQuery } from '../../lib/compute/junction';

const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
const PARTICIONADA = process.env.P0_TABLA ?? 'p0_part_clientes';
const PLANA = process.env.P0_TABLA_PLANA ?? 'p0_plain_clientes';

/** El filtro del gate: de tres clientes, deja pasar uno. */
const EXPRESION = { type: 'eq', term: 'cliente_id', value: 1 };
const PREDICADO = 'cliente_id = 1';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function filas(tabla: string): Promise<{ ok: boolean; n: number; error?: string }> {
  try {
    const r = await runQuery(`SELECT * FROM ${tabla}`, { userId: USER, workspaceId: WS }, { maxRows: 50 });
    return { ok: true, n: (r as { rows?: unknown[] }).rows?.length ?? 0 };
  } catch (e) {
    return { ok: false, n: -1, error: (e as Error).message.replace(/\s+/g, ' ').slice(0, 160) };
  }
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const idDe = async (tabla: string): Promise<string | undefined> => {
    const { rows } = await c.query(
      'select id from datasets where workspace_id = $1 and name = $2 limit 1', [WS, tabla]);
    return rows[0]?.id as string | undefined;
  };
  const dsPart = await idDe(PARTICIONADA);
  const dsPlana = await idDe(PLANA);
  if (!dsPart || !dsPlana) {
    console.log(`\n⛔ faltan las tablas del gate. Corre antes:\n   npx dotenv -e .env.local -- npx tsx scripts/warehouse/p0-premisa-particion.ts\n`);
    process.exit(1);
  }

  const marca = Date.now().toString(36);
  const crea = async (nombre: string, datasetId: string): Promise<string> => {
    const { rows } = await c.query(
      `insert into policies (workspace_id, name, description, type, content, enabled)
       values ($1, $2, 'gate P·1', 'row_filter', $3, true) returning id`,
      [WS, nombre, JSON.stringify({ predicate: PREDICADO, expression: EXPRESION })]);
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

  console.log(`\n⭐⭐⭐ P·1 · la MISMA política (${PREDICADO}), dos tablas\n`);

  const creadas: string[] = [];
  try {
    // ── ① las referencias: las dos tablas se leen igual ──────────────────────
    console.log('── ① sin política — las dos tablas parten iguales');
    const refPart = await filas(PARTICIONADA);
    const refPlana = await filas(PLANA);
    check(`${PARTICIONADA} se lee`, refPart.ok, refPart.ok ? `${refPart.n} filas` : refPart.error);
    check(`${PLANA} se lee`, refPlana.ok, refPlana.ok ? `${refPlana.n} filas` : refPlana.error);
    check('⭐ parten con las MISMAS filas (la única variable es la partición)',
      refPart.ok && refPlana.ok && refPart.n === refPlana.n, `${refPart.n} vs ${refPlana.n}`);
    if (!refPart.ok || refPart.n < 2) {
      console.log('\n⛔ hace falta una tabla legible con al menos 2 filas.\n');
      process.exit(1);
    }

    // ── ② ⭐⭐⭐ sobre la PARTICIONADA: se sirve, y filtrada ──────────────────
    //
    // Es lo que S·3 no podía hacer. El filtro queda resuelto por la partición, no queda
    // residuo que el motor tendría que aplicar (y no aplicaría), así que la cara lo
    // sirve en vez de denegarlo.
    const idP = await crea(`p1_gate_part_${marca}`, dsPart);
    creadas.push(idP);
    console.log(`\n── ② ⭐⭐⭐ la política sobre la tabla PARTICIONADA por \`cliente_id\``);
    const conPart = await filas(PARTICIONADA);
    check('⭐ SE SIRVE (no deniega)', conPart.ok, conPart.ok ? `${conPart.n} filas` : conPart.error);
    check('⭐⭐ y viene FILTRADA — sólo la fila permitida',
      conPart.ok && conPart.n === 1, `${refPart.n} → ${conPart.n} (esperado 1)`);

    // ── ③ ⭐⭐ sobre la PLANA: deniega, como en S·3 ──────────────────────────
    //
    // El control que distingue. Si esto sirviera, lo que arregla el caso ② no sería la
    // partición y habría que volver a medir S·3.
    const idL = await crea(`p1_gate_plana_${marca}`, dsPlana);
    creadas.push(idL);
    console.log(`\n── ③ ⭐⭐ la MISMA política sobre la tabla SIN particionar`);
    const conPlana = await filas(PLANA);
    check('DENIEGA (queda residual que el motor no aplicaría)', !conPlana.ok,
      conPlana.ok ? `⛔ devolvió ${conPlana.n} filas — habría enseñado las prohibidas` : (conPlana.error ?? '').slice(0, 120));

    // ── ④ el control simétrico: retiradas, vuelven todas ─────────────────────
    for (const id of creadas.splice(0)) await borra(id);
    console.log('\n── ④ ⭐ retiradas las políticas — el control que evita el falso positivo');
    const finPart = await filas(PARTICIONADA);
    const finPlana = await filas(PLANA);
    check(`${PARTICIONADA}: vuelven TODAS`, finPart.ok && finPart.n === refPart.n, `${finPart.n} (esperado ${refPart.n})`);
    check(`${PLANA}: vuelve a leerse`, finPlana.ok && finPlana.n === refPlana.n, `${finPlana.n} (esperado ${refPlana.n})`);
  } finally {
    for (const id of creadas) { try { await borra(id); } catch { /* limpieza best-effort */ } }
    await c.end();
  }

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐⭐⭐ P·1 VERDE: particionar por la columna de política convierte una tabla que\n'
      + '   NO se podía servir en una tabla servida y filtrada — por el camino del producto.\n'
      + '   ⇒ La limitación de S·3 deja de ser un techo y pasa a ser un REQUISITO CONOCIDO.\n'
    : `\n⛔ P·1: ${fallos} comprobación(es).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
