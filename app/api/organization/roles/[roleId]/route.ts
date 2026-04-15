// app/api/organization/roles/[roleId]/route.ts
/**
 * PATCH  /api/organization/roles/:roleId  — update role name/description/permissions
 * DELETE /api/organization/roles/:roleId  — remove a role
 *
 * The built-in roles (`org:admin`, `org:member`) cannot be deleted.
 * Clerk returns 422 in that case — we surface the error to the caller.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { updateRole, deleteRole, type ClerkApiError } from '@/lib/clerk/backend-api';

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ roleId: string }> },
) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  const { roleId } = await params;
  if (!roleId) return NextResponse.json({ error: 'roleId is required' }, { status: 400 });

  try {
    const body = await req.json();
    const { name, description, permissions } = body ?? {};

    const patch: { name?: string; description?: string; permissions?: string[] } = {};
    if (typeof name === 'string') patch.name = name.trim();
    if (typeof description === 'string') patch.description = description.trim();
    if (Array.isArray(permissions)) patch.permissions = permissions;

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'no updatable fields provided' }, { status: 400 });
    }

    const role = await updateRole(roleId, patch);
    return NextResponse.json({ role });
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to update role', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ roleId: string }> },
) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  const { roleId } = await params;
  if (!roleId) return NextResponse.json({ error: 'roleId is required' }, { status: 400 });

  try {
    await deleteRole(roleId);
    return NextResponse.json({ success: true });
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to delete role', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}
