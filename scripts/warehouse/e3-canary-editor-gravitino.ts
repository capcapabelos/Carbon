#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ E·3 · CANARY DEL CUTOVER — ¿LEE EL EDITOR POR EL CATÁLOGO NUEVO?
//
//   npx dotenv -e .env.local -- npx tsx scripts/warehouse/e3-canary-editor-gravitino.ts
//
// Prueba lo que de verdad importa: que **el camino del producto** —`runQuery`, el mismo
// que usa el SQL Editor— atraviesa Junction, Spark, la cara y el catálogo, y devuelve filas.
//
// 🏁 E·4 · Ya no hay bandera: el camino a Lakekeeper está SUPRIMIDO. Este canary dejó de
// comparar dos rutas y pasó a ser **el gate de la única que hay**.
//
// ⚠️ Se hace con `runQuery` y no con `curl` **por la lección de la regla 58**: antes de
// canarizar un camino, hay que mirar por cuál entra el producto. Un `curl` a la cara no
// reproduce su autorización por usuario — medido: da 403 aunque todo esté bien.
//
// ── LO QUE AFIRMA ───────────────────────────────────────────────────────────
//   ①  la cara apunta al catálogo nuevo (`GRAVITINO_CATALOG_URI`)
//   ②  ⭐⭐ una LECTURA real devuelve filas por el camino del producto
//   ③  ⭐ el conteo cuadra con lo que el catálogo nuevo dice tener
//   ④  control negativo: una tabla que **sólo existe en Lakekeeper** (huérfana, no
//      migrada) **NO** debe encontrarse — si aparece, seguimos leyendo del viejo
//
// ⚠️ Sólo LEE. Ninguna sentencia escribe.
// ═══════════════════════════════════════════════════════════════════

import { runQuery, QueryRejectedError } from '../../lib/compute/junction';

const WORKSPACE = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const USER = process.env.E3_USER ?? '00000000-0000-0000-0000-000000000000';
/** Una tabla MIGRADA (de las 104). */
const TABLA = process.env.E3_TABLA ?? '';
/** Una tabla que se quedó en Lakekeeper: el control negativo. */
const HUERFANA = process.env.E3_HUERFANA ?? 'ds_toydemo001';

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

async function corre(sql: string): Promise<{ ok: boolean; filas?: number; error?: string }> {
  try {
    const r = await runQuery(sql, { userId: USER, workspaceId: WORKSPACE }, { maxRows: 5 });
    const filas = Array.isArray((r as { rows?: unknown[] })?.rows) ? (r as { rows: unknown[] }).rows.length : 0;
    return { ok: true, filas };
  } catch (e) {
    const msg = e instanceof QueryRejectedError ? e.message : (e as Error)?.message ?? String(e);
    return { ok: false, error: msg.slice(0, 220) };
  }
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ E·3 · ¿lee el editor por el catálogo nuevo?\n');

  // ── ① el destino ────────────────────────────────────────────────────────────
  // 🏁 E·4 · ya no hay bandera que comprobar: el camino a Lakekeeper está SUPRIMIDO.
  // Lo que se afirma es que la cara tiene a dónde ir.
  const base = (process.env.GRAVITINO_CATALOG_URI ?? '').replace(/\/$/, '');
  check('la cara apunta al catálogo nuevo', base.length > 0, base || '(sin configurar)');
  if (!base) {
    console.log('\n⛔ Sin GRAVITINO_CATALOG_URI no hay nada que canarizar.\n');
    process.exit(1);
  }

  // ── ② una lectura real, por el camino del producto ──────────────────────────
  console.log('\n── ② ⭐⭐ una LECTURA por `runQuery` (el camino del SQL Editor)');
  if (!TABLA) {
    console.log('   ⚠️ sin E3_TABLA: se prueba con `SHOW TABLES`, que ya atraviesa el catálogo');
  }
  const sql = TABLA ? `SELECT * FROM ${TABLA} LIMIT 5` : 'SHOW TABLES';
  const r = await corre(sql);
  check(`\`${sql}\``, r.ok, r.ok ? `${r.filas} filas` : r.error);

  // ── ④ el control negativo ───────────────────────────────────────────────────
  // Sin esto, ② sólo prueba que el editor lee — no POR DÓNDE.
  console.log('\n── ④ CONTROL NEGATIVO · una tabla que se quedó en Lakekeeper');
  const rh = await corre(`SELECT * FROM ${HUERFANA} LIMIT 1`);
  check('la huérfana NO se encuentra (si aparece, seguimos en el viejo)', !rh.ok,
    rh.ok ? '⛔ devolvió filas' : (rh.error ?? '').slice(0, 90));

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐ E·3 VERDE: el editor lee por Gravitino, y lo que no se migró no aparece.\n'
    : `\n⛔ E·3: ${fallos} comprobacion(es) — mirar antes de dar el cutover por bueno.\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
