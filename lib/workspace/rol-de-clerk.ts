// ═══════════════════════════════════════════════════════════════════
// lib/workspace/rol-de-clerk.ts
//
// ⭐ El rol de Clerk → el rol de la app. **Un solo sitio**, y por eso salió del route.
//
// Lo usan DOS caminos que tienen que coincidir o el estado oscila:
//   · el webhook (`app/api/clerk-webhook/route.ts`) — el camino normal;
//   · la reparación (`scripts/governance/t3-restaurar-membresias.ts`) — el camino de
//     rescate, que escribe lo que el webhook debió escribir y no escribió.
//
// ⛔ Reparar con una regla distinta de la que aplica el webhook produce un estado que el
// siguiente evento de Clerk deshace. Eso no es un arreglo: es un arreglo con caducidad,
// y de los que parecen un fallo nuevo cuando se rompen.
// ═══════════════════════════════════════════════════════════════════

export const VALID_ROLES = ['owner', 'admin', 'editor', 'viewer', 'guest'] as const;
export type AppRole = (typeof VALID_ROLES)[number];

/**
 * Map Clerk's role string → our role enum.
 *
 *   1. If the membership is for the workspace creator → 'owner' (always
 *      wins, regardless of what Clerk stores).
 *   2. Strip the `org:` prefix and match against our enum directly.
 *      Since the admin created custom Clerk roles with the same keys as
 *      our enum (editor, viewer, guest), this is a clean 1:1 mapping.
 *   3. Clerk's built-in `member` role is legacy — we treat it as `viewer`.
 *   4. Any unknown custom role defaults to `viewer` (least privilege).
 */
export function resolveAppRole(
  userId: string,
  clerkRole: string,
  ownerUserId: string,
): AppRole {
  if (userId === ownerUserId) return 'owner';

  const bare = (clerkRole || '').startsWith('org:')
    ? clerkRole.slice(4)
    : clerkRole;

  switch (bare) {
    case 'admin':  return 'admin';
    case 'editor': return 'editor';
    case 'viewer': return 'viewer';
    case 'guest':  return 'guest';
    case 'member': return 'viewer'; // legacy Clerk default
    default:       return 'viewer'; // unknown custom role → least privilege
  }
}
