// lib/pipeline/cortex.ts
/**
 * THE CORTEX v2 — AI as the Nervous System
 *
 * The intelligence that permeates every layer.
 *
 * METAPHOR:
 * L3-L9 are organs. The Cortex is the nervous system.
 * Organs don't decide when to activate — the nervous system does.
 * The nervous system doesn't pump blood — organs do.
 *
 * THREE INTELLIGENCE POINTS:
 *
 * 1. PERCEPTION (per-signal):
 *    "A new signal arrived. Given its type, content, and the current
 *     state of the user's graph, what capabilities should activate?"
 *    → Fast: deterministic routing for known patterns
 *    → AI: Gemini Flash for ambiguous signals
 *
 * 2. REACTION (post-execution):
 *    "I just executed extract + resolve + store_graph. The results
 *     were: 3 new objects, 2 matched existing, 1 anomalous value.
 *     Given these RESULTS (not just the input), what should happen next?"
 *    → This is the FEEDBACK LOOP. The AI sees the OUTPUT of each
 *      capability and decides if more work is needed.
 *    → NOT mechanical: "if anomaly → run pattern". Instead:
 *      "These 3 new objects connect to 2 existing clusters that
 *       haven't been enriched in 20 min. The anomalous value is
 *       a price 3x the historical average. → Enrich the clusters,
 *       run anomaly detection on the price, skip trend analysis
 *       (not enough data points yet)."
 *
 * 3. SYNTHESIS (periodic/triggered):
 *    "The graph for this user has evolved. Let me look at the
 *     complete state — objects, links, patterns, timeline —
 *     and decide what the system should do."
 *    → NOT linear L6→L7→L8→L9. The AI reads a compact snapshot
 *      of the graph and orchestrates capabilities dynamically.
 *    → Maybe L8 should run before L6. Maybe L7 is pointless
 *      right now. Maybe only 3 specific objects need enrichment.
 *
 * THE EVENT BUS:
 * Every capability execution emits events. Events flow to the
 * Reaction intelligence point. The Reaction decides which events
 * warrant further processing and which are informational.
 *
 * NO HARDCODED SEQUENCES:
 * There is no L3→L4→L5→L6→L7→L8→L9 path in this code.
 * The only constraint is DATA DEPENDENCY:
 *   - resolve needs extracted entities
 *   - store_graph needs resolved entities
 * Beyond that, everything is decided by the AI at runtime.
 *
 * @module lib/pipeline/cortex
 */

import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';

// ─── All capabilities the Cortex can invoke ──────────────────────
import { extractEntities, type DataSignalInput, type ExtractionResult } from './3-extraction/entity-extractor';
import { resolveEntities, type ResolvedEntity } from './4-resolution/resolver';
import { storeRelationships, recordTimelineEvent } from './5-object-graph/object-store';
import { enrichObject } from './6-semantic/enricher';
import { categorizeObject } from './6-semantic/categorizer';
import { autoTag } from './6-semantic/tagger';
import { detectChanges } from './7-kinetic/change-detector';
import { analyzeTrends } from './7-kinetic/trend-analyzer';
import { detectAnomalies } from './7-kinetic/anomaly-detector';
import { findCrossSourceCorrelations } from './8-patterns/cross-source-correlator';
import { detectClusters } from './8-patterns/cluster-detector';
import { generateInsights } from './8-patterns/insight-generator';
import { expirePatterns } from './8-patterns/pattern-store';
import { recommendActions } from './9-orchestration/action-recommender';
import { designAllWorkflows } from './9-orchestration/workflow-designer';

// ============================================================================
// TYPES
// ============================================================================

export interface CortexEvent {
  type: string;
  userId: string;
  payload: Record<string, any>;
  timestamp: string;
  causedBy?: string;
}

export interface CortexPlan {
  actions: CortexAction[];
  reasoning: string;
  urgency: 'immediate' | 'soon' | 'background';
}

export interface CortexAction {
  capability: CapabilityId;
  reason: string;
  params: Record<string, any>;
  priority: number;
}

export type CapabilityId =
  | 'extract' | 'resolve' | 'store_graph'
  | 'enrich' | 'categorize' | 'tag'
  | 'detect_changes' | 'analyze_trends' | 'detect_anomalies'
  | 'correlate' | 'cluster' | 'generate_insights'
  | 'recommend' | 'design_workflow';

export interface CortexResult {
  signalId: string;
  userId: string;
  success: boolean;
  plan: CortexPlan;
  executed: ExecutedAction[];
  reactionPlan?: CortexPlan;
  reactionExecuted?: ExecutedAction[];
  emittedEvents: CortexEvent[];
  durationMs: number;
  error?: string;
}

interface ExecutedAction {
  capability: CapabilityId;
  success: boolean;
  durationMs: number;
  result?: Record<string, any>;
  error?: string;
}

/** Compact snapshot of user graph state — fed to the AI at every decision point */
interface GraphSnapshot {
  objectCount: number;
  pendingSignals: number;
  isMultiSource: boolean;
  existingTypes: string[];
  activePatterns: number;
  preExtractedEntityCount: number;
  msSinceLastEnrichment: number;
  recentObjectNames: string[];
  linkCount: number;
  anomalyCount: number;
}

// ============================================================================
// SHARED: AI CALL UTILITY
// ============================================================================

/**
 * Single point for all AI routing calls.
 * Uses Gemini Flash (cheap, fast, JSON output).
 * Returns parsed JSON or null on failure.
 */
async function askAI<T>(prompt: string): Promise<T | null> {
  try {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
    const model = genAI.getGenerativeModel({
      model: 'gemini-2.0-flash',
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
    });
    const result = await model.generateContent({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
    return JSON.parse(result.response.text().trim()) as T;
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[Cortex] AI call failed');
    return null;
  }
}

// ============================================================================
// GRAPH SNAPSHOT — The context the AI sees at every decision point
// ============================================================================

async function takeSnapshot(userId: string, signal?: DataSignalInput): Promise<GraphSnapshot> {
  const [objRes, pendRes, srcRes, typRes, patRes, enrichRes, linkRes, anomRes, namesRes] = await Promise.allSettled([
    supabaseAdmin.from('objects').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('data_signals').select('id', { count: 'exact', head: true }).eq('user_id', userId).or('processing_layer.eq.ingested,processing_layer.is.null'),
    supabaseAdmin.from('data_lineage').select('source_table').eq('user_id', userId).limit(20),
    supabaseAdmin.from('objects').select('type_id').eq('user_id', userId).limit(50),
    supabaseAdmin.from('patterns').select('id', { count: 'exact', head: true }).eq('user_id', userId).in('status', ['new', 'acknowledged']),
    supabaseAdmin.from('pipeline_state').select('completed_at').eq('user_id', userId).eq('layer', 'enrichment').order('completed_at', { ascending: false }).limit(1),
    supabaseAdmin.from('object_links').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabaseAdmin.from('patterns').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('type', 'anomaly'),
    supabaseAdmin.from('objects').select('name').eq('user_id', userId).order('updated_at', { ascending: false }).limit(10),
  ]);

  const val = <T>(r: PromiseSettledResult<any>, fallback: T): T =>
    r.status === 'fulfilled' ? (r.value.count ?? r.value.data ?? fallback) : fallback;

  const sources = val(srcRes, []) as any[];
  const types = val(typRes, []) as any[];
  const lastEnrich = val(enrichRes, []) as any[];
  const names = val(namesRes, []) as any[];
  const preEntities = signal?.entities || {};
  const preCount = Object.values(preEntities).reduce((sum: number, arr: any) =>
    sum + (Array.isArray(arr) ? arr.length : 0), 0);

  return {
    objectCount: val(objRes, 0) as number,
    pendingSignals: val(pendRes, 0) as number,
    isMultiSource: new Set(sources.map((s: any) => s.source_table?.split('_')[0])).size > 1,
    existingTypes: [...new Set(types.map((t: any) => t.type_id))],
    activePatterns: val(patRes, 0) as number,
    preExtractedEntityCount: preCount,
    msSinceLastEnrichment: lastEnrich[0]?.completed_at
      ? Date.now() - new Date(lastEnrich[0].completed_at).getTime() : Infinity,
    recentObjectNames: names.map((n: any) => n.name).filter(Boolean),
    linkCount: val(linkRes, 0) as number,
    anomalyCount: val(anomRes, 0) as number,
  };
}

// ============================================================================
// INTELLIGENCE POINT #1: PERCEPTION — What to do with a new signal
// ============================================================================

async function perceive(signal: DataSignalInput, snap: GraphSnapshot): Promise<CortexPlan> {
  // ── Fast path: well-known source types ──
  const fast = tryFastRoute(signal, snap);
  if (fast) return fast;

  // ── AI path: ask Gemini ──
  const plan = await askAI<{ actions: any[]; reasoning: string; urgency: string }>(`
You are the orchestration brain of a data intelligence platform.
A new signal arrived. Decide which capabilities to activate.

SIGNAL:
- Source: ${signal.source_table}
- Category: ${signal.category}
- Richness: ${signal.richness_score}/10
- Summary: ${(signal.summary || '').substring(0, 200)}
- Pre-extracted entities: ${snap.preExtractedEntityCount}
- Content length: ${signal.raw_content?.length || 0} chars

GRAPH STATE:
- Objects: ${snap.objectCount} | Links: ${snap.linkCount} | Active patterns: ${snap.activePatterns}
- Multi-source: ${snap.isMultiSource} | Types: [${snap.existingTypes.join(', ')}]
- Recent objects: [${snap.recentObjectNames.slice(0, 5).join(', ')}]
- Pending signals: ${snap.pendingSignals}
- Last enrichment: ${snap.msSinceLastEnrichment === Infinity ? 'never' : Math.round(snap.msSinceLastEnrichment / 60000) + 'min ago'}

CAPABILITIES (data deps shown as →):
- extract: Pull entities from signal
- resolve: Match to existing objects (needs extract)
- store_graph: Write to graph + timeline (needs resolve)
- enrich: Semantic enrichment on objects
- categorize: Business role classification
- tag: Auto-tagging from context
- detect_changes: Diff current vs previous snapshot
- analyze_trends: Time-series trends (needs 3+ snapshots)
- detect_anomalies: Statistical outliers
- correlate: Cross-source entity matching (needs multi-source)
- cluster: Community detection (needs links)
- generate_insights: Human-readable insights from patterns
- recommend: Action recommendations
- design_workflow: Design automation workflow (LLM, expensive)

CONSTRAINTS:
- extract → resolve → store_graph is the minimum for any new signal
- analyze_trends useless with < 10 objects
- correlate useless with single source
- design_workflow only if active patterns > 0
- Think about WHAT IS MOST VALUABLE for this specific signal + graph state

Return JSON: { "actions": [{"capability":"...","reason":"...","priority":1}], "reasoning":"...", "urgency":"immediate|soon|background" }`);

  if (plan && plan.actions?.length > 0) {
    return {
      actions: plan.actions.map((a: any, i: number) => ({
        capability: a.capability, reason: a.reason || '', params: a.params || {}, priority: a.priority || i + 1,
      })),
      reasoning: plan.reasoning || 'AI-routed',
      urgency: (plan.urgency as any) || 'soon',
    };
  }

  return fallbackPlan();
}

function tryFastRoute(signal: DataSignalInput, snap: GraphSnapshot): CortexPlan | null {
  const src = signal.source_table.toLowerCase();

  if (/^(oracle|mysql|postgresql|supabase|sqlserver|dynamodb)_/.test(src) || src.endsWith('_discovery')) {
    const actions: CortexAction[] = [
      { capability: 'extract', reason: 'DB structured data', params: {}, priority: 1 },
      { capability: 'resolve', reason: 'Match to graph', params: {}, priority: 2 },
      { capability: 'store_graph', reason: 'Persist', params: {}, priority: 3 },
    ];
    return { actions, reasoning: `DB source: deterministic path`, urgency: 'soon' };
  }

  if (/^(gmail|slack|outlook|discord|meta|facebook)_/.test(src)) {
    const actions: CortexAction[] = [
      { capability: 'extract', reason: 'Communication — entity + relationship extraction', params: {}, priority: 1 },
      { capability: 'resolve', reason: 'Resolve people/orgs', params: {}, priority: 2 },
      { capability: 'store_graph', reason: 'Store relationships', params: {}, priority: 3 },
    ];
    return { actions, reasoning: `Communication: relationship-focused`, urgency: 'immediate' };
  }

  return null;
}

function fallbackPlan(): CortexPlan {
  return {
    actions: [
      { capability: 'extract', reason: 'Fallback', params: {}, priority: 1 },
      { capability: 'resolve', reason: 'Fallback', params: {}, priority: 2 },
      { capability: 'store_graph', reason: 'Fallback', params: {}, priority: 3 },
    ],
    reasoning: 'Fallback: minimum extraction path',
    urgency: 'soon',
  };
}

// ============================================================================
// INTELLIGENCE POINT #2: REACTION — What to do after execution
// ============================================================================

/**
 * After the initial plan executes, the AI looks at the RESULTS
 * and decides if more work is needed. This is the feedback loop.
 */
async function react(
  userId: string,
  signal: DataSignalInput,
  executed: ExecutedAction[],
  snap: GraphSnapshot,
  events: CortexEvent[],
): Promise<CortexPlan | null> {
  // Build a summary of what happened
  const executionSummary = executed.map(e =>
    `${e.capability}: ${e.success ? 'OK' : 'FAIL'} (${e.durationMs}ms) → ${JSON.stringify(e.result || {})}`
  ).join('\n');

  const eventSummary = events.map(e => `${e.type}: ${JSON.stringify(e.payload)}`).join('\n');

  // If nothing interesting happened, skip AI call
  const newObjects = events.filter(e => e.type === 'object:created').length;
  const updatedObjects = events.filter(e => e.type === 'object:updated').length;
  const graphChanges = events.filter(e => e.type === 'graph:densified').length;
  const anomalies = events.filter(e => e.type === 'anomaly:detected').length;

  if (newObjects + updatedObjects + graphChanges + anomalies === 0) {
    return null; // Nothing to react to
  }

  const plan = await askAI<{ actions: any[]; reasoning: string } | null>(`
You are the reaction engine of a data intelligence platform.
A signal was just processed. Here are the results. Decide if MORE capabilities should run.

WHAT JUST HAPPENED:
${executionSummary}

EVENTS EMITTED:
${eventSummary}

CURRENT GRAPH STATE:
- Objects: ${snap.objectCount} | Links: ${snap.linkCount} | Patterns: ${snap.activePatterns}
- Multi-source: ${snap.isMultiSource}
- Last enrichment: ${snap.msSinceLastEnrichment === Infinity ? 'never' : Math.round(snap.msSinceLastEnrichment / 60000) + 'min ago'}
- New objects created: ${newObjects}
- Objects updated: ${updatedObjects}
- Anomalies detected: ${anomalies}

AVAILABLE FOLLOW-UP CAPABILITIES:
- enrich: Semantic enrichment (useful if new objects were created)
- categorize: Role classification (useful for new objects)
- tag: Auto-tagging
- detect_changes: Diff detection (useful if objects were updated)
- analyze_trends: Trends (needs 10+ objects, 3+ snapshots)
- detect_anomalies: Outlier detection (useful if values look unusual)
- correlate: Cross-source matching (needs multi-source)
- cluster: Community detection (needs links)
- generate_insights: Create insights from patterns
- recommend: Action recommendations (needs patterns)

RULES:
- Don't repeat capabilities that already ran successfully
- Only recommend what is VALUABLE given the execution results
- If nothing valuable would come from running more, return { "actions": [], "reasoning": "No follow-up needed" }
- Be surgical: target specific objects, don't blanket-run everything

Return JSON: { "actions": [{"capability":"...","reason":"...","priority":1}], "reasoning":"..." }
Return null or empty actions if no follow-up is needed.`);

  if (!plan || !plan.actions || plan.actions.length === 0) return null;

  return {
    actions: plan.actions.map((a: any, i: number) => ({
      capability: a.capability, reason: a.reason || '', params: a.params || {}, priority: a.priority || i + 1,
    })),
    reasoning: plan.reasoning || 'AI reaction',
    urgency: 'background',
  };
}

// ============================================================================
// INTELLIGENCE POINT #3: SYNTHESIS — Orchestrate a full graph sweep
// ============================================================================

/**
 * Helper to build autoTag context for a given object ID.
 */
async function buildAutoTagContext(userId: string, objectId: string): Promise<{
  type_id: string; name: string; properties: Record<string, string>; source_tables: string[];
} | null> {
  const { data: obj } = await supabaseAdmin
    .from('objects')
    .select('type_id, name, object_properties(property_name, property_value)')
    .eq('id', objectId)
    .single();

  if (!obj) return null;

  const { data: lineage } = await supabaseAdmin
    .from('data_lineage')
    .select('source_table')
    .eq('target_id', objectId)
    .eq('target_table', 'objects');

  const sources = (lineage || []).map((l: any) => l.source_table).filter(Boolean);
  const props = Object.fromEntries(
    ((obj as any).object_properties || []).map((p: any) => [p.property_name, p.property_value])
  );

  return {
    type_id: (obj as any).type_id,
    name: (obj as any).name,
    properties: props,
    source_tables: sources,
  };
}

/**
 * Helper to gather data needed by generateInsights for a given user.
 */
async function gatherInsightData(userId: string): Promise<{
  correlations?: any[];
  clusters?: any[];
  trends?: any[];
}> {
  const data: { correlations?: any[]; clusters?: any[]; trends?: any[] } = {};

  try {
    const corr = await findCrossSourceCorrelations(userId);
    data.correlations = corr.correlations;
  } catch {}

  try {
    const cl = await detectClusters(userId);
    data.clusters = Array.isArray(cl) ? cl : (cl as any).clusters || [];
  } catch {}

  try {
    const tr = await analyzeTrends(userId);
    data.trends = tr.trends;
  } catch {}

  return data;
}

/**
 * NOT a linear L6→L7→L8→L9 sweep.
 * The AI sees the complete graph state and decides what to do.
 */
export async function runDeepAnalysis(userId: string): Promise<Record<string, any>> {
  const start = Date.now();
  const results: Record<string, any> = {};
  const snap = await takeSnapshot(userId);

  workerLogger.info({ userId, objects: snap.objectCount, links: snap.linkCount, patterns: snap.activePatterns },
    '🔬 [Cortex] Deep analysis — asking AI to orchestrate');

  // Let the AI decide what to do
  const plan = await askAI<{ actions: any[]; reasoning: string }>(`
You are orchestrating a deep analysis of a user's data graph.
Your job: decide which capabilities to run and in what order.
This is NOT a sequential pipeline. Choose what's VALUABLE.

GRAPH STATE:
- Objects: ${snap.objectCount} | Links: ${snap.linkCount}
- Types: [${snap.existingTypes.join(', ')}]
- Active patterns: ${snap.activePatterns}
- Anomalies: ${snap.anomalyCount}
- Multi-source: ${snap.isMultiSource}
- Recent objects: [${snap.recentObjectNames.slice(0, 8).join(', ')}]
- Last enrichment: ${snap.msSinceLastEnrichment === Infinity ? 'never' : Math.round(snap.msSinceLastEnrichment / 60000) + 'min ago'}

AVAILABLE CAPABILITIES (run on the whole user graph, not per-signal):
- enrich: Enrich objects with derived context (tags like "Key contact", "Active customer")
- categorize: Classify objects by business role
- tag: Auto-generate tags
- detect_changes: Compare snapshots to find what changed
- analyze_trends: Find trends in numeric properties over time
- detect_anomalies: Statistical outliers
- expire_patterns: Clean up stale patterns
- correlate: Find entities appearing in multiple sources
- cluster: Group related objects by connectivity
- generate_insights: Create human-readable insights
- recommend: Suggest actions from patterns
- design_workflow: Design automation workflows (expensive LLM call)

CONSTRAINTS:
- If objects < 5, skip analyze_trends, cluster, correlate
- If not multi-source, skip correlate
- If no active patterns and anomaly count 0, skip recommend and design_workflow
- expire_patterns should run before generate_insights
- enrich should run before detect_changes (so changes are computed on fresh data)
- Think strategically: what COMBINATION of capabilities would yield the most VALUE?

Return JSON: { "actions": [{"capability":"...","reason":"...","priority":1}], "reasoning":"strategic explanation" }`);

  // Fallback if AI fails
  const actions = plan?.actions || [
    { capability: 'enrich', reason: 'Fallback: always enrich', priority: 1 },
    { capability: 'tag', reason: 'Fallback: always tag', priority: 2 },
    { capability: 'detect_changes', reason: 'Fallback', priority: 3 },
    { capability: 'generate_insights', reason: 'Fallback', priority: 4 },
  ];

  workerLogger.info({
    userId,
    plan: actions.map((a: any) => a.capability),
    reasoning: plan?.reasoning || 'Fallback plan',
  }, `🧠 [Cortex] Deep analysis plan: ${actions.map((a: any) => a.capability).join(' → ')}`);

  // Execute each capability
  const sorted = [...actions].sort((a: any, b: any) => (a.priority || 0) - (b.priority || 0));

  for (const action of sorted) {
    const capStart = Date.now();
    try {
      switch (action.capability) {
        case 'enrich': {
          const { data: objs } = await supabaseAdmin.from('objects').select('id')
            .eq('user_id', userId).order('updated_at', { ascending: false }).limit(100);
          let count = 0;
          for (const o of objs || []) {
            try { await enrichObject(userId, o.id); count++; } catch {}
          }
          results[action.capability] = { enriched: count, ms: Date.now() - capStart };
          break;
        }
        case 'categorize': {
          const { data: objs } = await supabaseAdmin.from('objects').select('id')
            .eq('user_id', userId).limit(100);
          let count = 0;
          for (const o of objs || []) {
            try { await categorizeObject(userId, o.id); count++; } catch {}
          }
          results[action.capability] = { categorized: count, ms: Date.now() - capStart };
          break;
        }
        case 'tag': {
          const { data: objs } = await supabaseAdmin.from('objects').select('id')
            .eq('user_id', userId).limit(100);
          let count = 0;
          for (const o of objs || []) {
            try {
              const ctx = await buildAutoTagContext(userId, o.id);
              if (ctx) await autoTag(o.id, ctx);
              count++;
            } catch {}
          }
          results[action.capability] = { tagged: count, ms: Date.now() - capStart };
          break;
        }
        case 'detect_changes': {
          const { data: objs } = await supabaseAdmin.from('objects').select('id')
            .eq('user_id', userId).limit(50);
          let changes = 0;
          for (const o of objs || []) {
            try { const c = await detectChanges(userId, o.id); changes += c.changes.length; } catch {}
          }
          results[action.capability] = { changes, ms: Date.now() - capStart };
          break;
        }
        case 'analyze_trends': {
          try {
            const t = await analyzeTrends(userId);
            results[action.capability] = { trends: t.trends.length, ms: Date.now() - capStart };
          } catch { results[action.capability] = { trends: 0, note: 'insufficient data' }; }
          break;
        }
        case 'detect_anomalies': {
          try {
            const a = await detectAnomalies(userId);
            results[action.capability] = { anomalies: a.anomalies.length, ms: Date.now() - capStart };
          } catch { results[action.capability] = { anomalies: 0 }; }
          break;
        }
        case 'expire_patterns': {
          try {
            await expirePatterns();
          } catch {}
          results[action.capability] = { done: true, ms: Date.now() - capStart };
          break;
        }
        case 'correlate': {
          try { await findCrossSourceCorrelations(userId); results[action.capability] = { done: true }; }
          catch { results[action.capability] = { skipped: 'single source' }; }
          results[action.capability] = { ...results[action.capability], ms: Date.now() - capStart };
          break;
        }
        case 'cluster': {
          try { await detectClusters(userId); results[action.capability] = { done: true }; }
          catch { results[action.capability] = { skipped: 'needs links' }; }
          results[action.capability] = { ...results[action.capability], ms: Date.now() - capStart };
          break;
        }
        case 'generate_insights': {
          try {
            const insightData = await gatherInsightData(userId);
            const i = await generateInsights(userId, insightData);
            results[action.capability] = { insights: i.length, ms: Date.now() - capStart };
          } catch { results[action.capability] = { insights: 0 }; }
          break;
        }
        case 'recommend': {
          try {
            const r = await recommendActions(userId);
            results[action.capability] = { recommendations: r.recommendations.length, ms: Date.now() - capStart };
          } catch { results[action.capability] = { recommendations: 0 }; }
          break;
        }
        case 'design_workflow': {
          try {
            const recs = await recommendActions(userId);
            if (recs.recommendations.length > 0) {
              const w = await designAllWorkflows(userId, recs.recommendations);
              results[action.capability] = { designed: w.designed, ms: Date.now() - capStart };
            } else {
              results[action.capability] = { designed: 0, note: 'no recommendations' };
            }
          } catch { results[action.capability] = { designed: 0 }; }
          break;
        }
        default:
          results[action.capability] = { unknown: true };
      }
    } catch (err: any) {
      results[action.capability] = { error: err.message, ms: Date.now() - capStart };
    }
  }

  // Mark enrichment completion
  try {
    await supabaseAdmin.from('pipeline_state').upsert({
      signal_id: '00000000-0000-0000-0000-000000000000',
      user_id: userId, layer: 'enrichment', status: 'completed',
      completed_at: new Date().toISOString(), metadata: results,
    }, { onConflict: 'signal_id,layer' });
  } catch {}

  // Advance resolved → analyzed
  try {
    await supabaseAdmin.from('data_signals')
      .update({ processing_layer: 'analyzed' })
      .eq('user_id', userId).eq('processing_layer', 'resolved');
  } catch {}

  results.totalMs = Date.now() - start;
  workerLogger.info({ userId, ...results }, '🏁 [Cortex] Deep analysis complete');
  return results;
}

// ============================================================================
// EXECUTION ENGINE
// ============================================================================

async function executePlan(
  signal: DataSignalInput,
  plan: CortexPlan,
): Promise<{ executed: ExecutedAction[]; events: CortexEvent[] }> {
  const executed: ExecutedAction[] = [];
  const events: CortexEvent[] = [];
  const userId = signal.user_id;
  const sorted = [...plan.actions].sort((a, b) => a.priority - b.priority);

  // State flowing between capabilities
  let extraction: ExtractionResult | null = null;
  let resolved: ResolvedEntity[] = [];
  let touchedObjectIds: string[] = [];

  for (const action of sorted) {
    const start = Date.now();
    const exec: ExecutedAction = { capability: action.capability, success: false, durationMs: 0 };

    try {
      switch (action.capability) {
        case 'extract': {
          extraction = await extractEntities(signal);
          exec.result = { entities: extraction.entities.length, relationships: extraction.relationships.length, method: extraction.method };
          exec.success = true;
          break;
        }
        case 'resolve': {
          if (!extraction || extraction.entities.length === 0) {
            exec.result = { skipped: 'no entities' }; exec.success = true; break;
          }
          const res = await resolveEntities(userId, extraction.entities, signal.id);
          resolved = res.resolved;
          touchedObjectIds = resolved.map(r => r.object_id);
          exec.result = { resolved: res.resolved.length, new: res.new_clusters, matched: res.matched_existing };
          exec.success = true;
          for (const e of resolved) {
            events.push({
              type: e.resolution === 'created' ? 'object:created' : 'object:updated',
              userId, payload: { objectId: e.object_id, type: e.type, name: e.name },
              timestamp: new Date().toISOString(), causedBy: `signal:${signal.id}`,
            });
          }
          break;
        }
        case 'store_graph': {
          let rels = 0;
          if (extraction && extraction.relationships.length > 0 && resolved.length > 0) {
            rels = await storeRelationships(userId, extraction.relationships, resolved, signal.id);
            if (rels > 0) {
              events.push({ type: 'graph:densified', userId, payload: { relationships: rels },
                timestamp: new Date().toISOString(), causedBy: `signal:${signal.id}` });
            }
          }
          for (const entity of resolved) {
            await recordTimelineEvent(userId, entity.object_id,
              entity.resolution === 'created' ? 'created' : 'mentioned',
              `${entity.resolution === 'created' ? 'Discovered' : 'Mentioned'} in ${signal.source_table}: ${signal.summary?.substring(0, 100) || signal.source_id}`,
              signal.id, signal.metadata?.created_at || new Date().toISOString());
          }
          exec.result = { relationships: rels, timeline: resolved.length };
          exec.success = true;
          break;
        }
        case 'enrich': {
          let count = 0;
          for (const oid of touchedObjectIds.slice(0, 50)) {
            try { await enrichObject(userId, oid); count++; } catch {}
          }
          exec.result = { enriched: count }; exec.success = true; break;
        }
        case 'categorize': {
          let count = 0;
          for (const oid of touchedObjectIds.slice(0, 50)) {
            try { await categorizeObject(userId, oid); count++; } catch {}
          }
          exec.result = { categorized: count }; exec.success = true; break;
        }
        case 'tag': {
          let count = 0;
          for (const oid of touchedObjectIds.slice(0, 50)) {
            try {
              const ctx = await buildAutoTagContext(userId, oid);
              if (ctx) await autoTag(oid, ctx);
              count++;
            } catch {}
          }
          exec.result = { tagged: count }; exec.success = true; break;
        }
        case 'detect_changes': {
          let total = 0;
          for (const oid of touchedObjectIds.slice(0, 30)) {
            try {
              const c = await detectChanges(userId, oid);
              total += c.changes.length;
              if (c.changes.length > 0)
                events.push({ type: 'change:detected', userId, payload: { objectId: oid, changes: c.changes.length },
                  timestamp: new Date().toISOString(), causedBy: `signal:${signal.id}` });
            } catch {}
          }
          exec.result = { changes: total }; exec.success = true; break;
        }
        case 'analyze_trends': {
          try { const t = await analyzeTrends(userId); exec.result = { trends: t.trends.length }; }
          catch { exec.result = { trends: 0 }; }
          exec.success = true; break;
        }
        case 'detect_anomalies': {
          try {
            const a = await detectAnomalies(userId);
            exec.result = { anomalies: a.anomalies.length };
            if (a.anomalies.length > 0)
              events.push({ type: 'anomaly:detected', userId, payload: { count: a.anomalies.length },
                timestamp: new Date().toISOString(), causedBy: `signal:${signal.id}` });
          } catch { exec.result = { anomalies: 0 }; }
          exec.success = true; break;
        }
        case 'correlate': {
          try { await findCrossSourceCorrelations(userId); exec.result = { done: true }; }
          catch { exec.result = { skipped: true }; }
          exec.success = true; break;
        }
        case 'cluster': {
          try { await detectClusters(userId); exec.result = { done: true }; }
          catch { exec.result = { skipped: true }; }
          exec.success = true; break;
        }
        case 'generate_insights': {
          try {
            await expirePatterns();
            const insightData = await gatherInsightData(userId);
            const i = await generateInsights(userId, insightData);
            exec.result = { insights: i.length };
            if (i.length > 0)
              events.push({ type: 'insight:generated', userId, payload: { count: i.length },
                timestamp: new Date().toISOString(), causedBy: `signal:${signal.id}` });
          } catch { exec.result = { insights: 0 }; }
          exec.success = true; break;
        }
        case 'recommend': {
          try {
            const r = await recommendActions(userId);
            exec.result = { recommendations: r.recommendations.length };
            if (r.recommendations.length > 0)
              events.push({ type: 'action:recommended', userId, payload: { count: r.recommendations.length },
                timestamp: new Date().toISOString(), causedBy: `signal:${signal.id}` });
          } catch { exec.result = { recommendations: 0 }; }
          exec.success = true; break;
        }
        case 'design_workflow': {
          try {
            const recs = await recommendActions(userId);
            if (recs.recommendations.length > 0) {
              const w = await designAllWorkflows(userId, recs.recommendations);
              exec.result = { designed: w.designed };
            } else exec.result = { designed: 0 };
          } catch { exec.result = { designed: 0 }; }
          exec.success = true; break;
        }
        default: exec.result = { unknown: true };
      }
    } catch (err: any) {
      exec.error = err.message;
      workerLogger.warn({ cap: action.capability, error: err.message }, `[Cortex] ${action.capability} failed`);
    }
    exec.durationMs = Date.now() - start;
    executed.push(exec);
  }

  return { executed, events };
}

// ============================================================================
// MAIN: PROCESS SIGNAL (combines all 3 intelligence points)
// ============================================================================

export async function processSignal(signal: DataSignalInput): Promise<CortexResult> {
  const start = Date.now();

  try {
    // ── Idempotency ──
    const { data: existing } = await supabaseAdmin
      .from('pipeline_state').select('status')
      .eq('signal_id', signal.id).eq('layer', 'extraction').single();

    if (existing?.status === 'completed') {
      return {
        signalId: signal.id, userId: signal.user_id, success: true,
        plan: { actions: [], reasoning: 'Already processed', urgency: 'background' },
        executed: [], emittedEvents: [], durationMs: Date.now() - start,
      };
    }

    // ── Snapshot ──
    const snap = await takeSnapshot(signal.user_id, signal);

    // ── INTELLIGENCE #1: PERCEPTION ──
    const plan = await perceive(signal, snap);

    workerLogger.info({
      signalId: signal.id, source: signal.source_table,
      actions: plan.actions.map(a => a.capability), reasoning: plan.reasoning,
    }, `🧠 [Cortex] Perception: ${plan.actions.map(a => a.capability).join(' → ')}`);

    await upsertPipelineState(signal.id, signal.user_id, 'extraction', 'processing');

    // ── Execute perception plan ──
    const { executed, events } = await executePlan(signal, plan);

    // ── INTELLIGENCE #2: REACTION ──
    let reactionPlan: CortexPlan | undefined;
    let reactionExecuted: ExecutedAction[] | undefined;

    const reaction = await react(signal.user_id, signal, executed, snap, events);
    if (reaction && reaction.actions.length > 0) {
      workerLogger.info({
        signalId: signal.id,
        actions: reaction.actions.map(a => a.capability), reasoning: reaction.reasoning,
      }, `🔄 [Cortex] Reaction: ${reaction.actions.map(a => a.capability).join(' → ')}`);

      const reactionResult = await executePlan(signal, reaction);
      reactionPlan = reaction;
      reactionExecuted = reactionResult.executed;
      events.push(...reactionResult.events);
    }

    // ── Update state ──
    const allExecuted = [...executed, ...(reactionExecuted || [])];
    const allSuccess = allExecuted.every(e => e.success);
    await upsertPipelineState(signal.id, signal.user_id, 'extraction', allSuccess ? 'completed' : 'failed', {
      perception: plan.reasoning,
      reaction: reactionPlan?.reasoning || null,
      actions: allExecuted.map(e => ({ cap: e.capability, ok: e.success, ms: e.durationMs })),
    });

    await updateSignalLayer(signal.id, getMaxLayer(allExecuted));

    const result: CortexResult = {
      signalId: signal.id, userId: signal.user_id, success: allSuccess,
      plan, executed, reactionPlan, reactionExecuted,
      emittedEvents: events, durationMs: Date.now() - start,
    };

    workerLogger.info({
      signalId: signal.id, success: allSuccess,
      perception: executed.length, reaction: reactionExecuted?.length || 0,
      events: events.length, ms: result.durationMs,
    }, `✅ [Cortex] Complete: ${allExecuted.filter(e => e.success).length}/${allExecuted.length} actions`);

    return result;

  } catch (error: any) {
    workerLogger.error({ signalId: signal.id, error: error.message }, '❌ [Cortex] Failed');
    try {
      await upsertPipelineState(signal.id, signal.user_id, 'extraction', 'failed', {
        error: error.message,
      });
    } catch {}

    return {
      signalId: signal.id, userId: signal.user_id, success: false,
      plan: { actions: [], reasoning: 'Error', urgency: 'background' },
      executed: [], emittedEvents: [], durationMs: Date.now() - start, error: error.message,
    };
  }
}

// ============================================================================
// BATCH PROCESSING
// ============================================================================

export async function processBatch(signals: DataSignalInput[]): Promise<{
  total: number; success: number; failed: number;
  events: CortexEvent[]; deepAnalysisUsers: string[]; durationMs: number;
}> {
  const start = Date.now();
  let success = 0, failed = 0;
  const allEvents: CortexEvent[] = [];
  const deepAnalysisUsers = new Set<string>();

  for (const signal of signals) {
    const result = await processSignal(signal);
    if (result.success) success++; else failed++;
    allEvents.push(...result.emittedEvents);

    // Check if events warrant deep analysis
    const significant = result.emittedEvents.some(e =>
      ['anomaly:detected', 'graph:densified', 'insight:generated'].includes(e.type));
    if (significant) deepAnalysisUsers.add(signal.user_id);
  }

  // Trigger deep analysis (AI-orchestrated, not linear)
  for (const userId of deepAnalysisUsers) {
    try { await runDeepAnalysis(userId); }
    catch (err: any) { workerLogger.error({ userId, error: err.message }, '[Cortex] Deep analysis failed'); }
  }

  return {
    total: signals.length, success, failed,
    events: allEvents, deepAnalysisUsers: [...deepAnalysisUsers],
    durationMs: Date.now() - start,
  };
}

// ============================================================================
// FETCH UNPROCESSED SIGNALS
// ============================================================================

export async function getUnprocessedSignals(userId?: string, limit = 50): Promise<DataSignalInput[]> {
  let query = supabaseAdmin
    .from('data_signals')
    .select('id, user_id, source_table, source_id, category, richness_score, summary, raw_content, entities, metadata')
    .eq('status', 'indexed')
    .or('processing_layer.eq.ingested,processing_layer.is.null')
    .order('created_at', { ascending: true })
    .limit(limit);

  if (userId) query = query.eq('user_id', userId);

  const { data, error } = await query;
  if (error) { workerLogger.error({ error: error.message }, '[Cortex] Fetch failed'); return []; }

  return (data || []).map((s: any) => ({
    id: s.id, user_id: s.user_id, source_table: s.source_table, source_id: s.source_id,
    category: s.category || 'UNCATEGORIZED', richness_score: s.richness_score || 1,
    summary: s.summary || '', raw_content: s.raw_content,
    entities: s.entities || {}, metadata: s.metadata || {},
  }));
}

// ============================================================================
// HELPERS
// ============================================================================

function getMaxLayer(executed: ExecutedAction[]): string {
  const caps = new Set(executed.filter(e => e.success).map(e => e.capability));
  if (caps.has('recommend') || caps.has('design_workflow')) return 'analyzed';
  if (caps.has('generate_insights') || caps.has('cluster') || caps.has('correlate')) return 'patterned';
  if (caps.has('detect_changes') || caps.has('analyze_trends') || caps.has('detect_anomalies')) return 'kinetic';
  if (caps.has('enrich') || caps.has('categorize') || caps.has('tag')) return 'enriched';
  if (caps.has('store_graph') || caps.has('resolve')) return 'resolved';
  if (caps.has('extract')) return 'extracted';
  return 'ingested';
}

async function upsertPipelineState(
  signalId: string, userId: string, layer: string, status: string,
  metadata?: Record<string, any>,
): Promise<void> {
  const now = new Date().toISOString();
  await supabaseAdmin.from('pipeline_state').upsert({
    signal_id: signalId, user_id: userId, layer, status,
    started_at: status === 'processing' ? now : undefined,
    completed_at: ['completed', 'failed'].includes(status) ? now : undefined,
    error: status === 'failed' ? metadata?.error : null,
    metadata: metadata || {},
  }, { onConflict: 'signal_id,layer' });
}

async function updateSignalLayer(signalId: string, layer: string): Promise<void> {
  await supabaseAdmin.from('data_signals').update({ processing_layer: layer }).eq('id', signalId);
}