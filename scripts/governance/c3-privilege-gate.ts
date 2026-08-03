#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c3-privilege-gate.ts
//
// C3 · El gate de la cadena de privilegios — contra la BD VIVA.
//
//   ① las 5 tablas, la vista y los 3 triggers de tenencia
//   ② ⭐ el VOCABULARIO de TS y el CHECK de SQL siguen de acuerdo (los ~40, uno a uno)
//   ③ la cadena completa concede: principal → principal role → catalog role → grant
//   ④ ⭐ la HERENCIA: un grant en el catálogo alcanza al dataset
//   ⑤ ⭐ la IMPLICACIÓN sobrevive al viaje por la BD
//   ⑥ *_FULL_METADATA sigue SIN abrir el dato, con datos reales
//   ⑦ los tres cruces de inquilino, rechazados
//   ⑧ la puerta de escritura ataja lo que el CHECK no puede
//   ⑨ el ROLLBACK no deja rastro
//
// Correr:  npx dotenv -e .env.local -- npx tsx scripts/governance/c3-privilege-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import {
  decidePrivilege, effectivePrivileges, ALL_PRIVILEGES, type Grant,
} from '../../lib/governance/privilege';
import { assertGrantable } from '../../lib/governance/privilege-queries';
import type { SecurableRef } from '../../lib/governance/policy';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

async function mustReject(c: Client, label: string, sql: string, params: unknown[], pattern: RegExp) {
  await c.query('SAVEPOINT sp');
  try {
    await c.query(sql, params as never[]);
    await c.query('ROLLBACK TO SAVEPOINT sp');
    ko(label, 'NO falló');
  } catch (e) {
    await c.query('ROLLBACK TO SAVEPOINT sp');
    const m = (e as Error).message;
    pattern.test(m) ? ok(label, m.split('\n')[0]!.slice(0, 78)) : ko(label, `otra razón: ${m.slice(0, 90)}`);
  }
}

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C3 · GATE DE LA CADENA DE PRIVILEGIOS ═══\n');

  // ── ① ────────────────────────────────────────────────────────
  console.log('① El esquema');
  const s = await c.query(`
    select (select count(*) from information_schema.tables where table_schema='public'
              and table_name in ('principal_roles','principal_role_members','catalog_roles',
                                 'catalog_role_bindings','privilege_grants'))::int t,
           (to_regclass('public.principal_grants') is not null) v,
           (select count(*) from pg_trigger where tgname in
              ('privilege_grants_stamp','catalog_role_bindings_stamp','principal_role_members_stamp'))::int g`);
  const r = s.rows[0];
  r.t === 5 ? ok('las 5 tablas') : ko('faltan tablas', `${r.t}/5 — ¿migración 20261269 sin aplicar?`);
  if (r.t !== 5) { await c.end(); process.exit(1); }
  r.v ? ok('la vista principal_grants') : ko('falta la vista');
  r.g === 3 ? ok('los 3 triggers de tenencia') : ko('faltan triggers', `${r.g}/3`);

  const seed = await c.query(
    `select d.id ds, d.workspace_id ws, s.id sch, s.catalog_id cat
       from datasets d join schemas s on s.id = d.schema_id limit 1`);
  if (seed.rowCount === 0) { console.log('(sin cadena que probar)'); await c.end(); return; }
  const { ds: dsId, ws: wsId, sch: schId, cat: catId } = seed.rows[0];
  const otherWs = await c.query('select id from workspaces where id <> $1 limit 1', [wsId]);

  await c.query('BEGIN');

  // ── ② ────────────────────────────────────────────────────────
  console.log('\n② El vocabulario de TS pasa el CHECK de SQL, uno a uno');
  const cr0 = await c.query(
    `insert into catalog_roles (workspace_id, name, created_by) values ($1,'gate-vocab','c3-gate') returning id`, [wsId]);
  let rejected = 0;
  for (const p of ALL_PRIVILEGES) {
    try {
      await c.query(
        `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
         values ($1,$2,'workspace',$3,$4)`,
        [cr0.rows[0].id, p, wsId, wsId]);
      await c.query(`delete from privilege_grants where catalog_role_id=$1`, [cr0.rows[0].id]);
    } catch { rejected++; }
  }
  rejected === 0
    ? ok(`los ${ALL_PRIVILEGES.length} privilegios de TS son aceptados por SQL`, 'los dos lenguajes siguen de acuerdo')
    : ko(`${rejected} privilegios de TS rechazados por el CHECK`);

  // ── ③ la cadena ──────────────────────────────────────────────
  console.log('\n③ La cadena completa');
  const pr = await c.query(
    `insert into principal_roles (workspace_id, name, created_by) values ($1,'gate-equipo','c3-gate') returning id`, [wsId]);
  const cr = await c.query(
    `insert into catalog_roles (workspace_id, name, created_by) values ($1,'gate-lector','c3-gate') returning id`, [wsId]);
  await c.query(
    `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id)
     values ($1,'user','ana','00000000-0000-0000-0000-000000000000')`, [pr.rows[0].id]);
  await c.query(
    `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id)
     values ($1,$2,'00000000-0000-0000-0000-000000000000')`, [pr.rows[0].id, cr.rows[0].id]);
  // El grant va en el CATÁLOGO — la herencia tiene que llevarlo hasta el dataset.
  await c.query(
    `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
     values ($1,'CATALOG_MANAGE_METADATA','catalog',$2,'00000000-0000-0000-0000-000000000000')`,
    [cr.rows[0].id, catId]);

  const stamped = await c.query(
    `select workspace_id from privilege_grants where catalog_role_id=$1`, [cr.rows[0].id]);
  stamped.rows[0].workspace_id === wsId
    ? ok('el trigger estampó la tenencia', 'el llamante mandó ceros')
    : ko('workspace_id no estampado', String(stamped.rows[0].workspace_id));

  const view = await c.query(
    `select privilege, securable_kind, securable_id, catalog_role, principal_role
       from principal_grants where principal_id='ana' and workspace_id=$1`, [wsId]);
  view.rowCount === 1
    ? ok('la vista aplana la cadena entera', `${view.rows[0].principal_role} → ${view.rows[0].catalog_role} → ${view.rows[0].privilege}`)
    : ko('la vista no resolvió la cadena', String(view.rowCount));

  // ── ④ ⑤ ⑥ la decisión, con los datos reales ─────────────────
  const chain: SecurableRef[] = [
    { kind: 'workspace', id: wsId }, { kind: 'catalog', id: catId },
    { kind: 'schema', id: schId }, { kind: 'dataset', id: dsId },
  ];
  const grants: Grant[] = view.rows.map((v: any) => ({
    privilege: v.privilege, securable: { kind: v.securable_kind, id: v.securable_id },
    viaCatalogRole: v.catalog_role,
  }));

  console.log('\n④ La herencia, sobre la cadena real');
  const d1 = decidePrivilege(chain, grants, 'TABLE_LIST');
  d1.allowed && d1.inherited
    ? ok('un grant en el CATÁLOGO alcanza al dataset', `vía ${d1.grantedBy?.privilege}`)
    : ko('la herencia no llegó', JSON.stringify(d1));

  console.log('\n⑤ La implicación sobrevive al viaje por la BD');
  const d2 = decidePrivilege(chain, grants, 'TABLE_READ_PROPERTIES');
  d2.allowed
    ? ok('CATALOG_MANAGE_METADATA ⇒ TABLE_FULL_METADATA ⇒ TABLE_READ_PROPERTIES')
    : ko('la implicación transitiva se perdió');

  console.log('\n⑥ Y el dato sigue cerrado');
  const d3 = decidePrivilege(chain, grants, 'TABLE_READ_DATA');
  !d3.allowed
    ? ok('⭐ *_FULL_METADATA NO abre las filas', 'la confusión que filtra datos por accidente')
    : ko('¡la metadata abrió el dato!');
  const eff = effectivePrivileges(chain, grants);
  eff.has('TABLE_LIST') && !eff.has('TABLE_WRITE_DATA')
    ? ok(`${eff.size} privilegios efectivos, y ninguno de escritura de dato`)
    : ko('conjunto efectivo inesperado', [...eff].join(','));

  // ── ⑦ los cruces ─────────────────────────────────────────────
  console.log('\n⑦ Los cruces de inquilino');
  await mustReject(c, 'rechaza un grant sobre un securable ajeno',
    `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
     values ($1,'TABLE_READ_DATA','workspace',$2,$3)`,
    [cr.rows[0].id, otherWs.rowCount ? otherWs.rows[0].id : '00000000-0000-0000-0000-0000000000ff', wsId],
    otherWs.rowCount ? /cross-workspace/i : /no existe/i);
  await mustReject(c, 'rechaza un securable inexistente',
    `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
     values ($1,'TABLE_READ_DATA','dataset','00000000-0000-0000-0000-0000000000ff',$2)`,
    [cr.rows[0].id, wsId], /no existe/i);
  await mustReject(c, 'el CHECK rechaza un privilegio con forma de basura',
    `insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
     values ($1,'dame todo','workspace',$2,$3)`,
    [cr.rows[0].id, wsId, wsId], /check constraint/i);

  if (otherWs.rowCount) {
    const prAjeno = await c.query(
      `insert into principal_roles (workspace_id, name) values ($1,'gate-ajeno') returning id`, [otherWs.rows[0].id]);
    await mustReject(c, 'rechaza atar roles de workspaces distintos',
      `insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id) values ($1,$2,$3)`,
      [prAjeno.rows[0].id, cr.rows[0].id, wsId], /cross-workspace/i);
  }

  // ── ⑧ la puerta de escritura ─────────────────────────────────
  console.log('\n⑧ Lo que el CHECK no puede atajar y la puerta sí');
  try {
    assertGrantable('TABLE_CREATE', 'dataset');
    ko('dejó conceder TABLE_CREATE sobre un dataset', 'sería un permiso inerte que parece concedido');
  } catch (e) {
    ok('rechaza TABLE_CREATE sobre un dataset', (e as Error).message.slice(0, 70));
  }
  try {
    assertGrantable('TABLE_INVENTADO', 'dataset');
    ko('aceptó un privilegio inexistente');
  } catch { ok('rechaza un privilegio que no está en el vocabulario'); }

  // ── ⑨ ────────────────────────────────────────────────────────
  await c.query('ROLLBACK');
  const left = await c.query(
    `select (select count(*) from privilege_grants)::int g,
            (select count(*) from principal_roles)::int p,
            (select count(*) from catalog_roles)::int r`);
  const l = left.rows[0];
  l.g === 0 && l.p === 0 && l.r === 0
    ? ok('\n   el ROLLBACK no dejó ni una fila')
    : ko('\n   quedaron filas', JSON.stringify(l));

  await c.end();
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
