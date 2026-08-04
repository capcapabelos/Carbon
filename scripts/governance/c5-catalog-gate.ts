#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c5-catalog-gate.ts
//
// C5 · N·3a — el gate de la puerta del catálogo, contra la BD VIVA.
//
// Es el primer harness del pilar que ejercita los TRES conceptos a la vez:
// la cadena de roles de C3 decide, el registro de C2 anota, y el eje de
// securables de C1 es lo que hace que ambas cosas hablen del mismo objeto.
//
//   ① sin grants, NIEGA (fail-closed por defecto)
//   ② ⭐ con permiso de METADATA: loadTable sin delegación PERMITE…
//   ③ ⭐ …y CON delegación de credencial NIEGA — «ver el catálogo» ≠ «leer las filas»
//   ④ añadido TABLE_READ_DATA, la delegación pasa
//   ⑤ una tabla que no sabemos traducir NIEGA
//   ⑥ un lector NO puede commitear
//   ⑦ ⭐ el intento DENEGADO queda registrado en access_events
//   ⑧ la limpieza no deja rastro
//
// ⚠️ Los grants se CREAN de verdad (no en una transacción): el lector real va
// por PostgREST, en otra conexión, y no vería filas sin commitear. Todo lleva la
// marca `c5-gate` y se borra en un `finally`.
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c5-catalog-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { authorizeCatalogRequest } from '../../lib/governance/catalog-authz';
import { flushAccessEvents, __resetEmitter } from '../../lib/governance/access-event';
import type { PrincipalRef } from '../../lib/governance/privilege';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

const MARK = 'c5-gate';
const REQ = `${MARK}-${process.pid}`;
const PRINCIPAL: PrincipalRef = { kind: 'service', id: `${MARK}-motor` };

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C5 · GATE DE LA PUERTA DEL CATÁLOGO ═══\n');

  const seed = await c.query(
    `select d.id ds, d.workspace_id ws, s.catalog_id cat
       from datasets d join schemas s on s.id = d.schema_id limit 1`);
  if (seed.rowCount === 0) { console.log('(sin cadena que probar)'); await c.end(); return; }
  const { ds: dsId, ws: wsId, cat: catId } = seed.rows[0];
  const tableName = `ds_${String(dsId).replace(/-/g, '')}`;
  console.log(`   dataset  : ${dsId}\n   tabla    : ${tableName}\n   catálogo : ${catId}\n`);

  const limpiar = async () => {
    await c.query(`delete from principal_roles where name like $1`, [`${MARK}%`]);
    await c.query(`delete from catalog_roles   where name like $1`, [`${MARK}%`]);
    await c.query(`delete from access_events   where request_id like $1`, [`${MARK}%`]);
  };
  await limpiar();

  process.env.ENABLE_ACCESS_EVENTS = 'true';
  __resetEmitter();

  const ask = (op: Parameters<typeof authorizeCatalogRequest>[0]['operation'], extra: Record<string, unknown> = {}) =>
    authorizeCatalogRequest({
      principal: PRINCIPAL, workspaceId: wsId, operation: op,
      table: tableName, engine: 'trino', requestId: REQ, ...extra,
    });

  try {
    // ── ① ──────────────────────────────────────────────────────
    console.log('① Sin grants');
    const d0 = await ask('loadTable');
    !d0.allowed && d0.reason === 'no-privilege'
      ? ok('NIEGA por defecto', `falta ${d0.missing}`)
      : ko('no negó sin grants', JSON.stringify(d0));

    // ── la cadena de C3, creada de verdad ──────────────────────
    const pr = await c.query(
      `insert into principal_roles (workspace_id, name, created_by) values ($1,$2,'c5-gate') returning id`,
      [wsId, `${MARK}-rol`]);
    const cr = await c.query(
      `insert into catalog_roles (workspace_id, name, created_by) values ($1,$2,'c5-gate') returning id`,
      [wsId, `${MARK}-lector`]);
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id)
       values ($1,$2,$3,$4)`, [pr.rows[0].id, PRINCIPAL.kind, PRINCIPAL.id, wsId]);
    await c.query(
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id)
       values ($1,$2,$3)`, [pr.rows[0].id, cr.rows[0].id, wsId]);
    // Grant de METADATA, en el CATÁLOGO: la herencia tiene que bajarlo al dataset.
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
       values ($1,'CATALOG_MANAGE_METADATA','catalog',$2,$3)`, [cr.rows[0].id, catId, wsId]);

    // ── ② ──────────────────────────────────────────────────────
    console.log('\n② Con permiso de METADATA, heredado del catálogo');
    const d1 = await ask('loadTable');
    d1.allowed
      ? ok('loadTable SIN delegación pasa', `vía ${d1.grantedBy}`)
      : ko('debería pasar', JSON.stringify(d1));

    // ── ③ el corazón ───────────────────────────────────────────
    console.log('\n③ Y la misma petición PIDIENDO LA LLAVE del almacenamiento');
    const d2 = await ask('loadTable', { delegatesCredentials: true });
    !d2.allowed && d2.missing === 'TABLE_READ_DATA'
      ? ok('⭐ NIEGA — «ver el catálogo» no es «leer las filas»', `falta ${d2.missing}`)
      : ko('la delegación coló sin permiso sobre el dato', JSON.stringify(d2));

    // ── ④ ──────────────────────────────────────────────────────
    console.log('\n④ Añadiendo el permiso sobre el DATO');
    await c.query(
      `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
       values ($1,'TABLE_READ_DATA','dataset',$2,$3)`, [cr.rows[0].id, dsId, wsId]);
    const d3 = await ask('loadTable', { delegatesCredentials: true });
    d3.allowed ? ok('ahora sí se entrega la credencial') : ko('sigue negando', JSON.stringify(d3));

    // ── ⑤ ──────────────────────────────────────────────────────
    console.log('\n⑤ Una tabla que no sabemos traducir');
    const d4 = await ask('loadTable', { table: 'clientes' });
    !d4.allowed && d4.reason === 'unknown-table'
      ? ok('NIEGA lo que no sabe gobernar', d4.reason)
      : ko('no negó una tabla desconocida', JSON.stringify(d4));

    // ── ⑥ ──────────────────────────────────────────────────────
    console.log('\n⑥ El lector intenta commitear');
    const d5 = await ask('updateTable');
    !d5.allowed && d5.missing === 'TABLE_WRITE_DATA'
      ? ok('NIEGA el commit a quien sólo lee', `falta ${d5.missing}`)
      : ko('dejó commitear a un lector', JSON.stringify(d5));

    // ── ⑦ ──────────────────────────────────────────────────────
    console.log('\n⑦ El registro (C2 enganchado a la decisión)');
    await flushAccessEvents();
    const ev = await c.query(
      `select operation, outcome, denied_reason, securable_kind, surface, engine
         from access_events where request_id = $1 order by occurred_at`, [REQ]);
    ev.rowCount! >= 6
      ? ok(`${ev.rowCount} intentos registrados`, 'permitidos y denegados')
      : ko('faltan eventos', String(ev.rowCount));
    const den = ev.rows.filter((r: any) => r.outcome === 'denied');
    den.length >= 4
      ? ok('⭐ los DENEGADOS quedan con su razón', den.map((r: any) => r.denied_reason).join(' · ').slice(0, 90))
      : ko('los denegados no se registraron', String(den.length));
    ev.rows.every((r: any) => r.surface === 'iceberg-rest' && r.engine === 'trino')
      ? ok('y dicen por qué puerta y con qué motor')
      : ko('la procedencia del evento se perdió');

  } finally {
    console.log('\n⑧ Limpieza');
    await limpiar();
    // ⚠️ Cuenta SU rastro, no el de la tabla. Contar `privilege_grants` entera
    // era medir el sistema en vez de la sonda: el día que existan grants de
    // verdad —el paso ② del runbook— el gate se pondría rojo sin que nada esté
    // mal. Es la misma trampa que un trinquete a cero que mide el repo.
    const left = await c.query(
      `select (select count(*) from privilege_grants pg
                 join catalog_roles cr on cr.id = pg.catalog_role_id
                where cr.name like $1)::int g,
              (select count(*) from access_events where request_id like $1)::int e`, [`${MARK}%`]);
    left.rows[0].g === 0 && left.rows[0].e === 0
      ? ok('no queda rastro')
      : ko('quedó rastro', JSON.stringify(left.rows[0]));
    delete process.env.ENABLE_ACCESS_EVENTS;
    __resetEmitter();
    await c.end();
  }

  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
