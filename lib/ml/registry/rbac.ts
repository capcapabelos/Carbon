// lib/ml/registry/rbac.ts
//
// Permission matrix for registry mutations. Workspace roles come from
// the auth layer (`lib/graphs/auth.ts`); this file defines what each
// role can do *within the registry*.
//
// Promotion to / demotion from `production` is governance: an editor
// must not be able to swing live serving traffic. Everything else is a
// normal write.
//
// Cleanly separated from the service layer so PR5.4 (alias RBAC) can
// reuse the same `Role` import + tier helpers without coupling to the
// rest of the auth module's runtime imports.

import type { Role } from '@/lib/graphs/auth';
import type { ModelStage } from './types';

const ADMIN_TIER: ReadonlySet<Role> = new Set<Role>(['owner', 'admin']);
const WRITE_TIER: ReadonlySet<Role> = new Set<Role>(['owner', 'admin', 'editor']);

export function isAdminTier(role: Role): boolean {
  return ADMIN_TIER.has(role);
}

export function isWriteTier(role: Role): boolean {
  return WRITE_TIER.has(role);
}

/**
 * Stage-transition matrix. Touching `production` (in either direction)
 * requires the admin tier; any other transition is a write-tier action.
 *
 * The function returns *only* the boolean — the caller throws the
 * tagged error so error messages stay consistent.
 */
export function canTransitionStage(
  role: Role,
  fromStage: ModelStage,
  toStage: ModelStage,
): boolean {
  if (toStage === 'production' || fromStage === 'production') {
    return isAdminTier(role);
  }
  return isWriteTier(role);
}

/**
 * Alias-mutation matrix (used by PR5.4). `@production` is the canonical
 * serving alias and gets the same governance bar as production-stage
 * touches; other aliases are write-tier.
 */
export function canMutateAlias(role: Role, alias: string): boolean {
  if (alias === '@production') return isAdminTier(role);
  return isWriteTier(role);
}
