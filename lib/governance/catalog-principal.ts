// ═══════════════════════════════════════════════════════════════════
// lib/governance/catalog-principal.ts
//
// C5 · Quién pregunta, y en nombre de qué inquilino.
//
// ── LA DECISIÓN: NO EMITIMOS TOKENS ────────────────────────────────
// Index Catalog **acepta los mismos tokens que ya acepta Lakekeeper** — los de
// Keycloak. No hay un segundo sistema de identidad, ni claves que rotar, ni un
// `/oauth/token` propio que mantener.
//
// Tres cosas se ganan con eso, y las tres importan:
//   · las identidades de la **Fase A** sirven tal cual: el `client_id` de
//     Keycloak ES el `principal_id` de la cadena de C3;
//   · un motor ya configurado contra Lakekeeper sólo cambia la URI del catálogo;
//   · el día que la red se cierre, el token que valía para uno vale para el otro,
//     así que la migración no pasa por reconfigurar credenciales.
//
// Y una consecuencia que conviene decir: **Fase A no es un prerrequisito
// burocrático de esto — es su materia prima.** Mientras tres servicios compartan
// un `client_id`, esta función devolverá el mismo principal para los tres.
// ═══════════════════════════════════════════════════════════════════

import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { PrincipalRef } from './privilege';

/** Namespace opaco de N·1: `{env}.w_{workspace sin guiones}`. */
const NS_OPACO = /^[a-z0-9-]+\.w_([0-9a-f]{32})$/i;

/**
 * El workspace que gobierna una operación de namespace.
 *
 * ⭐ Es el dividendo de N·1: al espejar el namespace lo INMUTABLE (el inquilino)
 * en vez de la taxonomía, el propio nombre dice de quién es. No hace falta
 * consultar nada, y no hay forma de que mienta.
 *
 * Devuelve `null` para un namespace legacy (`main.default`) — y ese `null`
 * **niega**. Es fail-closed y además crea la presión correcta: lo que no está
 * bajo la forma opaca no se puede gobernar por nombre.
 */
export function workspaceFromNamespace(namespace: string): string | null {
  const m = NS_OPACO.exec(namespace.trim());
  if (!m) return null;
  const h = m[1]!.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// El JWKS se resuelve una vez y `jose` lo cachea + rota solo.
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function jwksSet(): ReturnType<typeof createRemoteJWKSet> {
  if (jwks) return jwks;
  const tokenUri = process.env.LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI;
  if (!tokenUri) throw new Error('falta LAKEHOUSE_CATALOG_OAUTH2_SERVER_URI');
  // `…/protocol/openid-connect/token` → `…/protocol/openid-connect/certs`
  const certs = tokenUri.replace(/\/token\/?$/, '/certs');
  jwks = createRemoteJWKSet(new URL(certs));
  return jwks;
}

export interface AuthenticatedPrincipal {
  principal: PrincipalRef;
  /** El `client_id` tal cual, para poder explicar una negativa. */
  clientId: string;
  /** ⭐ K·1 · El nombre con el que se presenta, para poder decir QUIÉN fue denegado. */
  username?: string;
  /** ⭐ K·1 · Los roles de realm del token (`ws-viewer`, …). Vacío para un servicio. */
  roles: string[];
  /** ⭐ F·1 · `true` si la identidad vino FEDERADA de Clerk (y por tanto es gobernable). */
  federado?: boolean;
}

// ── ⭐⭐⭐ K·1 · DEJAR DE SUPONER QUE TODO TOKEN ES UN SERVICIO ─────
//
// Este módulo llevaba escrita su propia condición de retirada:
//
//   «Un token de client_credentials es SIEMPRE un servicio: no hay persona detrás.
//    Cuando entren agentes con identidad propia, el discriminante saldrá de un CLAIM,
//    no de una suposición.»
//
// Era cierta mientras el realm sólo tuviera clients. Ya no: el 2026-08-15 se midió la
// primera PERSONA hablándole al catálogo, y el discriminante resultó existir y ser legible.
//
// ── EL DISCRIMINANTE, MEDIDO EN VIVO (`k2-gate-sujeto-humano.ts`) ───
//
//   persona   → preferred_username = `carbon-qa-humano`
//               realm_access.roles = ["ws-viewer", …]      ⭐ el rol YA viaja
//   servicio  → preferred_username = `service-account-lakekeeper-spark-editor`
//
// Keycloak nombra al usuario técnico de un client `service-account-<client_id>`. No es una
// convención nuestra: es cómo los crea. Por eso se mira ESE claim y no la ausencia de otro
// —«no trae email» habría clasificado como servicio a cualquier persona sin email—.
//
// ⚠️ **Y falla hacia SERVICIO, no hacia persona.** Si el claim no se puede leer, se sigue
// tratando como servicio: es el comportamiento de hoy, y confundir un servicio con una
// persona le daría los grants de alguien. Al revés sólo deniega de más.
//
// ⚠️ Lo que este cambio NO hace, y conviene no creerlo: **no conecta la identidad de
// Keycloak con la de Clerk**. El `sub` de aquí es un uuid del realm, y los miembros de
// workspace son `user_…` de Clerk. Hasta que exista ese puente, una persona autenticada
// aquí es alguien REAL y sin grants — que es exactamente lo que hace falta para medir la
// puerta contra un tercero, y todavía no para que vea sus tablas.

/** Keycloak llama así al usuario técnico de un client. */
const SERVICE_ACCOUNT = /^service-account-/i;

/**
 * Valida el `Authorization: Bearer` y devuelve el principal, o `null`.
 *
 * **Verifica la FIRMA contra el JWKS de Keycloak**, no sólo decodifica. Un token
 * decodificado sin verificar es un campo de texto que el llamante controla — o
 * sea, ninguna autenticación en absoluto.
 */
export async function principalFromRequest(
  authorization: string | null | undefined,
): Promise<AuthenticatedPrincipal | null> {
  const raw = authorization?.replace(/^Bearer\s+/i, '').trim();
  if (!raw) return null;
  try {
    const { payload } = await jwtVerify(raw, jwksSet());
    // `azp` (authorized party) es el cliente que pidió el token en Keycloak;
    // `client_id` lo emiten algunos flujos. `sub` es el último recurso.
    const clientId =
      (payload.azp as string) || (payload.client_id as string) || (payload.sub as string) || '';
    if (!clientId) return null;

    const username = typeof payload.preferred_username === 'string' ? payload.preferred_username : undefined;
    const subRealm = typeof payload.sub === 'string' ? payload.sub : '';

    // ── ⭐⭐⭐ F·1 · LA IDENTIDAD FEDERADA MANDA SOBRE LA DEL REALM ────
    //
    // Una persona tiene DOS ids: el `sub` de Keycloak (uuid del realm, quien emitió el
    // token) y el `user_…` de Clerk (quien es miembro del workspace). Los grants se derivan
    // de `workspace_members`, así que **el que gobierna es el de Clerk**: autorizar por el
    // `sub` del realm sería preguntar por alguien que no está en ninguna membresía — que es
    // exactamente lo que medía K·3, una persona real y sin grants.
    //
    // El claim lo pone el protocol mapper de `carbon-app`, alimentado por el mapper del IdP
    // (`sub` de Clerk → atributo `clerk_user_id`). Ver `f1-federar-keycloak-clerk.ts`.
    //
    // ⚠️ Sin el claim se sigue usando el `sub` del realm: una persona **no federada** no
    // deja de ser una persona, simplemente no es nadie conocido — y no tener grants es el
    // resultado correcto, no un error.
    const clerkId = typeof payload.clerk_user_id === 'string' ? payload.clerk_user_id.trim() : '';
    const sub = clerkId || subRealm;
    // Fallar hacia SERVICIO: sin `preferred_username` legible, el comportamiento es el de
    // antes. Tratar un servicio como persona le daría los grants de alguien.
    const esPersona = Boolean(username) && !SERVICE_ACCOUNT.test(username!) && Boolean(sub);

    // Los roles de realm sólo cuentan para personas: un servicio autoriza por sus grants,
    // no por roles de usuario.
    const crudos = (payload.realm_access as { roles?: unknown } | undefined)?.roles;
    const roles = esPersona && Array.isArray(crudos)
      ? crudos.filter((r): r is string => typeof r === 'string')
      : [];

    return {
      clientId,
      username,
      roles,
      federado: esPersona && Boolean(clerkId),
      // ⭐ El sujeto de una persona es su `sub`, no el client por el que pidió el token:
      // `carbon-app` es POR DÓNDE entró, no QUIÉN es. Antes se autorizaba al client, y por
      // eso el primer 403 medido decía «carbon-app no puede loadTable» en vez de nombrar a
      // la persona.
      principal: esPersona ? { kind: 'user', id: sub } : { kind: 'service', id: clientId },
    };
  } catch {
    // Firma inválida, expirado, emisor que no toca: todo es «no autenticado».
    // No se distingue hacia fuera — decir POR QUÉ falla un token es ayudar a
    // quien lo está probando.
    return null;
  }
}
