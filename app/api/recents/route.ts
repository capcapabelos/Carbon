// app/api/recents/route.ts
/**
 * Per-user-per-workspace "Recents" persistence.
 *
 *   GET  /api/recents             — list the caller's recents in the active workspace
 *   POST /api/recents  { item }   — upsert a recent entry (capped at MAX_RECENTS)
 *
 * Schema + RLS live in migrations 20260501 + 20260502:
 *   · UNIQUE (workspace_id, user_id, key)
 *   · Composite RLS: workspace scope + caller's own user_id only.
 *     Even workspace owners/admins cannot see a peer's recents — this
 *     is behavioural data, not workspace content.
 *
 * Identity comes from the Clerk session; the legacy `userId` body /
 * query parameter is no longer accepted.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// The main recents surfaces show the latest DEFAULT_LIMIT. We RETAIN a much
// deeper history in the DB, though, so type-filtered surfaces (the lineage
// sidebar's Recent files, which keeps only artifact-eligible recents) can reach
// items the main 30-list has already dropped — they're archived, not deleted.
const RETAIN = 200;
const DEFAULT_LIMIT = 30;

// ── GET — list ───────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  return withRLSContext(() => handleGET(req));
}

async function handleGET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  // `?limit=` lets a type-filtered consumer pull a deeper slice (clamped to the
  // retained history); the main surfaces omit it and get DEFAULT_LIMIT.
  const limit = Math.min(Math.max(1, Number(new URL(req.url).searchParams.get('limit')) || DEFAULT_LIMIT), RETAIN);

  try {
    const { data, error } = await supabaseRLS
      .from('user_recents')
      .select('key, data, accessed_at')
      .order('accessed_at', { ascending: false })
      .limit(limit);

    if (error) {
      // Missing table on a pristine instance — return empty rather than 500.
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json({ data: [] });
      }
      console.error('[recents] GET error:', error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const recents = (data ?? []).map((row: any) => ({
      ...(row.data as Record<string, any>),
      key: row.key,
      timestamp: new Date(row.accessed_at).getTime(),
    }));

    return NextResponse.json({ data: recents });
  } catch (err: any) {
    console.error('[recents] GET unexpected:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}

// ── POST — upsert + prune ────────────────────────────────────────

export async function POST(req: NextRequest) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const body = await req.json().catch(() => null);
  const item = body?.item;

  if (!item?.key) {
    return NextResponse.json({ error: 'item.key required' }, { status: 400 });
  }

  try {
    // Upsert on the composite uniqueness — same (user, key) can
    // legitimately exist in multiple workspaces; don't collapse them.
    const { error } = await supabaseRLS
      .from('user_recents')
      .upsert(
        {
          workspace_id: workspaceId,
          user_id: userId,
          key: item.key,
          data: item,
          accessed_at: new Date().toISOString(),
        },
        { onConflict: 'workspace_id,user_id,key' },
      );

    if (error) {
      console.error('[recents] POST error:', error.message);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    // Prune old entries beyond MAX_RECENTS. RLS already scopes this to
    // (workspace, caller) — no explicit filters needed, but adding the
    // equality makes the intent obvious when reading the code.
    const { data: all } = await supabaseRLS
      .from('user_recents')
      .select('id')
      .order('accessed_at', { ascending: false });

    if (all && all.length > RETAIN) {
      const toDelete = all.slice(RETAIN).map((r: any) => r.id);
      await supabaseRLS.from('user_recents').delete().in('id', toDelete);
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('[recents] POST unexpected:', err);
    return NextResponse.json({ error: 'Internal error' }, { status: 500 });
  }
}
