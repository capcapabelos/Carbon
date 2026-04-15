// app/api/organization/roles/route.ts
/**
 * Instance-level organization roles.
 *
 * GET  /api/organization/roles       — list all roles + their permissions
 * POST /api/organization/roles       — create a new role
 *
 * Roles are scoped to the Clerk instance, NOT to a specific org — once
 * created they become available to every organization in this instance.
 * Only workspace admins can create or read the catalog (enforced by
 * `requirePermission('admin')`).
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { listRoles, createRole, type ClerkApiError } from '@/lib/clerk/backend-api';

export async function GET() {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  try {
    const roles = await listRoles();
    return NextResponse.json({ roles }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to load roles', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  try {
    const body = await req.json();
    const { name, key, description, permissions } = body ?? {};

    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'name is required' }, { status: 400 });
    }
    if (typeof key !== 'string' || !/^[a-z0-9_]+$/.test(key)) {
      return NextResponse.json(
        { error: 'key must be lowercase letters, numbers and underscores only' },
        { status: 400 },
      );
    }
    if (!Array.isArray(permissions) || permissions.some((p) => typeof p !== 'string')) {
      return NextResponse.json({ error: 'permissions must be an array of strings' }, { status: 400 });
    }

    const role = await createRole({
      name: name.trim(),
      key: key.trim(),
      description: typeof description === 'string' ? description.trim() : undefined,
      permissions,
    });

    return NextResponse.json({ role }, { status: 201 });
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to create role', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}
