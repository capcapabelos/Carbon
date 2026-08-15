#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·4 · CENSO DEL REALM — ¿puede Keycloak sostener el plano de roles?
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k4-censo-del-realm.ts
//
// La decisión del 08-15 fue **«Keycloak = fuente de la MEMBRESÍA DE ROL; Clerk =
// pertenencia al workspace»**, y ② del orden acordado son los roles con
// COMPOSITES —la jerarquía que Clerk no sabe modelar—.
//
// Antes de mover nada hacia allí hay que saber qué hay: un realm con los roles
// creados pero SIN NADIE DENTRO y sin composites no es una fuente de membresía,
// es un vocabulario vacío. Y la diferencia no se ve desde fuera: en los dos casos
// el login funciona.
//
// ⚠️ Sólo LEE.
// ═══════════════════════════════════════════════════════════════════

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER, p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${BASE}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password', client_id: 'admin-cli', username: u, password: p,
    }),
  });
  if (!r.ok) throw new Error(`token admin: ${r.status} ${await r.text()}`);
  return (await r.json() as { access_token: string }).access_token;
}

async function main(): Promise<void> {
  const t = await tokenAdmin();
  const api = async <T>(ruta: string): Promise<T> => {
    const r = await fetch(`${BASE}/admin/realms/${REALM}${ruta}`, {
      headers: { authorization: `Bearer ${t}` },
    });
    if (!r.ok) throw new Error(`${ruta}: ${r.status}`);
    return r.json() as Promise<T>;
  };

  console.log(`\n⭐⭐⭐ K·4 · censo del realm '${REALM}'\n`);

  // ── ① Los sujetos ────────────────────────────────────────────────
  const users = await api<Array<{ id: string; username: string; email?: string; federatedIdentities?: unknown }>>(
    '/users?briefRepresentation=false&max=200');
  console.log(`── ① USUARIOS: ${users.length}`);
  for (const u of users) {
    const idp = await api<Array<{ identityProvider: string; userId: string }>>(
      `/users/${u.id}/federated-identity`).catch(() => []);
    const attrs = (u as { attributes?: Record<string, string[]> }).attributes ?? {};
    const clerkId = attrs.clerk_user_id?.[0];
    console.log(`   · ${u.username.padEnd(28)} idp=${idp.map((i) => i.identityProvider).join(',') || '—'}` +
                `  clerk_user_id=${clerkId ?? '⛔ AUSENTE'}`);
  }

  // ── ② Los roles de realm y sus COMPOSITES ────────────────────────
  const roles = await api<Array<{ id: string; name: string; composite: boolean }>>('/roles');
  console.log(`\n── ② ROLES DE REALM: ${roles.length}`);
  let conComposite = 0;
  for (const r of roles) {
    if (r.name.startsWith('default-roles')) continue;
    let hijos: string[] = [];
    if (r.composite) {
      const c = await api<Array<{ name: string }>>(`/roles/${encodeURIComponent(r.name)}/composites`).catch(() => []);
      hijos = c.map((x) => x.name);
      if (hijos.length) conComposite++;
    }
    // ⭐ Quién lo tiene puesto: un rol sin miembros no es membresía, es vocabulario.
    const miembros = await api<Array<{ username: string }>>(
      `/roles/${encodeURIComponent(r.name)}/users?max=50`).catch(() => []);
    console.log(`   · ${r.name.padEnd(22)} composite=${r.composite ? '✅' : '—'}` +
                `  hijos=[${hijos.join(', ')}]  usuarios=${miembros.length}` +
                (miembros.length ? ` (${miembros.map((m) => m.username).join(', ')})` : ''));
  }

  // ── ③ Grupos — la otra forma de modelar jerarquía ────────────────
  const groups = await api<Array<{ name: string; subGroups?: unknown[] }>>('/groups');
  console.log(`\n── ③ GRUPOS: ${groups.length}`);
  for (const g of groups) console.log(`   · ${g.name} (subgrupos: ${(g.subGroups ?? []).length})`);

  // ── ④ El proveedor de identidad ──────────────────────────────────
  const idps = await api<Array<{ alias: string; enabled: boolean; providerId: string }>>('/identity-provider/instances');
  console.log(`\n── ④ IDENTITY PROVIDERS: ${idps.length}`);
  for (const i of idps) console.log(`   · ${i.alias} (${i.providerId}) enabled=${i.enabled}`);

  // ── ⑤ ⭐ El puente Clerk→Keycloak: ¿viaja el claim? ───────────────
  const clients = await api<Array<{ id: string; clientId: string; publicClient: boolean }>>('/clients?max=200');
  const app = clients.find((c) => c.clientId === 'carbon-app');
  console.log(`\n── ⑤ CLIENTS: ${clients.length} (de servicio: ${clients.filter((c) => !c.publicClient).length})`);
  if (!app) {
    console.log('   ⛔ no existe `carbon-app`');
  } else {
    const mappers = await api<Array<{ name: string; protocolMapper: string; config: Record<string, string> }>>(
      `/clients/${app.id}/protocol-mappers/models`);
    console.log(`   carbon-app público=${app.publicClient} · mappers=${mappers.length}`);
    for (const m of mappers) {
      console.log(`      · ${m.name} → claim '${m.config['claim.name'] ?? '?'}'`);
    }
  }

  // ── ⑥ El perfil de usuario: si un atributo no está DECLARADO, se descarta
  //     en silencio y devuelve 204. Ya mordió el 08-15.
  const perfil = await api<{ attributes?: Array<{ name: string }>; unmanagedAttributePolicy?: string }>(
    '/users/profile').catch(() => ({} as never));
  console.log(`\n── ⑥ USER PROFILE`);
  console.log(`   unmanagedAttributePolicy = ${perfil.unmanagedAttributePolicy ?? '(sin declarar ⇒ DISABLED)'}`);
  console.log(`   atributos declarados: ${(perfil.attributes ?? []).map((a) => a.name).join(', ')}`);

  console.log('\n── LO QUE DECIDE');
  console.log('   · Si ② tiene roles con 0 usuarios, el realm es VOCABULARIO, no membresía.');
  console.log('   · Si ninguno es composite, la jerarquía que Clerk no sabe modelar');
  console.log('     tampoco está modelada aquí todavía — es trabajo, no un hecho.');
  console.log('   · Si en ① falta `clerk_user_id`, esa persona no se puede cruzar con');
  console.log('     `workspace_members` y sus grants saldrían vacíos.\n');
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });

// 🪤 `export {}` NO es decorativo: un fichero sin `import` ni `export` es un SCRIPT
// GLOBAL para TypeScript, y sus constantes de nivel superior chocan con las de
// cualquier otro script del proyecto — el error aparece en un fichero ajeno, que es
// donde nadie lo busca. Esto lo convierte en módulo.
export {};
