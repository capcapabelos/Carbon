// app/api/model/actions/net/route.ts
// v4.0: Networker deprecated — POST now enqueues neo4j-sync directly.
// GET still reads from net table for backwards compatibility.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { enqueueNeo4jSyncJob } from '@/lib/workers/neo4j-sync';

// ─────────────────────────────────────────────────────────────────
// GET — retained for backwards compatibility (reads net table)
// ─────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const userId = sp.get('userId');
  const objectTypeId = sp.get('objectTypeId');

  if (!userId || !objectTypeId) {
    return NextResponse.json({ error: 'Missing userId or objectTypeId' }, { status: 400 });
  }

  try {
    const { data: net } = await supabaseAdmin
      .from('net')
      .select('*')
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId)
      .single();

    if (!net) {
      return NextResponse.json({ net: null, logs: [] });
    }

    const { data: logs } = await supabaseAdmin
      .from('net_log')
      .select('id, trigger_type, facets_updated, delta, generation, duration_ms, created_at')
      .eq('net_id', net.id)
      .order('created_at', { ascending: false })
      .limit(10);

    return NextResponse.json({
      net: {
        id: net.id,
        objectTypeId: net.object_type_id,
        status: net.status,
        generation: net.generation,
        lastAnalyzedAt: net.last_analyzed_at,
        createdAt: net.created_at,
      },
      logs: logs || [],
    });
  } catch (err: any) {
    console.error('[net/route] GET:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────────
// POST — enqueues neo4j-sync directly (Networker deprecated)
// ─────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    const { userId, objectTypeId } = await req.json();

    if (!userId) {
      return NextResponse.json({ error: 'Missing userId' }, { status: 400 });
    }

    const jobId = await enqueueNeo4jSyncJob({
      userId,
      triggerType: 'manual',
      objectTypeId: objectTypeId || undefined,
    });

    return NextResponse.json({ enqueued: true, jobId });
  } catch (err: any) {
    console.error('[net/route] POST:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
