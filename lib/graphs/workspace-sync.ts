// lib/graphs/workspace-sync.ts
/**
 * Lazy self-heal for the race between Clerk accepting an invite and our
 * webhook creating the `workspace_members` row.
 *
 * Flow:
 *   User accepts invite → Clerk creates OrganizationMembership → Clerk
 *   sends webhook → we INSERT workspace_members.
 *
 * Webhook delivery can lag by 0.5–30 s (Clerk retries on 5xx too). If the
 * freshly-invited user hits an API route during that window, they'd get a
 * 403 `not_a_member`. Instead of that dead-end, this helper:
 *
 *   1. Asks Clerk whether the user actually has a membership in that org
 *   2. If yes → resolves the role, UPSERTs the row ourselves, and returns
 *      the context so the caller can continue.
 *   3. If no → returns null (caller emits 403 as before).
 *
 * Idempotent: the webhook handler uses the same `workspace_id,user_id`
 * unique constraint, so running both in parallel is safe.
 */

import supabaseAdmin from '@/lib/db/client';
import { apiLogger } from '@/lib/logger';

const CLERK_API = process.env.CLERK_API_URL ?? 'https://api.clerk.com/v1';

interface ClerkMembership {
  id: string;
  role: string;
  public_user_data: { user_id: string };
  organization: { id: string };
}

const VALID_ROLES = ['owner', 'admin', 'editor', 'viewer', 'guest'] as const;
type AppRole = (typeof VALID_ROLES)[number];

function mapClerkRole(clerkRole: string, isOwner: boolean): AppRole {
  if (isOwner) return 'owner';
  const bare = (clerkRole || '').startsWith('org:') ? clerkRole.slice(4) : clerkRole;
  switch (bare) {
    case 'admin':  return 'admin';
    case 'editor': return 'editor';
    case 'viewer': return 'viewer';
    case 'guest':  return 'guest';
    default:       return 'viewer';
  }
}

/**
 * Try to look up the caller's Clerk membership for the active org and
 * mirror it into `workspace_members`. Returns the new membership row or
 * null if no membership exists in Clerk either.
 */
export async function syncPendingMembership(
  userId: string,
  clerkOrgId: string,
): Promise<{ workspaceId: string; role: AppRole } | null> {
  const secret = process.env.CLERK_SECRET_KEY;
  if (!secret) {
    apiLogger.warn('[workspace-sync] CLERK_SECRET_KEY not set — skipping lazy sync');
    return null;
  }

  // 1. Resolve the workspace row. If the org hasn't been synced yet the
  //    webhook for organization.created probably failed — log and bail.
  const { data: ws } = await supabaseAdmin
    .from('workspaces')
    .select('id, owner_user_id')
    .eq('clerk_org_id', clerkOrgId)
    .maybeSingle();

  if (!ws) {
    apiLogger.warn({ clerkOrgId }, '[workspace-sync] workspace row missing');
    return null;
  }

  // 2. Ask Clerk whether this user truly has a membership in that org.
  let membership: ClerkMembership | null = null;
  try {
    const url = `${CLERK_API}/organizations/${encodeURIComponent(clerkOrgId)}/memberships?user_id=${encodeURIComponent(userId)}&limit=1`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${secret}` },
      cache: 'no-store',
    });
    if (!res.ok) {
      apiLogger.warn({ status: res.status, clerkOrgId, userId }, '[workspace-sync] Clerk lookup failed');
      return null;
    }
    const body = await res.json();
    membership = body?.data?.[0] ?? null;
  } catch (err) {
    apiLogger.error({ err: err instanceof Error ? err.message : String(err) }, '[workspace-sync] Clerk fetch threw');
    return null;
  }

  if (!membership) return null;

  const role = mapClerkRole(membership.role, userId === ws.owner_user_id);

  // 3. Upsert the membership row. onConflict ensures a concurrent webhook
  //    delivery doesn't produce a duplicate.
  const { error } = await supabaseAdmin.from('workspace_members').upsert(
    {
      workspace_id: ws.id,
      user_id: userId,
      role,
      joined_at: new Date().toISOString(),
    },
    { onConflict: 'workspace_id,user_id' },
  );

  if (error) {
    apiLogger.error({ err: error.message, clerkOrgId, userId }, '[workspace-sync] upsert failed');
    return null;
  }

  apiLogger.info({ workspaceId: ws.id, userId, role, trigger: 'lazy-sync' }, '[workspace-sync] membership healed');
  return { workspaceId: ws.id, role };
}
