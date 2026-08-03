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
}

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
    return {
      clientId,
      // Un token de `client_credentials` es SIEMPRE un servicio: no hay persona
      // detrás. Cuando entren agentes con identidad propia, el discriminante
      // saldrá de un claim, no de una suposición.
      principal: { kind: 'service', id: clientId },
    };
  } catch {
    // Firma inválida, expirado, emisor que no toca: todo es «no autenticado».
    // No se distingue hacia fuera — decir POR QUÉ falla un token es ayudar a
    // quien lo está probando.
    return null;
  }
}
