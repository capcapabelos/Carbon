// app/api/organization/groups/[id]/route.ts
/**
 * PATCH  /api/organization/groups/[id] — update a group. Accepts any
 *         of { name, description, memberIds, permissions }; memberIds
 *         and permissions are replace-all (the UI always sends the
 *         full current set, so reconciliation is a delete + insert).
 * DELETE /api/organization/groups/[id] — delete a group (FK cascade
 *         clears members + permission grants).
 *
 * Admin-only, service_role writes — same model as the collection route.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requireWorkspace, requirePermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';
import { resolveGroupCapabilities } from '../_grants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_PERMISSION_ROLES = new Set(['manage_permissions', 'manage_membership']);

interface RouteContext { params: Promise<{ id: string }> }

async function groupInWorkspace(groupId: string, workspaceId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('workspace_groups')
    .select('id')
    .eq('id', groupId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return !!data;
}

export async function PATCH(req: NextRequest, routeCtx: RouteContext) {
  // Group administration is delegated: any workspace member MAY reach this
  // route, but each mutation is gated by their grants on THIS group
  // (workspace admins are elevated to both grants inside resolveGroupCapabilities).
  const ctx = await requireWorkspace();
  if (!ctx.ok) return ctx.response;

  const { id } = await routeCtx.params;
  if (!(await groupInWorkspace(id, ctx.workspaceId))) {
    return NextResponse.json({ error: 'group not found' }, { status: 404 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid JSON body' }, { status: 400 });
  }

  // ── Capability gate (per-field) ──
  // metadata (name/description) + permission grants require the full
  // manage_permissions grant; membership edits require manage_membership.
  const caps = await resolveGroupCapabilities(id, ctx.userId);
  const wantsMeta = typeof body?.name === 'string' || typeof body?.description === 'string';
  const wantsPerms = Array.isArray(body?.permissions);
  const wantsMembers = Array.isArray(body?.memberIds);

  if ((wantsMeta || wantsPerms) && !caps.canManagePermissions) {
    return NextResponse.json(
      { error: 'You need Manage permissions on this group to make this change.' },
      { status: 403 },
    );
  }
  if (wantsMembers && !caps.canManageMembers) {
    return NextResponse.json(
      { error: 'You need Manage membership on this group to make this change.' },
      { status: 403 },
    );
  }

  // ── Scalar fields ──
  const patch: Record<string, string> = {};
  if (typeof body?.name === 'string') {
    const name = body.name.trim();
    if (!name || name.length > 80) {
      return NextResponse.json({ error: 'name is required (max 80 chars)' }, { status: 400 });
    }
    patch.name = name;
  }
  if (typeof body?.description === 'string') {
    const description = body.description.trim();
    if (description.length > 300) {
      return NextResponse.json({ error: 'description too long (max 300 chars)' }, { status: 400 });
    }
    patch.description = description;
  }

  if (Object.keys(patch).length > 0) {
    const { error } = await supabaseAdmin
      .from('workspace_groups')
      .update(patch)
      .eq('id', id)
      .eq('workspace_id', ctx.workspaceId);
    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'A group with this name already exists' }, { status: 409 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }

  // ── Members (replace-all) ──
  if (Array.isArray(body?.memberIds)) {
    const memberIds: string[] = Array.from(
      new Set(body.memberIds.filter((x: unknown) => typeof x === 'string' && x)),
    );
    const { error: delErr } = await supabaseAdmin
      .from('workspace_group_members')
      .delete()
      .eq('group_id', id);
    if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });

    if (memberIds.length) {
      const { error: insErr } = await supabaseAdmin.from('workspace_group_members').insert(
        memberIds.map((userId) => ({
          group_id: id,
          workspace_id: ctx.workspaceId,
          user_id: userId,
          added_by: ctx.userId,
        })),
      );
      if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });
    }
  }

  // ── Permission grants (replace-all) ──
  if (Array.isArray(body?.permissions)) {
    const grants: Array<{ userId: string; roles: string[] }> = [];
    for (const p of body.permissions) {
      if (!p || typeof p.userId !== 'string' || !p.userId || !Array.isArray(p.roles)) {
        return NextResponse.json({ error: 'permissions must be [{ userId, roles }]' }, { status: 400 });
      }
      const roles = p.roles.filter((r: unknown): r is string => typeof r === 'string');
      if (roles.some((r: string) => !VALID_PERMISSION_ROLES.has(r))) {
        return NextResponse.json({ error: `invalid permission role` }, { status: 400 });
      }
      if (!grants.some((g) => g.userId === p.userId)) grants.push({ userId: p.userId, roles });
    }

    const { error: delErr } = await supabaseAdmin
      .from('workspace_group_permissions')
      .delete()
      .eq('group_id', id);
    if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });

    if (grants.length) {
      const { error: insErr } = await supabaseAdmin.from('workspace_group_permissions').insert(
        grants.map((g) => ({
          group_id: id,
          workspace_id: ctx.workspaceId,
          user_id: g.userId,
          roles: g.roles,
          granted_by: ctx.userId,
        })),
      );
      if (insErr) return NextResponse.json({ error: insErr.message }, { status: 500 });
    }
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, routeCtx: RouteContext) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  const { id } = await routeCtx.params;
  const { error, count } = await supabaseAdmin
    .from('workspace_groups')
    .delete({ count: 'exact' })
    .eq('id', id)
    .eq('workspace_id', ctx.workspaceId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!count) return NextResponse.json({ error: 'group not found' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
