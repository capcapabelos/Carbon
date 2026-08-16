// ═══════════════════════════════════════════════════════════════════
// lib/governance/sujeto.ts
//
// ⭐⭐⭐ QUIÉN ES LA PERSONA QUE PIDE — **un solo sitio**, y por eso existe el fichero.
//
// ── EL PROBLEMA QUE CIERRA (2026-08-16) ──────────────────────────────────────
// Había DOS caminos de identidad para el mismo plano y para el mismo tipo de sujeto:
//
//   · el SQL Editor        → el `user_…` de la sesión de Clerk, directo;
//   · `/api/governance`    → sesión → aserción → canje RFC 7523 → token del realm →
//                            `principalFromRequest` → … el mismo `user_…`.
//
// No eran dos identidades: eran dos maneras de llegar al MISMO string. Medido antes de
// decidir:
//   ⭐ **nadie consume `realm_access.roles`.** Los roles que deciden los da
//     `rolesDelPrincipal(id, workspaceId)`, que lee la BASE. El token del realm se
//     validaba entero para leerle un campo, `clerk_user_id`, que la sesión ya tenía.
//
// ⇒ Decidido el 08-16: **el id de sesión basta y la puerta se simplifica.** Se ganan
// tres modos de fallo menos, dos saltos de red menos por petición, y la gobernanza
// vuelve a funcionar en local (la plantilla `keycloak` sólo existe en la instancia LIVE
// de Clerk, y ése era el 502 que nadie sabía explicar).
//
// ── ⚠️ LO QUE SE PIERDE, DICHO EN VOZ ALTA ───────────────────────────────────
// El canje comprobaba **de rebote** que la persona estuviera aprovisionada y vinculada
// en el realm: si no lo estaba, fallaba. Eso era un efecto colateral, no un control
// diseñado — y un control que nadie escribió es un control que nadie mantiene. Si esa
// comprobación se quiere, se escribe aquí y se dice que es un requisito.
//
// ── ⏭️ CUÁNDO HAY QUE DESHACER ESTO ──────────────────────────────────────────
// El día que la membresía de rol viva de verdad en Keycloak (H3) y `realm_access.roles`
// DECIDA algo, el sujeto tiene que volver a salir del realm. **Éste es el único sitio
// que habría que tocar**, y por eso la función existe aunque su cuerpo sea una línea:
// lo que se está fijando no es el cálculo, es el punto donde se decide.
//
// ── LO QUE ESTO NO TOCA ──────────────────────────────────────────────────────
// ⚠️ `principalFromRequest` sigue siendo la identidad de las MÁQUINAS: la cara Iceberg,
// `/api/management/v1` y `/api/storage/credential` reciben un bearer real y no tienen
// sesión de navegador. Ahí el token no es un rodeo, es la única identidad que hay. No
// son un tercer camino duplicado: son otro tipo de sujeto.
// ═══════════════════════════════════════════════════════════════════

import type { PrincipalRef } from './privilege';

/**
 * El sujeto de una petición con **sesión de navegador**.
 *
 * `userId` viene de `requireWorkspace()` / `principalDeSesion()`, que es donde la
 * sesión de Clerk ya se verificó y se ató a un inquilino. Aquí no se vuelve a
 * comprobar nada: esto sólo dice **de qué forma** se nombra a esa persona ante el
 * plano de permisos.
 */
export function sujetoDeSesion(userId: string): PrincipalRef {
  return { kind: 'user', id: userId };
}
