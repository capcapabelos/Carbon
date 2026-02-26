// app/api/model/node/route.ts
//
// GET  /api/model/node?userId=xxx          → node status + graph meta
// POST /api/model/node { userId, action }  → trigger weave / get full graph
//
// The node is the raw neural graph (1 per user).
// Woven by nodeworker from brain + all nets.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { enqueueNodeWorkerJob } from '@/lib/workers/nodeworker';

// ── GET: Node status + metadata ──
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  const full = searchParams.get('full') === 'true'; // include full graph

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  try {
    const select = full
      ? 'id, status, generation, graph, graph_meta, fingerprint, source_brain_generation, source_net_generations, last_woven_at, last_error, created_at, updated_at'
      : 'id, status, generation, graph_meta, last_woven_at, last_error';

    const { data, error } = await supabaseAdmin
      .from('node')
      .select(select)
      .eq('user_id', userId)
      .single();

    if (error && error.code === 'PGRST116') {
      return NextResponse.json({ exists: false, status: 'empty' });
    }
    if (error) throw error;

    const row = data as any;

    return NextResponse.json({
      exists: true,
      id: row.id,
      status: row.status,
      generation: row.generation,
      graph_meta: row.graph_meta,
      last_woven_at: row.last_woven_at,
      last_error: row.last_error,
      ...(full ? {
        graph: row.graph,
        fingerprint: row.fingerprint,
        source_brain_generation: row.source_brain_generation,
        source_net_generations: row.source_net_generations,
        created_at: row.created_at,
        updated_at: row.updated_at,
      } : {}),
    });
  } catch (err: any) {
    console.error('[node] GET error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ── POST: Trigger actions ──
export async function POST(req: NextRequest) {
  try {
    const { userId, action } = await req.json();

    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 });
    }

    switch (action) {
      case 'weave':
      case 'refresh': {
        // Manual trigger — re-weave the neural graph
        const jobId = await enqueueNodeWorkerJob({
          userId,
          triggerType: 'manual',
        });
        return NextResponse.json({ success: true, jobId, message: 'Node weave enqueued' });
      }

      case 'status': {
        // Just return current status (same as GET but via POST)
        const { data, error } = await supabaseAdmin
          .from('node')
          .select('id, status, generation, graph_meta, last_woven_at, last_error')
          .eq('user_id', userId)
          .single();

        if (error && error.code === 'PGRST116') {
          return NextResponse.json({ exists: false, status: 'empty' });
        }
        if (error) throw error;

        const row = data as any;

        return NextResponse.json({
          exists: true,
          id: row.id,
          status: row.status,
          generation: row.generation,
          graph_meta: row.graph_meta,
          last_woven_at: row.last_woven_at,
          last_error: row.last_error,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: weave, refresh, status` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[node] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}