#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·2 · GATE — ¿qué hace la cara con un principal que NO es de servicio?
//
//   KC_QA_PASS=… npx dotenv -e .env.local -- npx tsx scripts/governance/k2-gate-sujeto-humano.ts
//
// Es la primera vez que una PERSONA habla con el catálogo. Hasta hoy el realm tenía 16
// clients, todos de servicio, y un solo usuario que nunca pidió un token — por eso S·4
// quedó *«probada en frío, no en vivo»* y por eso G·0 midió que el ámbito de objeto no
// discriminaría a nadie.
//
// ── LO QUE SE ESPERA, Y POR QUÉ NO ES OBVIO ─────────────────────────────────
// `catalog-principal.ts` lleva escrita su condición de retirada:
//
//   «Un token de client_credentials es SIEMPRE un servicio: no hay persona detrás.
//    Cuando entren agentes con identidad propia, el discriminante saldrá de un CLAIM.»
//
// Así que la cara **verificará la firma bien** (es el mismo realm y el mismo JWKS) y luego
// llamará servicio a una persona. Lo que este gate mide es exactamente **cuánto cuesta
// dejar de suponerlo**: qué claims trae de verdad un token humano y en qué se distingue.
//
// ⚠️ Sólo LEE. No escribe en el catálogo ni en Keycloak.
// ═══════════════════════════════════════════════════════════════════

import { prefijoDeCara } from '@/lib/storage/tenant-coordinates';
import supabaseAdmin from '@/lib/db/client';

const KC = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const CARA = (process.env.CARA_URI ?? 'https://app.paladio.io/api/iceberg').replace(/\/$/, '');
const WS = process.env.E3_WORKSPACE ?? '7b500f4d-cd7b-44be-8850-f44eaae192d7';
const TABLA = process.env.E3_TABLA ?? 'bronze_clientes';
const USUARIO = process.env.KC_QA_USER ?? 'carbon-qa-humano';
const NIVEL = '\x1F';

/** El payload del JWT, sin verificar firma: aquí sólo se MIRA qué claims trae. */
function claims(jwt: string): Record<string, unknown> {
  const p = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

async function tokenDePersona(): Promise<string> {
  const pass = process.env.KC_QA_PASS;
  if (!pass) throw new Error('falta KC_QA_PASS (la del usuario de QA que creó k1)');
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password', client_id: 'carbon-app', username: USUARIO, password: pass, scope: 'openid',
    }),
  });
  if (!r.ok) throw new Error(`Keycloak no emite token de persona: HTTP ${r.status} · ${(await r.text()).slice(0, 160)}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  console.log('\n⭐⭐⭐ K·2 · la primera PERSONA que habla con el catálogo\n');

  // ── ① ¿emite Keycloak un token de persona? ─────────────────────────────────
  const tok = await tokenDePersona();
  const c = claims(tok);
  console.log('── ① el token de persona SE EMITE');
  console.log(`   sub                : ${c.sub}`);
  console.log(`   azp                : ${c.azp}`);
  console.log(`   preferred_username : ${c.preferred_username}`);
  console.log(`   typ                : ${c.typ}`);
  console.log(`   realm_access.roles : ${JSON.stringify((c.realm_access as { roles?: string[] })?.roles ?? [])}`);

  // ⭐ EL DISCRIMINANTE. Un service account de Keycloak se llama
  // `service-account-<client_id>`; una persona, no. Es el claim que permite dejar de
  // suponer — y se comprueba aquí, en vivo, antes de escribir una línea que dependa de él.
  const usuario = String(c.preferred_username ?? '');
  const pareceServicio = usuario.startsWith('service-account-');
  console.log(`\n   ⭐ ¿parece service account? ${pareceServicio ? 'SÍ' : 'NO'}  (\`preferred_username\` = ${usuario})`);
  console.log(`   ⇒ el discriminante existe y es LEGIBLE: ${!pareceServicio ? '✅' : '⛔'}`);

  // ── ② ¿lo acepta la cara? ──────────────────────────────────────────────────
  const { data } = await supabaseAdmin
    .from('datasets').select('id, iceberg_namespace')
    .eq('workspace_id', WS).eq('name', TABLA).maybeSingle();
  if (!data?.id) { console.log(`\n⛔ ${TABLA} no está en Index\n`); process.exit(1); }
  const cat = prefijoDeCara(WS.replace(/-/g, '').toLowerCase());
  const ns = encodeURIComponent(String(data.iceberg_namespace).split('.').join(NIVEL));
  const url = `${CARA}/v1/${cat}/namespaces/${ns}/tables/ds_${String(data.id).replace(/-/g, '').toLowerCase()}`;

  const r = await fetch(url, { headers: { authorization: `Bearer ${tok}` } });
  const cuerpo = (await r.text()).replace(/\s+/g, ' ').slice(0, 200);
  console.log(`\n── ② la cara, con un token de PERSONA`);
  console.log(`   HTTP ${r.status}`);
  console.log(`   ${cuerpo}`);

  // ── ③ el control: el MISMO endpoint con el token de SERVICIO ───────────────
  //
  // Sin esto, un 403 no distinguiría «la cara no reconoce a las personas» de «esta tabla
  // no se sirve a nadie». Dos principales, misma tabla, distinto resultado (regla 80).
  console.log('\n── ③ ⭐ el control: el mismo endpoint con el token de SERVICIO');
  const cred = (process.env.CARA_CREDENTIAL ?? '').trim();
  const i = cred.indexOf(':');
  if (i < 1) {
    console.log('   🟡 sin CARA_CREDENTIAL no se puede comparar — el gate queda a medias');
  } else {
    const rs = await fetch(process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI!, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials', client_id: cred.slice(0, i), client_secret: cred.slice(i + 1),
        scope: process.env.LAKEHOUSE_CATALOG_SCOPE ?? 'openid',
      }),
    });
    const ts = ((await rs.json()) as { access_token: string }).access_token;
    const cs = claims(ts);
    console.log(`   el de servicio: preferred_username = ${cs.preferred_username} · azp = ${cs.azp}`);
    const r2 = await fetch(url, { headers: { authorization: `Bearer ${ts}` } });
    console.log(`   HTTP ${r2.status}  (persona: ${r.status})`);
    console.log(`   ⇒ ${r.status === r2.status ? '⚠️ MISMO resultado: la cara no distingue' : '⭐ resultado DISTINTO: la cara ya trata distinto a la persona'}`);
  }

  console.log('\n── LO QUE ESTO DECIDE');
  console.log('   Si el token se emite y `preferred_username` distingue, K·1 es cambiar UNA');
  console.log('   suposición en `catalog-principal.ts` — no construir autenticación.');
  console.log('   Y a partir de ahí S·4 se puede medir en vivo, y el ámbito de objeto');
  console.log('   tiene por fin a quién conceder.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(1); });
