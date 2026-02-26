// app/api/model/node/route.ts
//
// GET  /api/model/node?userId=xxx[&full=true]  → node status + graph meta
// POST /api/model/node { userId, action }      → trigger weave / get full graph / intelligence
//
// The node is the raw neural graph + master intelligence (1 per user).
// Woven by nodeworker v3 from all nets. Contains:
//   - graph: the neural network (nodes + edges)
//   - synthesis: the master narrative (digital twin in prose)
//   - global_topology, cross_domain_intelligence, system_health, operational_landscape
//   - net_snapshot: state of all nets at time of weave

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { enqueueNodeWorkerJob } from '@/lib/workers/nodeworker';

// ── Fields by detail level ──
const FIELDS_MINIMAL = 'id, status, generation, last_woven_at, last_error';

const FIELDS_STANDARD = `${FIELDS_MINIMAL}, graph_meta, net_snapshot, fingerprint`;

const FIELDS_FULL = `${FIELDS_STANDARD}, graph, synthesis, global_topology, cross_domain_intelligence, system_health, operational_landscape, source_net_generations, created_at, updated_at`;

// ── GET: Node status + metadata ──
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');
  const full = searchParams.get('full') === 'true';

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('node')
      .select(full ? FIELDS_FULL : FIELDS_STANDARD)
      .eq('user_id', userId)
      .single();

    if (error && error.code === 'PGRST116') {
      return NextResponse.json({ exists: false, status: 'empty' });
    }
    if (error) throw error;

    const row = data as any;

    const response: any = {
      exists: true,
      id: row.id,
      status: row.status,
      generation: row.generation,
      graphMeta: row.graph_meta,
      netSnapshot: row.net_snapshot,
      fingerprint: row.fingerprint,
      lastWovenAt: row.last_woven_at,
      lastError: row.last_error,
    };

    if (full) {
      response.graph = row.graph;
      response.synthesis = row.synthesis;
      response.globalTopology = row.global_topology;
      response.crossDomainIntelligence = row.cross_domain_intelligence;
      response.systemHealth = row.system_health;
      response.operationalLandscape = row.operational_landscape;
      response.sourceNetGenerations = row.source_net_generations;
      response.createdAt = row.created_at;
      response.updatedAt = row.updated_at;
    }

    return NextResponse.json(response);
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
      // ── Trigger weave ──
      case 'weave':
      case 'refresh': {
        const jobId = await enqueueNodeWorkerJob({
          userId,
          triggerType: 'manual',
        });
        return NextResponse.json({ success: true, jobId, message: 'Node weave enqueued' });
      }

      // ── Status (lightweight) ──
      case 'status': {
        const { data, error } = await supabaseAdmin
          .from('node')
          .select(FIELDS_MINIMAL)
          .eq('user_id', userId)
          .single();

        if (error && error.code === 'PGRST116') {
          return NextResponse.json({ exists: false, status: 'empty' });
        }
        if (error) throw error;

        return NextResponse.json({
          exists: true,
          id: (data as any).id,
          status: (data as any).status,
          generation: (data as any).generation,
          lastWovenAt: (data as any).last_woven_at,
          lastError: (data as any).last_error,
        });
      }

      // ── Intelligence: return just the intelligence facets (no graph) ──
      case 'intelligence': {
        const { data, error } = await supabaseAdmin
          .from('node')
          .select('synthesis, global_topology, cross_domain_intelligence, system_health, operational_landscape')
          .eq('user_id', userId)
          .single();

        if (error && error.code === 'PGRST116') {
          return NextResponse.json({ exists: false });
        }
        if (error) throw error;

        const row = data as any;
        return NextResponse.json({
          synthesis: row.synthesis,
          globalTopology: row.global_topology,
          crossDomainIntelligence: row.cross_domain_intelligence,
          systemHealth: row.system_health,
          operationalLandscape: row.operational_landscape,
        });
      }

      // ── Graph only (without intelligence — for visualization) ──
      case 'graph': {
        const { data, error } = await supabaseAdmin
          .from('node')
          .select('graph, graph_meta')
          .eq('user_id', userId)
          .single();

        if (error && error.code === 'PGRST116') {
          return NextResponse.json({ exists: false });
        }
        if (error) throw error;

        return NextResponse.json({
          graph: (data as any).graph,
          graphMeta: (data as any).graph_meta,
        });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}. Valid: weave, refresh, status, intelligence, graph` },
          { status: 400 },
        );
    }
  } catch (err: any) {
    console.error('[node] POST error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}