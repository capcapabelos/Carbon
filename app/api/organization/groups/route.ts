// app/api/organization/groups/route.ts
/**
 * GET  /api/organization/groups — list the workspace's groups, with
 *        member user_ids and permission grants. The client hydrates
 *        user_ids into names/emails from Clerk org memberships it
 *        already has — no Clerk fan-out here.
 * POST /api/organization/groups — create a group (+ initial members);
 *        the creator is seeded with the manage_permissions grant.
 *
 * Tables: workspace_groups / workspace_group_members /
 * workspace_group_permissions (migrations 20261204 + 20261205).
 * Writes are service_role (supabaseAdmin) with admin role enforced
 * app-layer — same model as /api/organization/members.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission, roleHasPermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';
import { deriveViewerRoles } from './_grants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface GroupRow {
  id: string;
  name: string;
  description: string;
  groupType: string;
  createdBy: string;
  createdAt: string;
  members: Array<{ userId: string }>;
  permissions: Array<{ userId: string; roles: string[] }>;
  /** The requesting user's effective grant roles on this group
   *  (admin-elevated) — drives which controls the UI enables. */
  viewerRoles: string[];
}

async function listGroups(workspaceId: string, viewerId: string, viewerIsAdmin: boolean): Promise<GroupRow[]> {
  const [groupsRes, membersRes, permsRes] = await Promise.all([
    supabaseAdmin
      .from('workspace_groups')
      .select('id, name, description, group_type, created_by, created_at')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: true }),
    supabaseAdmin
      .from('workspace_group_members')
      .select('group_id, user_id')
      .eq('workspace_id', workspaceId),
    supabaseAdmin
      .from('workspace_group_permissions')
      .select('group_id, user_id, roles')
      .eq('workspace_id', workspaceId),
  ]);

  const firstError = groupsRes.error ?? membersRes.error ?? permsRes.error;
  if (firstError) throw new Error(firstError.message);

  return (groupsRes.data ?? []).map((g) => {
    const permissions = (permsRes.data ?? [])
      .filter((p) => p.group_id === g.id)
      .map((p) => ({ userId: p.user_id, roles: p.roles ?? [] }));
    const viewerGrant = permissions.find((p) => p.userId === viewerId)?.roles ?? [];
    return {
      id: g.id,
      name: g.name,
      description: g.description,
      groupType: g.group_type,
      createdBy: g.created_by,
      createdAt: g.created_at,
      members: (membersRes.data ?? [])
        .filter((m) => m.group_id === g.id)
        .map((m) => ({ userId: m.user_id })),
      permissions,
      viewerRoles: deriveViewerRoles(viewerIsAdmin, viewerGrant),
    };
  });
}

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    const groups = await listGroups(ctx.workspaceId, ctx.userId, roleHasPermission(ctx.role, 'admin'));
    return NextResponse.json({ groups }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Failed to load groups' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const memberIds: string[] = Array.isArray(body?.memberIds)
    ? Array.from(new Set(body.memberIds.filter((id: unknown) => typeof id === 'string' && id)))
    : [];

  if (!name || name.length > 80) {
    return NextResponse.json({ error: 'name is required (max 80 chars)' }, { status: 400 });
  }
  if (description.length > 300) {
    return NextResponse.json({ error: 'description too long (max 300 chars)' }, { status: 400 });
  }

  const { data: group, error: insertErr } = await supabaseAdmin
    .from('workspace_groups')
    .insert({
      workspace_id: ctx.workspaceId,
      name,
      description,
      created_by: ctx.userId,
    })
    .select('id, name, description, group_type, created_by, created_at')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505') {
      return NextResponse.json({ error: 'A group with this name already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: insertErr.message }, { status: 500 });
  }

  const [membersErr, permsErr] = await Promise.all([
    memberIds.length
      ? supabaseAdmin.from('workspace_group_members').insert(
          memberIds.map((userId) => ({
            group_id: group.id,
            workspace_id: ctx.workspaceId,
            user_id: userId,
            added_by: ctx.userId,
          })),
        ).then((r) => r.error)
      : Promise.resolve(null),
    supabaseAdmin.from('workspace_group_permissions').insert({
      group_id: group.id,
      workspace_id: ctx.workspaceId,
      user_id: ctx.userId,
      roles: ['manage_permissions'],
      granted_by: ctx.userId,
    }).then((r) => r.error),
  ]);

  const childErr = membersErr ?? permsErr;
  if (childErr) {
    // Leave no half-created group behind — the cascade clears children.
    await supabaseAdmin.from('workspace_groups').delete().eq('id', group.id);
    return NextResponse.json({ error: childErr.message }, { status: 500 });
  }

  const row: GroupRow = {
    id: group.id,
    name: group.name,
    description: group.description,
    groupType: group.group_type,
    createdBy: group.created_by,
    createdAt: group.created_at,
    members: memberIds.map((userId) => ({ userId })),
    permissions: [{ userId: ctx.userId, roles: ['manage_permissions'] }],
    // Creator is necessarily a workspace admin (POST requires it) and was
    // just seeded manage_permissions — elevated to both either way.
    viewerRoles: deriveViewerRoles(true, ['manage_permissions']),
  };
  return NextResponse.json({ group: row }, { status: 201 });
}
