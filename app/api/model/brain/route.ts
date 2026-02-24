// ═══════════════════════════════════════════════════════════════════
// app/api/model/brain/route.ts
// ═══════════════════════════════════════════════════════════════════
//
// THE BRAIN API
//
// Serves the supreme neural entity — one per user — that fuses all
// individual nets into the definitive information map.
//
//   GET  ?userId=...
//     → Returns current brain state (all facets + net snapshot + logs)
//
//   GET  ?userId=...&facet=synthesis
//     → Returns only the requested facet (lightweight)
//
//   POST { userId, action: 'fuse' }
//     → Enqueues full brain fusion job
//
//   POST { userId, action: 'refresh-facet', facet: '...' }
//     → Re-fuses a specific facet only
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { enqueueBrainJob } from '@/lib/workers/brainworker';

// ─────────────────────────────────────────────────────────────────
// GET
// ─────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const userId = sp.get('userId');
  const facet = sp.get('facet');

  if (!userId) {
    return NextResponse.json({ error: 'Missing userId' }, { status: 400 });
  }

  try {
    // Get or auto-create
    let { data: brain } = await supabaseAdmin
      .from('brain')
      .select('*')
      .eq('user_id', userId)
      .single();

    if (!brain) {
      const { data: created } = await supabaseAdmin
        .from('brain')
        .upsert({ user_id: userId, status: 'empty' }, { onConflict: 'user_id' })
        .select('*')
        .single();
      brain = created;
    }

    if (!brain) {
      return NextResponse.json({ error: 'Could not load brain' }, { status: 500 });
    }

    // If requesting a single facet, return lightweight
    if (facet) {
      const validFacets: Record<string, string> = {
        global_topology: 'global_topology',
        cross_domain_intelligence: 'cross_domain_intelligence',
        system_health: 'system_health',
        operational_landscape: 'operational_landscape',
        synthesis: 'synthesis',
        net_snapshot: 'net_snapshot',
      };

      if (!validFacets[facet]) {
        return NextResponse.json({ error: `Invalid facet. Valid: ${Object.keys(validFacets).join(', ')}` }, { status: 400 });
      }

      return NextResponse.json({
        status: brain.status,
        generation: brain.generation,
        [facet]: brain[validFacets[facet]],
        lastFusedAt: brain.last_fused_at,
      });
    }

    // Full brain state
    const { data: logs } = await supabaseAdmin
      .from('brain_log')
      .select('id, trigger_type, nets_fused, facets_updated, delta, generation, duration_ms, created_at')
      .eq('brain_id', brain.id)
      .order('created_at', { ascending: false })
      .limit(10);

    // Also fetch current net statuses for the dashboard
    const { data: nets } = await supabaseAdmin
      .from('net')
      .select('id, object_type_id, status, generation, last_analyzed_at, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    // Enrich nets with object type names
    let enrichedNets: any[] = [];
    if (nets && nets.length > 0) {
      const otIds = nets.map(n => n.object_type_id);
      const { data: otNames } = await supabaseAdmin
        .from('object_types')
        .select('id, name, color, status')
        .in('id', otIds);

      const nameMap = new Map((otNames || []).map(o => [o.id, o]));

      enrichedNets = nets.map(n => {
        const ot = nameMap.get(n.object_type_id);
        return {
          netId: n.id,
          objectTypeId: n.object_type_id,
          typeName: ot?.name || '?',
          typeColor: ot?.color || '#666',
          typeStatus: ot?.status || 'active',
          netStatus: n.status,
          netGeneration: n.generation,
          lastAnalyzedAt: n.last_analyzed_at,
        };
      });
    }

    return NextResponse.json({
      brain: {
        id: brain.id,
        status: brain.status,
        generation: brain.generation,
        globalTopology: brain.global_topology,
        crossDomainIntelligence: brain.cross_domain_intelligence,
        systemHealth: brain.system_health,
        operationalLandscape: brain.operational_landscape,
        synthesis: brain.synthesis,
        netSnapshot: brain.net_snapshot,
        lastFusedAt: brain.last_fused_at,
        lastError: brain.last_error,
        createdAt: brain.created_at,
        updatedAt: brain.updated_at,
      },
      nets: enrichedNets,
      logs: logs || [],
    });

  } catch (err: any) {
    console.error('[brain/route] GET:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────────
// POST
// ─────────────────────────────────────────────────────────────────

const VALID_FACETS = [
  'global_topology', 'cross_domain_intelligence',
  'system_health', 'operational_landscape', 'synthesis',
];

export async function POST(req: NextRequest) {
  try {
    const { userId, action, facet } = await req.json();

    if (!userId) {
      return NextResponse.json({ error: 'Missing userId' }, { status: 400 });
    }

    if (action === 'fuse' || action === 'refresh') {
      const jobId = await enqueueBrainJob({
        userId,
        triggerType: action === 'fuse' ? 'initial' : 'manual',
        facets: null,
      });

      await supabaseAdmin
        .from('brain')
        .upsert(
          { user_id: userId, status: 'fusing' },
          { onConflict: 'user_id' },
        );

      return NextResponse.json({ enqueued: true, jobId });
    }

    if (action === 'refresh-facet') {
      if (!facet || !VALID_FACETS.includes(facet)) {
        return NextResponse.json({ error: `Invalid facet. Valid: ${VALID_FACETS.join(', ')}` }, { status: 400 });
      }

      const jobId = await enqueueBrainJob({
        userId,
        triggerType: 'manual',
        facets: [facet],
      });

      return NextResponse.json({ enqueued: true, jobId, facet });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  } catch (err: any) {
    console.error('[brain/route] POST:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}