#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c21-door-gate.ts
//
// C2·1 · El gate de la puerta instrumentada.
//
// Comprueba lo que la instrumentación promete, contra la BD viva:
//   ① con la env-var APAGADA la puerta no emite nada (y es el estado por defecto)
//   ② el coste del camino apagado está por debajo del criterio de parada
//   ③ encendida, el evento ATERRIZA con la forma correcta
//   ④ el grano por tabla y el grano por consulta conviven (los dos de C2·1)
//   ⑤ un rechazo de gobernanza aterriza como `denied` con su razón
//   ⑥ la limpieza no deja rastro
//
// ⚠️ LO QUE ESTE GATE **NO** PRUEBA, y hay que decirlo: no ejercita un SELECT
// real del SQL Editor de punta a punta — eso exige ml-runner y duck-server vivos
// y es trabajo de `facade-smoke`. Aquí se prueba el camino de escritura del
// evento y su forma; que la puerta LLAME al emisor lo garantizan el tipado y los
// 301 tests de la suite, no esta sonda.
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/governance/c21-door-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import {
  recordAccessEvent,
  flushAccessEvents,
  accessEventStats,
  accessEventsEnabled,
  __resetEmitter,
} from '../../lib/governance/access-event';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

/** Marca de esta corrida, para poder borrar exactamente lo que se escribió. */
const RUN = `c21-gate-${process.pid}-${Math.floor(performance.now())}`;

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C2·1 · GATE DE LA PUERTA INSTRUMENTADA ═══\n');

  const seed = await c.query(
    `select d.id as dataset_id, d.workspace_id from datasets d limit 1`);
  if (seed.rowCount === 0) { console.log('(sin datasets)'); await c.end(); return; }
  const { dataset_id: dsId, workspace_id: wsId } = seed.rows[0];

  // ── ① ────────────────────────────────────────────────────────
  console.log('① El estado por defecto: INERTE');
  __resetEmitter();
  accessEventsEnabled() ? ko('la env-var está puesta — el default debe ser apagado')
                        : ok('ENABLE_ACCESS_EVENTS sin poner');
  for (let i = 0; i < 50; i++) {
    recordAccessEvent({
      workspaceId: wsId, actorKind: 'user', securable: { kind: 'dataset', id: dsId },
      operation: 'read', outcome: 'ok',
    });
  }
  accessEventStats().buffered === 0
    ? ok('50 llamadas y cero acumulado')
    : ko('acumuló con la puerta apagada', String(accessEventStats().buffered));

  // ── ② ────────────────────────────────────────────────────────
  console.log('\n② El coste del camino apagado (criterio de parada: < 5 ms de p95)');
  const N = 20_000;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    recordAccessEvent({
      workspaceId: wsId, actorKind: 'user', securable: { kind: 'dataset', id: dsId },
      operation: 'read', outcome: 'ok',
    });
  }
  const perCallUs = ((performance.now() - t0) / N) * 1000;
  perCallUs < 50
    ? ok(`${perCallUs.toFixed(2)} µs por llamada`, 'a cuatro órdenes de magnitud del criterio')
    : ko(`${perCallUs.toFixed(2)} µs por llamada — demasiado para el camino caliente`);

  // ── ③ y ④ ───────────────────────────────────────────────────
  console.log('\n③ Encendida: el evento aterriza con su forma');
  process.env.ENABLE_ACCESS_EVENTS = 'true';
  __resetEmitter();

  // El grano por CONSULTA (workspace) y el grano por TABLA (dataset) — los dos
  // que emite `runQuery`.
  recordAccessEvent({
    workspaceId: wsId, actorKind: 'user', actorId: 'gate-user',
    securable: { kind: 'workspace', id: wsId },
    operation: 'query', outcome: 'ok', surface: RUN, engine: 'duckdb',
    durationMs: 42, rowsReturned: 7, queryHash: 'deadbeef', requestId: RUN,
  });
  recordAccessEvent({
    workspaceId: wsId, actorKind: 'user', actorId: 'gate-user',
    securable: { kind: 'dataset', id: dsId },
    operation: 'read', outcome: 'ok', surface: RUN, engine: 'duckdb',
    queryHash: 'deadbeef', requestId: RUN,
  });
  recordAccessEvent({
    workspaceId: wsId, actorKind: 'user', actorId: 'gate-user',
    securable: { kind: 'workspace', id: wsId },
    operation: 'query', outcome: 'denied', surface: RUN,
    deniedReason: 'cross-workspace', queryHash: 'deadbeef', requestId: RUN,
  });

  const written = await flushAccessEvents();
  written === 3 ? ok('los 3 eventos se escribieron') : ko('no se escribieron los 3', `${written}`);

  const rows = await c.query(
    `select operation, outcome, securable_kind, securable_id, duration_ms, rows_returned,
            denied_reason, query_hash, engine, actor_kind, occurred_at
       from access_events where request_id = $1 order by operation, outcome`, [RUN]);
  rows.rowCount === 3 ? ok('las 3 filas están en la tabla') : ko('filas encontradas', String(rows.rowCount));

  const q = rows.rows.find((r: any) => r.operation === 'query' && r.outcome === 'ok');
  const rd = rows.rows.find((r: any) => r.operation === 'read');
  const dn = rows.rows.find((r: any) => r.outcome === 'denied');

  console.log('\n④ Los dos granos de C2·1');
  q && q.securable_kind === 'workspace' && q.duration_ms === 42 && q.rows_returned === '7'
    ? ok('grano CONSULTA: workspace + duración + filas', `engine=${q.engine}`)
    : ko('grano consulta mal', JSON.stringify(q));
  rd && rd.securable_kind === 'dataset' && rd.securable_id === dsId
    ? ok('grano TABLA: el dataset leído queda atribuido')
    : ko('grano tabla mal', JSON.stringify(rd));
  rd && rd.rows_returned === null
    ? ok('⭐ el grano por tabla deja rows_returned en NULL', '«no se sabe», no 0')
    : ko('rows_returned no es NULL en el grano por tabla', String(rd?.rows_returned));

  console.log('\n⑤ El rechazo de gobernanza');
  dn && dn.denied_reason === 'cross-workspace'
    ? ok('aterriza como `denied` con su razón', dn.denied_reason)
    : ko('el denegado no aterrizó bien', JSON.stringify(dn));

  // El reloj lo pone el servidor (R3): la fila tiene que traer occurred_at aunque
  // el emisor no lo mandara.
  q && q.occurred_at
    ? ok('occurred_at lo puso el SERVIDOR (R3)', new Date(q.occurred_at).toISOString())
    : ko('sin occurred_at');

  // ── ⑥ ────────────────────────────────────────────────────────
  console.log('\n⑥ Limpieza');
  await c.query('delete from access_events where request_id = $1', [RUN]);
  const left = await c.query('select count(*)::int n from access_events where request_id = $1', [RUN]);
  left.rows[0].n === 0 ? ok('no queda rastro de la corrida') : ko('quedaron filas', String(left.rows[0].n));

  delete process.env.ENABLE_ACCESS_EVENTS;
  __resetEmitter();

  await c.end();
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
