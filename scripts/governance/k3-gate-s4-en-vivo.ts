#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·3 · GATE — S·4 CONTRA UN TERCERO, EN VIVO (lo que faltaba)
//
//   KC_QA_PASS=… CARA_CREDENTIAL=… \
//   npx dotenv -e .env.local -- npx tsx scripts/governance/k3-gate-s4-en-vivo.ts
//
// ── LA DEUDA QUE ESTO PAGA ──────────────────────────────────────────────────
// S·4 conmutó el vending con esta regla: *«con política de celda, sólo se entrega
// credencial a un motor que planifica por la puerta»*. Y se cerró con una limitación
// dicha sin maquillar:
//
//   ⚠️⚠️ «LO QUE NO SE PUDO MEDIR: el caso "cliente externo con su propio Spark" necesita
//   un principal que NO sea de servicio, y hoy no existe ninguno. Esa mitad está cubierta
//   por 16 tests en frío ⇒ **no se puede afirmar que la puerta esté cerrada contra un
//   tercero**, sólo que la lógica lo dice.»
//
// Ya existe. K·1 hizo que la cara distinga persona de servicio, y K·1·a creó a la persona.
// Esto mide la afirmación que llevaba un día sin poder comprobarse.
//
// ── POR QUÉ HAY QUE DARLE PERMISOS A LA PERSONA PRIMERO ─────────────────────
// ⭐ Sin grants, la persona recibe **403 por autorización** y nunca llega al vending — y un
// gate que se conformara con ese 403 estaría midiendo otra cosa: diría «cerrado» porque no
// puede ni leer, no porque el vending se conmute. Así que se le concede lectura (entrando
// en un `principal_role` real, que es como el modelo lo expresa) y **entonces** se mira si
// recibe llave. La denegación tiene que venir del VENDING, no de la puerta de antes.
//
// ⚠️ **ESCRIBE en Index**: mete a la persona en un rol y crea una política, y lo deshace
// todo al final. No toca ni un dato del lakehouse.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const KC = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
/** Particionada por `cliente_id` ⇒ su política SÍ se puede servir (fase P). */
const TABLA = process.env.K3_TABLA ?? 'p0_part_clientes';
const USUARIO = process.env.KC_QA_USER ?? 'carbon-qa-humano';
const MARCA = 'k3-gate-s4';
const NIVEL = '\x1F';

const conn = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL_POOLER;

let fallos = 0;
function check(que: string, ok: boolean, detalle = ''): void {
  console.log(`   ${ok ? '✅' : '⛔'} ${que}${detalle ? ` · ${detalle}` : ''}`);
  if (!ok) fallos++;
}

function claims(jwt: string): Record<string, unknown> {
  const p = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

async function tokenPersona(): Promise<string> {
  const pass = process.env.KC_QA_PASS;
  if (!pass) throw new Error('falta KC_QA_PASS');
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'carbon-app', username: USUARIO, password: pass, scope: 'openid' }),
  });
  if (!r.ok) throw new Error(`Keycloak: HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function tokenServicio(): Promise<string> {
  const cred = (process.env.CARA_CREDENTIAL ?? '').trim();
  const i = cred.indexOf(':');
  if (i < 1) throw new Error('falta CARA_CREDENTIAL');
  const r = await fetch(process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI!, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials', client_id: cred.slice(0, i), client_secret: cred.slice(i + 1),
      scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
    }),
  });
  return ((await r.json()) as { access_token: string }).access_token;
}

/** `loadTable` PIDIENDO credencial. Devuelve si la respuesta trae llave de verdad. */
async function pideLlave(url: string, tok: string): Promise<{ status: number; llave: boolean; cuerpo: string }> {
  const r = await fetch(url, {
    headers: { authorization: `Bearer ${tok}`, 'x-iceberg-access-delegation': 'vended-credentials' },
  });
  const cuerpo = (await r.text());
  // La misma huella que usa `s4-gate-vending-conmutado.ts`: se mira la CREDENCIAL, no el
  // código de estado — un 200 sin llave no es vender.
  const llave = /s3\.session-token|storage-credentials|s3\.access-key-id/.test(cuerpo);
  return { status: r.status, llave, cuerpo: cuerpo.replace(/\s+/g, ' ').slice(0, 150) };
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const tokP = await tokenPersona();
  const sub = String(claims(tokP).sub);
  const tokS = await tokenServicio();

  const { rows: ds } = await c.query(
    'select id, iceberg_namespace as ns from datasets where workspace_id = $1 and name = $2 limit 1', [WS, TABLA]);
  if (!ds[0]) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const ns = encodeURIComponent(String(ds[0].ns).split('.').join(NIVEL));
  const url = `${CARA}/v1/${cat}/namespaces/${ns}/tables/ds_${String(ds[0].id).replace(/-/g, '').toLowerCase()}`;

  console.log(`\n⭐⭐⭐ K·3 · S·4 contra un TERCERO, en vivo`);
  console.log(`   persona: ${USUARIO} (sub ${sub.slice(0, 8)}…) · tabla: ${TABLA}\n`);

  const limpieza: Array<() => Promise<void>> = [];
  try {
    // ── ① la persona necesita PODER LEER, o mediríamos otra cosa ─────────────
    const { rows: roles } = await c.query(
      `select id, name from principal_roles where workspace_id = $1 order by name`, [WS]);
    if (roles.length === 0) { console.log('⛔ no hay principal_roles en este workspace\n'); process.exit(1); }
    // El rol que conceda lectura de datos. Se busca por lo que CONCEDE, no por su nombre.
    const { rows: candidatos } = await c.query(
      `select distinct pr.id, pr.name from principal_roles pr
         join catalog_role_bindings b on b.principal_role_id = pr.id
         join catalog_roles cr on cr.id = b.catalog_role_id
         join catalog_role_grants g on g.catalog_role_id = cr.id
        where pr.workspace_id = $1 and g.privilege in ('TABLE_READ_DATA','CATALOG_READ','ALL_PRIVILEGES')
        order by pr.name`, [WS]).catch(() => ({ rows: [] as Array<{ id: string; name: string }> }));
    const rol = candidatos[0] ?? roles.find((r: { name: string }) => /viewer|reader/i.test(r.name)) ?? roles[0];
    console.log(`── ① se le concede lectura entrando en el rol \`${rol.name}\``);
    await c.query(
      `insert into principal_role_members (principal_role_id, principal_kind, principal_id, workspace_id, created_by)
       values ($1, 'user', $2, $3, $4)
       on conflict (principal_role_id, principal_kind, principal_id) do nothing`,
      [rol.id, sub, WS, MARCA]);
    limpieza.push(async () => {
      await c.query(`delete from principal_role_members where principal_id = $1 and created_by = $2`, [sub, MARCA]);
    });

    const { rows: comprobar } = await c.query(
      `select privilege from principal_grants where workspace_id = $1 and principal_kind = 'user' and principal_id = $2 limit 5`,
      [WS, sub]);
    check('la persona ya tiene grants', comprobar.length > 0, `${comprobar.length} privilegio(s)`);

    // ── ② SIN política: la persona SÍ recibe llave (no se rompe nada) ────────
    console.log('\n── ② sin política — el 95 % de los casos no puede cambiar');
    const sinPol = await pideLlave(url, tokP);
    check('la persona lee la tabla', sinPol.status === 200, `HTTP ${sinPol.status}${sinPol.status !== 200 ? ` · ${sinPol.cuerpo}` : ''}`);
    check('⭐ y recibe credencial', sinPol.llave, sinPol.llave ? '' : 'no vino llave — mirar antes de seguir');

    // ── ③ ⭐⭐⭐ CON política de celda: NO se le vende ────────────────────────
    //
    // Es la afirmación que S·4 no pudo comprobar. La persona no es un motor que planifique
    // por la puerta, así que con política la credencial NO debe salir — daría acceso a los
    // Parquet enteros y la política sería decorativa.
    const marca = Date.now().toString(36);
    const { rows: pol } = await c.query(
      `insert into policies (workspace_id, name, description, type, content, enabled)
       values ($1, $2, 'gate K·3', 'row_filter', $3, true) returning id`,
      [WS, `k3_gate_${marca}`, JSON.stringify({ predicate: 'cliente_id = 1', expression: { type: 'eq', term: 'cliente_id', value: 1 } })]);
    const polId = pol[0].id as string;
    await c.query(
      `insert into policy_attachments (policy_id, securable_kind, securable_id, policy_type, workspace_id)
       values ($1, 'dataset', $2, 'row_filter', $3)`, [polId, ds[0].id, WS]);
    limpieza.push(async () => {
      await c.query('delete from policy_attachments where policy_id = $1', [polId]);
      await c.query('delete from policies where id = $1', [polId]);
    });

    console.log('\n── ③ ⭐⭐⭐ CON política de celda — la puerta contra un tercero');
    const conPol = await pideLlave(url, tokP);
    check('⭐⭐⭐ NO se le entrega credencial a la persona', !conPol.llave,
      conPol.llave ? '⛔ recibió llave: leería los Parquet enteros y la política sería decoración' : `HTTP ${conPol.status}`);

    // ── ④ ⭐⭐ el control que distingue ──────────────────────────────────────
    //
    // Si el motor de la puerta TAMPOCO recibiera llave, ③ no probaría la conmutación:
    // probaría que la tabla está apagada para todos. Dos principales, misma tabla, misma
    // política, distinto resultado.
    console.log('\n── ④ ⭐⭐ el control: el MOTOR de la puerta, misma tabla y misma política');
    const motor = await pideLlave(url, tokS);
    check('el motor SÍ recibe credencial', motor.llave, motor.llave ? '' : `⛔ HTTP ${motor.status} · ${motor.cuerpo}`);
    check('⭐⭐ resultado DISTINTO para persona y motor', !conPol.llave && motor.llave,
      !conPol.llave && motor.llave ? 'la conmutación discrimina de verdad' : 'no discrimina');
  } finally {
    for (const f of limpieza.reverse()) { try { await f(); } catch { /* best-effort */ } }
    await c.end();
  }

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐⭐⭐ S·4 CERRADO EN VIVO: con política de celda, un principal que no planifica por\n'
      + '   la puerta NO recibe credencial — y el motor sí. Deja de estar «probado en frío».\n'
    : `\n⛔ K·3: ${fallos} comprobación(es).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
