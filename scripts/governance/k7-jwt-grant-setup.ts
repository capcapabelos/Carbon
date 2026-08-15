#!/usr/bin/env tsx
// ═══════════════════════════════════════════════════════════════════
// ⭐⭐⭐ K·7 · EL CANJE — JWT Authorization Grant (RFC 7523), configurado y MEDIDO
//
//   KC_ADMIN_USER=… KC_ADMIN_PASS=… npx tsx scripts/governance/k7-jwt-grant-setup.ts [--aplicar]
//
// Cierra el circuito de identidad: con esto el SERVIDOR puede cambiar la aserción de
// Clerk de una persona por un token del realm — y ese token ya lo sabe validar
// `catalog-principal.ts`, que además lee `realm_access.roles`. **La cara no cambia**;
// sólo empieza a recibir personas.
//
// ── POR QUÉ ESTE CAMINO ────────────────────────────────────────────
// Medido en el despliegue (Keycloak 26.6.4):
//   `TOKEN_EXCHANGE` (external→internal v1) .... disabled · PREVIEW **y deprecado**
//   `TOKEN_EXCHANGE_EXTERNAL_INTERNAL_V2` ...... disabled · EXPERIMENTAL
//   `JWT_AUTHORIZATION_GRANT` .................. ✅ enabled · soportado desde 26.5
//
// ── ⭐⭐⭐ LO QUE COSTÓ AVERIGUAR, Y QUE NO ESTÁ DOCUMENTADO ────────
//
// ①  **El IdP de brokering NO sirve para el canje.** `clerk` es de tipo `oidc` y declara
//    `JWT_AUTHORIZATION_GRANT` entre sus `types` —eso es lo que el proveedor SOPORTA, no
//    lo que está encendido—. Escribirle `jwtAuthorizationGrant: 'true'` en `config` se
//    guarda sin error y **no habilita nada**: `config` es un mapa libre.
//    ⇒ Hace falta un IdP del tipo DEDICADO `jwt-authorization-grant`, que lo es por
//      definición (sus `types` son exactamente `["JWT_AUTHORIZATION_GRANT"]`).
//    ⚠️ Y NO choca con el `clerk` de brokering pese a compartir `issuer`: el buscador
//      sólo mira los proveedores habilitados para el grant. Medido.
//
// ②  **Las claves del cliente son éstas, y no las que sugiere la doc por su etiqueta:**
//        oauth2.jwt.authorization.grant.enabled = true
//        oauth2.jwt.authorization.grant.idp     = <alias del IdP>
//    Nueve nombres plausibles probados uno a uno contra el endpoint: los nueve
//    devolvieron el mismo error. Salieron de la fuente de la consola de admin.
//
// ③  **`allowedClockSkew` no es opcional.** Sin él, cualquier desfase del emisor sale
//    como `Token was issued in the future`, que no se parece a «tu reloj va adelantado».
//
// ── 🪤 CÓMO SE VERIFICA, Y POR QUÉ ASÍ ─────────────────────────────
// No releyendo lo que se escribió —eso sólo prueba que el mapa admite la clave—, sino
// mandando una aserción REAL firmada con una clave de usar y tirar y mirando **hasta qué
// eslabón llega**. Cada mensaje de error identifica un eslabón distinto:
//
//   «not a valid JWT» .............. ni siquiera parseó  ⇒ probe inútil, no discrimina
//   «No Identity Provider …» ....... el IdP no resuelve por `iss`
//   «… not allowed for the client» . el cliente no lo tiene permitido
//   «issued in the future» ......... falta tolerancia de reloj
//   «Invalid signature» ............ ✅ TODO LO DEMÁS ESTÁ BIEN — sólo falta que la
//                                     firma sea de Clerk de verdad
//
// ⭐ El primer probe de este script mandaba `'esto.no.es-un-jwt'` y contestaba lo mismo
//   antes y después de cada cambio. Parecía un veredicto y era una CEGUERA: moría en el
//   parseo, antes de tocar nada de lo que se quería medir. **Un control negativo que
//   falla demasiado pronto no distingue nada.**
//
// ⚠️ Sin `--aplicar` sólo mide.
// ═══════════════════════════════════════════════════════════════════

import { SignJWT, generateKeyPair } from 'jose';

const BASE = (process.env.KC_URL ?? 'https://charming-consideration-production.up.railway.app').replace(/\/$/, '');
const REALM = process.env.KC_REALM ?? 'lakehouse';
const APLICAR = process.argv.includes('--aplicar');

const IDP_BROKER = 'clerk';                 // el de navegador, de tipo `oidc`
const IDP_GRANT = 'clerk-grant';            // el DEDICADO, para el canje
const CLIENTE = 'carbon-server';
const ISS_CLERK = 'https://clerk.paladio.io';
const JWKS_CLERK = 'https://clerk.paladio.io/.well-known/jwks.json';
const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

/** Las DOS claves reales, sacadas de la fuente de la consola de admin. */
const ATTR_ENABLED = 'oauth2.jwt.authorization.grant.enabled';
const ATTR_IDP = 'oauth2.jwt.authorization.grant.idp';

/** Las que se probaron y NO son. Se limpian para no dejar configuración de mentira. */
const ATTRS_FALSOS = [
  'jwt.authorization.grant.enabled', 'jwt.authorization.grant.identity.providers',
  'oauth2.jwt.authorization.grant.identity.providers', 'jwtAuthorizationGrantIdentityProviders',
  'jwt.authorization.grant.idps', 'jwt.authorization.grant.allowed.identity.providers',
  'jwtAuthorizationGrant.identityProviders', 'jwt.authorization.grant.providers',
  'identityProviders.jwtAuthorizationGrant', 'standard.jwt.authorization.grant.identity.providers',
];
/** Y lo mismo en el IdP de brokering, donde tampoco hacían nada. */
const CONFIG_IDP_FALSOS = ['jwtAuthorizationGrant', 'allowAssertionReuse', 'maxAssertionExpiration',
                           'assertionSignatureAlgorithm'];

interface ClienteKC { id: string; clientId: string; attributes?: Record<string, string>; [k: string]: unknown }
interface IdpKC { alias: string; providerId: string; config: Record<string, string>; types?: string[]; [k: string]: unknown }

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

/** Los eslabones, del más temprano al más tardío. El último es el éxito de configuración. */
const ESLABONES: Array<{ patron: RegExp; eslabon: string; ok: boolean }> = [
  { patron: /not a valid JWT/i, eslabon: 'la aserción ni parsea (el probe no discrimina)', ok: false },
  { patron: /No Identity Provider/i, eslabon: 'ningún IdP habilitado resuelve ese `iss`', ok: false },
  { patron: /not allowed for the client/i, eslabon: 'el cliente no tiene permitido ese IdP', ok: false },
  { patron: /issued in the future|expired|not before/i, eslabon: 'tiempos: falta tolerancia de reloj', ok: false },
  { patron: /Invalid signature/i, eslabon: '✅ CADENA COMPLETA — sólo falta firma real de Clerk', ok: true },
  { patron: /user|not found|linked/i, eslabon: '✅ firma OK — el sujeto no está vinculado', ok: true },
];

async function probe(secret: string, sub: string): Promise<{ crudo: string; eslabon: string; ok: boolean }> {
  const { privateKey } = await generateKeyPair('RS256');
  // 2 minutos atrás: el reloj del emisor no tiene por qué coincidir con el del servidor,
  // y ese desfase es lo que produce «issued in the future» — un error que manda a mirar
  // la aserción cuando el problema es el reloj.
  const t0 = Math.floor(Date.now() / 1000) - 120;
  const assertion = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(ISS_CLERK).setAudience(`${BASE}/realms/${REALM}`).setSubject(sub)
    .setJti(`probe-${t0}-${Math.random().toString(36).slice(2)}`)
    .setIssuedAt(t0).setNotBefore(t0).setExpirationTime(t0 + 600)
    .sign(privateKey);

  const r = await fetch(`${BASE}/realms/${REALM}/protocol/openid-connect/token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: JWT_BEARER, client_id: CLIENTE, client_secret: secret, assertion }),
  });
  const crudo = `${r.status} ${(await r.text()).slice(0, 200)}`;
  const m = ESLABONES.find((e) => e.patron.test(crudo));
  return { crudo, eslabon: m?.eslabon ?? '(motivo no catalogado)', ok: m?.ok ?? false };
}

async function main(): Promise<void> {
  const t = await tokenAdmin();
  const api = (ruta: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`${BASE}/admin/realms/${REALM}${ruta}`, {
      ...init,
      headers: {
        authorization: `Bearer ${t}`,
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });

  console.log(`\n⭐⭐⭐ K·7 · JWT Authorization Grant (RFC 7523)`);
  console.log(`   modo: ${APLICAR ? '⚠️  APLICAR' : 'en seco'}\n`);

  const idps = await (await api('/identity-provider/instances')).json() as IdpKC[];
  const grant = idps.find((i) => i.alias === IDP_GRANT) ?? null;
  const broker = idps.find((i) => i.alias === IDP_BROKER) ?? null;
  const clientes = await (await api('/clients?max=200')).json() as ClienteKC[];
  const cliente = clientes.find((c) => c.clientId === CLIENTE) ?? null;

  console.log(`── ESTADO`);
  console.log(`   IdP '${IDP_GRANT}' (dedicado) : ${grant ? `✅ ${grant.providerId}` : '⛔ no existe'}`);
  console.log(`   IdP '${IDP_BROKER}' (navegador): ${broker ? `✅ ${broker.providerId}` : '⛔ no existe'}`);
  console.log(`   cliente '${CLIENTE}'          : ${cliente ? '✅' : '⛔ no existe'}`);
  if (cliente) {
    console.log(`      ${ATTR_ENABLED} = ${cliente.attributes?.[ATTR_ENABLED] ?? '(sin poner)'}`);
    console.log(`      ${ATTR_IDP} = ${cliente.attributes?.[ATTR_IDP] ?? '(sin poner)'}`);
  }

  if (!APLICAR) {
    console.log(`\n   (en seco) con \`--aplicar\` se aseguraría el IdP dedicado, el cliente`);
    console.log(`   confidencial y sus dos atributos, y se probaría hasta qué eslabón llega.\n`);
    return;
  }

  // ── ① El IdP DEDICADO ────────────────────────────────────────────
  const cfgGrant = {
    issuer: ISS_CLERK,
    useJwksUrl: 'true',
    jwksUrl: JWKS_CLERK,
    allowedClockSkew: '60',
  };
  if (!grant) {
    const r = await api('/identity-provider/instances', {
      method: 'POST',
      body: JSON.stringify({
        alias: IDP_GRANT, displayName: 'Clerk · canje de aserción (RFC 7523)',
        providerId: 'jwt-authorization-grant', enabled: true, config: cfgGrant,
      }),
    });
    if (!r.ok) throw new Error(`crear ${IDP_GRANT}: ${r.status} ${await r.text()}`);
    console.log(`\n   ➕ IdP '${IDP_GRANT}' creado`);
  } else {
    // ⚠️ Representación ENTERA: el PUT del IdP reemplaza, igual que el de usuario.
    const r = await api(`/identity-provider/instances/${IDP_GRANT}`, {
      method: 'PUT', body: JSON.stringify({ ...grant, config: { ...grant.config, ...cfgGrant } }),
    });
    if (!r.ok) throw new Error(`actualizar ${IDP_GRANT}: ${r.status} ${await r.text()}`);
    console.log(`\n   ♻️  IdP '${IDP_GRANT}' actualizado`);
  }

  // ── ② Limpiar del IdP de brokering las claves que no hacían nada ──
  if (broker && CONFIG_IDP_FALSOS.some((k) => k in broker.config)) {
    const limpio = { ...broker.config };
    for (const k of CONFIG_IDP_FALSOS) delete limpio[k];
    const r = await api(`/identity-provider/instances/${IDP_BROKER}`, {
      method: 'PUT', body: JSON.stringify({ ...broker, config: limpio }),
    });
    if (!r.ok) throw new Error(`limpiar ${IDP_BROKER}: ${r.status} ${await r.text()}`);
    console.log(`   🧹 '${IDP_BROKER}': retiradas claves que no habilitaban nada`);
  }

  // ── ③ El cliente confidencial ────────────────────────────────────
  const base = {
    clientId: CLIENTE,
    name: 'Carbon · servidor (canje de aserción de Clerk)',
    description: 'Cliente confidencial que canjea la sesión de una persona por un token del realm (RFC 7523).',
    enabled: true,
    publicClient: false,          // el JWT grant EXIGE cliente confidencial
    protocol: 'openid-connect',
    // Sólo el canje. Un cliente que además pudiera flujo de navegador, contraseña o
    // cuenta de servicio sería superficie de más a cambio de nada.
    standardFlowEnabled: false,
    implicitFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: false,
  };
  let clienteId = cliente?.id;
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(cliente?.attributes ?? {})) {
    if (!ATTRS_FALSOS.includes(k)) attrs[k] = v;   // 🧹 fuera la configuración de mentira
  }
  attrs[ATTR_ENABLED] = 'true';
  attrs[ATTR_IDP] = IDP_GRANT;

  if (!clienteId) {
    const r = await api('/clients', { method: 'POST', body: JSON.stringify({ ...base, attributes: attrs }) });
    if (!r.ok) throw new Error(`crear cliente: ${r.status} ${await r.text()}`);
    clienteId = r.headers.get('location')?.split('/').pop();
    console.log(`   ➕ cliente '${CLIENTE}' creado`);
  } else {
    const r = await api(`/clients/${clienteId}`, {
      method: 'PUT', body: JSON.stringify({ ...cliente, ...base, attributes: attrs }),
    });
    if (!r.ok) throw new Error(`actualizar cliente: ${r.status} ${await r.text()}`);
    console.log(`   ♻️  cliente '${CLIENTE}' actualizado`);
  }
  if (!clienteId) throw new Error('cliente sin id');

  // ── ③·b ⭐⭐ El mapper del `clerk_user_id` — EN ESTE CLIENTE ──────
  //
  // 🪤 Los protocol mappers son **por cliente**. El de `clerk_user_id` existía en
  // `carbon-app` (el público, de F·1), y el token del canje lo emite `carbon-server`:
  // `azp = carbon-server`. Resultado medido: el canje devolvía 200, el token traía a la
  // persona y sus roles… **y el claim no llegaba**.
  //
  // ⇒ Sin este claim la cara resuelve al `sub` del REALM (un uuid) en vez de al `user_…`
  // de Clerk, y `loadGrantsForPrincipal` pregunta por alguien que no está en ninguna
  // membresía: la persona entra, es real, y **no tiene ni un permiso**. Un fallo que no
  // se parece a su causa — se lee como «no tiene acceso», no como «falta un mapper».
  const mappers = await (await api(`/clients/${clienteId}/protocol-mappers/models`)).json()
    .catch(() => []) as Array<{ id: string; name: string }>;
  if (!mappers.some((m) => m.name === 'clerk_user_id')) {
    const r = await api(`/clients/${clienteId}/protocol-mappers/models`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'clerk_user_id',
        protocol: 'openid-connect',
        protocolMapper: 'oidc-usermodel-attribute-mapper',
        config: {
          'user.attribute': 'clerk_user_id',
          'claim.name': 'clerk_user_id',
          'jsonType.label': 'String',
          // En el ACCESS token, que es el que viaja a la cara. En el id token y el
          // userinfo no hace falta y sería exponerlo de más.
          'access.token.claim': 'true',
          'id.token.claim': 'false',
          'userinfo.token.claim': 'false',
        },
      }),
    });
    if (!r.ok) throw new Error(`crear mapper: ${r.status} ${await r.text()}`);
    console.log(`   ➕ mapper 'clerk_user_id' añadido a '${CLIENTE}'`);
  }

  const secreto = (await (await api(`/clients/${clienteId}/client-secret`)).json() as { value: string }).value;

  // ── ④ El probe por eslabones ─────────────────────────────────────
  const r = await probe(secreto, 'user_sujeto_inexistente');
  console.log(`\n── PROBE (aserción bien formada, firmada con clave AJENA)`);
  console.log(`   ${r.crudo}`);
  console.log(`   eslabón: ${r.eslabon}`);
  console.log(`\n🔒 configuración del canje: ${r.ok ? 'VERDE' : 'ROJA'}`);

  console.log(`\n── LO QUE FALTA, Y NECESITA LA INSTANCIA **LIVE** DE CLERK`);
  console.log(`   ① una plantilla JWT en Clerk con  aud = ${BASE}/realms/${REALM}`);
  console.log(`   ② los miembros reales vinculados en el realm al IdP '${IDP_GRANT}'`);
  console.log(`      (K·5, con los user_… de la instancia live — los de dev no valen)`);
  console.log(`\n   client_id = ${CLIENTE}   ·   secreto en /clients/${clienteId}/client-secret\n`);

  process.exit(r.ok ? 0 : 1);
}

main().catch((e) => { console.error('⛔', e instanceof Error ? e.message : e); process.exit(3); });
