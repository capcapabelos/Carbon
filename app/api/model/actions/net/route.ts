// ═══════════════════════════════════════════════════════════════════
// app/api/model/actions/net/route.ts
// ═══════════════════════════════════════════════════════════════════
//
//   GET  ?userId=...&objectTypeId=...
//     → Returns current net state (all facets + recent logs)
//
//   POST { userId, objectTypeId, action: 'generate' | 'refresh' }
//     → Enqueues full generation / refresh job to Networker
//
//   POST { userId, objectTypeId, action: 'refresh-facet', facet: '...' }
//     → Enqueues single-facet refresh
//
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/db/client';
import { enqueueNetworkerJob } from '@/lib/workers/networker';

// ─────────────────────────────────────────────────────────────────
// GET
// ─────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const sp = new URL(req.url).searchParams;
  const userId = sp.get('userId');
  const objectTypeId = sp.get('objectTypeId');

  if (!userId || !objectTypeId) {
    return NextResponse.json({ error: 'Missing userId or objectTypeId' }, { status: 400 });
  }

  try {
    // Get or auto-create
    let { data: net } = await supabaseAdmin
      .from('net')
      .select('*')
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId)
      .single();

    if (!net) {
      const { data: created } = await supabaseAdmin
        .from('net')
        .upsert({ user_id: userId, object_type_id: objectTypeId, status: 'empty' }, {
          onConflict: 'user_id,object_type_id',
        })
        .select('*')
        .single();
      net = created;
    }

    if (!net) {
      return NextResponse.json({ error: 'Could not load net' }, { status: 500 });
    }

    // Recent logs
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
        schemaAnalysis: net.schema_analysis,
        relationshipTopology: net.relationship_topology,
        populationAnalysis: net.population_analysis,
        crossTypeContext: net.cross_type_context,
        dataLineage: net.data_lineage,
        synthesis: net.synthesis,
        dataFingerprint: net.data_fingerprint,
        lastAnalyzedAt: net.last_analyzed_at,
        lastError: net.last_error,
        createdAt: net.created_at,
        updatedAt: net.updated_at,
      },
      logs: logs || [],
    });

  } catch (err: any) {
    console.error('[net/route] GET:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// ─────────────────────────────────────────────────────────────────
// POST
// ─────────────────────────────────────────────────────────────────

const VALID_FACETS = [
  'schema_analysis', 'relationship_topology',
  'population_analysis', 'cross_type_context',
  'data_lineage', 'synthesis',
];

export async function POST(req: NextRequest) {
  try {
    const { userId, objectTypeId, action, facet } = await req.json();

    if (!userId || !objectTypeId) {
      return NextResponse.json({ error: 'Missing userId or objectTypeId' }, { status: 400 });
    }

    if (action === 'generate' || action === 'refresh') {
      const jobId = await enqueueNetworkerJob({
        userId,
        objectTypeId,
        triggerType: action === 'generate' ? 'initial' : 'manual',
        facets: null,
      });

      await supabaseAdmin
        .from('net')
        .upsert(
          { user_id: userId, object_type_id: objectTypeId, status: 'analyzing' },
          { onConflict: 'user_id,object_type_id' },
        );

      return NextResponse.json({ enqueued: true, jobId });
    }

    if (action === 'refresh-facet') {
      if (!facet || !VALID_FACETS.includes(facet)) {
        return NextResponse.json({ error: `Invalid facet. Valid: ${VALID_FACETS.join(', ')}` }, { status: 400 });
      }

      const jobId = await enqueueNetworkerJob({
        userId,
        objectTypeId,
        triggerType: 'manual',
        facets: [facet],
      });

      return NextResponse.json({ enqueued: true, jobId, facet });
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 });

  } catch (err: any) {
    console.error('[net/route] POST:', err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}