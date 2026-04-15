// app/api/organization/permissions/route.ts
/**
 * GET /api/organization/permissions
 * Returns the catalog of permissions available to assign to roles.
 * Includes Clerk's system permissions and any user-defined custom ones.
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { listPermissions, type ClerkApiError } from '@/lib/clerk/backend-api';

export async function GET() {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  try {
    const permissions = await listPermissions();
    return NextResponse.json({ permissions }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to load permissions', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}
