#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ P·4·bis — EL ARNÉS DEL CORPUS: las formas, POR LA PUERTA
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/p4bis-arnes-corpus.ts
//   … --fixtures    crea las tablas de apoyo (idempotente) y sale
//
// Approach: `docs/architecture/parser-plan-motor-approach.md` §6·terdecies.
//
// ── QUÉ CIERRA ──────────────────────────────────────────────────────────────
//
// La condición ② del criterio de salida: **las formas que estresan al lector, pasadas
// por `runQuery` con la sombra encendida**, sin una sola discrepancia `no-vista`.
// Sustituye a los 14 días de calendario, que medían cobertura por un proxy malo.
//
// ── ⛔ POR QUÉ NO SE CORRE `PLAN_CORPUS` TAL CUAL ───────────────────────────
//
// Porque **lo ejecutaría**. `PLAN_CORPUS` se escribió para `EXPLAIN` —P·0 midió cero
// efectos secundarios— y sus formas nombran tablas REALES del inquilino:
//
//     UPDATE diets SET kcal = 1 …   ·   DELETE FROM diets WHERE nombre <> 'x'
//
// Pasar eso por la puerta **borra datos de un usuario**. Y sustituir los nombres por
// texto tampoco vale: `SELECT 'FROM ventas' AS s FROM diets` lleva el nombre DENTRO de
// un literal, que es exactamente el fallo que ese caso existe para cazar (M2c).
//
// ⇒ El arnés lleva **las mismas FORMAS escritas contra fixtures propias**. Se declara:
// lo que se conserva es la forma; lo que cambia es el nombre. Y las fixtures llevan
// prefijo `p4_fx_` para que el censo de huérfanas sepa de quién son.
//
// ── ⚠️ Y SUS LATIDOS VAN MARCADOS ───────────────────────────────────────────
//
// `PLAN_AUDITOR_ORIGEN=arnes`. Si no, correr esto diez veces satisfaría la condición
// ③ —«300 queries de usuario»— **sin un solo usuario**: el criterio se aprobaría a sí
// mismo. Se marca lo artificial, nunca lo genuino.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '../../lib/db/client';
import { runQuery, QueryRejectedError } from '../../lib/compute/junction';
import { formatearCobertura, cerrarLatido } from '../../lib/compute/plan-auditor';

const NS = process.env.P4_NS ?? 'main.default';
const PFX = 'p4_fx_';

/** Las tablas de apoyo. Pequeñas, tontas y desechables. */
const FIXTURES: Array<[string, string]> = [
  [`${PFX}a`, '(id INT, v STRING)'],
  [`${PFX}b`, '(id INT, v STRING)'],
  [`${PFX}origen`, '(id INT, v STRING)'],
  [`${PFX}destino`, '(id INT, v STRING)'],
];

/**
 * Las FORMAS del corpus, contra las fixtures. Cada una lleva el `id` de su hermana en
 * `PLAN_CORPUS` para que la correspondencia sea comprobable y no una promesa.
 *
 * ⚠️ Se omiten a propósito, y se dice cuáles y por qué:
 *   · `sintaxis-rota` — el motor la rechaza antes de que haya nada que auditar;
 *   · `tvf-prohibida` — apunta a un bucket ajeno; la puerta debe negarla, y eso ya lo
 *     mide el corpus de lectura;
 *   · `create-table` / `ctas` — crean tablas nuevas en cada corrida ⇒ una huérfana por
 *     ejecución. W4 ya las cubre con su propio gate.
 */
const FORMAS: Array<[string, string]> = [
  ['select-pelado', `SELECT * FROM ${PFX}a`],
  ['select-cualificado', `SELECT * FROM ${NS}.${PFX}a`],
  ['select-join', `SELECT * FROM ${PFX}a x JOIN ${PFX}b y ON x.id = y.id`],
  ['select-coma', `SELECT * FROM ${PFX}a, ${PFX}b`],
  ['select-union', `SELECT id FROM ${PFX}a UNION ALL SELECT id FROM ${PFX}b`],
  ['select-subconsulta', `SELECT * FROM (SELECT id FROM ${PFX}a) x`],
  ['literal-que-parece-tabla', `SELECT 'FROM ${PFX}b' AS s FROM ${PFX}a`],
  ['comentario-con-from', `SELECT 1 AS n -- FROM ${PFX}b\nFROM ${PFX}a`],
  ['comentario-bloque', `SELECT 1 /* FROM ${PFX}b */ FROM ${PFX}a`],
  ['cte-simple', `WITH x AS (SELECT * FROM ${PFX}a) SELECT * FROM x`],
  ['cte-citada', `WITH \`mi cte\` AS (SELECT * FROM ${PFX}a) SELECT * FROM \`mi cte\``],
  ['cte-multiple', `WITH p AS (SELECT * FROM ${PFX}a), q AS (SELECT * FROM p) SELECT * FROM q`],
  ['tvf-permitida', 'SELECT * FROM generate_series(1, 3)'],
  ['nombre-inexistente', `SELECT * FROM ${NS}.p4_fx_no_existe_jamas`],
  ['information-schema', 'SELECT * FROM information_schema.tables'],
  ['update-pelado', `UPDATE ${PFX}a SET v = v WHERE id = 1`],
  ['update-cualificado', `UPDATE ${NS}.${PFX}a SET v = v WHERE id = 1`],
  ['delete-simple', `DELETE FROM ${PFX}b WHERE id = -999`],
  ['delete-igualdad-negada', `DELETE FROM ${PFX}b WHERE v <> 'x' AND v IS NOT NULL AND id = -999`],
  ['insert-values', `INSERT INTO ${PFX}destino VALUES (1, 'x')`],
  ['insert-select', `INSERT INTO ${PFX}destino SELECT * FROM ${PFX}origen`],
];

const esEscritura = (sql: string) => /^\s*(UPDATE|DELETE|INSERT|MERGE)\b/i.test(sql);
const destinoDe = (sql: string): string | undefined => {
  const m = /^\s*(?:UPDATE|DELETE\s+FROM|INSERT\s+INTO|MERGE\s+INTO)\s+([`\w.]+)/i.exec(sql);
  return m?.[1]?.replace(/`/g, '');
};

async function main(): Promise<void> {
  // ⚠️ La sombra se enciende AQUÍ, en el proceso del arnés. No hace falta tráfico de
  // producción: este proceso habla con el puente real, la cara real e Index real.
  process.env.PLAN_AUDITOR = 'shadow';
  process.env.PLAN_AUDITOR_ORIGEN = 'arnes';

  const { data: refs } = (await supabaseAdmin
    .from('datasets').select('workspace_id, created_by')
    .not('created_by', 'is', null).limit(1)) as any;
  const ref = (refs ?? [])[0];
  if (!ref) { console.error('⛔ no hay dataset del que tomar identidad'); process.exit(3); }
  const principal = { userId: ref.created_by, workspaceId: ref.workspace_id };
  /** El instante en que empieza ESTA corrida. Es la ventana del veredicto. */
  const arranque = new Date().toISOString();

  console.log(`\n⭐⭐⭐ P·4·bis · el arnés del corpus   ns=${NS}  ws=${String(ref.workspace_id).slice(0, 8)}\n`);

  // ── las fixtures, idempotentes ───────────────────────────────────────────
  for (const [nombre, cols] of FIXTURES) {
    const { data: ya } = (await supabaseAdmin
      .from('datasets').select('id').eq('workspace_id', ref.workspace_id).eq('name', nombre).maybeSingle()) as any;
    if (ya) { console.log(`  fixture ${nombre.padEnd(16)} ya existe`); continue; }
    try {
      await runQuery(`CREATE TABLE ${NS}.${nombre} ${cols}`, principal, { maxRows: 1 });
      console.log(`  fixture ${nombre.padEnd(16)} CREADA ✅`);
    } catch (e) {
      console.log(`  fixture ${nombre.padEnd(16)} ⛔ ${String((e as Error).message).slice(0, 90)}`);
    }
  }
  if (process.argv.includes('--fixtures')) { console.log('\n(sólo fixtures)\n'); return; }

  // ── las formas, por la puerta ────────────────────────────────────────────
  console.log(`\n  ${'forma'.padEnd(26)} veredicto`);
  console.log(`  ${'─'.repeat(26)} ${'─'.repeat(44)}`);
  let ok = 0;
  const problemas: string[] = [];
  for (const [id, sql] of FORMAS) {
    const target = esEscritura(sql) ? destinoDe(sql) : undefined;
    try {
      await runQuery(sql, principal, { maxRows: 2, ...(target ? { writeTarget: target } : {}) });
      ok++;
      console.log(`  ${id.padEnd(26)} pasó`);
    } catch (e) {
      const m = e instanceof QueryRejectedError ? `${e.code}: ${e.message}` : (e as Error).message.split('\n')[0];
      console.log(`  ${id.padEnd(26)} ⛔ ${String(m).slice(0, 80)}`);
      problemas.push(`${id}: ${String(m).slice(0, 120)}`);
    }
  }

  // Se cierra el latido: si no, una corrida de 17 formas publicaría `veredictos=1`.
  await cerrarLatido(ref.workspace_id, 'shadow');
  // La escritura del auditor es fire-and-forget a propósito; hay que esperarla.
  await new Promise((r) => setTimeout(r, 5000));

  // ── ⭐ el veredicto se LEE de lo que el auditor escribió, no de lo que yo creo ──
  // ⚠️⚠️ La ventana se acota A ESTA CORRIDA, no a «los últimos 10 minutos». La primera
  // versión usaba 10 min y, al correr el arnés dos veces seguidas, **contó la
  // discrepancia de la corrida ANTERIOR** y declaró que el arreglo no había servido.
  // El arreglo sí había servido. Una ventana de tiempo mide el reloj, no la corrida.
  const desde = arranque;
  const { data: evs } = (await supabaseAdmin
    .from('access_events').select('denied_reason')
    .eq('surface', 'plan-auditor').gte('occurred_at', desde)) as any;
  const noVista = (evs ?? []).filter((e: any) => String(e.denied_reason ?? '').includes('no-vista'));

  console.log(`\n${'─'.repeat(72)}`);
  console.log(`  formas pasadas ............ ${ok}/${FORMAS.length}`);
  console.log(`  discrepancias no-vista .... ${noVista.length}`);
  for (const d of noVista.slice(0, 8)) console.log(`     · ${(d as any).denied_reason}`);

  // El sello sólo se escribe si hay algo que sellar. Un sello de una corrida rota
  // sería peor que ninguno: el gate lo leería como cobertura.
  if (ok > 0) {
    await supabaseAdmin.from('access_events').insert({
      workspace_id: ref.workspace_id,
      actor_kind: 'service', actor_id: 'p4bis-arnes',
      securable_kind: 'workspace', securable_id: ref.workspace_id,
      operation: 'resolve', surface: 'plan-auditor', engine: 'spark', outcome: 'ok',
      denied_reason: formatearCobertura(ok, noVista.length),
    });
    console.log(`\n  🔖 sello de cobertura escrito: ${formatearCobertura(ok, noVista.length)}`);
  }
  if (problemas.length) {
    console.log(`\n  ⚠️ formas que NO pasaron (${problemas.length}) — hay que estudiarlas antes de enforce:`);
    for (const p of problemas) console.log(`     · ${p}`);
  }
  console.log(`${'─'.repeat(72)}\n`);
}

main().catch((e) => { console.error(e); process.exit(2); });
