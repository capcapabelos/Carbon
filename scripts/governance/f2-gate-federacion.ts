#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ F·2 · GATE — ¿le aplica a una PERSONA todo lo que hemos construido?
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… KC_QA_PASS=… \
//   npx dotenv -e .env.local -- npx tsx scripts/governance/f2-gate-federacion.ts
//
// ── LA PREGUNTA ─────────────────────────────────────────────────────────────
// Todo el frente de gobierno —política en el plan, vending conmutado, partición por la
// columna, grants derivados de la membresía— se construyó **sin que ninguna persona pudiera
// ejercerlo**: el catálogo sólo hablaba con servicios. K·1 trajo a la persona; F·1 le dio la
// identidad de Clerk. Esto mide si con eso **le aplica**.
//
// ── EL CONTROL, Y POR QUÉ ES ÉSTE ───────────────────────────────────────────
// **El mismo usuario de Keycloak, con y sin identidad federada.** Una sola variable:
//
//   sin `clerk_user_id`  → es alguien del realm que no está en ninguna membresía ⇒ NO lee
//   con `clerk_user_id`  → ES un miembro del workspace, y sus grants le alcanzan ⇒ SÍ lee
//
// Sin la primera mitad, un «sí lee» no probaría la federación: probaría que la tabla está
// abierta. Es la regla 80 —dos estados, misma petición, distinto resultado— aplicada a la
// identidad en vez de a la política.
//
// ⚠️ **ESCRIBE en Keycloak**: pone y quita el atributo `clerk_user_id` del usuario de QA.
// ⚠️ Durante la ventana de la medición ese usuario **actúa como el miembro cuyo id se le
// presta**. Es un entorno de desarrollo y dura segundos, pero conviene saberlo: se limpia
// en el `finally`, incluso si el gate falla.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';

const KC = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const USUARIO = process.env.KC_QA_USER ?? 'carbon-qa-humano';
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

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER, p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: u, password: p }),
  });
  if (!r.ok) throw new Error(`admin de Keycloak: HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function tokenPersona(): Promise<string> {
  const pass = process.env.KC_QA_PASS;
  if (!pass) throw new Error('falta KC_QA_PASS');
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'carbon-app', username: USUARIO, password: pass, scope: 'openid' }),
  });
  if (!r.ok) throw new Error(`token de persona: HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  if (!conn) throw new Error('falta DATABASE_URL_DIRECT / DATABASE_URL_POOLER');
  const c = new Client({ connectionString: conn, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const admin = await tokenAdmin();
  const AH = { authorization: `Bearer ${admin}`, 'content-type': 'application/json' };

  // El miembro cuya identidad se toma prestada: uno REAL, con grants derivados de su
  // membresía. Se elige el de mayor rol para que «no leer» no pueda achacarse a su rol.
  const { rows: miembros } = await c.query(
    `select user_id, role from workspace_members where workspace_id = $1
      order by case role when 'owner' then 0 when 'admin' then 1 else 2 end limit 1`, [WS]);
  if (!miembros[0]) { console.log('\n⛔ no hay miembros en el workspace\n'); process.exit(1); }
  const miembro = miembros[0].user_id as string;

  const { rows: ds } = await c.query(
    'select id, iceberg_namespace as ns from datasets where workspace_id = $1 and name = $2 limit 1', [WS, TABLA]);
  if (!ds[0]) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const ns = encodeURIComponent(String(ds[0].ns).split('.').join(NIVEL));
  const url = `${CARA}/v1/${cat}/namespaces/${ns}/tables/ds_${String(ds[0].id).replace(/-/g, '').toLowerCase()}`;

  const usuarios = (await (await fetch(`${KC}/admin/realms/${REALM}/users?username=${USUARIO}&exact=true`, { headers: AH })).json()) as Array<{ id: string; attributes?: Record<string, string[]> }>;
  const uid = usuarios[0]?.id;
  if (!uid) { console.log(`\n⛔ no existe el usuario ${USUARIO} en Keycloak\n`); process.exit(1); }

  // ⛔⛔ EL `PUT` DE KEYCLOAK **REEMPLAZA** EL USUARIO, NO LO PARCHEA.
  //
  // La primera versión de esto mandaba sólo `{attributes: …}` — y eso borró el email y el
  // nombre del usuario, que quedó con acciones pendientes. Síntoma: el token dejó de
  // emitirse con `invalid_grant: Account is not fully set up`, que **no se parece en nada**
  // a «le has borrado el perfil». Se persiguió en el sitio equivocado hasta reproducirlo a
  // mano contra el endpoint de token.
  //
  // ⇒ Se LEE el usuario entero, se cambia sólo el atributo y se devuelve completo.
  const ponAtributo = async (valor: string | null): Promise<void> => {
    const actual = (await (await fetch(`${KC}/admin/realms/${REALM}/users/${uid}`, { headers: AH })).json()) as Record<string, unknown>;
    const attrs = { ...((actual.attributes as Record<string, string[]>) ?? {}) };
    if (valor) attrs.clerk_user_id = [valor];
    else delete attrs.clerk_user_id;
    const r = await fetch(`${KC}/admin/realms/${REALM}/users/${uid}`, {
      method: 'PUT', headers: AH,
      body: JSON.stringify({ ...actual, attributes: attrs }),
    });
    if (!r.ok) throw new Error(`no se pudo actualizar el atributo: HTTP ${r.status}`);
  };

  console.log(`\n⭐⭐⭐ F·2 · ¿le aplica el gobierno a una PERSONA?`);
  console.log(`   usuario de Keycloak: ${USUARIO} · miembro prestado: ${miembro} (${miembros[0].role})\n`);

  try {
    // ── ① SIN identidad federada: no es nadie conocido ───────────────────────
    await ponAtributo(null);
    const t1 = await tokenPersona();
    const c1 = claims(t1);
    console.log('── ① sin `clerk_user_id` — alguien del realm que no está en ninguna membresía');
    console.log(`   el token trae clerk_user_id: ${c1.clerk_user_id ?? '(no)'}`);
    const r1 = await fetch(url, { headers: { authorization: `Bearer ${t1}` } });
    check('NO puede leer la tabla', r1.status !== 200, `HTTP ${r1.status}`);

    // ── ② CON identidad federada: ES un miembro ──────────────────────────────
    await ponAtributo(miembro);
    const t2 = await tokenPersona();
    const c2 = claims(t2);
    console.log('\n── ② ⭐⭐⭐ con `clerk_user_id` — la MISMA persona, ahora federada');
    check('el claim viaja en el token', c2.clerk_user_id === miembro, String(c2.clerk_user_id ?? '(no)'));
    const r2 = await fetch(url, { headers: { authorization: `Bearer ${t2}` } });
    check('⭐⭐⭐ AHORA SÍ lee la tabla — su membresía le alcanza', r2.status === 200,
      `HTTP ${r2.status}${r2.status !== 200 ? ` · ${(await r2.text()).replace(/\s+/g, ' ').slice(0, 140)}` : ''}`);

    // ── ③ el control simétrico ───────────────────────────────────────────────
    //
    // Retirar la federación tiene que devolverla a no poder. Si siguiera leyendo, lo que
    // concede no sería la identidad —sería cualquier otra cosa que no controlamos.
    await ponAtributo(null);
    const t3 = await tokenPersona();
    const r3 = await fetch(url, { headers: { authorization: `Bearer ${t3}` } });
    console.log('\n── ③ ⭐⭐ retirada la federación — el control que evita el falso positivo');
    check('vuelve a NO poder leer', r3.status !== 200, `HTTP ${r3.status}`);
  } finally {
    await ponAtributo(null).catch(() => {});
    await c.end();
  }

  console.log('\n── VEREDICTO');
  console.log(fallos === 0
    ? '\n⭐⭐⭐ F·2 VERDE: una PERSONA, con su identidad de Clerk, ejerce lo que su membresía\n'
      + '   le concede — y sin ella, nada. Todo lo construido (política en el plan, vending\n'
      + '   conmutado, grants derivados) por fin le aplica a alguien y no sólo a un servicio.\n'
    : `\n⛔ F·2: ${fallos} comprobación(es).\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(3); });
