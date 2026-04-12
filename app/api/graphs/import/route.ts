// app/api/graphs/import/route.ts
/**
 * POST /api/graphs/import  — Enqueue a graph import job.
 * GET  /api/graphs/import?userId=...  — List import runs for a user.
 */

import { NextRequest, NextResponse } from 'next/server';
import { enqueueGraphImport } from '@/lib/workers/graph-import-worker';
import supabaseAdmin from '@/lib/db/client';

// ── GET — list import runs ──────────────────────────────────────

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('userId');
  const jobId = req.nextUrl.searchParams.get('jobId');

  if (!userId) {
    return NextResponse.json(
      { error: 'userId is required' },
      { status: 400 },
    );
  }

  let query = supabaseAdmin
    .from('graph_import_runs')
    .select(
      'id, graph_id, graph_name, catalog_id, catalog_version, job_id, service, status, error, node_label_count, edge_label_count, property_count, duration_ms, started_at, completed_at, created_at',
    )
    .eq('user_id', userId)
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
}

// ── POST — enqueue import job ───────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { userId, graphId, graphName, catalogId } = body;

    if (!userId || !graphId || !graphName || !catalogId) {
      return NextResponse.json(
        { error: 'Missing required fields: userId, graphId, graphName, catalogId' },
        { status: 400 },
      );
    }

    const jobId = await enqueueGraphImport({
      userId,
      graphId,
      graphName,
      catalogId,
    });

    // Create/upsert the run row immediately so the UI can show
    // 'queued' before the worker even picks it up.
    await supabaseAdmin.from('graph_import_runs').upsert(
      {
        user_id: userId,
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
      },
      { onConflict: 'graph_id' },
    );

    return NextResponse.json({ jobId });
  } catch (err: any) {
    console.error('[api/graphs/import] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Failed to enqueue import job' },
      { status: 500 },
    );
  }
}
