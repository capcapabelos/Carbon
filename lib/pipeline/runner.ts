// lib/pipeline/runner.ts
/**
 * Pipeline Runner v2.0 — Full L3→L9 Orchestration
 *
 * REPLACES: runner v1 (L3→L5 only)
 *
 * Two modes:
 *
 * 1. processSignal(signal)  — Process ONE signal through L3→L5 (real-time)
 * 2. runEnrichmentCycle(userId) — Run L6→L9 on ALL objects (batch, periodic)
 *
 * WHY TWO MODES?
 * L3→L5 (extraction → resolution → graph) must happen per-signal as data
 * arrives. One email = one processSignal() call.
 *
 * L6→L9 (semantic → kinetic → patterns → orchestration) operate on the
 * aggregate object graph. Running them per-signal wastes compute —
 * trends need history, patterns need multiple objects, anomalies need
 * statistical baselines. So we batch them.
 *
 * FLOW:
 *
 * Per-signal (called from pipeline-worker):
 * ┌──────────────────────────────────────────────────────┐
 * │ data_signal → L3 extract → L4 resolve → L5 graph    │
 * │           → update processing_layer to 'resolved'    │
 * └──────────────────────────────────────────────────────┘
 *
 * Periodic batch (called from pipeline-worker cron):
 * ┌──────────────────────────────────────────────────────┐
 * │ L6 enrich + categorize + tag  (all touched objects)  │
 * │ L7 detect changes + analyze trends + anomalies       │
 * │ L8 correlate + cluster + generate insights           │
 * │ L9 recommend actions + design workflows              │
 * │           → update processing_layer to 'analyzed'    │
 * └──────────────────────────────────────────────────────┘
 *
 * IDEMPOTENCY:
 * - pipeline_state tracks per-signal per-layer progress
 * - Running processSignal twice on the same signal = no-op
 * - Running runEnrichmentCycle twice = updates existing enrichments
 */

import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';

// ─── L3: Extraction ──────────────────────────────────────────────
import { extractEntities, type DataSignalInput } from './3-extraction/entity-extractor';

// ─── L4: Resolution ──────────────────────────────────────────────
import { resolveEntities } from './4-resolution/resolver';

// ─── L5: Object Graph ────────────────────────────────────────────
import { storeRelationships, recordTimelineEvent } from './5-object-graph/object-store';

// ─── L6: Semantic ────────────────────────────────────────────────
import { enrichObject } from './6-semantic/enricher';
import { categorizeObject } from './6-semantic/categorizer';
import { autoTag } from './6-semantic/tagger';

// ─── L7: Kinetic ─────────────────────────────────────────────────
import { detectChanges } from './7-kinetic/change-detector';
import { analyzeTrends } from './7-kinetic/trend-analyzer';
import { detectAnomalies } from './7-kinetic/anomaly-detector';

// ─── L8: Patterns ────────────────────────────────────────────────
import { findCrossSourceCorrelations } from './8-patterns/cross-source-correlator';
import { detectClusters } from './8-patterns/cluster-detector';
import { generateInsights } from './8-patterns/insight-generator';
import { expirePatterns } from './8-patterns/pattern-store';

// ─── L9: Orchestration ──────────────────────────────────────────
import { recommendActions } from './9-orchestration/action-recommender';
import { designAllWorkflows } from './9-orchestration/workflow-designer';

// ============================================================================
// TYPES
// ============================================================================

export interface PipelineResult {
  signal_id: string;
  success: boolean;
  entities_extracted: number;
  entities_resolved: number;
  relationships_stored: number;
  new_objects: number;
  matched_objects: number;
  duration_ms: number;
  error?: string;
}

export interface EnrichmentCycleResult {
  user_id: string;
  success: boolean;
  objects_enriched: number;
  changes_detected: number;
  trends_found: number;
  anomalies_found: number;
  patterns_generated: number;
  actions_recommended: number;
  workflows_designed: number;
  duration_ms: number;
  layer_durations: Record<string, number>;
  error?: string;
}

export interface BatchResult {
  total: number;
  success: number;
  failed: number;
  entities_extracted: number;
  objects_created: number;
  objects_matched: number;
  relationships_stored: number;
  duration_ms: number;
}

// ============================================================================
// L3→L5: PER-SIGNAL PROCESSING
// ============================================================================

/**
 * Process a single signal through L3 → L4 → L5.
 * Idempotent: checks pipeline_state before processing.
 */
export async function processSignal(signal: DataSignalInput): Promise<PipelineResult> {
  const start = Date.now();
  const result: PipelineResult = {
    signal_id: signal.id,
    success: false,
    entities_extracted: 0,
    entities_resolved: 0,
    relationships_stored: 0,
    new_objects: 0,
    matched_objects: 0,
    duration_ms: 0,
  };

  try {
    // ── Idempotency check ──
    const { data: existingState } = await supabaseAdmin
      .from('pipeline_state')
      .select('status')
      .eq('signal_id', signal.id)
      .eq('layer', 'extraction')
      .single();

    if (existingState?.status === 'completed') {
      result.success = true;
      result.duration_ms = Date.now() - start;
      return result;
    }

    // ── Mark as processing ──
    await upsertPipelineState(signal.id, signal.user_id, 'extraction', 'processing');

    // ── L3: EXTRACTION ──
    const extraction = await extractEntities(signal);
    result.entities_extracted = extraction.entities.length;

    if (extraction.entities.length === 0) {
      await upsertPipelineState(signal.id, signal.user_id, 'extraction', 'completed', {
        method: extraction.method, entities: 0,
      });
      await updateSignalLayer(signal.id, 'extracted');
      result.success = true;
      result.duration_ms = Date.now() - start;
      return result;
    }

    await upsertPipelineState(signal.id, signal.user_id, 'extraction', 'completed', {
      method: extraction.method,
      entities: extraction.entities.length,
      relationships: extraction.relationships.length,
      duration_ms: extraction.duration_ms,
    });

    // ── L4: RESOLUTION ──
    await upsertPipelineState(signal.id, signal.user_id, 'resolution', 'processing');

    const resolution = await resolveEntities(signal.user_id, extraction.entities, signal.id);
    result.entities_resolved = resolution.resolved.length;
    result.new_objects = resolution.new_clusters;
    result.matched_objects = resolution.matched_existing;

    await upsertPipelineState(signal.id, signal.user_id, 'resolution', 'completed', {
      new_clusters: resolution.new_clusters,
      matched_existing: resolution.matched_existing,
      duration_ms: resolution.duration_ms,
    });

    // ── L5: STORE RELATIONSHIPS ──
    if (extraction.relationships.length > 0 && resolution.resolved.length > 0) {
      result.relationships_stored = await storeRelationships(
        signal.user_id, extraction.relationships, resolution.resolved, signal.id,
      );
    }

    // ── L5: TIMELINE EVENTS ──
    for (const entity of resolution.resolved) {
      await recordTimelineEvent(
        signal.user_id,
        entity.object_id,
        entity.resolution === 'created' ? 'created' : 'mentioned',
        `${entity.resolution === 'created' ? 'Discovered' : 'Mentioned'} in ${signal.source_table}: ${signal.summary?.substring(0, 100) || signal.source_id}`,
        signal.id,
        signal.metadata?.created_at || new Date().toISOString(),
      );
    }

    // ── UPDATE SIGNAL LAYER ──
    await updateSignalLayer(signal.id, 'resolved');

    result.success = true;
    result.duration_ms = Date.now() - start;
    return result;

  } catch (error: any) {
    result.error = error.message;
    result.duration_ms = Date.now() - start;

    try {
      await upsertPipelineState(signal.id, signal.user_id, 'extraction', 'failed', {
        error: error.message,
      });
    } catch {}

    return result;
  }
}

/**
 * Process a batch of signals through L3→L5.
 */
export async function processBatch(signals: DataSignalInput[]): Promise<BatchResult> {
  const start = Date.now();
  let success = 0, failed = 0;
  let totalEntities = 0, totalCreated = 0, totalMatched = 0, totalRels = 0;

  for (const signal of signals) {
    const r = await processSignal(signal);
    if (r.success) {
      success++;
      totalEntities += r.entities_extracted;
      totalCreated += r.new_objects;
      totalMatched += r.matched_objects;
      totalRels += r.relationships_stored;
    } else {
      failed++;
    }
  }

  return {
    total: signals.length, success, failed,
    entities_extracted: totalEntities,
    objects_created: totalCreated,
    objects_matched: totalMatched,
    relationships_stored: totalRels,
    duration_ms: Date.now() - start,
  };
}

// ============================================================================
// L6→L9: ENRICHMENT CYCLE (batch, periodic)
// ============================================================================

/**
 * Run L6→L9 on all objects for a user.
 *
 * Designed to run periodically (every 5-15 minutes) or after a batch
 * of signals has been processed through L3→L5.
 *
 * Each layer is independently wrapped — a failure in L7 doesn't block L8.
 */
export async function runEnrichmentCycle(userId: string): Promise<EnrichmentCycleResult> {
  const start = Date.now();
  const layerDurations: Record<string, number> = {};
  const result: EnrichmentCycleResult = {
    user_id: userId,
    success: false,
    objects_enriched: 0,
    changes_detected: 0,
    trends_found: 0,
    anomalies_found: 0,
    patterns_generated: 0,
    actions_recommended: 0,
    workflows_designed: 0,
    duration_ms: 0,
    layer_durations: layerDurations,
  };

  try {
    // ── Get objects to enrich (most recently touched first) ──
    const { data: touchedObjects } = await supabaseAdmin
      .from('objects')
      .select('id')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false })
      .limit(200);

    const objectIds = (touchedObjects || []).map((o: any) => o.id);
    if (objectIds.length === 0) {
      result.success = true;
      result.duration_ms = Date.now() - start;
      workerLogger.debug({ userId }, '[Pipeline] No objects to enrich');
      return result;
    }

    workerLogger.info({ userId, objectCount: objectIds.length },
      '🧠 [Pipeline] Starting enrichment cycle L6→L9');

    // ══════════════════════════════════════════════════════════════════
    // L6: SEMANTIC — Enrich, categorize, tag
    // ══════════════════════════════════════════════════════════════════
    const l6Start = Date.now();
    try {
      for (const objectId of objectIds) {
        try {
          await enrichObject(userId, objectId);
          await categorizeObject(userId, objectId);

          // Build context for autoTag
          const { data: obj } = await supabaseAdmin
            .from('objects')
            .select('type_id, name, object_properties(property_name, property_value)')
            .eq('id', objectId)
            .single();

          if (obj) {
            const { data: lineage } = await supabaseAdmin
              .from('data_lineage')
              .select('source_table')
              .eq('target_id', objectId)
              .eq('target_table', 'objects');

            const sources = (lineage || []).map((l: any) => l.source_table).filter(Boolean);
            const props = Object.fromEntries(
              ((obj as any).object_properties || []).map((p: any) => [p.property_name, p.property_value])
            );

            await autoTag(objectId, {
              type_id: (obj as any).type_id,
              name: (obj as any).name,
              properties: props,
              source_tables: sources,
            });
          }

          result.objects_enriched++;
        } catch (err: any) {
          workerLogger.debug({ objectId, error: err.message },
            '[Pipeline L6] Failed to enrich object');
        }
      }
      layerDurations.L6_semantic = Date.now() - l6Start;
      workerLogger.info({ enriched: result.objects_enriched, ms: layerDurations.L6_semantic },
        '✅ [Pipeline L6] Semantic enrichment complete');
    } catch (err: any) {
      layerDurations.L6_semantic = Date.now() - l6Start;
      workerLogger.error({ error: err.message }, '❌ [Pipeline L6] Semantic layer failed');
    }

    // ══════════════════════════════════════════════════════════════════
    // L7: KINETIC — Change detection, trends, anomalies
    // ══════════════════════════════════════════════════════════════════
    const l7Start = Date.now();
    try {
      // Detect changes on recently enriched objects (cap at 50)
      for (const objectId of objectIds.slice(0, 50)) {
        try {
          const changes = await detectChanges(userId, objectId);
          result.changes_detected += changes.changes.length;
        } catch {
          // Non-critical — object may not have prior snapshot
        }
      }

      // Analyze trends (needs 3+ snapshots per object, so only useful after multiple cycles)
      try {
        const trends = await analyzeTrends(userId);
        result.trends_found = trends.trends.length;
      } catch {
        // Expected to produce nothing early on
      }

      // Detect statistical anomalies
      try {
        const anomalies = await detectAnomalies(userId);
        result.anomalies_found = anomalies.anomalies.length;
      } catch {
        // Expected early on
      }

      layerDurations.L7_kinetic = Date.now() - l7Start;
      workerLogger.info({
        changes: result.changes_detected,
        trends: result.trends_found,
        anomalies: result.anomalies_found,
        ms: layerDurations.L7_kinetic,
      }, '✅ [Pipeline L7] Kinetic analysis complete');
    } catch (err: any) {
      layerDurations.L7_kinetic = Date.now() - l7Start;
      workerLogger.error({ error: err.message }, '❌ [Pipeline L7] Kinetic layer failed');
    }

    // ══════════════════════════════════════════════════════════════════
    // L8: PATTERNS — Correlations, clusters, insights
    // ══════════════════════════════════════════════════════════════════
    const l8Start = Date.now();
    try {
      // Expire old patterns first
      try { await expirePatterns(); } catch {}

      // Cross-source correlations (needs objects from multiple data sources)
      let correlations: any[] = [];
      try {
        const corr = await findCrossSourceCorrelations(userId);
        correlations = corr.correlations;
      } catch { /* needs multi-source */ }

      // Cluster detection (needs linked objects)
      let clusters: any[] = [];
      try {
        const cl = await detectClusters(userId);
        clusters = Array.isArray(cl) ? cl : (cl as any).clusters || [];
      } catch { /* needs links */ }

      // Analyze trends for insight data
      let trends: any[] = [];
      try {
        const tr = await analyzeTrends(userId);
        trends = tr.trends;
      } catch {}

      // Generate human-readable insights from all detected patterns
      try {
        const insights = await generateInsights(userId, {
          correlations,
          clusters,
          trends,
        });
        result.patterns_generated = insights.length;
      } catch { /* empty is fine */ }

      layerDurations.L8_patterns = Date.now() - l8Start;
      workerLogger.info({ patterns: result.patterns_generated, ms: layerDurations.L8_patterns },
        '✅ [Pipeline L8] Pattern detection complete');
    } catch (err: any) {
      layerDurations.L8_patterns = Date.now() - l8Start;
      workerLogger.error({ error: err.message }, '❌ [Pipeline L8] Pattern layer failed');
    }

    // ══════════════════════════════════════════════════════════════════
    // L9: ORCHESTRATION — Action recommendations + workflow design
    // ══════════════════════════════════════════════════════════════════
    const l9Start = Date.now();
    try {
      const recommendations = await recommendActions(userId);
      result.actions_recommended = recommendations.recommendations.length;

      // Design workflows (LLM call — only for actionable patterns)
      if (recommendations.recommendations.length > 0) {
        try {
          const workflows = await designAllWorkflows(userId, recommendations.recommendations);
          result.workflows_designed = workflows.designed;
        } catch (err: any) {
          workerLogger.warn({ error: err.message },
            '[Pipeline L9] Workflow design failed (LLM)');
        }
      }

      layerDurations.L9_orchestration = Date.now() - l9Start;
      workerLogger.info({
        actions: result.actions_recommended,
        workflows: result.workflows_designed,
        ms: layerDurations.L9_orchestration,
      }, '✅ [Pipeline L9] Orchestration complete');
    } catch (err: any) {
      layerDurations.L9_orchestration = Date.now() - l9Start;
      workerLogger.error({ error: err.message }, '❌ [Pipeline L9] Orchestration layer failed');
    }

    // ── Mark resolved signals as fully analyzed ──
    try {
      await supabaseAdmin
        .from('data_signals')
        .update({ processing_layer: 'analyzed' })
        .eq('user_id', userId)
        .eq('processing_layer', 'resolved');
    } catch { /* non-critical */ }

    result.success = true;
    result.duration_ms = Date.now() - start;

    workerLogger.info({
      userId,
      objects: result.objects_enriched,
      changes: result.changes_detected,
      trends: result.trends_found,
      anomalies: result.anomalies_found,
      patterns: result.patterns_generated,
      actions: result.actions_recommended,
      workflows: result.workflows_designed,
      totalMs: result.duration_ms,
      layers: layerDurations,
    }, '🏁 [Pipeline] Enrichment cycle complete');

    return result;

  } catch (error: any) {
    result.error = error.message;
    result.duration_ms = Date.now() - start;
    workerLogger.error({ userId, error: error.message },
      '❌ [Pipeline] Enrichment cycle failed');
    return result;
  }
}

// ============================================================================
// FETCH UNPROCESSED SIGNALS
// ============================================================================

/**
 * Get signals that haven't been processed by the pipeline yet.
 * Used by the pipeline worker to find work.
 */
export async function getUnprocessedSignals(
  userId?: string,
  limit: number = 50,
): Promise<DataSignalInput[]> {
  let query = supabaseAdmin
    .from('data_signals')
    .select('id, user_id, source_table, source_id, category, richness_score, summary, raw_content, entities, metadata')
    .eq('status', 'indexed')
    .or('processing_layer.eq.ingested,processing_layer.is.null')
    .order('created_at', { ascending: true })
    .limit(limit);

  if (userId) {
    query = query.eq('user_id', userId);
  }

  const { data, error } = await query;
  if (error) {
    workerLogger.error({ error: error.message }, '[Pipeline] Failed to fetch unprocessed signals');
    return [];
  }

  return (data || []).map((s: any) => ({
    id: s.id,
    user_id: s.user_id,
    source_table: s.source_table,
    source_id: s.source_id,
    category: s.category || 'UNCATEGORIZED',
    richness_score: s.richness_score || 1,
    summary: s.summary || '',
    raw_content: s.raw_content,
    entities: s.entities || {},
    metadata: s.metadata || {},
  }));
}

/**
 * Get distinct user IDs that have signals in 'resolved' state,
 * meaning L3→L5 completed but L6→L9 hasn't run yet.
 */
export async function getUsersWithResolvedSignals(): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('data_signals')
    .select('user_id')
    .eq('processing_layer', 'resolved')
    .limit(100);

  if (error || !data) return [];
  return [...new Set(data.map((s: any) => s.user_id))];
}

// ============================================================================
// HELPERS
// ============================================================================

async function upsertPipelineState(
  signalId: string,
  userId: string,
  layer: string,
  status: string,
  metadata?: Record<string, any>,
): Promise<void> {
  const now = new Date().toISOString();
  await supabaseAdmin
    .from('pipeline_state')
    .upsert({
      signal_id: signalId,
      user_id: userId,
      layer,
      status,
      started_at: status === 'processing' ? now : undefined,
      completed_at: ['completed', 'failed'].includes(status) ? now : undefined,
      error: status === 'failed' ? metadata?.error : null,
      metadata: metadata || {},
    }, { onConflict: 'signal_id,layer' });
}

async function updateSignalLayer(signalId: string, layer: string): Promise<void> {
  await supabaseAdmin
    .from('data_signals')
    .update({ processing_layer: layer })
    .eq('id', signalId);
}