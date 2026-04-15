// app/api/model/net/pull/route.ts
/**
 * Legacy Neo4j sync endpoint — now a no-op. Twin data is read directly
 * from Supabase. Kept so existing clients don't 404 until they upgrade.
 */

import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';

export async function POST() {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  return NextResponse.json({
    success: true,
    message: 'Twin data is served natively from Supabase. No sync needed.',
  });
}
