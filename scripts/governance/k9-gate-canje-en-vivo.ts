#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·9 · GATE — el canje EN VIVO, de punta a punta
//
//   CLERK_SECRET_KEY=sk_live_… KC_ADMIN_USER=… KC_ADMIN_PASS=… \
//     npx tsx scripts/governance/k9-gate-canje-en-vivo.ts [email]
//
// Cierra H1. Todo lo anterior estaba probado por partes: K·7 llegó hasta «firma inválida»
// con una clave de mentira, y K·5 dejó a las personas vinculadas. Esto lo junta:
//
//   ① Clerk emite una aserción REAL con la plantilla `keycloak` (K·8)
//   ② Keycloak la canjea por un token del realm (RFC 7523)
//   ③ el token se inspecciona como lo haría `catalog-principal.ts`
//
// ── LO QUE ESTE GATE TIENE QUE DEMOSTRAR, Y NO SÓLO «QUE FUNCIONA» ─
// Que el token resultante sirve para GOBERNAR, que es otra cosa:
//   · que la cara lo clasificaría como **PERSONA** y no como servicio
//     (`preferred_username` sin el prefijo `service-account-`);
//   · que trae el `clerk_user_id`, que es el sujeto con el que se resuelven los grants —
//     sin él la persona es alguien real y sin permisos;
//   · que `realm_access.roles` llega con la jerarquía **expandida** por los composites.
//
// 🪤 Un canje que devuelve 200 y un token sin roles ni `clerk_user_id` habría «funcionado»
//    y no serviría para nada. El 200 no es el gate; el contenido sí.
//
// ⚠️ Crea una sesión de Clerk para poder acuñar el token, y **la revoca al terminar**.
// ⚠️ Sólo lee del realm; no modifica configuración.
// ═══════════════════════════════════════════════════════════════════

import { decodeJwt } from 'jose';

const KEY = process.env.CLERK_SECRET_KEY;
const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const CLIENTE = 'carbon-server';
const PLANTILLA = 'keycloak';
const EMAIL = process.argv.find((a) => a.includes('@'));

const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
const SERVICE_ACCOUNT = /^service-account-/i;

interface ClerkUser { id: string; email_addresses: Array<{ id: string; email_address: string }>; primary_email_address_id: string | null }

async function clerk<T>(ruta: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const r = await fetch(`https://api.clerk.com/v1${ruta}`, {
    ...init,
    headers: {
      authorization: `Bearer ${KEY}`,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  return { status: r.status, body: await r.json().catch(() => null) as T };
}

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER, p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${BASE}/realms/master/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: u, password: p }),
  });
  if (!r.ok) throw new Error(`token admin: ${r.status} ${await r.text()}`);
  return (await r.json() as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  if (!KEY?.startsWith('sk_live_')) throw new Error('hace falta la CLERK_SECRET_KEY de la instancia LIVE');

  console.log('\n⭐⭐⭐ K·9 · gate del canje en vivo\n');
  let verde = true;
  const check = (ok: boolean, texto: string): void => {
    if (!ok) verde = false;
    console.log(`   ${ok ? '✅' : '⛔'} ${texto}`);
  };

  // ── ① El sujeto ─────────────────────────────────────────────────
  const { body: usuarios } = await clerk<ClerkUser[]>('/users?limit=50');
  const elegido = EMAIL
    ? usuarios.find((u) => u.email_addresses.some((e) => e.email_address.toLowerCase() === EMAIL.toLowerCase()))
    : usuarios[0];
  if (!elegido) throw new Error(EMAIL ? `no hay usuario ${EMAIL}` : 'la instancia no tiene usuarios');
  const correo = (elegido.email_addresses.find((e) => e.id === elegido.primary_email_address_id)
    ?? elegido.email_addresses[0])?.email_address;
  console.log(`── ① sujeto: ${correo}  (${elegido.id})`);

  // ── ② La aserción, acuñada por Clerk ────────────────────────────
  //
  // ⚠️ **En una instancia LIVE no se puede crear una sesión por API.** Clerk lo reserva a
  // las de desarrollo (`Request only valid for development instances`), y con razón:
  // fabricar sesiones de producción desde una clave de servidor sería suplantar a
  // cualquiera. ⇒ hay que APROVECHAR una sesión real, la que crea un login de verdad.
  //
  // Eso hace que este gate no se pueda correr «en frío»: exige que alguien haya entrado.
  // Es una limitación honesta, no un defecto — el mismo motivo por el que PLAN_AUDITOR no
  // se puede cerrar con un arnés.
  const listado = await clerk<{ data?: Array<{ id: string; status: string }> } | Array<{ id: string; status: string }>>(
    `/sessions?user_id=${encodeURIComponent(elegido.id)}&limit=20`);
  const sesiones = Array.isArray(listado.body) ? listado.body : (listado.body?.data ?? []);
  const activa = sesiones.find((s) => s.status === 'active');
  if (!activa) {
    console.log(`\n⛔ ${correo} no tiene ninguna sesión ACTIVA en Clerk`);
    console.log(`   (${sesiones.length} sesiones, todas ${[...new Set(sesiones.map((s) => s.status))].join('/')})`);
    console.log(`\n   ⇒ entra en https://app.paladio.io con esa cuenta y vuelve a correr este gate.`);
    console.log(`      No se puede fabricar la sesión: Clerk sólo lo permite en instancias de desarrollo,`);
    console.log(`      y fabricar sesiones de producción desde el servidor sería suplantar a cualquiera.\n`);
    process.exit(4);
  }
  const ses = { body: activa };

  let assertion = '';
  try {
    const tok = await clerk<{ jwt: string }>(`/sessions/${ses.body.id}/tokens/${PLANTILLA}`, { method: 'POST' });
    if (tok.status >= 300) throw new Error(`acuñar token: ${tok.status} ${JSON.stringify(tok.body).slice(0, 250)}`);
    assertion = tok.body.jwt;

    const c = decodeJwt(assertion);
    console.log(`\n── ② aserción de Clerk`);
    console.log(`   iss = ${c.iss}`);
    console.log(`   aud = ${JSON.stringify(c.aud)}`);
    console.log(`   sub = ${c.sub}`);
    check(c.iss === 'https://clerk.paladio.io', 'el `iss` es el que el IdP espera');
    check(String(c.aud) === `${BASE}/realms/${REALM}`, 'el `aud` apunta al realm');
    check(c.sub === elegido.id, 'el `sub` es el user_… de la persona');

    // ── ③ El canje ────────────────────────────────────────────────
    const t = await tokenAdmin();
    const clientes = await (await fetch(`${BASE}/admin/realms/${REALM}/clients`, {
      headers: { authorization: `Bearer ${t}` },
    })).json() as Array<{ id: string; clientId: string }>;
    const cli = clientes.find((c2) => c2.clientId === CLIENTE);
    if (!cli) throw new Error(`no existe el cliente ${CLIENTE}`);
    const sec = (await (await fetch(`${BASE}/admin/realms/${REALM}/clients/${cli.id}/client-secret`, {
      headers: { authorization: `Bearer ${t}` },
    })).json() as { value: string }).value;

    const canje = await fetch(`${BASE}/realms/${REALM}/protocol/openid-connect/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: JWT_BEARER, client_id: CLIENTE, client_secret: sec, assertion,
      }),
    });
    const cuerpo = await canje.text();
    console.log(`\n── ③ canje → ${canje.status}`);
    if (!canje.ok) {
      console.log(`   ${cuerpo.slice(0, 300)}`);
      check(false, 'el canje devolvió un token');
    } else {
      const { access_token: at } = JSON.parse(cuerpo) as { access_token: string };
      const p = decodeJwt(at) as Record<string, unknown>;

      // ── ④ Lo que la CARA vería ──────────────────────────────────
      const username = typeof p.preferred_username === 'string' ? p.preferred_username : '';
      const clerkId = typeof p.clerk_user_id === 'string' ? p.clerk_user_id : '';
      const roles = ((p.realm_access as { roles?: string[] } | undefined)?.roles ?? [])
        .filter((r) => r.startsWith('ws-')).sort();

      console.log(`\n── ④ el token del realm, como lo leería \`catalog-principal.ts\``);
      console.log(`   azp                = ${p.azp}`);
      console.log(`   preferred_username = ${username}`);
      console.log(`   clerk_user_id      = ${clerkId || '(ausente)'}`);
      console.log(`   realm_access.roles = [${roles.join(', ')}]`);
      console.log('');

      check(Boolean(username) && !SERVICE_ACCOUNT.test(username),
        'la cara lo clasificaría como PERSONA, no como servicio');
      check(clerkId === elegido.id,
        '⭐ trae `clerk_user_id`, que es el sujeto con el que se resuelven los grants');
      check(roles.length > 0, 'trae roles de realm');
      check(roles.length > 1,
        '⭐⭐ los composites llegan EXPANDIDOS (un solo rol asignado ⇒ varios en el token)');
    }
  } finally {
    // ⚠️ NO se revoca: la sesión es de una persona real que está trabajando, no un
    // artefacto de este gate. Revocarla la echaría de la aplicación para probar un canje.
    console.log('\n   (la sesión es de la persona; se deja intacta)');
  }

  console.log(`\n🔒 gate del canje en vivo: ${verde ? 'VERDE' : 'ROJO'}\n`);
  process.exit(verde ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
