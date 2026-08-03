#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/access-event-gate.ts
//
// C2·0 · El gate del hecho de uso — contra la BD VIVA.
//
// Las dos mitades puras del emisor ya están probadas sin infraestructura
// (lib/governance/access-event.test.ts, 15 casos). Aquí se comprueba lo que
// sólo se puede comprobar contra Postgres:
//
//   ① las dos tablas existen, y `access_events` está PARTICIONADA
//   ② una fila del mes en curso aterriza en la partición del MES
//   ③ ⭐ una fecha sin partición cae en la DEFAULT y NO falla  ← la red de R1
//   ④ el vocabulario está acotado (los CHECK rechazan lo que no es)
//   ⑤ ⭐ NO hay claves ajenas: un evento sobrevive a lo que referencia
//   ⑥ RLS activada en las dos
//   ⑦ el emisor nace INERTE
//
// Todo dentro de UNA transacción que termina en ROLLBACK.
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/governance/access-event-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { accessEventsEnabled, fingerprintQuery } from '../../lib/governance/access-event';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function mustReject(c: Client, label: string, sql: string, params: unknown[], pattern: RegExp) {
  await c.query('SAVEPOINT sp');
  try {
    await c.query(sql, params as never[]);
    await c.query('ROLLBACK TO SAVEPOINT sp');
    ko(label, 'NO falló — la guarda no aplica');
  } catch (e) {
    await c.query('ROLLBACK TO SAVEPOINT sp');
    const m = (e as Error).message;
    pattern.test(m) ? ok(label, m.split('\n')[0]!.slice(0, 80)) : ko(label, `otra razón: ${m.slice(0, 100)}`);
  }
}

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C2·0 · GATE DEL HECHO DE USO ═══\n');

  // ── ① ────────────────────────────────────────────────────────
  console.log('① Las tablas y el particionado');
  const s = await c.query(`
    select
      (select count(*) from information_schema.tables
        where table_schema='public' and table_name in ('access_events','usage_daily'))::int as tablas,
      (select count(*) from pg_partitioned_table where partrelid='public.access_events'::regclass)::int as particionada,
      (select count(*) from pg_inherits where inhparent='public.access_events'::regclass)::int as particiones,
      (to_regclass('public.access_events_default') is not null) as tiene_default`);
  const r = s.rows[0];
  r.tablas === 2 ? ok('las 2 tablas existen') : ko('faltan tablas', `${r.tablas}/2 — ¿migración 20261267 sin aplicar?`);
  if (r.tablas !== 2) { await c.end(); process.exit(1); }
  r.particionada === 1 ? ok('access_events está particionada por rango') : ko('NO está particionada');
  r.particiones >= 4 ? ok(`${r.particiones} particiones (3 meses + default)`) : ko('faltan particiones', String(r.particiones));
  r.tiene_default ? ok('la partición DEFAULT existe — la red de R1') : ko('falta la partición DEFAULT');

  const ws = await c.query('select id from workspaces limit 1');
  const ds = await c.query('select id from datasets limit 1');
  if (ws.rowCount === 0 || ds.rowCount === 0) { console.log('\n(sin workspace/dataset — nada que probar)'); await c.end(); return; }
  const wsId = ws.rows[0].id as string;
  const dsId = ds.rows[0].id as string;

  await c.query('BEGIN');

  const insert = (extra = '', vals: unknown[] = []) => c.query(
    `insert into access_events
       (workspace_id, actor_kind, actor_id, securable_kind, securable_id, operation, surface, engine, outcome${extra ? ', ' + extra.split(':')[0] : ''})
     values ($1,'service','gate','dataset',$2,'read','gate','node','ok'${extra ? ', ' + extra.split(':')[1] : ''})
     returning tableoid::regclass::text as part`,
    [wsId, dsId, ...vals] as never[],
  );

  // ── ② ────────────────────────────────────────────────────────
  console.log('\n② El enrutado a la partición del mes');
  const now = await insert();
  const expected = `access_events_${new Date().toISOString().slice(0, 7).replace('-', '_')}`;
  now.rows[0].part === expected
    ? ok('la fila del mes en curso va a su partición', now.rows[0].part)
    : ko('partición inesperada', `${now.rows[0].part} ≠ ${expected}`);

  // ── ③ ────────────────────────────────────────────────────────
  console.log('\n③ La red: una fecha SIN partición no puede romper la escritura');
  try {
    const far = await c.query(
      `insert into access_events (occurred_at, workspace_id, actor_kind, securable_kind, securable_id, operation, outcome)
       values (now() + interval '5 years', $1,'service','dataset',$2,'read','ok')
       returning tableoid::regclass::text as part`,
      [wsId, dsId],
    );
    far.rows[0].part === 'access_events_default'
      ? ok('cae en la DEFAULT en vez de fallar', far.rows[0].part)
      : ko('fue a otra partición', far.rows[0].part);
  } catch (e) {
    ko('la escritura FALLÓ sin partición — R1 rota', (e as Error).message.slice(0, 90));
  }

  // ── ④ ────────────────────────────────────────────────────────
  console.log('\n④ El vocabulario, acotado');
  await mustReject(c, 'rechaza un `operation` inventado',
    `insert into access_events (workspace_id, actor_kind, securable_kind, securable_id, operation, outcome)
     values ($1,'service','dataset',$2,'telepatia','ok')`, [wsId, dsId], /check constraint/i);
  await mustReject(c, 'rechaza un `outcome` inventado',
    `insert into access_events (workspace_id, actor_kind, securable_kind, securable_id, operation, outcome)
     values ($1,'service','dataset',$2,'read','regular')`, [wsId, dsId], /check constraint/i);
  await mustReject(c, 'rechaza un `securable_kind` fuera del vocabulario de C1',
    `insert into access_events (workspace_id, actor_kind, securable_kind, securable_id, operation, outcome)
     values ($1,'service','tabla',$2,'read','ok')`, [wsId, dsId], /check constraint/i);

  // ── ⑤ ────────────────────────────────────────────────────────
  console.log('\n⑤ Sin claves ajenas: la evidencia sobrevive a lo que referencia');
  try {
    await c.query(
      `insert into access_events (workspace_id, actor_kind, securable_kind, securable_id, operation, outcome, policy_id, txn_id)
       values ($1,'service','dataset',$2,'read','denied',
               '00000000-0000-0000-0000-0000000000aa','00000000-0000-0000-0000-0000000000bb')`,
      [wsId, dsId],
    );
    ok('acepta policy_id/txn_id ya inexistentes', 'un CASCADE aquí borraría pruebas');
  } catch (e) {
    ko('hay una FK donde no debería', (e as Error).message.slice(0, 90));
  }
  const fks = await c.query(
    `select count(*)::int n from pg_constraint
      where conrelid='public.access_events'::regclass and contype='f'`);
  fks.rows[0].n === 0 ? ok('cero claves ajenas declaradas') : ko('hay FKs', String(fks.rows[0].n));

  // ── ⑥ ────────────────────────────────────────────────────────
  console.log('\n⑥ RLS');
  const rls = await c.query(
    `select relname, relrowsecurity from pg_class
      where relname in ('access_events','usage_daily') and relnamespace='public'::regnamespace`);
  for (const row of rls.rows) {
    row.relrowsecurity ? ok(`RLS activa en ${row.relname}`) : ko(`RLS APAGADA en ${row.relname}`);
  }

  await c.query('ROLLBACK');
  const left = await c.query('select count(*)::int n from access_events');
  left.rows[0].n === 0 ? ok('\n   el ROLLBACK no dejó ni una fila') : ko('\n   quedaron filas', String(left.rows[0].n));

  // ── ⑦ ────────────────────────────────────────────────────────
  console.log('\n⑦ El emisor');
  accessEventsEnabled()
    ? ko('el emisor está ENCENDIDO — C2·0 debe nacer inerte')
    : ok('nace INERTE (ENABLE_ACCESS_EVENTS sin poner)');
  /^[0-9a-f]{32}$/.test(fingerprintQuery("select 1 where x='pii'"))
    ? ok('la huella de consulta responde')
    : ko('la huella no tiene la forma esperada');

  await c.end();
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
