// ═══════════════════════════════════════════════════════════════════
// lib/governance/keycloak-token.ts
//
// ⭐⭐⭐ H1 · EL CANJE, en el servidor — de la sesión de Clerk al token del realm.
//
// ── ⚠️⚠️ ESTADO: INERTE desde el 2026-08-16. NO lo llama ningún camino vivo ──
//
// Su único consumidor era `/api/governance`, que dejó de canjear. El motivo no fue que
// el canje estuviera mal —funciona, y está probado en vivo (K·9)—, sino que **no
// cambiaba ninguna decisión**: el principal que producía era el mismo `user_…` de Clerk
// que la sesión ya tenía, y `realm_access.roles` no lo lee ningún decisor. Ver
// `lib/governance/sujeto.ts`.
//
// ⭐ Se conserva entero, y no «por si acaso»: es la pieza que hace falta el día que la
// membresía de rol viva de verdad en Keycloak (H3). Ese día, el sitio que vuelve a
// llamarla es `sujeto.ts`, que es uno.
//
// ⛔ Lo que NO hay que hacer es tratarlo como código muerto y borrarlo: eso convertiría
// H3 en volver a montar el circuito de identidad entero, que costó una sesión completa.
//
// La aplicación autentica a la persona con Clerk. El catálogo autoriza con Keycloak. Esta
// es la pieza que las une, y lo hace **por el estándar**: JWT Authorization Grant
// (RFC 7523), `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`.
//
//   sesión Clerk ──getToken({template:'keycloak'})──▶ aserción
//        └──▶ POST /token (jwt-bearer) ──▶ token del realm ──▶ la cara ya lo sabe validar
//
// ── POR QUÉ ESTE CAMINO ────────────────────────────────────────────
// Medido contra el despliegue (Keycloak 26.6.4, `k4-censo-del-realm.ts`):
//   external→internal token exchange v1 .... PREVIEW **y deprecado**
//   external→internal v2 ................... EXPERIMENTAL
//   JWT Authorization Grant ................ ✅ soportado, y habilitado
// Y verificado en vivo por `k9-gate-canje-en-vivo.ts`: el token resultante identifica a la
// PERSONA, trae `clerk_user_id` y trae `realm_access.roles` con los composites expandidos.
//
// ── ⚠️ LO QUE ESTE MÓDULO **NO** HACE ──────────────────────────────
// **No autoriza.** Devuelve un token; quien decide sigue siendo `decidePrivilege` sobre
// los grants del catálogo. Y **no valida la firma**: eso lo hace `catalog-principal.ts`
// contra el JWKS, que es donde debe estar — tener dos validadores es tener uno que un día
// se queda atrás.
//
// ── 🪤 LAS TRAMPAS QUE COSTARON ENCONTRAR ──────────────────────────
//  ⛔ **Los protocol mappers son POR CLIENTE.** El de `clerk_user_id` estaba en
//     `carbon-app` y el token del canje lo emite `carbon-server`: el canje devolvía 200,
//     el token traía a la persona y sus roles, y **el claim no llegaba**. Sin él, la cara
//     resuelve al `sub` del realm (un uuid) en vez de al `user_…` de Clerk, y la persona
//     entra siendo real y sin un solo permiso.
//  ⛔ **El IdP de brokering no sirve para el canje**: hace falta uno del tipo dedicado
//     `jwt-authorization-grant` (aquí, `clerk-grant`), y el sujeto tiene que estar
//     vinculado a ÉSE.
// ═══════════════════════════════════════════════════════════════════

const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';

/** La plantilla de Clerk que pone el `aud` del realm. Ver `k8-plantilla-jwt-clerk.ts`. */
export const CLERK_JWT_TEMPLATE = 'keycloak';

export interface TokenDeRealm {
  accessToken: string;
  /** Epoch ms en el que deja de valer. */
  expiraEn: number;
}

/**
 * Caché en memoria, por sujeto.
 *
 * Sin ella cada llamada a la API de gobernanza costaría **dos viajes de red extra**
 * —acuñar en Clerk y canjear en Keycloak— antes de mirar un solo permiso.
 *
 * ⚠️ La clave es el `user_…` de Clerk y nada más. Cachear por sesión, por workspace o por
 * cualquier cosa compuesta abre la puerta a que dos claves distintas devuelvan el token de
 * la misma persona… o peor, a que una colisión devuelva el de otra. Un caché de
 * credenciales sólo puede equivocarse en la dirección de pedir otro token; nunca en la de
 * entregar el ajeno.
 */
const cache = new Map<string, TokenDeRealm>();

/**
 * Margen antes de la expiración. Un token que caduca *mientras viaja* produce un 401 que
 * parece una denegación de permisos y no lo es — el error más caro de diagnosticar de
 * todos, porque manda a mirar la retícula.
 */
const MARGEN_MS = 30_000;

function urlDeToken(): string {
  // Se reutiliza la MISMA variable que ya usa la cara para el JWKS: dos variables para el
  // mismo servidor acabarían apuntando a realms distintos, y el síntoma sería «firma
  // inválida» sobre un token perfectamente bueno.
  const uri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI;
  if (!uri) throw new Error('falta LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  return uri;
}

/** Lo que el módulo necesita del entorno, comprobado de una vez para poder decir QUÉ falta. */
export function configuracionDelCanje(): { clientId: string; clientSecret: string; tokenUrl: string } {
  const clientId = process.env.KEYCLOAK_EXCHANGE_CLIENT_ID;
  const clientSecret = process.env.KEYCLOAK_EXCHANGE_CLIENT_SECRET;
  const faltan = [
    !clientId && 'KEYCLOAK_EXCHANGE_CLIENT_ID',
    !clientSecret && 'KEYCLOAK_EXCHANGE_CLIENT_SECRET',
  ].filter(Boolean);
  if (faltan.length) throw new Error(`el canje no está configurado: falta ${faltan.join(', ')}`);
  return { clientId: clientId!, clientSecret: clientSecret!, tokenUrl: urlDeToken() };
}

/**
 * ⭐ **El canje.** Cambia una aserción de Clerk por un token del realm.
 *
 * @param assertion el JWT de la plantilla `keycloak` (`getToken({ template })`).
 * @param sujeto    el `user_…`, sólo para la caché. No se manda a Keycloak: quien dice
 *                  quién es la persona es la aserción firmada, no un parámetro.
 */
export async function canjearAsercion(assertion: string, sujeto: string): Promise<TokenDeRealm> {
  const enCache = cache.get(sujeto);
  if (enCache && enCache.expiraEn - MARGEN_MS > Date.now()) return enCache;

  const { clientId, clientSecret, tokenUrl } = configuracionDelCanje();
  const r = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: JWT_BEARER,
      client_id: clientId,
      client_secret: clientSecret,
      assertion,
    }),
  });

  if (!r.ok) {
    const cuerpo = await r.text();
    // ⚠️ El motivo se PROPAGA. Los errores de este canje son diagnósticos —«el sujeto no
    // está vinculado», «firma inválida», «issued in the future»— y cada uno señala una
    // pieza distinta. Tragarlos y devolver «no autorizado» convertiría un problema de
    // configuración en uno de permisos, que es donde nadie lo encontraría.
    throw new Error(`canje rechazado (${r.status}): ${cuerpo.slice(0, 300)}`);
  }

  const { access_token: accessToken, expires_in: expiresIn } =
    await r.json() as { access_token: string; expires_in: number };

  const token: TokenDeRealm = {
    accessToken,
    // `expires_in` viene en segundos y puede faltar; 60s es un suelo conservador: si el
    // servidor no lo dice, se prefiere canjear de más a servir un token caducado.
    expiraEn: Date.now() + (Number(expiresIn) > 0 ? Number(expiresIn) : 60) * 1000,
  };
  cache.set(sujeto, token);
  return token;
}

/** Para las pruebas y para un cierre de sesión: un token cacheado sobrevive al logout. */
export function olvidarToken(sujeto: string): void {
  cache.delete(sujeto);
}

/** Sólo para tests. */
export function vaciarCacheDeTokens(): void {
  cache.clear();
}
