#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ F·1 · FEDERAR — que la persona de Keycloak SEA alguien conocido
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx dotenv -e .env.local -- \
//     npx tsx scripts/governance/f1-federar-keycloak-clerk.ts [--aplicar]
//
// ── EL PROBLEMA, EN UNA LÍNEA ───────────────────────────────────────────────
// K·1 hizo que la cara reconozca personas, y S·4 se cerró en vivo con una. Pero esa persona
// es **alguien real y sin grants**: su `sub` es un uuid del realm y los miembros de
// workspace son `user_…` de Clerk. Dos identidades para la misma persona ⇒ la retícula de
// permisos no tiene a nadie dentro.
//
// ── LA DECISIÓN: CLERK SIGUE SIENDO LA FUENTE ───────────────────────────────
// ⭐ Se federa **Keycloak ← Clerk**, no al revés. Quien sabe quién es miembro de qué
// workspace es Clerk (`workspace_members` lo mantiene él), y de ahí se derivan ya los
// grants. Invertirlo obligaría a replicar la membresía en Keycloak — la misma divergencia
// que este repositorio rechazó para el catálogo y para las políticas.
//
// ⇒ Keycloak queda como **emisor** del token (y fuente del sujeto para los servicios);
// Clerk, como **autoridad de quién es esa persona**.
//
// ── LO QUE MONTA ────────────────────────────────────────────────────────────
//   ①  una **OAuth application en Clerk** que representa a Keycloak (Clerk expone OIDC:
//      medido — `issuer`, `/oauth/authorize`, `jwks_uri`, y `sub` entre sus claims);
//   ②  un **Identity Provider `clerk`** en el realm, por discovery;
//   ③  un **mapper de IdP**: el `sub` de Clerk (`user_…`) se guarda en el usuario de
//      Keycloak como atributo `clerk_user_id`;
//   ④  un **protocol mapper** en `carbon-app`: ese atributo viaja **dentro del token**.
//
// ⭐⭐ ④ es lo que hace que todo lo construido aplique sin tocarlo: el token deja de decir
// sólo «soy alguien del realm» y pasa a decir «soy ESTE miembro». La cara ya sabe autorizar
// a un `user_…` — es lo que lleva haciendo desde que los grants se derivan de la membresía.
//
// ⚠️ Sin `--aplicar` sólo dice lo que haría. Idempotente.
// ⚠️ El secreto de la OAuth app de Clerk se genera al crearla y **no se imprime**: viaja
// directo a la configuración del IdP.
// ═══════════════════════════════════════════════════════════════════

const KC = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const CLERK_ISSUER = (process.env.CLERK_ISSUER ?? 'https://clerk.paladio.io').replace(/\/$/, '');
const CLERK_API = 'https://api.clerk.com/v1';
const ALIAS = 'clerk';
const CLIENT_APP = 'carbon-app';
const APLICAR = process.argv.includes('--aplicar');

/** Donde Keycloak recibe la vuelta del proveedor. Lo fija él, no nosotros. */
const REDIRECT = `${KC}/realms/${REALM}/broker/${ALIAS}/endpoint`;

async function tokenAdmin(): Promise<string> {
  const u = process.env.KC_ADMIN_USER, p = process.env.KC_ADMIN_PASS;
  if (!u || !p) throw new Error('faltan KC_ADMIN_USER / KC_ADMIN_PASS');
  const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: u, password: p }),
  });
  if (!r.ok) throw new Error(`el admin de Keycloak no autentica: HTTP ${r.status}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

function clerkKey(): string {
  const k = process.env.CLERK_SECRET_KEY;
  if (!k) throw new Error('falta CLERK_SECRET_KEY');
  return k;
}

async function main(): Promise<void> {
  const tok = await tokenAdmin();
  const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };
  const api = `${KC}/admin/realms/${REALM}`;
  const CH = { authorization: `Bearer ${clerkKey()}`, 'content-type': 'application/json' };

  console.log(`\n⭐⭐⭐ F·1 · federar Keycloak ← Clerk`);
  console.log(`   emisor de Clerk : ${CLERK_ISSUER}`);
  console.log(`   vuelta a        : ${REDIRECT}`);
  console.log(`   modo            : ${APLICAR ? '⚠️  APLICAR' : 'sólo decir lo que haría'}\n`);

  // ── ① la OAuth application en Clerk ────────────────────────────────────────
  const apps = (await (await fetch(`${CLERK_API}/oauth_applications?limit=20`, { headers: CH })).json()) as {
    data?: Array<{ id: string; name: string; client_id: string }>;
  };
  let clientId: string | null = null;
  let clientSecret: string | null = null;
  const yaEsta = (apps.data ?? []).find((a) => a.name === 'Keycloak (Carbon)');

  if (yaEsta) {
    clientId = yaEsta.client_id;
    console.log(`   ↺ la OAuth app de Clerk ya existe (client_id ${clientId.slice(0, 12)}…)`);
    console.log('     ⚠️ su secreto sólo se muestra al CREARLA ⇒ si el IdP no está configurado,');
    console.log('        hay que borrarla en Clerk y volver a correr esto.');
  } else if (!APLICAR) {
    console.log('   + crearía la OAuth app «Keycloak (Carbon)» en Clerk');
  } else {
    const r = await fetch(`${CLERK_API}/oauth_applications`, {
      method: 'POST', headers: CH,
      body: JSON.stringify({
        name: 'Keycloak (Carbon)',
        redirect_uris: [REDIRECT],
        // `openid` para identificar, `email`/`profile` para poder decir quién es. Nada más:
        // los permisos NO viajan por scopes de Clerk — los decide Index.
        scopes: 'openid email profile',
        public: false,
      }),
    });
    const j = (await r.json()) as { client_id?: string; client_secret?: string; errors?: unknown };
    if (!r.ok || !j.client_id) {
      console.log(`   ⛔ Clerk rechazó crear la app: HTTP ${r.status} · ${JSON.stringify(j.errors ?? j).slice(0, 200)}`);
      process.exit(1);
    }
    clientId = j.client_id;
    clientSecret = j.client_secret ?? null;
    console.log(`   ✅ creada la OAuth app en Clerk (client_id ${clientId.slice(0, 12)}…)`);
  }

  // ── ② el Identity Provider en Keycloak ─────────────────────────────────────
  const idps = (await (await fetch(`${api}/identity-provider/instances`, { headers: H })).json()) as Array<{ alias: string }>;
  const idpExiste = idps.some((i) => i.alias === ALIAS);
  if (idpExiste) {
    console.log(`   ↺ el IdP \`${ALIAS}\` ya existe en el realm`);
  } else if (!APLICAR) {
    console.log(`   + crearía el IdP \`${ALIAS}\` (oidc, por discovery)`);
  } else {
    if (!clientSecret) {
      console.log('   ⛔ no hay secreto de la app de Clerk en esta ejecución (ya existía).');
      console.log('      Bórrala en Clerk y repite, o configura el IdP a mano con su secreto.');
      process.exit(1);
    }
    const r = await fetch(`${api}/identity-provider/instances`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        alias: ALIAS,
        displayName: 'Clerk',
        providerId: 'oidc',
        enabled: true,
        trustEmail: true,          // Clerk ya verifica el email; volver a pedirlo es fricción sin ganancia
        storeToken: false,         // no guardamos el token de Clerk: no lo necesitamos
        linkOnly: false,
        firstBrokerLoginFlowAlias: 'first broker login',
        config: {
          clientId,
          clientSecret,
          issuer: CLERK_ISSUER,
          authorizationUrl: `${CLERK_ISSUER}/oauth/authorize`,
          tokenUrl: `${CLERK_ISSUER}/oauth/token`,
          userInfoUrl: `${CLERK_ISSUER}/oauth/userinfo`,
          jwksUrl: `${CLERK_ISSUER}/.well-known/jwks.json`,
          useJwksUrl: 'true',
          validateSignature: 'true',
          defaultScope: 'openid email profile',
          // FORCE: cada login refresca los atributos. Sin esto, un cambio en Clerk no
          // llegaría nunca y la identidad federada empezaría a mentir al día siguiente.
          syncMode: 'FORCE',
          clientAuthMethod: 'client_secret_post',
        },
      }),
    });
    console.log(`   ${r.ok ? '✅ creado' : `⛔ HTTP ${r.status} · ${(await r.text()).slice(0, 200)}`} IdP \`${ALIAS}\``);
    if (!r.ok) process.exit(1);
  }

  // ── ③ el mapper del IdP: guardar el `sub` de Clerk como atributo ───────────
  if (APLICAR || idpExiste) {
    const mappers = (await (await fetch(`${api}/identity-provider/instances/${ALIAS}/mappers`, { headers: H })).json().catch(() => [])) as Array<{ name: string }>;
    if (Array.isArray(mappers) && mappers.some((m) => m.name === 'clerk-user-id')) {
      console.log('   ↺ el mapper `clerk-user-id` ya existe');
    } else if (!APLICAR) {
      console.log('   + crearía el mapper `clerk-user-id` (sub → atributo clerk_user_id)');
    } else {
      const r = await fetch(`${api}/identity-provider/instances/${ALIAS}/mappers`, {
        method: 'POST', headers: H,
        body: JSON.stringify({
          name: 'clerk-user-id',
          identityProviderAlias: ALIAS,
          identityProviderMapper: 'oidc-user-attribute-idp-mapper',
          config: { claim: 'sub', 'user.attribute': 'clerk_user_id', syncMode: 'FORCE' },
        }),
      });
      console.log(`   ${r.ok ? '✅ creado' : `⛔ HTTP ${r.status}`} mapper \`clerk-user-id\``);
    }
  } else {
    console.log('   + crearía el mapper `clerk-user-id` (sub → atributo clerk_user_id)');
  }

  // ── ③·b ⛔⛔ DECLARAR EL ATRIBUTO EN EL USER PROFILE — o no se guarda ──────
  //
  // Keycloak moderno trae **User Profile declarativo**, y su `unmanagedAttributePolicy`
  // por defecto es DISABLED: **descarta los atributos que no estén declarados**… y el
  // `PUT` del usuario devuelve **204, como si hubiera funcionado**. Medido: se escribió
  // `clerk_user_id`, la API dijo 204, y al releer el usuario `attributes` estaba `{}`.
  //
  // ⭐ Es un fallo silencioso de los peores: sin este paso, la federación queda montada,
  // el login funciona, y el `clerk_user_id` simplemente **nunca llega** — nadie recibe un
  // error, la persona sigue sin ser nadie, y el síntoma aparece muy lejos de la causa.
  const perfil = (await (await fetch(`${api}/users/profile`, { headers: H })).json()) as {
    attributes?: Array<{ name: string }>;
    unmanagedAttributePolicy?: string;
  };
  const yaDeclarado = (perfil.attributes ?? []).some((a) => a.name === 'clerk_user_id');
  if (yaDeclarado) {
    console.log('   ↺ `clerk_user_id` ya está declarado en el User Profile');
  } else if (!APLICAR) {
    console.log('   + declararía `clerk_user_id` en el User Profile (si no, se descarta EN SILENCIO)');
  } else {
    // ⚠️ Este PUT también REEMPLAZA: se lee el perfil entero y se añade.
    const r = await fetch(`${api}/users/profile`, {
      method: 'PUT', headers: H,
      body: JSON.stringify({
        ...perfil,
        attributes: [
          ...(perfil.attributes ?? []),
          {
            name: 'clerk_user_id',
            displayName: 'Clerk user id',
            // Sólo el admin lo ve y lo escribe: es identidad de gobierno, no un dato de
            // perfil que su dueño pueda cambiar. Si el usuario pudiera editarlo, podría
            // declararse otro miembro.
            permissions: { view: ['admin'], edit: ['admin'] },
            multivalued: false,
          },
        ],
      }),
    });
    console.log(`   ${r.ok ? '✅ declarado' : `⛔ HTTP ${r.status} · ${(await r.text()).slice(0, 160)}`} \`clerk_user_id\` en el User Profile`);
  }

  // ── ④ ⭐⭐ el protocol mapper: que el atributo VIAJE en el token ───────────
  const clients = (await (await fetch(`${api}/clients?clientId=${CLIENT_APP}`, { headers: H })).json()) as Array<{ id: string }>;
  const idCliente = clients[0]?.id;
  if (!idCliente) {
    console.log(`   ⛔ no existe el client \`${CLIENT_APP}\` — corre antes k1-setup-sujeto-humano.ts`);
    process.exit(1);
  }
  const pms = (await (await fetch(`${api}/clients/${idCliente}/protocol-mappers/models`, { headers: H })).json()) as Array<{ name: string }>;
  if (pms.some((m) => m.name === 'clerk_user_id')) {
    console.log('   ↺ el token de `carbon-app` ya lleva `clerk_user_id`');
  } else if (!APLICAR) {
    console.log('   + añadiría `clerk_user_id` al token de `carbon-app`');
  } else {
    const r = await fetch(`${api}/clients/${idCliente}/protocol-mappers/models`, {
      method: 'POST', headers: H,
      body: JSON.stringify({
        name: 'clerk_user_id',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-usermodel-attribute-mapper',
        config: {
          'user.attribute': 'clerk_user_id',
          'claim.name': 'clerk_user_id',
          'jsonType.label': 'String',
          'access.token.claim': 'true',
          'id.token.claim': 'true',
          'userinfo.token.claim': 'true',
        },
      }),
    });
    console.log(`   ${r.ok ? '✅ añadido' : `⛔ HTTP ${r.status}`} \`clerk_user_id\` al token`);
  }

  console.log('\n── LO QUE QUEDA');
  if (!APLICAR) {
    console.log('   (nada: pasada en seco)  ⇒ … f1-federar-keycloak-clerk.ts --aplicar\n');
    return;
  }
  console.log('   ⭐ El token de una persona federada llevará `clerk_user_id`.');
  console.log('   ⏭️ Falta que LA CARA lo use como identidad de gobierno, y medirlo:');
  console.log('      un miembro federado tiene que ver lo que su membresía permite.\n');
}

main().catch((e) => { console.error('⛔', (e as Error).message); process.exit(1); });

// Módulo, no script global: sin un `export` estas constantes serían globales y
// colisionarían con las de cualquier otro script suelto (`Cannot redeclare`).
export {};
