#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c22-projection-gate.ts
//
// C2·2 · El gate de la proyección y de las tres preguntas.
//
//   ① el barrido agrega bien (eventos, ok/denegados, p95, actores distintos)
//   ② ⭐ el «no se sabe» SOBREVIVE al agregado — `sum` de NULLs es NULL, no 0
//   ③ ⭐ es IDEMPOTENTE — correrlo dos veces no duplica nada
//   ④ pregunta 1 · la tabla fría sale como muerta y la caliente NO
//   ⑤ pregunta 2 · el ranking y las superficies que la tocan
//   ⑥ pregunta 3 · la carga por consumidor, con los denegados
//   ⑦ la limpieza no deja rastro
//
// Siembra eventos SINTÉTICOS marcados y los borra al terminar. No depende de que
// el emisor esté encendido: prueba la PROYECCIÓN, no la puerta (eso es C2·1).
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/governance/c22-projection-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

const SURFACE = 'c22-gate';           // marca: todo lo sembrado la lleva
const REQ = `c22-${process.pid}`;

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C2·2 · GATE DE LA PROYECCIÓN ═══\n');

  const ds = await c.query(`select id, workspace_id, name from datasets order by created_at limit 2`);
  if (ds.rowCount! < 2) { console.log('(hacen falta 2 datasets)'); await c.end(); return; }
  const hot = ds.rows[0];
  const cold = ds.rows[1];
  const wsId = hot.workspace_id as string;
  console.log(`   caliente: ${hot.name} (${hot.id})`);
  console.log(`   fría:     ${cold.name} (${cold.id})\n`);

  const cleanup = async () => {
    await c.query(`delete from access_events where request_id like $1`, [`${REQ}%`]);
    await c.query(`delete from usage_daily where surface = $1`, [SURFACE]);
  };
  await cleanup(); // por si una corrida anterior murió a medias

  // ── siembra ───────────────────────────────────────────────────
  // 12 lecturas ok + 3 denegadas sobre la CALIENTE, en 2 días, 2 actores.
  // `duration_ms` escalonado para que el p95 sea comprobable.
  // `rows_returned` SIEMPRE NULL: es el caso real del grano por tabla.
  await c.query(
    `insert into access_events
       (occurred_at, workspace_id, actor_kind, actor_id, securable_kind, securable_id,
        operation, surface, engine, outcome, denied_reason, duration_ms, rows_returned, request_id)
     select
       now() - (g % 2) * interval '1 day',
       $1, 'user', case when g % 3 = 0 then 'ana' else 'luis' end, 'dataset', $2,
       'read', $3, 'duckdb',
       case when g > 12 then 'denied' else 'ok' end,
       case when g > 12 then 'cross-workspace' end,
       g * 10, null, $4
     from generate_series(1, 15) g`,
    [wsId, hot.id, SURFACE, REQ],
  );
  // 4 consultas a nivel de workspace, con filas SÍ conocidas (grano `query`).
  await c.query(
    `insert into access_events
       (occurred_at, workspace_id, actor_kind, actor_id, securable_kind, securable_id,
        operation, surface, engine, outcome, duration_ms, rows_returned, request_id)
     select now(), $1, 'agent', 'agente-1', 'workspace', $1, 'query', $2, 'duckdb', 'ok', 5, 100, $3
     from generate_series(1, 4)`,
    [wsId, SURFACE, REQ],
  );

  // ── ① el barrido ──────────────────────────────────────────────
  console.log('① El barrido');
  const run1 = await c.query(`select * from rebuild_usage_daily((current_date - 3)::date, current_date)`);
  ok('rebuild_usage_daily corre', `${run1.rows[0].days_processed} días · ${run1.rows[0].rows_upserted} filas`);

  const agg = await c.query(
    `select sum(events)::int ev, sum(ok_count)::int okc, sum(denied_count)::int dn,
            max(p95_duration_ms) p95, max(distinct_actors) act
       from usage_daily where surface = $1 and securable_kind='dataset' and securable_id = $2`,
    [SURFACE, hot.id]);
  const a = agg.rows[0];
  a.ev === 15 ? ok('15 eventos agregados') : ko('eventos mal', String(a.ev));
  a.okc === 12 && a.dn === 3 ? ok('12 ok · 3 denegados') : ko('ok/denegados mal', `${a.okc}/${a.dn}`);
  a.p95 != null && a.p95 > 0 ? ok('p95 calculado', `${a.p95} ms`) : ko('sin p95');
  a.act === 2 ? ok('2 actores distintos') : ko('actores mal', String(a.act));

  // ── ② el «no se sabe» ─────────────────────────────────────────
  console.log('\n② El «no se sabe» sobrevive al agregado');
  const nulls = await c.query(
    `select rows_sum from usage_daily
      where surface=$1 and securable_kind='dataset' and securable_id=$2 limit 1`, [SURFACE, hot.id]);
  nulls.rows[0].rows_sum === null
    ? ok('⭐ rows_sum es NULL, no 0', 'agregar NULLs no inventa un cero')
    : ko('rows_sum se convirtió en un número', String(nulls.rows[0].rows_sum));
  const known = await c.query(
    `select rows_sum::int from usage_daily
      where surface=$1 and operation='query' limit 1`, [SURFACE]);
  known.rows[0].rows_sum === 400
    ? ok('y cuando SÍ se sabe, suma (4 × 100)')
    : ko('la suma conocida está mal', String(known.rows[0].rows_sum));

  // ── ③ idempotencia ────────────────────────────────────────────
  console.log('\n③ Idempotencia');
  await c.query(`select * from rebuild_usage_daily((current_date - 3)::date, current_date)`);
  await c.query(`select * from rebuild_usage_daily((current_date - 3)::date, current_date)`);
  const again = await c.query(
    `select sum(events)::int ev from usage_daily
      where surface=$1 and securable_kind='dataset' and securable_id=$2`, [SURFACE, hot.id]);
  again.rows[0].ev === 15
    ? ok('⭐ tres barridos, los mismos 15 eventos', 'no duplica')
    : ko('el barrido duplicó', String(again.rows[0].ev));

  // ── ④ pregunta 1 ──────────────────────────────────────────────
  console.log('\n④ Pregunta 1 · ¿qué tablas no toca nadie?');
  const dead = await c.query(
    `select dataset_id from usage_dead_datasets where dataset_id = any($1::uuid[])`,
    [[hot.id, cold.id]]);
  const deadIds = dead.rows.map((r: any) => r.dataset_id);
  !deadIds.includes(hot.id) ? ok('la caliente NO aparece como muerta') : ko('la caliente sale como muerta');
  deadIds.includes(cold.id) ? ok('la fría SÍ aparece como muerta') : ko('la fría no aparece');
  const deadTotal = await c.query(`select count(*)::int n from usage_dead_datasets`);
  console.log(`   ℹ️  ${deadTotal.rows[0].n} datasets sin un solo acceso registrado en 30 días`);

  // ── ⑤ pregunta 2 ──────────────────────────────────────────────
  console.log('\n⑤ Pregunta 2 · ¿las más leídas, y por qué superficie?');
  const top = await c.query(`select * from usage_top_datasets where dataset_id = $1`, [hot.id]);
  if (top.rowCount === 1) {
    const t = top.rows[0];
    t.events === '15' || t.events === 15 ? ok('aparece en el ranking con sus 15') : ko('eventos del ranking', String(t.events));
    (t.surfaces ?? []).includes(SURFACE) ? ok('y dice POR QUÉ superficie', String(t.surfaces)) : ko('sin superficies', String(t.surfaces));
    t.denied_count === '3' || t.denied_count === 3 ? ok('los denegados viajan en el ranking') : ko('denegados', String(t.denied_count));
  } else ko('la caliente no está en usage_top_datasets');

  // ── ⑥ pregunta 3 ──────────────────────────────────────────────
  console.log('\n⑥ Pregunta 3 · ¿qué consumidor genera más carga?');
  const cons = await c.query(`select * from usage_by_consumer where surface = $1 order by events desc`, [SURFACE]);
  cons.rowCount! >= 2 ? ok(`${cons.rowCount} consumidores distinguidos`, cons.rows.map((r: any) => `${r.actor_kind}:${r.events}`).join(' · '))
                      : ko('no distinguió consumidores', String(cons.rowCount));
  const agent = cons.rows.find((r: any) => r.actor_kind === 'agent');
  agent && Number(agent.rows_sum) === 400 ? ok('el agente suma sus filas conocidas') : ko('rows_sum del agente', String(agent?.rows_sum));
  const user = cons.rows.find((r: any) => r.actor_kind === 'user');
  user && Number(user.denied_count) === 3 ? ok('⭐ los denegados salen por consumidor', 'la señal barata de C2·3') : ko('denegados por consumidor', String(user?.denied_count));

  // ── ⑦ limpieza ────────────────────────────────────────────────
  console.log('\n⑦ Limpieza');
  await cleanup();
  const left = await c.query(
    `select (select count(*) from access_events where request_id like $1)::int a,
            (select count(*) from usage_daily where surface = $2)::int u`, [`${REQ}%`, SURFACE]);
  left.rows[0].a === 0 && left.rows[0].u === 0
    ? ok('ni eventos ni proyección quedan')
    : ko('quedó rastro', `${left.rows[0].a} eventos · ${left.rows[0].u} filas`);

  await c.end();
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
