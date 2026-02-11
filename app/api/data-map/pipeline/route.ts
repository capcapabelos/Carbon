// app/api/data-map/pipeline/route.ts
/**
 * Pipeline Health API v2.0 — Reasoner + Ontology Monitoring
 *
 * REPLACES: v1.0 which queried the obsolete `pipeline_state` table.
 *
 * The Reasoner (v1.1) writes to these tables:
 * - data_signals (processing_layer: ingested → resolved → enriched → analyzed)
 * - patterns (inferences)
 * - proposed_actions (propositions)
 * - graph_events (all graph mutations)
 * - ontology_proposals (ontology changes)
 * - ontology_evolution (ontology history)
 *
 * This route aggregates health metrics from all of these.
 */

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

export async function GET(request: Request) {
  try {
    const userId = request.headers.get('X-User-Id');
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { searchParams } = new URL(request.url);
    const hoursBack = parseInt(searchParams.get('hours') || '24', 10);
    const since = new Date(Date.now() - hoursBack * 3600_000).toISOString();

    // ── Parallel fetch all health data ──
    const [
      signalStatusRes,
      signalRecentRes,
      eventsRes,
      patternsRes,
      actionsRes,
      ontologyProposalsRes,
      ontologyEvolutionRes,
    ] = await Promise.allSettled([
      // Signal processing status distribution
      supabaseAdmin
        .from('data_signals')
        .select('status, processing_layer, category, created_at')
        .eq('user_id', userId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(500),

      // Most recent signals (last 20)
      supabaseAdmin
        .from('data_signals')
        .select('id, source_table, source_id, category, status, processing_layer, richness_score, summary, created_at, updated_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20),

      // Graph events throughput
      supabaseAdmin
        .from('graph_events')
        .select('event_type, created_at, processed')
        .eq('user_id', userId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(500),

      // Active patterns (Reasoner inferences)
      supabaseAdmin
        .from('patterns')
        .select('id, pattern_type, title, confidence, priority, status, created_at')
        .eq('user_id', userId)
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .limit(100),

      // Proposed actions
      supabaseAdmin
        .from('proposed_actions')
        .select('id, action, priority, status, execution_type, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50),

      // Ontology proposals
      supabaseAdmin
        .from('ontology_proposals')
        .select('id, proposal_type, target_type_id, confidence, impact, status, created_at, resolved_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(30),

      // Ontology evolution history
      supabaseAdmin
        .from('ontology_evolution')
        .select('id, type_id, change_type, description, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    // ── Extract data ──
    const signals = signalStatusRes.status === 'fulfilled' ? (signalStatusRes.value.data || []) : [];
    const recentSignals = signalRecentRes.status === 'fulfilled' ? (signalRecentRes.value.data || []) : [];
    const events = eventsRes.status === 'fulfilled' ? (eventsRes.value.data || []) : [];
    const patterns = patternsRes.status === 'fulfilled' ? (patternsRes.value.data || []) : [];
    const actions = actionsRes.status === 'fulfilled' ? (actionsRes.value.data || []) : [];
    const ontologyProposals = ontologyProposalsRes.status === 'fulfilled' ? (ontologyProposalsRes.value.data || []) : [];
    const ontologyEvolution = ontologyEvolutionRes.status === 'fulfilled' ? (ontologyEvolutionRes.value.data || []) : [];

    // ── Compute signal processing health ──
    const signalsByStatus: Record<string, number> = {};
    const signalsByLayer: Record<string, number> = {};
    const signalsByCategory: Record<string, number> = {};

    for (const s of signals) {
      signalsByStatus[s.status] = (signalsByStatus[s.status] || 0) + 1;
      signalsByLayer[s.processing_layer || 'pending'] = (signalsByLayer[s.processing_layer || 'pending'] || 0) + 1;
      signalsByCategory[s.category || 'unknown'] = (signalsByCategory[s.category || 'unknown'] || 0) + 1;
    }

    // Processing pipeline visualization:
    // ingested → resolved → enriched → analyzed
    const pipeline = {
      ingested: signalsByLayer['ingested'] || 0,
      resolved: signalsByLayer['resolved'] || 0,
      enriched: signalsByLayer['enriched'] || 0,
      analyzed: signalsByLayer['analyzed'] || 0,
      pending: signalsByLayer['pending'] || 0,
    };

    // ── Compute graph event throughput ──
    const eventsByType: Record<string, number> = {};
    let processedEvents = 0;
    let unprocessedEvents = 0;

    for (const e of events) {
      eventsByType[e.event_type] = (eventsByType[e.event_type] || 0) + 1;
      if (e.processed) processedEvents++;
      else unprocessedEvents++;
    }

    // Throughput per hour
    const oldestEvent = events.length > 0 ? new Date(events[events.length - 1].created_at) : new Date();
    const hourSpan = Math.max((Date.now() - oldestEvent.getTime()) / 3600_000, 1);
    const eventsPerHour = Math.round(events.length / hourSpan);

    // ── Compute Reasoner output health ──
    const patternsByType: Record<string, number> = {};
    for (const p of patterns) {
      patternsByType[p.pattern_type] = (patternsByType[p.pattern_type] || 0) + 1;
    }

    const actionsByStatus: Record<string, number> = {};
    const actionsByPriority: Record<string, number> = {};
    for (const a of actions) {
      actionsByStatus[a.status] = (actionsByStatus[a.status] || 0) + 1;
      actionsByPriority[a.priority] = (actionsByPriority[a.priority] || 0) + 1;
    }

    // ── Compute ontology health ──
    const proposalsByStatus: Record<string, number> = {};
    const proposalsByType: Record<string, number> = {};
    for (const op of ontologyProposals) {
      proposalsByStatus[op.status] = (proposalsByStatus[op.status] || 0) + 1;
      proposalsByType[op.proposal_type] = (proposalsByType[op.proposal_type] || 0) + 1;
    }

    const evolutionByType: Record<string, number> = {};
    for (const oe of ontologyEvolution) {
      evolutionByType[oe.change_type] = (evolutionByType[oe.change_type] || 0) + 1;
    }

    // ── Determine overall system health ──
    const totalSignals = signals.length;
    const failedSignals = signalsByStatus['failed'] || 0;
    const stuckSignals = pipeline.pending + pipeline.ingested; // not yet processed
    const failRate = totalSignals > 0 ? failedSignals / totalSignals : 0;

    let systemStatus: 'healthy' | 'degraded' | 'unhealthy';
    if (failRate > 0.2 || unprocessedEvents > 100) {
      systemStatus = 'unhealthy';
    } else if (failRate > 0.05 || stuckSignals > 20 || unprocessedEvents > 30) {
      systemStatus = 'degraded';
    } else {
      systemStatus = 'healthy';
    }

    // ── Build response ──
    return NextResponse.json({
      success: true,
      data: {
        // Overall health
        health: {
          status: systemStatus,
          period_hours: hoursBack,
          last_activity: recentSignals[0]?.created_at || events[0]?.created_at || null,
        },

        // Signal processing pipeline
        signals: {
          total: totalSignals,
          by_status: signalsByStatus,
          by_category: signalsByCategory,
          pipeline, // ingested → resolved → enriched → analyzed
          recent: recentSignals,
        },

        // Graph event throughput
        events: {
          total: events.length,
          processed: processedEvents,
          unprocessed: unprocessedEvents,
          by_type: eventsByType,
          throughput_per_hour: eventsPerHour,
        },

        // Reasoner outputs
        reasoner: {
          patterns: {
            total: patterns.length,
            by_type: patternsByType,
            recent: patterns.slice(0, 10),
          },
          actions: {
            total: actions.length,
            by_status: actionsByStatus,
            by_priority: actionsByPriority,
            recent: actions.slice(0, 10),
          },
        },

        // Ontology evolution (Phase 4)
        ontology: {
          proposals: {
            total: ontologyProposals.length,
            by_status: proposalsByStatus,
            by_type: proposalsByType,
            pending: ontologyProposals.filter((p: any) => p.status === 'pending'),
          },
          evolution: {
            total: ontologyEvolution.length,
            by_type: evolutionByType,
            recent: ontologyEvolution.slice(0, 10),
          },
        },
      },
    });
  } catch (e: any) {
    console.error('[Pipeline Health API] Error:', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}