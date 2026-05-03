// app/api/organization/members/[userId]/route.ts
/**
 * PATCH  /api/organization/members/[userId] — change a member's role.
 * DELETE /api/organization/members/[userId] — remove a member.
 *
 * The Clerk browser SDK's `membership.update()` / `membership.destroy()`
 * have been observed to resolve "success" without emitting the underlying
 * request on this Dev instance. These endpoints route the mutation through
 * the backend with CLERK_SECRET_KEY, which is the Clerk-recommended path
 * for admin operations and gives reliable transport + server-side logs.
 *
 * Guards:
 *   · orgRole must be `org:admin` on the active session
 *   · caller cannot modify / remove themself
 *   · cannot leave the workspace with zero admins/owners
 *
 * Sync: Clerk is source of truth. We also write-through to
 * `workspace_members` so the UI reflects the new state immediately and
 * doesn't wait for the `organizationMembership.updated` webhook.
 */

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import supabaseAdmin from '@/lib/db/client';
import { apiLogger } from '@/lib/logger';
import {
  updateOrganizationMembership,
  revokeOrganizationMembership,
} from '@/lib/clerk/backend-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Accepted Clerk role keys. Matches the custom roles + legacy built-ins
// configured on this instance. Keep in sync with the `<select>` options
// in MembersSection.tsx if new roles are exposed in the UI.
const VALID_CLERK_ROLES = new Set([
  'org:admin',
  'org:member',
  'org:editor',
  'org:viewer',
  'org:guest',
]);

type AppRole = 'admin' | 'editor' | 'viewer' | 'guest';

// Mirrors the mapping in app/api/clerk-webhook/route.ts (resolveAppRole).
// Intentionally duplicated instead of extracted — both call sites must
// stay aligned, and the shared extraction would be a single-line file.
function clerkRoleToAppRole(clerkRole: string): AppRole {
  const bare = clerkRole.startsWith('org:') ? clerkRole.slice(4) : clerkRole;
  switch (bare) {
    case 'admin':  return 'admin';
    case 'editor': return 'editor';
    case 'viewer': return 'viewer';
    case 'guest':  return 'guest';
    case 'member': return 'viewer';
    default:       return 'viewer';
  }
}

interface PatchBody { role?: string }
interface RouteContext { params: Promise<{ userId: string }> }

async function resolveWorkspace(orgId: string) {
  const { data } = await supabaseAdmin
    .from('workspaces')
    .select('id, owner_user_id')
    .eq('clerk_org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle();
  return (data ?? null) as { id: string; owner_user_id: string } | null;
}

async function countAdmins(workspaceId: string): Promise<number> {
  const { count } = await supabaseAdmin
    .from('workspace_members')
    .select('*', { count: 'exact', head: true })
    .eq('workspace_id', workspaceId)
    .in('role', ['owner', 'admin']);
  return count ?? 0;
}

async function isTargetAdmin(workspaceId: string, userId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .maybeSingle();
  return data?.role === 'admin' || data?.role === 'owner';
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  const { userId: callerId, orgId, orgRole } = await auth();
  if (!callerId || !orgId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  if (orgRole !== 'org:admin' && orgRole !== 'admin') {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const { userId: targetUserId } = await ctx.params;
  if (!targetUserId) {
    return NextResponse.json({ error: 'missing_user_id' }, { status: 400 });
  }
  if (targetUserId === callerId) {
    return NextResponse.json(
      { error: 'cannot_modify_self', message: 'You cannot change your own role.' },
      { status: 400 },
    );
  }

  let body: PatchBody;
  try { body = (await req.json()) as PatchBody; }
  catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

  const role = typeof body.role === 'string' ? body.role : '';
  if (!VALID_CLERK_ROLES.has(role)) {
    return NextResponse.json(
      { error: 'invalid_role', message: `role must be one of ${[...VALID_CLERK_ROLES].join(', ')}` },
      { status: 400 },
    );
  }

  const ws = await resolveWorkspace(orgId);
  if (!ws) return NextResponse.json({ error: 'workspace_not_found' }, { status: 404 });

  const newAppRole = clerkRoleToAppRole(role);
  if (newAppRole !== 'admin') {
    const targetWasAdmin = await isTargetAdmin(ws.id, targetUserId);
    if (targetWasAdmin) {
      const adminCount = await countAdmins(ws.id);
      if (adminCount <= 1) {
        return NextResponse.json(
          { error: 'last_admin', message: 'At least one admin must remain in the workspace.' },
          { status: 409 },
        );
      }
    }
  }

  let clerkResult: Awaited<ReturnType<typeof updateOrganizationMembership>>;
  try {
    clerkResult = await updateOrganizationMembership(orgId, targetUserId, { role });
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const msg = (err as { message?: string })?.message ?? 'Clerk update failed';
    apiLogger.warn(
      { orgId, callerId, targetUserId, role, err: msg, status },
      '[api/organization/members] clerk patch failed',
    );
    return NextResponse.json(
      { error: 'clerk_update_failed', message: msg },
      { status: status >= 400 && status < 600 ? status : 500 },
    );
  }

  apiLogger.info(
    { orgId, targetUserId, requested: role, clerkReturned: clerkResult.role, clerkMembershipId: clerkResult.id },
    '[api/organization/members] clerk response',
  );

  // `.neq('role', 'owner')` protects the workspace creator from ever
  // being demoted by a role-edit path. Demotion of an owner would require
  // a separate ownership-transfer flow.
  const { error: dbErr } = await supabaseAdmin
    .from('workspace_members')
    .update({ role: newAppRole })
    .eq('workspace_id', ws.id)
    .eq('user_id', targetUserId)
    .neq('role', 'owner');

  if (dbErr) {
    apiLogger.warn(
      { orgId, callerId, targetUserId, err: dbErr.message },
      '[api/organization/members] clerk updated but supabase write-through failed — webhook will reconcile',
    );
  }

  apiLogger.info(
    { orgId, callerId, targetUserId, clerkRole: role, appRole: newAppRole },
    '[api/organization/members] role updated',
  );

  return NextResponse.json({ userId: targetUserId, clerkRole: role, appRole: newAppRole });
}

export async function DELETE(_req: NextRequest, ctx: RouteContext) {
  const { userId: callerId, orgId, orgRole } = await auth();
  if (!callerId || !orgId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  if (orgRole !== 'org:admin' && orgRole !== 'admin') {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const { userId: targetUserId } = await ctx.params;
  if (!targetUserId) {
    return NextResponse.json({ error: 'missing_user_id' }, { status: 400 });
  }
  if (targetUserId === callerId) {
    return NextResponse.json(
      { error: 'cannot_modify_self', message: 'You cannot remove yourself from the organization.' },
      { status: 400 },
    );
  }

  const ws = await resolveWorkspace(orgId);
  if (!ws) return NextResponse.json({ error: 'workspace_not_found' }, { status: 404 });

  const targetWasAdmin = await isTargetAdmin(ws.id, targetUserId);
  if (targetWasAdmin) {
    const adminCount = await countAdmins(ws.id);
    if (adminCount <= 1) {
      return NextResponse.json(
        { error: 'last_admin', message: 'At least one admin must remain in the workspace.' },
        { status: 409 },
      );
    }
  }

  try {
    await revokeOrganizationMembership(orgId, targetUserId);
  } catch (err) {
    const status = (err as { status?: number })?.status ?? 500;
    const msg = (err as { message?: string })?.message ?? 'Clerk delete failed';
    apiLogger.warn(
      { orgId, callerId, targetUserId, err: msg, status },
      '[api/organization/members] clerk delete failed',
    );
    return NextResponse.json(
      { error: 'clerk_delete_failed', message: msg },
      { status: status >= 400 && status < 600 ? status : 500 },
    );
  }

  const { error: dbErr } = await supabaseAdmin
    .from('workspace_members')
    .delete()
    .eq('workspace_id', ws.id)
    .eq('user_id', targetUserId);

  if (dbErr) {
    apiLogger.warn(
      { orgId, callerId, targetUserId, err: dbErr.message },
      '[api/organization/members] clerk deleted but supabase write-through failed — webhook will reconcile',
    );
  }

  apiLogger.info(
    { orgId, callerId, targetUserId },
    '[api/organization/members] member removed',
  );

  return NextResponse.json({ ok: true });
}
