// app/api/pipelines/[id]/problems/route.ts
//
// GET /api/pipelines/<id>/problems?limit=100&severity=error&since=ISO
//   → { problems: ProblemRow[] }
//
// Phase 7 — traceability surface. Returns ProblemReports persisted by
// `runTransformStack` for this pipeline, paginated by `created_at DESC`.
// RLS enforces workspace tenancy via the `pipeline_run_problems_select`
// policy.
//
// Query params (all optional):
//   - limit:    1..500, default 100
//   - severity: 'error' | 'warning' | 'info' (single value)
//   - since:    ISO timestamp — returns rows created >= this
//   - widgetId: filter to a specific widget within the pipeline
//
// Body shape (per row):
//   {
//     id, widget_id, severity, dimension, code, message,
//     actionable, context, dataset_id, created_at
//   }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { id: pipelineId } = await params;
    if (!pipelineId) {
      return NextResponse.json({ error: 'pipeline_id_required' }, { status: 400 });
    }

    const url = new URL(request.url);
    const requestedLimit = Number(url.searchParams.get('limit') ?? DEFAULT_LIMIT);
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(requestedLimit)))
      : DEFAULT_LIMIT;
    const severity = url.searchParams.get('severity');
    const since    = url.searchParams.get('since');
    const widgetId = url.searchParams.get('widgetId');

    let q = supabaseRLS
      .from('pipeline_run_problems')
      .select('id, widget_id, severity, dimension, code, message, actionable, context, dataset_id, created_at')
      .eq('pipeline_id', pipelineId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (severity)  q = q.eq('severity', severity);
    if (widgetId)  q = q.eq('widget_id', widgetId);
    if (since)     q = q.gte('created_at', since);

    const { data, error } = await q;
    if (error) {
      return NextResponse.json(
        { error: 'problems_fetch_failed', message: error.message },
        { status: 500 },
      );
    }
    return NextResponse.json({ problems: data ?? [] });
  });
}
