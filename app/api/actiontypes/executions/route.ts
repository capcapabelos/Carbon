// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/executions/route.ts
// Read-only audit trail for action_type executions.
// Append-only at write — no POST/PUT/DELETE.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// GET — list / single / stats
// ============================================================================
//
// Query params (combinable):
//   ?actionTypeId=uuid   → executions of this action type
//   ?objectTypeId=uuid   → executions targeting this OT
//   ?succeeded=true|false→ filter by outcome
//   ?limit=50            → default 50, max 200
//   ?cursor=ISO          → keyset pagination by created_at DESC
//   ?stats=true          → return aggregates instead of rows

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(req.url);
  const actionTypeId = searchParams.get('actionTypeId');
  const objectTypeId = searchParams.get('objectTypeId');
  const succeededStr = searchParams.get('succeeded');
  const wantStats    = searchParams.get('stats') === 'true';
  const limit        = Math.min(200, Math.max(1, Number(searchParams.get('limit') || 50)));
  const cursor       = searchParams.get('cursor');

  try {
    if (wantStats) {
      return await handleStats(actionTypeId, objectTypeId);
    }

    let q = supabaseRLS
      .from('action_type_executions')
      .select('id, action_type_id, target_object_type_id, executed_by, execution_id, service, resource, operation, succeeded, error, items_produced, objects_upserted, objects_updated, objects_skipped, error_count, duration_ms, report, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (actionTypeId) q = q.eq('action_type_id', actionTypeId);
    if (objectTypeId) q = q.eq('target_object_type_id', objectTypeId);
    if (succeededStr) q = q.eq('succeeded', succeededStr === 'true');
    if (cursor)       q = q.lt('created_at', cursor);

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const nextCursor = data && data.length === limit ? data[data.length - 1].created_at : null;
    return NextResponse.json({ executions: data || [], nextCursor });
  } catch (err: any) {
    console.error('[ActionType Executions] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ── Aggregated stats ──────────────────────────────────────────────

async function handleStats(actionTypeId: string | null, objectTypeId: string | null) {
  let q = supabaseRLS
    .from('action_type_executions')
    .select('succeeded, items_produced, objects_upserted, objects_updated, objects_skipped, error_count, duration_ms, created_at');

  if (actionTypeId) q = q.eq('action_type_id', actionTypeId);
  if (objectTypeId) q = q.eq('target_object_type_id', objectTypeId);

  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = data || [];
  const total       = rows.length;
  const succeeded   = rows.filter(r => r.succeeded).length;
  const failed      = total - succeeded;
  const lastRun     = rows.reduce<string | null>((acc, r) =>
    !acc || r.created_at > acc ? r.created_at : acc, null);

  const sum = (k: keyof typeof rows[number]) =>
    rows.reduce((acc, r) => acc + ((r[k] as number) || 0), 0);

  const avgDuration = total > 0 ? Math.round(sum('duration_ms') / total) : 0;

  return NextResponse.json({
    stats: {
      total,
      succeeded,
      failed,
      lastRun,
      totals: {
        itemsProduced:   sum('items_produced'),
        objectsUpserted: sum('objects_upserted'),
        objectsUpdated:  sum('objects_updated'),
        objectsSkipped:  sum('objects_skipped'),
        errors:          sum('error_count'),
      },
      avgDurationMs: avgDuration,
    },
  });
}
