// app/api/graphs/import/route.ts
/**
 * POST /api/graphs/import  — Enqueue a graph import job.
 * GET  /api/graphs/import
 */

import { NextRequest, NextResponse } from 'next/server';
import { enqueueGraphImport } from '@/lib/workers/graph-import-worker';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ── GET — list import runs ──────────────────────────────────────

export async function GET(req: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const jobId = req.nextUrl.searchParams.get('jobId');

    let query = supabaseRLS
      .from('graph_import_runs')
      .select(
        'id, graph_id, graph_name, catalog_id, catalog_version, job_id, service, status, error, node_label_count, edge_label_count, property_count, duration_ms, started_at, completed_at, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(100);

    if (jobId) {
      query = query.eq('job_id', jobId);
    }

    const { data, error } = await query;

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json(
      { runs: data ?? [] },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  });
}

// ── POST — enqueue import job ───────────────────────────────────

export async function POST(req: NextRequest) {
  return withRLSContext(async () => {
    try {
      const ctx = await requirePermission('write');
      if (!ctx.ok) return ctx.response;
      const { userId, workspaceId } = ctx;

      const body = await req.json();
      const { graphId, graphName, catalogId } = body;

      if (!graphId || !graphName || !catalogId) {
        return NextResponse.json(
          { error: 'bad_request', message: 'Missing required fields: graphId, graphName, catalogId' },
          { status: 400 },
        );
      }

      const jobId = await enqueueGraphImport({
        userId,
        workspaceId,
        graphId,
        graphName,
        catalogId,
      });

      // Create/upsert the run row immediately so the UI can show
      // 'queued' before the worker even picks it up.
      // created_at is bumped on every re-import so the row sorts to the
      // top of the list and the displayed date reflects this run, not
      // the first one.
      const { data: upsertData, error: upsertErr } = await supabaseRLS
        .from('graph_import_runs')
        .upsert(
          {
            workspace_id: workspaceId,
            created_by: userId,
            graph_id: graphId,
            graph_name: graphName,
            catalog_id: catalogId,
            job_id: jobId,
            status: 'queued',
            started_at: null,
            completed_at: null,
            error: null,
            node_label_count: 0,
            edge_label_count: 0,
            property_count: 0,
            duration_ms: null,
            created_at: new Date().toISOString(),
          },
          { onConflict: 'graph_id' },
        )
        .select('id');

      if (upsertErr) {
        console.error('[api/graphs/import] upsert graph_import_runs failed:', upsertErr);
        return NextResponse.json(
          { error: 'run_row_upsert_failed', message: upsertErr.message },
          { status: 500 },
        );
      }
      if (!upsertData || upsertData.length === 0) {
        // RLS rejected the write silently — no row returned.
        console.error(
          '[api/graphs/import] upsert returned 0 rows (RLS denied?)',
          { workspaceId, graphId, userId },
        );
        return NextResponse.json(
          { error: 'run_row_not_written', message: 'RLS denied write to graph_import_runs' },
          { status: 500 },
        );
      }

      return NextResponse.json({ jobId });
    } catch (err: any) {
      console.error('[api/graphs/import] Error:', err);
      return NextResponse.json(
        { error: err?.message || 'Failed to enqueue import job' },
        { status: 500 },
      );
    }
  });
}
