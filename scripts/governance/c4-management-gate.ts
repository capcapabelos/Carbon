#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// scripts/governance/c4-management-gate.ts
//
// C4 · El gate del plano de control, contra la BD viva y con TOKEN REAL.
//
// No simula la autenticación: pide un token a Keycloak con las credenciales del
// operador y lo pasa por el mismo `principalFromRequest` que la ruta — o sea,
// **se verifica la firma contra el JWKS de verdad**. Un gate que se saltara eso
// probaría todo menos la parte que decide quién eres.
//
//   ① inerte por defecto (sin la env-var, 404)
//   ② la spec OpenAPI se sirve, y SIN autenticar
//   ③ sin token → 401
//   ④ ⭐ con token pero SIN grants → 403 (fail-closed)
//   ⑤ con el grant, se puede crear… y lo creado se lee de vuelta
//   ⑥ ⭐ `workspace_id` del cuerpo se IGNORA — no se cruza inquilino desde fuera
//   ⑦ ⭐ `usage` no acepta escritura (405)
//   ⑧ un privilegio no concedible se rechaza ANTES de entrar en la tabla
//   ⑨ el intento denegado queda registrado
//   ⑩ limpieza
//
//   npx dotenv -e .env.local -- npx tsx scripts/governance/c4-management-gate.ts
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { NextRequest } from 'next/server';
import { GET, POST, DELETE } from '../../app/api/management/v1/[...path]/route';
import { flushAccessEvents, __resetEmitter } from '../../lib/governance/access-event';

let pass = 0;
let fail = 0;
const ok = (l: string, d = '') => { pass++; console.log(`   ✅ ${l}${d ? ` — ${d}` : ''}`); };
const ko = (l: string, d = '') => { fail++; console.log(`   ❌ ${l}${d ? ` — ${d}` : ''}`); };

const MARK = 'c4-gate';
const BASE = 'http://local.test/api/management/v1';

let TOKEN = '';

/** Llama al handler igual que lo llamaría Next. */
async function call(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  opts: { query?: Record<string, string>; body?: unknown; noAuth?: boolean } = {},
) {
  const url = new URL(`${BASE}/${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (!opts.noAuth) headers.authorization = `Bearer ${TOKEN}`;
  const req = new NextRequest(url, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const ctx = { params: Promise.resolve({ path: path.split('/') }) };
  const res = await (method === 'GET' ? GET : method === 'POST' ? POST : DELETE)(req, ctx as never);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* 204 */ }
  return { status: res.status, json };
}

async function main() {
  const conn = process.env.DATABASE_URL_DIRECT!;
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  console.log('═══ C4 · GATE DEL PLANO DE CONTROL ═══\n');

  const seed = await c.query(`select workspace_id ws from datasets limit 1`);
  if (seed.rowCount === 0) { console.log('(sin workspace)'); await c.end(); return; }
  const wsId = seed.rows[0].ws as string;

  const limpiar = async () => {
    await c.query(`delete from principal_roles where name like $1`, [`${MARK}%`]);
    await c.query(`delete from catalog_roles   where name like $1`, [`${MARK}%`]);
    await c.query(`delete from access_events   where actor_id = $1`, ['lakekeeper-operator']);
  };
  await limpiar();

  // ── ① ──────────────────────────────────────────────────────
  console.log('① Inerte por defecto');
  delete process.env.ENABLE_INDEX_MANAGEMENT_API;
  const off = await call('GET', 'principal-roles', { query: { workspace: wsId }, noAuth: true });
  off.status === 404 ? ok('sin la env-var, 404') : ko('respondió con la puerta apagada', String(off.status));

  process.env.ENABLE_INDEX_MANAGEMENT_API = 'true';
  process.env.ENABLE_ACCESS_EVENTS = 'true';
  __resetEmitter();

  // ── ② ──────────────────────────────────────────────────────
  console.log('\n② La spec');
  const spec = await call('GET', 'openapi.json', { noAuth: true });
  spec.status === 200 && spec.json?.openapi === '3.1.0'
    ? ok('OpenAPI 3.1 servida SIN autenticar', `${Object.keys(spec.json.paths).length} rutas`)
    : ko('la spec no se sirve', String(spec.status));

  // ── ③ ──────────────────────────────────────────────────────
  console.log('\n③ Sin token');
  const anon = await call('GET', 'principal-roles', { query: { workspace: wsId }, noAuth: true });
  anon.status === 401 ? ok('401') : ko('no exigió token', String(anon.status));

  // ── el token REAL ─────────────────────────────────────────
  const [cid, sec] = (process.env.LAKEHOUSE_CATALOG_CREDENTIAL ?? '').split(':');
  const t = await fetch(process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI!, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cid!, client_secret: sec!, scope: 'openid' }),
  });
  TOKEN = ((await t.json()) as any).access_token;
  console.log(`\n   token real de ${cid} obtenido`);

  // ── ④ ──────────────────────────────────────────────────────
  console.log('\n④ Con token, pero sin grants');
  const sinGrant = await call('POST', 'principal-roles', { query: { workspace: wsId }, body: { name: `${MARK}-x` } });
  sinGrant.status === 403
    ? ok('⭐ 403 — fail-closed', String(sinGrant.json?.error?.message).slice(0, 70))
    : ko('no negó sin permisos', String(sinGrant.status));

  // ── la cadena de C3 que da el permiso ─────────────────────
  const pr = await c.query(`insert into principal_roles (workspace_id, name) values ($1,$2) returning id`, [wsId, `${MARK}-admins`]);
  const cr = await c.query(`insert into catalog_roles   (workspace_id, name) values ($1,$2) returning id`, [wsId, `${MARK}-admin`]);
  await c.query(`insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id) values ($1,'service',$2,$3)`,
    [pr.rows[0].id, cid, wsId]);
  await c.query(`insert into catalog_role_bindings (principal_role_id, catalog_role_id, workspace_id) values ($1,$2,$3)`,
    [pr.rows[0].id, cr.rows[0].id, wsId]);
  await c.query(`insert into privilege_grants (catalog_role_id, privilege, securable_kind, securable_id, workspace_id)
                 values ($1,'WORKSPACE_MANAGE_ACCESS','workspace',$2,$3)`, [cr.rows[0].id, wsId, wsId]);

  // ── ⑤ ──────────────────────────────────────────────────────
  console.log('\n⑤ Con el grant');
  const creado = await call('POST', 'catalog-roles', { query: { workspace: wsId }, body: { name: `${MARK}-lectores`, description: 'creado por el gate' } });
  creado.status === 201 && creado.json?.item?.name === `${MARK}-lectores`
    ? ok('201 y devuelve lo creado', creado.json.item.id)
    : ko('no creó', `${creado.status} ${JSON.stringify(creado.json).slice(0, 80)}`);

  const lista = await call('GET', 'catalog-roles', { query: { workspace: wsId } });
  const encontrado = (lista.json?.items ?? []).some((i: any) => i.name === `${MARK}-lectores`);
  lista.status === 200 && encontrado ? ok('y se lee de vuelta') : ko('no aparece en la lista');

  // ── ⑥ ──────────────────────────────────────────────────────
  console.log('\n⑥ El cruce de inquilino desde el cuerpo');
  const otro = await c.query('select id from workspaces where id <> $1 limit 1', [wsId]);
  if (otro.rowCount) {
    const colado = await call('POST', 'catalog-roles', {
      query: { workspace: wsId },
      body: { name: `${MARK}-colado`, workspace_id: otro.rows[0].id },
    });
    const fila = await c.query(`select workspace_id from catalog_roles where name = $1`, [`${MARK}-colado`]);
    colado.status === 201 && fila.rows[0]?.workspace_id === wsId
      ? ok('⭐ `workspace_id` del cuerpo IGNORADO', 'manda la puerta, no el llamante')
      : ko('el cuerpo pudo elegir workspace', JSON.stringify(fila.rows[0]));
  } else console.log('   (sólo hay un workspace — no se puede probar)');

  // ── ⑦ ──────────────────────────────────────────────────────
  console.log('\n⑦ `usage` es de sólo lectura');
  const escUso = await call('POST', 'usage', { query: { workspace: wsId }, body: { events: 999 } });
  escUso.status === 405 ? ok('405 — un hecho no se autora') : ko('dejó escribir en usage', String(escUso.status));

  // ── ⑧ ──────────────────────────────────────────────────────
  console.log('\n⑧ El privilegio que no se puede conceder ahí');
  const malGrant = await call('POST', 'grants', {
    query: { workspace: wsId },
    body: { catalog_role_id: cr.rows[0].id, privilege: 'TABLE_CREATE', securable_kind: 'dataset', securable_id: wsId },
  });
  malGrant.status === 400 && /no se puede conceder/.test(String(malGrant.json?.error?.message))
    ? ok('⭐ rechazado ANTES de entrar en la tabla', 'sería un permiso inerte con aspecto de concedido')
    : ko('coló un grant inerte', `${malGrant.status}`);

  // ── ⑨ ──────────────────────────────────────────────────────
  console.log('\n⑨ El registro');
  await flushAccessEvents();
  const ev = await c.query(
    `select operation, outcome, denied_reason, surface from access_events
      where actor_id = $1 and surface = 'management-api' order by occurred_at`, [cid]);
  ev.rowCount! >= 5 ? ok(`${ev.rowCount} operaciones de control registradas`) : ko('faltan eventos', String(ev.rowCount));
  ev.rows.some((r: any) => r.outcome === 'denied')
    ? ok('⭐ el intento denegado también quedó')
    : ko('no se registró la denegación');
  ev.rows.some((r: any) => r.operation === 'ddl')
    ? ok('las mutaciones se registran como `ddl`')
    : ko('no hay ddl');

  // ── ⑩ ──────────────────────────────────────────────────────
  console.log('\n⑩ Limpieza');
  await c.query(`delete from catalog_roles where name like $1`, [`${MARK}%`]);
  await limpiar();
  const left = await c.query(
    `select (select count(*) from catalog_roles where name like $1)::int c,
            (select count(*) from principal_roles where name like $1)::int p`, [`${MARK}%`]);
  left.rows[0].c === 0 && left.rows[0].p === 0 ? ok('no queda rastro') : ko('quedó rastro', JSON.stringify(left.rows[0]));

  delete process.env.ENABLE_INDEX_MANAGEMENT_API;
  delete process.env.ENABLE_ACCESS_EVENTS;
  __resetEmitter();
  await c.end();
  console.log(`\n═══ ${pass} verdes · ${fail} rojos ═══`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error('❌', e.message); process.exit(1); });
