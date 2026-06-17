// app/api/organization/groups/_grants.ts
// ═══════════════════════════════════════════════════════════════════
// Group permission delegation — capability resolution shared by the
// groups routes. Grants on a group (manage_permissions /
// manage_membership) let a member administer THAT group even without a
// workspace-admin role; workspace owners/admins are elevated to both.
//
// This is the single source of truth for the elevation + grant rule.
// resolveGroupCapabilities reads it from the tables (write paths);
// deriveViewerRoles is the pure equivalent for the list endpoint, which
// already holds the caller's workspace role + every grant row.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';

export type GroupGrantRole = 'manage_permissions' | 'manage_membership';

export interface GroupCapabilities {
  /** The caller's effective grant roles on the group (admin-elevated). */
  roles: string[];
  /** Add/remove members. Implied by canManagePermissions. */
  canManageMembers: boolean;
  /** Grant permissions to others + edit group metadata. */
  canManagePermissions: boolean;
}

function deriveCapabilities(roles: string[]): GroupCapabilities {
  const canManagePermissions = roles.includes('manage_permissions');
  const canManageMembers = canManagePermissions || roles.includes('manage_membership');
  return { roles, canManageMembers, canManagePermissions };
}

/**
 * Resolve a caller's effective capabilities on a single group. Workspace
 * owners/admins are elevated to both grants; everyone else gets their
 * explicit grant roles (or none). Used on the write paths.
 */
export async function resolveGroupCapabilities(
  groupId: string,
  userId: string,
): Promise<GroupCapabilities> {
  const { data: group, error: gErr } = await supabaseAdmin
    .from('workspace_groups')
    .select('workspace_id')
    .eq('id', groupId)
    .maybeSingle();
  if (gErr) throw new Error(gErr.message);
  if (!group) return deriveCapabilities([]);

  const [{ data: member, error: mErr }, { data: grant, error: pErr }] = await Promise.all([
    supabaseAdmin
      .from('workspace_members')
      .select('role')
      .eq('workspace_id', group.workspace_id)
      .eq('user_id', userId)
      .maybeSingle(),
    supabaseAdmin
      .from('workspace_group_permissions')
      .select('roles')
      .eq('group_id', groupId)
      .eq('user_id', userId)
      .maybeSingle(),
  ]);
  if (mErr) throw new Error(mErr.message);
  if (pErr) throw new Error(pErr.message);

  if (member && (member.role === 'owner' || member.role === 'admin')) {
    return deriveCapabilities(['manage_permissions', 'manage_membership']);
  }
  return deriveCapabilities((grant?.roles as string[] | undefined) ?? []);
}

/**
 * Pure equivalent for the list endpoint, which already knows the caller's
 * workspace role and holds every grant row — same elevation rule, no
 * extra round-trip.
 */
export function deriveViewerRoles(
  isWorkspaceAdmin: boolean,
  explicitRoles: string[],
): string[] {
  return isWorkspaceAdmin ? ['manage_permissions', 'manage_membership'] : explicitRoles;
}
