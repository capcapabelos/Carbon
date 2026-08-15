#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐ K·0 · SONDEO — qué hay hoy en el realm, antes de tocar nada
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k0-sondeo-keycloak.ts
//
// La cara ya valida la firma contra el JWKS de este Keycloak (`catalog-principal.ts`) y ya
// sabe leer `azp`/`sub`. Lo único que hace es **suponer** que todo token es de servicio, y
// el propio código lleva escrita su condición de retirada:
//
//   «Un token de client_credentials es SIEMPRE un servicio: no hay persona detrás.
//    Cuando entren agentes con identidad propia, el discriminante saldrá de un CLAIM.»
//
// ⇒ Para retirar esa suposición hace falta un token de PERSONA. Esto mira qué hay ya
// montado para poder emitirlo, **sin crear nada todavía**.
//
// ⚠️ Sólo LEE. Y no imprime ni un secreto: de los clients sólo el id, si son públicos y
// si admiten `direct access grants` (que es lo que permite pedir un token de usuario).
// ═══════════════════════════════════════════════════════════════════

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER;
  const p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${BASE}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: u, password: p }),
  });
  if (!r.ok) throw new Error(`el admin no autentica: HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  const tok = await tokenAdmin();
  const H = { authorization: `Bearer ${tok}` };
  console.log(`\n⭐ K·0 · el realm \`${REALM}\`\n`);
  console.log('   ✅ la Admin API responde');

  // ── los clients: quién podría pedir un token de USUARIO ────────────────────
  const clients = (await (await fetch(`${BASE}/admin/realms/${REALM}/clients`, { headers: H })).json()) as Array<{
    clientId: string; publicClient: boolean; directAccessGrantsEnabled: boolean; serviceAccountsEnabled: boolean;
  }>;
  console.log(`\n── clients (${clients.length})`);
  for (const c of clients) {
    const marcas = [
      c.publicClient ? 'público' : 'confidencial',
      c.directAccessGrantsEnabled ? '⭐ direct-access' : 'sin direct-access',
      c.serviceAccountsEnabled ? 'service-account' : '',
    ].filter(Boolean).join(' · ');
    console.log(`   · ${c.clientId}  (${marcas})`);
  }
  const conDirecto = clients.filter((c) => c.directAccessGrantsEnabled);
  console.log(`\n   ⇒ ${conDirecto.length} client(s) pueden pedir token de USUARIO hoy`);

  // ── los usuarios: ¿hay sujetos humanos? ────────────────────────────────────
  const users = (await (await fetch(`${BASE}/admin/realms/${REALM}/users?max=20`, { headers: H })).json()) as Array<{
    username: string; email?: string; enabled: boolean;
  }>;
  console.log(`\n── usuarios (${users.length})`);
  for (const u of users) console.log(`   · ${u.username}${u.enabled ? '' : ' (deshabilitado)'}`);

  // ── grupos y roles: la materia prima del RBAC/ABAC ─────────────────────────
  const groups = (await (await fetch(`${BASE}/admin/realms/${REALM}/groups`, { headers: H })).json()) as Array<{ name: string }>;
  const roles = (await (await fetch(`${BASE}/admin/realms/${REALM}/roles`, { headers: H })).json()) as Array<{ name: string }>;
  console.log(`\n── grupos (${groups.length}): ${groups.map((g) => g.name).join(', ') || '(ninguno)'}`);
  console.log(`── roles de realm (${roles.length}): ${roles.map((r) => r.name).join(', ') || '(ninguno)'}`);

  console.log('\n── LO QUE FALTA PARA UN TOKEN DE PERSONA');
  console.log(`   ${conDirecto.length > 0 ? '✅' : '⛔'} un client con direct access grants`);
  console.log(`   ${users.length > 0 ? '✅' : '⛔'} al menos un usuario`);
  console.log('   ⚠️ y que ese usuario tenga contraseña NO temporal (si no, el token pide cambiarla)\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(1); });

// Módulo, no script global: sin un `export` estas constantes serían globales y
// colisionarían con las de cualquier otro script suelto (`Cannot redeclare`).
export {};
