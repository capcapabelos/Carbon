// app/api/pipelines/[id]/health/route.ts
//
// GET /api/pipelines/<id>/health?days=30
//   → {
//       totalProblems,
//       byCode:      [{ code, count, severity }, ...],
//       bySeverity:  { error, warning, info },
//       byWidget:    [{ widget_id, count }, ...],
//       lastProblem: ISO timestamp | null
//     }
//
// Phase 7 — aggregated view of the recent ProblemReport history for
// a pipeline. Powers the "pipeline health" badge in the UI and the
// future telemetry dashboard. Window defaults to 30 days; capped at
// 365 to keep aggregations bounded.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;

interface ProblemRow {
  code: string;
  severity: 'error' | 'warning' | 'info';
  widget_id: string;
  created_at: string;
}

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
    const requestedDays = Number(url.searchParams.get('days') ?? DEFAULT_DAYS);
    const days = Number.isFinite(requestedDays)
      ? Math.max(1, Math.min(MAX_DAYS, Math.floor(requestedDays)))
      : DEFAULT_DAYS;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

    // Fetch the raw rows once and aggregate in JS — for the typical
    // <10k-rows-per-pipeline-per-month volume this is fine and avoids
    // multiple round-trips. RPC functions could replace this if scale
    // grows.
    const { data, error } = await supabaseRLS
      .from('pipeline_run_problems')
      .select('code, severity, widget_id, created_at')
      .eq('pipeline_id', pipelineId)
      .gte('created_at', since)
      .returns<ProblemRow[]>();

    if (error) {
      return NextResponse.json(
        { error: 'health_fetch_failed', message: error.message },
        { status: 500 },
      );
    }

    const rows = data ?? [];
    const byCode      = new Map<string, { code: string; count: number; severity: string }>();
    const byWidget    = new Map<string, { widget_id: string; count: number }>();
    const bySeverity  = { error: 0, warning: 0, info: 0 };
    let lastProblem: string | null = null;

    for (const r of rows) {
      // byCode — preserve the most common severity for the code
      // (code → severity is stable in practice; first-seen wins).
      const existingCode = byCode.get(r.code);
      if (existingCode) existingCode.count++;
      else byCode.set(r.code, { code: r.code, count: 1, severity: r.severity });

      // byWidget
      const existingW = byWidget.get(r.widget_id);
      if (existingW) existingW.count++;
      else byWidget.set(r.widget_id, { widget_id: r.widget_id, count: 1 });

      // bySeverity
      if (r.severity === 'error' || r.severity === 'warning' || r.severity === 'info') {
        bySeverity[r.severity]++;
      }

      // last (rows aren't ordered; track max ISO string — works since
      // ISO timestamps lex-sort identically to chronological order).
      if (lastProblem === null || r.created_at > lastProblem) lastProblem = r.created_at;
    }

    return NextResponse.json({
      totalProblems: rows.length,
      byCode:     Array.from(byCode.values()).sort((a, b) => b.count - a.count),
      bySeverity,
      byWidget:   Array.from(byWidget.values()).sort((a, b) => b.count - a.count),
      lastProblem,
      windowDays: days,
    });
  });
}
