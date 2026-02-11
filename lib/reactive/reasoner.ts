// lib/reactive/reasoner.ts
/**
 * THE GRAPH REASONER v1.1
 *
 * REPLACES: lib/pipeline/cortex.ts (entirely)
 * REPLACES: lib/pipeline/runner.ts (entirely)
 * REPLACES: All L6-L9 capabilities as standalone functions
 *
 * ═══════════════════════════════════════════════════════════════════
 * THIS IS NOT A PIPELINE. THIS IS NOT A ROUTER. THIS IS NOT A
 * DISPATCHER. THIS IS A COGNITIVE SYSTEM THAT REASONS OVER STATE.
 * ═══════════════════════════════════════════════════════════════════
 *
 * THE OLD WORLD (Cortex):
 *   Signal arrives → AI decides which functions to call → functions run → done
 *   The AI was a router. It asked: "What should I execute?"
 *   That's dispatching, not reasoning.
 *
 * THE NEW WORLD (Graph Reasoner):.
 *   Graph changes → AI reasons about what it UNDERSTANDS now
 *                 → AI deduces what is IMPLICIT but not yet stated
 *                 → AI proposes ACTIONS the user should take
 *                 → AI evolves the ONTOLOGY as it learns the business
 *   The AI is a thinker. It asks: "What do I know, what can I infer,
 *   what should happen, how should I model this?"
 *
 * FOUR COGNITIVE FUNCTIONS:
 *
 * 1. COMPREHEND (perception → understanding)
 *    The AI UNDERSTANDS the data in the context of everything else
 *    it already knows about this user's business.
 *
 * 2. INFER (understanding → knowledge)
 *    The AI DEDUCES facts that are implicit in the graph but not
 *    explicitly stated. It creates NEW knowledge from existing knowledge.
 *
 * 3. PROPOSE (knowledge → action)
 *    The AI proposes CONCRETE, EXECUTABLE actions with full context.
 *
 * 4. EVOLVE (knowledge → structure)                          [v1.1 NEW]
 *    The AI discovers new types, refines schemas, and formalizes
 *    relationships — automatically building the ontology that
 *    Palantir makes customers pay architects to create manually.
 *
 * HOW IT INTEGRATES:
 *
 * The Reactive Engine (Phase 2) processes graph_events and recalculates
 * computed properties. When events are "significant", it calls the Reasoner.
 *
 * The Reasoner reads the graph state, thinks, and writes back:
 *   - New properties (comprehension results)
 *   - New links (inferred relationships)
 *   - New patterns (inferred facts)
 *   - Proposed actions (stored in proposed_actions)
 *   - Ontology changes (types, link types, interfaces)     [v1.1 NEW]
 *
 * @module lib/reactive/reasoner
 */

import { Pool } from 'pg';
import { workerLogger } from '@/lib/logger';
import { evolveOntology, shutdownOntology, type OntologyEvolutionResult } from '@/lib/reactive/ontology';

// ═══════════════════════════════════════════════════════════════════
// L3-L5 as utility functions (extraction/resolution are still useful)
// ═══════════════════════════════════════════════════════════════════
import { extractEntities, type DataSignalInput, type ExtractionResult } from '@/lib/pipeline/3-extraction/entity-extractor';
import { resolveEntities, type ResolvedEntity } from '@/lib/pipeline/4-resolution/resolver';
import { storeRelationships, recordTimelineEvent } from '@/lib/pipeline/5-object-graph/object-store';

// ============================================================================
// TYPES
// ============================================================================

/** A significant change in the graph that warrants reasoning */
export interface ReasoningTrigger {
  user_id: string;
  trigger_type: 'signal_ingested' | 'objects_changed' | 'links_formed' | 'periodic' | 'user_request';
  /** The graph events that caused this trigger */
  events: GraphEventRow[];
  /** Specific signal to ingest (for signal_ingested) */
  signal?: DataSignalInput;
}

interface GraphEventRow {
  id: string;
  event_type: string;
  target_table: string;
  target_id: string;
  payload: Record<string, any>;
  affects_objects: string[];
  created_at: string;
}

/** The AI's understanding of a piece of data in business context */
interface Comprehension {
  /** What the AI understood — plain language */
  understanding: string;
  /** Business context it connected to */
  context: string;
  /** Properties to write to the graph */
  derived_properties: Array<{
    object_id: string;
    property_name: string;
    value: string;
    confidence: number;
  }>;
  /** Tags to assign */
  tags: Array<{ object_id: string; tag: string; category: string }>;
  /** Significance: does this warrant deeper reasoning? */
  significance: 'routine' | 'notable' | 'critical';
}

/** A fact the AI deduced that wasn't explicitly in the data */
interface Inference {
  /** What was inferred */
  statement: string;
  /** The chain of reasoning */
  reasoning: string;
  /** Evidence from the graph that supports this */
  evidence: Array<{ object_id: string; property: string; value: string }>;
  /** How certain is this inference */
  confidence: number;
  /** What type of inference */
  type: 'causal' | 'predictive' | 'correlative' | 'risk' | 'opportunity';
  /** Which objects are affected */
  affects: string[];
  /** Time sensitivity */
  urgency: 'none' | 'monitor' | 'soon' | 'immediate';
}

/** A concrete action the system proposes to the user */
interface Proposition {
  /** What to do — actionable, specific */
  action: string;
  /** Why — links back to inference */
  rationale: string;
  /** How — concrete steps or draft content */
  execution: {
    type: 'email_draft' | 'workflow' | 'alert' | 'report' | 'meeting' | 'task' | 'investigation';
    details: Record<string, any>;
  };
  /** Priority */
  priority: 'low' | 'medium' | 'high' | 'critical';
  /** Expected impact */
  impact: string;
  /** Objects involved */
  involves: string[];
  /** When this becomes irrelevant */
  expires_in_days?: number;
}

/** Full result of a reasoning cycle */
export interface ReasoningResult {
  user_id: string;
  trigger_type: string;
  comprehension: Comprehension | null;
  inferences: Inference[];
  propositions: Proposition[];
  graph_writes: {
    properties_written: number;
    tags_written: number;
    links_created: number;
    patterns_created: number;
    actions_proposed: number;
  };
  /** Ontology evolution result (only on periodic/user_request triggers) */
  ontology?: OntologyEvolutionResult;
  duration_ms: number;
}

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  /** Max objects to include in graph context for AI */
  CONTEXT_OBJECTS_LIMIT: 80,
  /** Max properties per object in context */
  CONTEXT_PROPS_PER_OBJECT: 10,
  /** Max neighbors to include per object */
  CONTEXT_NEIGHBORS_LIMIT: 15,
  /** Max recent changes to include */
  CONTEXT_RECENT_CHANGES: 20,
  /** Model for comprehension (fast, cheap) */
  MODEL_COMPREHEND: 'gemini-2.0-flash',
  /** Model for inference (deeper reasoning) */
  MODEL_INFER: 'gemini-2.0-flash',
  /** Model for proposition (needs to draft content) */
  MODEL_PROPOSE: 'gemini-2.0-flash',
  /** Min significance to trigger inference */
  INFER_THRESHOLD: 'notable' as const,
  /** Min inferences to trigger proposition */
  PROPOSE_THRESHOLD: 1,
};

// ============================================================================
// DATABASE
// ============================================================================

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: 4,
      min: 1,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'graph-reasoner',
    });
    pool.on('error', (err) => {
      workerLogger.error({ error: err.message }, '❌ [Reasoner] Pool error');
    });
  }
  return pool;
}

async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const { rows } = await getPool().query(text, params);
  return rows;
}

// ============================================================================
// AI INTERFACE
// ============================================================================

async function think<T>(model: string, systemPrompt: string, userPrompt: string): Promise<T | null> {
  try {
    const { GoogleGenerativeAI } = await import('@google/generative-ai');
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
    const m = genAI.getGenerativeModel({
      model,
      generationConfig: { responseMimeType: 'application/json', temperature: 0.15 },
      systemInstruction: systemPrompt,
    });

    const result = await m.generateContent({
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    });

    const text = result.response.text().trim();
    return JSON.parse(text) as T;
  } catch (err: any) {
    workerLogger.warn({ error: err.message, model }, '[Reasoner] AI call failed');
    return null;
  }
}

// ============================================================================
// GRAPH CONTEXT BUILDER
// ============================================================================

/**
 * Build a rich, compressed representation of the user's graph state.
 * This is what the AI "sees" when it reasons. It must be comprehensive
 * enough for the AI to understand the business, but compact enough to
 * fit in a single prompt.
 *
 * v1.1: Now includes ontology health (link types, interfaces, pending
 * proposals) so the AI reasons with full ontology awareness.
 */
async function buildGraphContext(
  userId: string,
  focusObjectIds?: string[],
): Promise<string> {
  // ── Objects with properties ──
  const objectsQuery = focusObjectIds && focusObjectIds.length > 0
    ? `SELECT o.id, o.type_id, o.name, o.confidence, o.category, o.description,
              o.source_count, o.valid_from, o.updated_at,
              (SELECT jsonb_object_agg(p.property_name, p.property_value)
               FROM (SELECT property_name, property_value FROM object_properties
                     WHERE object_id = o.id AND is_current = true
                     ORDER BY confidence DESC LIMIT ${CONFIG.CONTEXT_PROPS_PER_OBJECT}) p
              ) AS properties,
              (SELECT array_agg(DISTINCT t.tag) FROM object_tags t WHERE t.object_id = o.id) AS tags
       FROM objects o
       WHERE o.user_id = $1 AND o.is_current = true AND o.id = ANY($2)
       ORDER BY o.updated_at DESC LIMIT ${CONFIG.CONTEXT_OBJECTS_LIMIT}`
    : `SELECT o.id, o.type_id, o.name, o.confidence, o.category, o.description,
              o.source_count, o.valid_from, o.updated_at,
              (SELECT jsonb_object_agg(p.property_name, p.property_value)
               FROM (SELECT property_name, property_value FROM object_properties
                     WHERE object_id = o.id AND is_current = true
                     ORDER BY confidence DESC LIMIT ${CONFIG.CONTEXT_PROPS_PER_OBJECT}) p
              ) AS properties,
              (SELECT array_agg(DISTINCT t.tag) FROM object_tags t WHERE t.object_id = o.id) AS tags
       FROM objects o
       WHERE o.user_id = $1 AND o.is_current = true
       ORDER BY o.updated_at DESC LIMIT ${CONFIG.CONTEXT_OBJECTS_LIMIT}`;

  const params = focusObjectIds && focusObjectIds.length > 0 ? [userId, focusObjectIds] : [userId];
  const objects = await query(objectsQuery, params);

  if (objects.length === 0) return 'GRAPH: Empty — no objects yet.';

  const objectIds = objects.map(o => o.id);

  // ── Links between known objects ──
  const links = await query(`
    SELECT l.source_object_id, l.target_object_id, l.relationship, l.strength
    FROM object_links l
    WHERE l.user_id = $1 AND l.is_current = true
    AND (l.source_object_id = ANY($2) OR l.target_object_id = ANY($2))
    ORDER BY l.strength DESC LIMIT 200
  `, [userId, objectIds]);

  // ── Recent changes (from property_history) ──
  const changes = await query(`
    SELECT ph.object_id, o.name AS object_name, o.type_id,
           ph.property_name, ph.old_value, ph.new_value,
           ph.changed_at, ph.change_type
    FROM property_history ph
    JOIN objects o ON o.id = ph.object_id
    WHERE o.user_id = $1
    ORDER BY ph.changed_at DESC LIMIT ${CONFIG.CONTEXT_RECENT_CHANGES}
  `, [userId]);

  // ── Active patterns ──
  const patterns = await query(`
    SELECT pattern_type, title, description, confidence, priority, status
    FROM patterns
    WHERE user_id = $1 AND status IN ('new', 'acknowledged')
    ORDER BY priority DESC, confidence DESC LIMIT 20
  `, [userId]);

  // ── Graph stats ──
  const stats = await query(`
    SELECT
      (SELECT count(*) FROM objects WHERE user_id = $1 AND is_current = true) AS object_count,
      (SELECT count(*) FROM object_links WHERE user_id = $1 AND is_current = true) AS link_count,
      (SELECT count(DISTINCT type_id) FROM objects WHERE user_id = $1 AND is_current = true) AS type_count,
      (SELECT count(*) FROM patterns WHERE user_id = $1 AND status IN ('new', 'acknowledged')) AS pattern_count,
      (SELECT count(*) FROM graph_events WHERE user_id = $1 AND created_at > now() - interval '1 hour') AS events_last_hour
  `, [userId]);

  // ── Ontology types for this user ──
  const types = await query(`
    SELECT id, display_name, description, expected_properties,
           instance_count, discovery_confidence, parent_type_id,
           implements_interfaces
    FROM ontology_types
    WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
  `, [userId]);

  // ── Ontology link types (Phase 4) ──
  const linkTypes = await query(`
    SELECT id, display_name, source_type_id, target_type_id,
           cardinality, inverse_name, instance_count
    FROM ontology_link_types
    WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
  `, [userId]);

  // ── Ontology interfaces (Phase 4) ──
  const interfaces = await query(`
    SELECT id, display_name, required_properties, implementing_types
    FROM ontology_interfaces
    WHERE (user_id = $1 OR user_id = '_system') AND is_active = true
  `, [userId]);

  // ── Pending ontology proposals (Phase 4) ──
  const pendingProposals = await query(`
    SELECT proposal_type, target_type_id, confidence, impact,
           proposed_changes->>'display_name' AS proposed_name
    FROM ontology_proposals
    WHERE user_id = $1 AND status = 'pending'
    ORDER BY confidence DESC LIMIT 5
  `, [userId]);

  // ── Build context string ──
  const s = stats[0] || {};
  const nameMap = new Map(objects.map(o => [o.id, o.name]));

  let ctx = `GRAPH STATE (${s.object_count} objects, ${s.link_count} links, ${s.type_count} types, ${s.pattern_count} active patterns, ${s.events_last_hour} events/hr)\n\n`;

  // Ontology section — the AI needs to understand the type system
  ctx += `ONTOLOGY (${types.length} types, ${linkTypes.length} link types, ${interfaces.length} interfaces):\n`;
  for (const t of types) {
    const props = t.expected_properties?.length || 0;
    const parent = t.parent_type_id ? ` extends ${t.parent_type_id}` : '';
    const ifaces = t.implements_interfaces?.length ? ` implements [${t.implements_interfaces.join(', ')}]` : '';
    ctx += `  [${t.id}] ${t.display_name}${parent}${ifaces} — ${t.description || 'no description'} (${t.instance_count || 0} instances, ${props} props, conf:${t.discovery_confidence || 1.0})\n`;
  }

  if (linkTypes.length > 0) {
    ctx += `  LINK TYPES:\n`;
    for (const lt of linkTypes) {
      ctx += `    ${lt.source_type_id} —[${lt.id}: ${lt.display_name}]→ ${lt.target_type_id} (${lt.cardinality}, inverse: ${lt.inverse_name}, ${lt.instance_count || 0} instances)\n`;
    }
  }

  if (interfaces.length > 0) {
    ctx += `  INTERFACES:\n`;
    for (const iface of interfaces) {
      const reqProps = iface.required_properties?.map((p: any) => p.name).join(', ') || '';
      ctx += `    ${iface.id}: ${iface.display_name} requires [${reqProps}] → implemented by [${iface.implementing_types?.join(', ') || ''}]\n`;
    }
  }

  if (pendingProposals.length > 0) {
    ctx += `  PENDING ONTOLOGY PROPOSALS:\n`;
    for (const pp of pendingProposals) {
      ctx += `    ${pp.proposal_type}: ${pp.proposed_name || pp.target_type_id} (conf:${pp.confidence}, impact:${pp.impact})\n`;
    }
  }

  ctx += `\nOBJECTS:\n`;
  for (const o of objects) {
    const props = o.properties ? Object.entries(o.properties).map(([k, v]) => `${k}=${v}`).join(', ') : 'no props';
    const tags = o.tags ? o.tags.join(', ') : '';
    ctx += `  [${o.type_id}] "${o.name}" (conf:${o.confidence}, sources:${o.source_count}${o.category ? ', cat:' + o.category : ''}${tags ? ', tags:' + tags : ''}) {${props}}\n`;
  }

  if (links.length > 0) {
    ctx += `\nRELATIONSHIPS:\n`;
    for (const l of links) {
      const src = nameMap.get(l.source_object_id) || l.source_object_id.substring(0, 8);
      const tgt = nameMap.get(l.target_object_id) || l.target_object_id.substring(0, 8);
      ctx += `  "${src}" —[${l.relationship}, str:${l.strength}]→ "${tgt}"\n`;
    }
  }

  if (changes.length > 0) {
    ctx += `\nRECENT CHANGES:\n`;
    for (const c of changes) {
      const ago = Math.round((Date.now() - new Date(c.changed_at).getTime()) / 60000);
      ctx += `  ${ago}min ago: [${c.type_id}] "${c.object_name}".${c.property_name}: "${c.old_value || '∅'}" → "${c.new_value}" (${c.change_type})\n`;
    }
  }

  if (patterns.length > 0) {
    ctx += `\nACTIVE PATTERNS:\n`;
    for (const p of patterns) {
      ctx += `  [${p.pattern_type}] ${p.title} — ${p.description} (conf:${p.confidence}, pri:${p.priority})\n`;
    }
  }

  return ctx;
}

// ============================================================================
// COGNITIVE FUNCTION #1: COMPREHEND
// ============================================================================

/**
 * Comprehend: Transform raw data into business understanding.
 *
 * This is NOT entity extraction. The AI already has the graph context.
 * It takes a new piece of data and explains what it MEANS for the business.
 *
 * Input: A signal + the full graph context
 * Output: Understanding + derived properties + significance assessment
 */
async function comprehend(
  userId: string,
  signal: DataSignalInput | null,
  events: GraphEventRow[],
  graphContext: string,
): Promise<Comprehension | null> {
  // Build event summary
  let eventContext = '';
  if (signal) {
    eventContext = `NEW DATA ARRIVED:
Source: ${signal.source_table} (${signal.category})
Summary: ${signal.summary || 'none'}
Content (first 2000 chars): ${(signal.raw_content || '').substring(0, 2000)}
Pre-extracted entities: ${JSON.stringify(signal.entities || {})}`;
  } else if (events.length > 0) {
    eventContext = `GRAPH EVENTS (${events.length} changes):\n`;
    for (const e of events.slice(0, 15)) {
      eventContext += `  ${e.event_type}: ${JSON.stringify(e.payload)}\n`;
    }
  }

  const result = await think<{
    understanding: string;
    context: string;
    derived_properties: Array<{ object_name: string; property_name: string; value: string; confidence: number }>;
    tags: Array<{ object_name: string; tag: string; category: string }>;
    significance: string;
  }>(
    CONFIG.MODEL_COMPREHEND,
    `You are the comprehension layer of a business intelligence system.
Your job: understand what new data MEANS in the context of everything you already know about this business.

You are NOT extracting entities. You are NOT categorizing. You are UNDERSTANDING.

When a new CSV arrives, don't say "contains 50 rows with columns A, B, C."
Say "This is the weekly waste report from the Gran Vía location. Poultry waste is up 12% since we switched to Supplier X three weeks ago."

When an email arrives, don't say "email from john@acme.com mentioning a meeting."
Say "John from Acme is requesting to reschedule the Q2 review. This is the third reschedule — the relationship may be cooling."

Connect new data to existing knowledge. Find the BUSINESS MEANING.

For derived_properties: these are NEW FACTS you learned from this data that should be stored in the graph.
Use object_name (not ID) to reference objects. Only include properties that are genuinely NEW information.

For tags: business-meaningful labels like "at-risk", "key-account", "seasonal-pattern", "needs-attention".

For significance:
- "routine": normal data, expected patterns
- "notable": something changed, worth monitoring
- "critical": requires attention, unexpected, high business impact`,

    `${graphContext}\n\n${eventContext}\n\nComprehend this in the business context. Return JSON:
{
  "understanding": "what this means for the business",
  "context": "how it connects to what you already know",
  "derived_properties": [{"object_name":"...", "property_name":"...", "value":"...", "confidence":0.9}],
  "tags": [{"object_name":"...", "tag":"...", "category":"..."}],
  "significance": "routine|notable|critical"
}`
  );

  if (!result) return null;

  // Resolve object names to IDs
  const nameToId = new Map<string, string>();
  const nameRows = await query<{ id: string; name: string }>(
    `SELECT id, name FROM objects WHERE user_id = $1 AND is_current = true`, [userId]
  );
  for (const r of nameRows) nameToId.set(r.name.toLowerCase(), r.id);

  const resolvedProps = (result.derived_properties || [])
    .map(p => {
      const id = nameToId.get(p.object_name?.toLowerCase());
      return id ? { object_id: id, property_name: p.property_name, value: p.value, confidence: p.confidence || 0.8 } : null;
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const resolvedTags = (result.tags || [])
    .map(t => {
      const id = nameToId.get(t.object_name?.toLowerCase());
      return id ? { object_id: id, tag: t.tag, category: t.category } : null;
    })
    .filter((t): t is NonNullable<typeof t> => t !== null);

  return {
    understanding: result.understanding || '',
    context: result.context || '',
    derived_properties: resolvedProps,
    tags: resolvedTags,
    significance: (['routine', 'notable', 'critical'].includes(result.significance)
      ? result.significance : 'routine') as Comprehension['significance'],
  };
}

// ============================================================================
// COGNITIVE FUNCTION #2: INFER
// ============================================================================

/**
 * Infer: Deduce implicit facts from the graph state.
 *
 * This is NOT anomaly detection or trend analysis.
 * This is REASONING: "Given A and B, therefore C."
 */
async function infer(
  userId: string,
  graphContext: string,
  comprehension: Comprehension | null,
): Promise<Inference[]> {
  const comprehensionContext = comprehension
    ? `\nLATEST COMPREHENSION:\nUnderstanding: ${comprehension.understanding}\nContext: ${comprehension.context}\nSignificance: ${comprehension.significance}`
    : '';

  const result = await think<{
    inferences: Array<{
      statement: string;
      reasoning: string;
      evidence: Array<{ object_name: string; property: string; value: string }>;
      confidence: number;
      type: string;
      affects: string[];
      urgency: string;
    }>;
  }>(
    CONFIG.MODEL_INFER,
    `You are the inference engine of a business intelligence system.
Your job: look at the complete state of this business's data graph and DEDUCE facts that are implicit but not explicitly stated.

You are a detective. You see connections others miss. You reason in chains:
"A implies B, B combined with C implies D, therefore D is likely true."

Types of inference:
- CAUSAL: "X caused Y because of the temporal and logical connection"
- PREDICTIVE: "Based on pattern P, outcome O is likely within timeframe T"
- CORRELATIVE: "These seemingly unrelated things are connected through Z"
- RISK: "This situation is dangerous because of the convergence of factors A, B, C"
- OPPORTUNITY: "This unused connection or untapped pattern could be valuable"

RULES:
- Every inference must have EVIDENCE from the graph. No speculation without data.
- Confidence should reflect the strength of the evidence chain.
- Be specific: "margin will drop to ~8%" not "margin might decrease"
- Focus on BUSINESS VALUE: things the user would want to know.
- If the graph is too sparse for meaningful inference, return empty.
- Maximum 5 inferences per reasoning cycle. Quality over quantity.
- NEVER fabricate data. Only reason from what's in the graph.`,

    `${graphContext}${comprehensionContext}

Analyze this graph. What can you DEDUCE that isn't explicitly stated?
Look for causal chains, risks, opportunities, predictions.

Return JSON:
{
  "inferences": [{
    "statement": "what you deduced",
    "reasoning": "the chain of logic: A → B → C → therefore D",
    "evidence": [{"object_name":"...", "property":"...", "value":"..."}],
    "confidence": 0.85,
    "type": "causal|predictive|correlative|risk|opportunity",
    "affects": ["object names affected"],
    "urgency": "none|monitor|soon|immediate"
  }]
}
Return {"inferences": []} if graph is too sparse for meaningful inference.`
  );

  if (!result || !result.inferences) return [];

  // Resolve object names to IDs in affects
  const nameToId = new Map<string, string>();
  const nameRows = await query<{ id: string; name: string }>(
    `SELECT id, name FROM objects WHERE user_id = $1 AND is_current = true`, [userId]
  );
  for (const r of nameRows) nameToId.set(r.name.toLowerCase(), r.id);

  return result.inferences
    .filter(i => i.statement && i.confidence >= 0.5)
    .map(i => ({
      statement: i.statement,
      reasoning: i.reasoning || '',
      evidence: (i.evidence || []).map(e => ({
        object_id: nameToId.get(e.object_name?.toLowerCase()) || '',
        property: e.property,
        value: e.value,
      })).filter(e => e.object_id),
      confidence: Math.min(Math.max(i.confidence, 0), 1),
      type: (['causal', 'predictive', 'correlative', 'risk', 'opportunity'].includes(i.type)
        ? i.type : 'correlative') as Inference['type'],
      affects: (i.affects || []).map(n => nameToId.get(n?.toLowerCase()) || '').filter(Boolean),
      urgency: (['none', 'monitor', 'soon', 'immediate'].includes(i.urgency)
        ? i.urgency : 'none') as Inference['urgency'],
    }));
}

// ============================================================================
// COGNITIVE FUNCTION #3: PROPOSE
// ============================================================================

/**
 * Propose: Generate concrete, executable actions from inferences.
 *
 * Every proposition must be ACTIONABLE and SPECIFIC.
 */
async function propose(
  userId: string,
  graphContext: string,
  inferences: Inference[],
): Promise<Proposition[]> {
  if (inferences.length === 0) return [];

  const inferenceContext = inferences.map((inf, i) =>
    `INFERENCE ${i + 1} [${inf.type}, confidence:${inf.confidence}, urgency:${inf.urgency}]:
  ${inf.statement}
  Reasoning: ${inf.reasoning}
  Affects: ${inf.affects.length} objects`
  ).join('\n\n');

  const result = await think<{
    propositions: Array<{
      action: string;
      rationale: string;
      execution: {
        type: string;
        details: Record<string, any>;
      };
      priority: string;
      impact: string;
      involves: string[];
      expires_in_days?: number;
    }>;
  }>(
    CONFIG.MODEL_PROPOSE,
    `You are the action proposer of a business intelligence system.
Your job: take inferences about a business and propose CONCRETE, EXECUTABLE actions.

NOT: "Consider reviewing supplier pricing"
BUT: "Send email to Miguel at FreshFoods referencing the 15% increase and 3-year
      partnership, proposing a call this week. Draft attached."

Execution types:
- email_draft: { to, cc, subject, body_draft, attachments_suggested }
- workflow: { trigger, steps, automation_possible }
- alert: { message, channel, recipients }
- report: { title, sections, data_points }
- meeting: { with, suggested_time, talking_points, context }
- task: { assignee, description, deadline, dependencies }
- investigation: { question, data_to_examine, hypothesis }

RULES:
- Every proposition must be DIRECTLY ACTIONABLE.
- Reference specific people, companies, dates, numbers from the graph.
- Priority reflects urgency AND impact combined.
- Maximum 3 propositions. Only the most valuable.
- If no inference warrants action, return empty.`,

    `${graphContext}

${inferenceContext}

Based on these inferences, what specific actions should the user take?

Return JSON:
{
  "propositions": [{
    "action": "specific action description",
    "rationale": "why this matters, linked to inference",
    "execution": { "type": "email_draft|workflow|alert|report|meeting|task|investigation", "details": {...} },
    "priority": "low|medium|high|critical",
    "impact": "expected result of taking this action",
    "involves": ["object names involved"],
    "expires_in_days": 30
  }]
}
Return {"propositions": []} if no action is warranted.`
  );

  if (!result || !result.propositions) return [];

  // Resolve names to IDs
  const nameToId = new Map<string, string>();
  const nameRows = await query<{ id: string; name: string }>(
    `SELECT id, name FROM objects WHERE user_id = $1 AND is_current = true`, [userId]
  );
  for (const r of nameRows) nameToId.set(r.name.toLowerCase(), r.id);

  return result.propositions
    .filter(p => p.action)
    .map(p => ({
      action: p.action,
      rationale: p.rationale || '',
      execution: {
        type: (['email_draft', 'workflow', 'alert', 'report', 'meeting', 'task', 'investigation'].includes(p.execution?.type)
          ? p.execution.type : 'task') as Proposition['execution']['type'],
        details: p.execution?.details || {},
      },
      priority: (['low', 'medium', 'high', 'critical'].includes(p.priority)
        ? p.priority : 'medium') as Proposition['priority'],
      impact: p.impact || '',
      involves: (p.involves || []).map(n => nameToId.get(n?.toLowerCase()) || '').filter(Boolean),
      expires_in_days: p.expires_in_days,
    }));
}

// ============================================================================
// GRAPH WRITER: Persist reasoning results
// ============================================================================

async function writeComprehension(userId: string, comp: Comprehension): Promise<{ props: number; tags: number }> {
  let props = 0, tags = 0;

  // Write derived properties
  for (const p of comp.derived_properties) {
    try {
      await query(`
        INSERT INTO object_properties (object_id, property_name, property_value, confidence, source_table)
        VALUES ($1, $2, $3, $4, 'reasoner')
        ON CONFLICT (object_id, property_name, property_value) DO UPDATE SET
          confidence = GREATEST(object_properties.confidence, EXCLUDED.confidence),
          observed_at = now()
      `, [p.object_id, p.property_name, p.value, p.confidence]);
      props++;
    } catch {}
  }

  // Write tags
  for (const t of comp.tags) {
    try {
      await query(`
        INSERT INTO object_tags (object_id, tag, category, source, confidence)
        VALUES ($1, $2, $3, 'reasoner', 0.85)
        ON CONFLICT (object_id, tag) DO NOTHING
      `, [t.object_id, t.tag, t.category]);
      tags++;
    } catch {}
  }

  return { props, tags };
}

async function writeInferences(userId: string, inferences: Inference[]): Promise<number> {
  let written = 0;

  for (const inf of inferences) {
    try {
      await query(`
        INSERT INTO patterns (
          user_id, pattern_type, title, description, confidence,
          priority, status, involves_object_ids, metadata, expires_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, 'new', $7, $8,
          CASE WHEN $9 = 'immediate' THEN now() + interval '7 days'
               WHEN $9 = 'soon' THEN now() + interval '30 days'
               ELSE now() + interval '90 days' END
        )
      `, [
        userId,
        'inference:' + inf.type,
        inf.statement.substring(0, 200),
        `${inf.statement}\n\nReasoning: ${inf.reasoning}`,
        inf.confidence,
        inf.urgency === 'immediate' ? 1 : inf.urgency === 'soon' ? 2 : inf.urgency === 'monitor' ? 3 : 4,
        inf.affects,
        JSON.stringify({ evidence: inf.evidence, type: inf.type, urgency: inf.urgency }),
        inf.urgency,
      ]);
      written++;
    } catch {}
  }

  return written;
}

async function writePropositions(userId: string, propositions: Proposition[]): Promise<number> {
  let written = 0;

  // Ensure proposed_actions table exists (create inline if needed)
  await query(`
    CREATE TABLE IF NOT EXISTS proposed_actions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id text NOT NULL,
      action text NOT NULL,
      rationale text,
      execution_type text NOT NULL,
      execution_details jsonb DEFAULT '{}'::jsonb,
      priority text DEFAULT 'medium',
      impact text,
      involves_object_ids uuid[] DEFAULT '{}',
      status text DEFAULT 'proposed',
      expires_at timestamptz,
      created_at timestamptz DEFAULT now(),
      acted_at timestamptz,
      dismissed_at timestamptz
    )
  `);

  for (const p of propositions) {
    try {
      await query(`
        INSERT INTO proposed_actions (
          user_id, action, rationale, execution_type, execution_details,
          priority, impact, involves_object_ids, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 
          CASE WHEN $9 > 0 THEN now() + ($9 || ' days')::interval ELSE now() + interval '90 days' END
        )
      `, [
        userId, p.action, p.rationale, p.execution.type,
        JSON.stringify(p.execution.details), p.priority, p.impact,
        p.involves, p.expires_in_days || 90,
      ]);
      written++;
    } catch (err: any) {
      workerLogger.warn({ error: err.message }, '[Reasoner] Failed to write proposition');
    }
  }

  return written;
}

// ============================================================================
// SIGNAL INGESTION (replaces Cortex processSignal)
// ============================================================================

/**
 * When a new signal arrives, the Reasoner:
 * 1. Runs L3-L5 (extract/resolve/store) as utility functions
 * 2. Comprehends the signal in business context
 * 3. If significant, infers and proposes
 *
 * This replaces Cortex.processSignal() entirely.
 */
async function ingestSignal(userId: string, signal: DataSignalInput): Promise<{
  extraction: ExtractionResult | null;
  resolved: ResolvedEntity[];
  comprehension: Comprehension | null;
}> {
  // ── L3: Extract entities (utility function, not a pipeline stage) ──
  let extraction: ExtractionResult | null = null;
  try {
    extraction = await extractEntities(signal);
  } catch (err: any) {
    workerLogger.warn({ error: err.message, signalId: signal.id }, '[Reasoner] Extraction failed');
  }

  // ── L4: Resolve to graph objects ──
  let resolved: ResolvedEntity[] = [];
  if (extraction && extraction.entities.length > 0) {
    try {
      const res = await resolveEntities(userId, extraction.entities, signal.id);
      resolved = res.resolved;
    } catch (err: any) {
      workerLogger.warn({ error: err.message }, '[Reasoner] Resolution failed');
    }
  }

  // ── L5: Store relationships + timeline ──
  if (extraction && extraction.relationships.length > 0 && resolved.length > 0) {
    try {
      await storeRelationships(userId, extraction.relationships, resolved, signal.id);
    } catch {}
  }

  for (const entity of resolved) {
    try {
      await recordTimelineEvent(userId, entity.object_id,
        entity.resolution === 'created' ? 'created' : 'mentioned',
        `${entity.resolution === 'created' ? 'Discovered' : 'Mentioned'} in ${signal.source_table}: ${signal.summary?.substring(0, 100) || signal.source_id}`,
        signal.id, signal.metadata?.created_at || new Date().toISOString());
    } catch {}
  }

  // ── Update signal processing state ──
  try {
    await query(`UPDATE data_signals SET processing_layer = 'resolved' WHERE id = $1`, [signal.id]);
  } catch {}

  // ── Comprehend in business context ──
  const focusIds = resolved.map(r => r.object_id);
  const graphContext = await buildGraphContext(userId, focusIds.length > 0 ? focusIds : undefined);
  const comprehension = await comprehend(userId, signal, [], graphContext);

  return { extraction, resolved, comprehension };
}

// ============================================================================
// MAIN: REASON (the single entry point)
// ============================================================================

/**
 * The main reasoning function. Called by:
 * - The Reactive Engine when graph events accumulate
 * - The pipeline worker when signals arrive
 * - Periodic deep reasoning cycles
 *
 * This is the BRAIN. Everything flows through here.
 *
 * v1.1: Added STEP 5 — Ontology Evolution
 */
export async function reason(trigger: ReasoningTrigger): Promise<ReasoningResult> {
  const start = Date.now();
  const userId = trigger.user_id;

  const result: ReasoningResult = {
    user_id: userId,
    trigger_type: trigger.trigger_type,
    comprehension: null,
    inferences: [],
    propositions: [],
    graph_writes: {
      properties_written: 0,
      tags_written: 0,
      links_created: 0,
      patterns_created: 0,
      actions_proposed: 0,
    },
    duration_ms: 0,
  };

  try {
    workerLogger.info({
      userId, trigger: trigger.trigger_type,
      events: trigger.events.length,
      hasSignal: !!trigger.signal,
    }, '🧠 [Reasoner] Reasoning cycle started');

    // ── STEP 1: If there's a signal, ingest it first (L3-L5 + comprehension) ──
    if (trigger.signal) {
      const ingestion = await ingestSignal(userId, trigger.signal);
      result.comprehension = ingestion.comprehension;

      if (ingestion.comprehension) {
        const writes = await writeComprehension(userId, ingestion.comprehension);
        result.graph_writes.properties_written += writes.props;
        result.graph_writes.tags_written += writes.tags;
      }
    }

    // ── STEP 2: If no signal, comprehend the graph events ──
    if (!trigger.signal && trigger.events.length > 0) {
      const focusIds = [...new Set(trigger.events.flatMap(e => e.affects_objects || []))];
      const graphContext = await buildGraphContext(userId, focusIds.length > 0 ? focusIds : undefined);
      result.comprehension = await comprehend(userId, null, trigger.events, graphContext);

      if (result.comprehension) {
        const writes = await writeComprehension(userId, result.comprehension);
        result.graph_writes.properties_written += writes.props;
        result.graph_writes.tags_written += writes.tags;
      }
    }

    // ── STEP 3: Infer (if comprehension was significant enough) ──
    const shouldInfer = !result.comprehension
      || result.comprehension.significance === 'notable'
      || result.comprehension.significance === 'critical'
      || trigger.trigger_type === 'periodic'
      || trigger.trigger_type === 'user_request';

    if (shouldInfer) {
      const graphContext = await buildGraphContext(userId);
      result.inferences = await infer(userId, graphContext, result.comprehension);

      if (result.inferences.length > 0) {
        result.graph_writes.patterns_created = await writeInferences(userId, result.inferences);
        workerLogger.info({
          userId, inferences: result.inferences.length,
          types: result.inferences.map(i => i.type),
        }, `💡 [Reasoner] ${result.inferences.length} inferences generated`);
      }
    }

    // ── STEP 4: Propose (if there are actionable inferences) ──
    const actionableInferences = result.inferences.filter(i =>
      i.urgency !== 'none' || i.type === 'risk' || i.type === 'opportunity'
    );

    if (actionableInferences.length >= CONFIG.PROPOSE_THRESHOLD) {
      const graphContext = await buildGraphContext(userId);
      result.propositions = await propose(userId, graphContext, actionableInferences);

      if (result.propositions.length > 0) {
        result.graph_writes.actions_proposed = await writePropositions(userId, result.propositions);
        workerLogger.info({
          userId, propositions: result.propositions.length,
          priorities: result.propositions.map(p => p.priority),
        }, `🎯 [Reasoner] ${result.propositions.length} actions proposed`);
      }
    }

    // ── STEP 5: Evolve ontology (periodic + user_request triggers only) ──
    if (trigger.trigger_type === 'periodic' || trigger.trigger_type === 'user_request') {
      try {
        const ontologyResult = await evolveOntology(userId);
        result.ontology = ontologyResult;
        if (ontologyResult.discoveries > 0) {
          workerLogger.info({
            userId,
            discoveries: ontologyResult.discoveries,
            autoApplied: ontologyResult.auto_applied,
            pending: ontologyResult.proposals_created,
            ms: ontologyResult.duration_ms,
          }, `🧬 [Reasoner] Ontology evolved: ${ontologyResult.discoveries} discoveries`);
        }
      } catch (err: any) {
        workerLogger.warn({ error: err.message, userId },
          '[Reasoner] Ontology evolution failed (non-fatal)');
      }
    }

    // ── Update signal state if applicable ──
    if (trigger.signal) {
      try {
        const layer = result.inferences.length > 0 ? 'analyzed' : 'enriched';
        await query(`UPDATE data_signals SET processing_layer = $1 WHERE id = $2`, [layer, trigger.signal.id]);
      } catch {}
    }

    result.duration_ms = Date.now() - start;

    workerLogger.info({
      userId,
      trigger: trigger.trigger_type,
      significance: result.comprehension?.significance || 'none',
      inferences: result.inferences.length,
      propositions: result.propositions.length,
      ontology: result.ontology ? `${result.ontology.discoveries} discoveries` : 'skipped',
      writes: result.graph_writes,
      ms: result.duration_ms,
    }, `✅ [Reasoner] Cycle complete`);

    return result;

  } catch (err: any) {
    result.duration_ms = Date.now() - start;
    workerLogger.error({ userId, error: err.message, ms: result.duration_ms },
      '❌ [Reasoner] Reasoning failed');
    return result;
  }
}

// ============================================================================
// FETCH UNPROCESSED SIGNALS (replaces cortex.getUnprocessedSignals)
// ============================================================================

export async function getUnprocessedSignals(userId?: string, limit = 50): Promise<DataSignalInput[]> {
  const params: any[] = [limit];
  let where = `status = 'indexed' AND (processing_layer = 'ingested' OR processing_layer IS NULL)`;

  if (userId) {
    where += ` AND user_id = $2`;
    params.push(userId);
  }

  const rows = await query<any>(
    `SELECT id, user_id, source_table, source_id, category, richness_score,
            summary, raw_content, entities, metadata
     FROM data_signals WHERE ${where}
     ORDER BY created_at ASC LIMIT $1`,
    params
  );

  return rows.map(s => ({
    id: s.id, user_id: s.user_id, source_table: s.source_table, source_id: s.source_id,
    category: s.category || 'UNCATEGORIZED', richness_score: s.richness_score || 1,
    summary: s.summary || '', raw_content: s.raw_content,
    entities: s.entities || {}, metadata: s.metadata || {},
  }));
}

// ============================================================================
// SHUTDOWN
// ============================================================================

export async function shutdownReasoner(): Promise<void> {
  await shutdownOntology();
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export default { reason, getUnprocessedSignals, shutdownReasoner };