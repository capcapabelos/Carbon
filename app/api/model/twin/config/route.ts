// app/api/model/twin/config/route.ts
/**
 * Per-user-per-workspace twin view preferences.
 *
 *   GET  /api/model/twin/config
 *   POST /api/model/twin/config  { config }
 *
 * Unique key is (workspace_id, user_id) — a user gets a distinct config
 * in every workspace they belong to. RLS enforces both: the row must
 * belong to a workspace the caller is a member of AND carry their own
 * user_id (so workspace admins can't peek at peers' personal preferences).
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { data } = await supabaseRLS
    .from('twin_view_config')
    .select('config')
    .maybeSingle();

  return NextResponse.json({ config: data?.config ?? null });
}

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { config } = await req.json();

  await supabaseRLS.from('twin_view_config').upsert(
    {
      workspace_id: workspaceId,
      user_id: userId,
      config,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'workspace_id,user_id' },
  );

  return NextResponse.json({ ok: true });
}
