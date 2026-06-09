// app/api/object-explorer-charts/route.ts
// ═══════════════════════════════════════════════════════════════════
// Object Explorer chart-layout persistence.
//
// Backs object_explorer_charts (migration 20261126) — the saved set of
// charts a user authored in an object type's Explore view. One row per
// chart, ordered by `position`, workspace-scoped.
//
//   GET /api/object-explorer-charts?objectTypeId=X
//     → { charts: Row[] }           (ordered by position)
//   PUT /api/object-explorer-charts
//     body: { objectTypeId, charts: [{ chart }] }
//     → { charts: Row[] }           (the persisted rows)
//
// PUT is replace-all: the UI owns the whole list (add / remove / reorder),
// so we delete the type's charts and re-insert in one shot — no partial-
// update races. Tenancy is enforced by RLS (workspace_id) + the object
// type belonging to the caller's workspace.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const TABLE = 'object_explorer_charts';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const objectTypeId = request.nextUrl.searchParams.get('objectTypeId');
    if (!objectTypeId) {
      return NextResponse.json({ error: 'bad_request', message: 'objectTypeId is required' }, { status: 400 });
    }

    const { data, error } = await supabaseRLS
      .from(TABLE)
      .select('id, object_type_id, position, chart')
      .eq('object_type_id', objectTypeId)
      .order('position', { ascending: true });

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    return NextResponse.json({ charts: data || [] }, { headers: { 'Cache-Control': 'no-store' } });
  });
}

export async function PUT(request: NextRequest) {
  return withRLSContext(async () => {
    try {
      const ctx = await requirePermission('write');
      if (!ctx.ok) return ctx.response;
      const { userId, workspaceId } = ctx;

      const body = await request.json().catch(() => null);
      const objectTypeId: string | undefined = body?.objectTypeId;
      const charts: Array<{ chart?: Record<string, unknown> }> = Array.isArray(body?.charts) ? body.charts : [];

      if (!objectTypeId) {
        return NextResponse.json({ error: 'bad_request', message: 'objectTypeId is required' }, { status: 400 });
      }

      // The object type must be visible to this workspace (RLS-scoped read).
      const { data: ot, error: otErr } = await supabaseRLS
        .from('object_types').select('id').eq('id', objectTypeId).maybeSingle();
      if (otErr) return NextResponse.json({ error: otErr.message }, { status: 500 });
      if (!ot) return NextResponse.json({ error: 'object_type_not_found' }, { status: 404 });

      // Replace-all: clear the type's charts first.
      const { error: delErr } = await supabaseRLS.from(TABLE).delete().eq('object_type_id', objectTypeId);
      if (delErr) return NextResponse.json({ error: delErr.message }, { status: 500 });

      if (charts.length === 0) return NextResponse.json({ charts: [] });

      const payload = charts.map((c, i) => ({
        workspace_id: workspaceId,
        created_by: userId,
        object_type_id: objectTypeId,
        position: i,
        chart: c?.chart || {},
      }));

      const { data, error } = await supabaseRLS
        .from(TABLE)
        .insert(payload)
        .select('id, object_type_id, position, chart')
        .order('position', { ascending: true });

      if (error) return NextResponse.json({ error: error.message }, { status: 500 });

      return NextResponse.json({ charts: data || [] });
    } catch (err: any) {
      return NextResponse.json({ error: err?.message || 'Bad request' }, { status: 400 });
    }
  });
}
