#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·1·a · EL SUJETO HUMANO — el setup mínimo para que exista uno
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k1-setup-sujeto-humano.ts [--aplicar]
//
// ── POR QUÉ ESTE SETUP, Y NO OTRO ───────────────────────────────────────────
// Dos cosas medidas hoy dicen lo mismo desde lados distintos:
//
//   · **S·4 no se pudo cerrar** — *«no existe hoy un principal que no sea de servicio
//     hablando con el catálogo»*, así que la puerta contra un tercero está probada en frío
//     y no en vivo;
//   · **G·0** — el ámbito de objeto no discriminaría a nadie: los 12 miembros salen de
//     Clerk, y el único creador humano es el `owner`, que ya lo recibe todo.
//
// Y el realm lo confirma: **16 clients, todos de servicio; un solo usuario; cero grupos**.
// El catálogo nunca ha visto una persona porque no había ninguna que pudiera hablarle.
//
// ── LO QUE CREA, Y POR QUÉ CADA COSA ────────────────────────────────────────
//   ①  `carbon-app` — un client PÚBLICO con direct access grants. Representa a la
//      aplicación, no a un servicio: su `azp` es lo que la cara leerá como origen. Usar
//      `admin-cli` (el único que hoy lo permite) mediría el caso equivocado.
//   ②  los roles de realm `ws-*` — **el mismo vocabulario que ya usa el código**
//      (`rolesDelPrincipal` devuelve `ws-owner`, `ws-admin`, …). Dos vocabularios para lo
//      mismo acabarían divergiendo, y ganaría el equivocado.
//   ③  un usuario de QA con contraseña **no temporal** (si es temporal, el token no se
//      emite: pide cambiarla) y con `ws-viewer`, que es el rol que MENOS puede — así una
//      denegación significa algo.
//
// ⚠️ El usuario de QA es desechable y de este entorno. No se toca `victorobregon`.
// ⚠️ Sin `--aplicar` sólo dice lo que haría. Es idempotente: repetirlo no duplica.
// ═══════════════════════════════════════════════════════════════════

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const APLICAR = process.argv.includes('--aplicar');

const CLIENT_ID = 'carbon-app';
const USUARIO = 'carbon-qa-humano';
/** El vocabulario del código — `membership-grants.ts` / `rolesDelPrincipal`. */
const ROLES = ['ws-owner', 'ws-admin', 'ws-editor', 'ws-viewer', 'ws-guest'];
const ROL_DEL_QA = 'ws-viewer';

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER, p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${BASE}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: u, password: p }),
  });
  if (!r.ok) throw new Error(`el admin no autentica: HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/** Una contraseña de un solo uso para un usuario de prueba. No es una credencial personal. */
function claveDeQA(): string {
  const abc = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 24; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return `qa-${s}`;
}

async function main(): Promise<void> {
  const tok = await tokenAdmin();
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const api = `${BASE}/admin/realms/${REALM}`;
  const hecho: string[] = [];

  console.log(`\n⭐⭐⭐ K·1·a · el sujeto humano · realm \`${REALM}\``);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'sólo decir lo que haría'}\n`);

  // ── ① el client de la aplicación ───────────────────────────────────────────
  const clients = (await (await fetch(`${api}/clients?clientId=${CLIENT_ID}`, { headers: H })).json()) as Array<{ id: string }>;
  if (clients.length > 0) {
    console.log(`   ↺ client \`${CLIENT_ID}\` ya existe`);
  } else if (!APLICAR) {
    console.log(`   + crearía client \`${CLIENT_ID}\` (público · direct access grants)`);
  } else {
    const r = await fetch(`${api}/clients`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        clientId: CLIENT_ID,
        name: 'Carbon (aplicación)',
        enabled: true,
        publicClient: true,            // sin secreto: es una app, no un servicio
        directAccessGrantsEnabled: true, // para poder pedir token de usuario
        standardFlowEnabled: true,       // el día que el sign-in venga por aquí
        serviceAccountsEnabled: false,
        redirectUris: ['https://app.paladio.io/*', 'http://localhost:3000/*'],
        webOrigins: ['https://app.paladio.io', 'http://localhost:3000'],
        // ⭐ Sin esto el token NO lleva los roles de realm y el RBAC no viajaría.
        fullScopeAllowed: true,
      }),
    });
    console.log(`   ${r.ok ? '✅ creado' : `⛔ HTTP ${r.status}`} client \`${CLIENT_ID}\``);
    if (r.ok) hecho.push(`client ${CLIENT_ID}`);
  }

  // ── ② los roles de realm, con el vocabulario del código ────────────────────
  const existentes = new Set(((await (await fetch(`${api}/roles`, { headers: H })).json()) as Array<{ name: string }>).map((r) => r.name));
  for (const rol of ROLES) {
    if (existentes.has(rol)) { console.log(`   ↺ rol \`${rol}\` ya existe`); continue; }
    if (!APLICAR) { console.log(`   + crearía rol de realm \`${rol}\``); continue; }
    const r = await fetch(`${api}/roles`, {
      method: 'POST', headers: H,
      body: JSON.stringify({ name: rol, description: `Rol de workspace (espejo de workspace_members.role)` }),
    });
    console.log(`   ${r.ok ? '✅ creado' : `⛔ HTTP ${r.status}`} rol \`${rol}\``);
    if (r.ok) hecho.push(`rol ${rol}`);
  }

  // ── ③ el usuario de QA ─────────────────────────────────────────────────────
  const users = (await (await fetch(`${api}/users?username=${USUARIO}&exact=true`, { headers: H })).json()) as Array<{ id: string }>;
  let userId = users[0]?.id ?? null;
  let clave: string | null = null;

  if (userId) {
    console.log(`   ↺ usuario \`${USUARIO}\` ya existe`);
  } else if (!APLICAR) {
    console.log(`   + crearía usuario \`${USUARIO}\` (contraseña NO temporal · rol ${ROL_DEL_QA})`);
  } else {
    clave = claveDeQA();
    const r = await fetch(`${api}/users`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        username: USUARIO,
        enabled: true,
        emailVerified: true,
        firstName: 'Carbon', lastName: 'QA',
        email: `${USUARIO}@qa.local`,
        // ⚠️ `temporary: false` es la diferencia entre poder pedir un token y que
        // Keycloak conteste «hay que cambiar la contraseña» y no emitir nada.
        credentials: [{ type: 'password', value: clave, temporary: false }],
      }),
    });
    if (!r.ok) {
      console.log(`   ⛔ HTTP ${r.status} al crear el usuario`);
    } else {
      const encontrados = (await (await fetch(`${api}/users?username=${USUARIO}&exact=true`, { headers: H })).json()) as Array<{ id: string }>;
      userId = encontrados[0]?.id ?? null;
      console.log(`   ✅ creado usuario \`${USUARIO}\``);
      hecho.push(`usuario ${USUARIO}`);
    }
  }

  // ── ③·b el rol del usuario ────────────────────────────────────────────────
  if (userId && APLICAR) {
    const rolDef = (await (await fetch(`${api}/roles/${ROL_DEL_QA}`, { headers: H })).json()) as { id?: string; name?: string };
    if (rolDef?.id) {
      const r = await fetch(`${api}/users/${userId}/role-mappings/realm`, {
        method: 'POST', headers: H, body: JSON.stringify([{ id: rolDef.id, name: rolDef.name }]),
      });
      console.log(`   ${r.ok ? '✅' : '⛔'} rol \`${ROL_DEL_QA}\` asignado`);
    }
  }

  console.log('\n── LO QUE QUEDA');
  if (!APLICAR) {
    console.log('   (nada: era una pasada en seco)  ⇒ … k1-setup-sujeto-humano.ts --aplicar\n');
    return;
  }
  if (clave) {
    console.log(`   ⚠️ CONTRASEÑA del usuario de QA (se muestra UNA vez, apúntala):`);
    console.log(`      ${USUARIO} / ${clave}`);
  } else {
    console.log('   · el usuario ya existía: su contraseña no se toca ni se muestra');
  }
  console.log(`\n   ⇒ ya se puede pedir un token de PERSONA:`);
  console.log(`      client_id=${CLIENT_ID} · grant_type=password · username=${USUARIO}`);
  console.log(`   ⇒ y con él, medir qué hace la cara con un principal que NO es de servicio.\n`);
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(1); });

// Módulo, no script global: sin un `export` estas constantes serían globales y
// colisionarían con las de cualquier otro script suelto (`Cannot redeclare`).
export {};
