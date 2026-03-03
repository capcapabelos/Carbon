// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-perception.ts — Ciro's Selective Perception v1.0
// ═══════════════════════════════════════════════════════════════════
//
// THE PROBLEM:
//   buildLiveContext() executes 8 fixed Cypher queries that return
//   EVERYTHING in the canvas scope: all types, all properties, all
//   anomalies, all segments, all link patterns, all relationships,
//   plus AI-generated narratives. ~2500+ tokens. 80% noise for any
//   specific question.
//
// THE SOLUTION:
//   Selective Perception. Given the user's message + CiroMind state,
//   determine what Ciro needs to SEE for THIS interaction, then run
//   only the queries that matter.
//
//   Instead of: "give me everything"
//   We do:      "give me Dispositivos deeply, Rutas peripherally,
//                ignore Segmentos, and show me anomalies"
//
// HOW IT WORKS:
//
//   1. PERCEPTION ROUTER (deterministic, no LLM call)
//      Input:  user message + CiroMind + activeTypeName
//      Output: PerceptionPlan (what to look at, how deeply)
//
//   2. FOCUSED QUERIES (targeted Cypher)
//      Deep:       Full metrics, properties, anomalies, segments
//      Peripheral: Name, objectCount, healthScore only
//      Topology:   Only when relationships matter
//      Narrative:  Always (cheap, gives domain context)
//
//   3. CONTEXT ASSEMBLY
//      Assembles a CanvasIntelligence-compatible structure that
//      ciro-context.ts can consume, but 60-70% smaller.
//
// ARCHITECTURE:
//   route.ts → buildPerception(message, mind, canvasId, userId)
//          → PerceptionPlan
//          → Focused Cypher queries
//          → Slim CanvasIntelligence
//          → buildCanvasLevelContext() (unchanged)
//          → renderContextForAI() (unchanged)
//
// buildLiveContext() is NOT deleted — it remains available for:
//   - Background synthesis workers (need everything)
//   - First-session fallback (empty mind)
//   - Evaluation-level chat (needs full scope)
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { CiroMind } from '@/lib/ai/ciro-mind';
import { extractEntities, extractTopic } from '@/lib/ai/ciro-mind';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

/** What Ciro needs to see for this interaction. */
export interface PerceptionPlan {
  /** Types to examine deeply (full metrics, properties, anomalies). */
  deepFocus: string[];
  /** Types to be peripherally aware of (counts, health only). */
  peripheral: string[];
  /** Specific aspects to examine. */
  facets: PerceptionFacet[];
  /** Whether to include relationship/topology data. */
  includeTopology: boolean;
  /** Whether to include pulse/drift history. */
  includePulse: boolean;
  /** Reason for this plan (for debugging). */
  reasoning: string;
}

export type PerceptionFacet =
  | 'anomalies'      // data quality issues
  | 'population'     // record counts, segments, growth
  | 'schema'         // fields, types, completeness
  | 'relationships'  // how things connect
  | 'trends'         // pulse history, momentum, drift
  | 'actions'        // available actions for context
  ;

/**
 * Slim intelligence structure compatible with CanvasIntelligence.
 * ciro-context.ts can consume this exactly like buildLiveContext() output.
 */
export interface PerceivedIntelligence {
  scope: {
    types: any[];
    properties: any[];
    anomalies: any[];
    segments: any[];
    linkPatterns: any[];
    relationships: any[];
  };
  narrative: {
    identity: string;
    state: string;
    topology: string;
    intelligence: string;
    drift?: string;
  };
  /** Metadata for debugging/logging. */
  perception: {
    plan: PerceptionPlan;
    queriesExecuted: number;
    tokensEstimate: number;
    timestamp: string;
  };
}

// ============================================================================
// PERCEPTION ROUTER — Determine what Ciro needs to see
// ============================================================================

// ── Facet detection signals ──

const ANOMALY_SIGNALS = [
  'anomal', 'problem', 'issue', 'error', 'calidad', 'quality',
  'null', 'missing', 'falta', 'vacío', 'gap', 'riesgo', 'risk',
  'health', 'salud', 'estado', 'mal', 'bad', 'broken', 'roto',
  'duplica', 'duplicate', 'inconsisten',
];

const SCHEMA_SIGNALS = [
  'field', 'column', 'campo', 'columna', 'property', 'propiedad',
  'schema', 'estructura', 'structure', 'type', 'tipo', 'format',
  'formato', 'datatype', 'completeness', 'completitud',
];

const RELATIONSHIP_SIGNALS = [
  'relacion', 'relationship', 'connect', 'conect', 'link', 'enlace',
  'between', 'entre', 'topology', 'topolog', 'graph', 'grafo',
  'depends', 'depende', 'refers', 'referencia', 'foreign',
];

const TREND_SIGNALS = [
  'trend', 'tendencia', 'evolución', 'evolution', 'history', 'histor',
  'change', 'cambio', 'drift', 'momentum', 'growing', 'declining',
  'before', 'antes', 'compared', 'comparar', 'over time', 'en el tiempo',
];

const POPULATION_SIGNALS = [
  'count', 'cuánto', 'how many', 'total', 'segment', 'grupo',
  'group', 'categoría', 'distribution', 'distribución', 'breakdown',
  'desglose', 'biggest', 'más grande', 'smallest', 'más pequeño',
];

/**
 * Build a perception plan from the user's message and Ciro's mind.
 *
 * This is NOT an LLM call. It's a deterministic router:
 *   - Keyword matching against known entity names
 *   - Facet detection from signal words
 *   - Mind-driven attention weights
 *
 * Fast, cheap, predictable. ~0ms execution.
 */
export function buildPerceptionPlan(
  message: string,
  mind: CiroMind,
  scopeEntityNames: string[],
  activeTypeName?: string | null,
): PerceptionPlan {
  const lower = message.toLowerCase();

  // ── 1. Identify which entities the user is talking about ──
  const { mentioned, primaryFocus } = extractEntities(message, mind, scopeEntityNames);

  // ── 2. Determine deep focus set ──
  const deepFocus = new Set<string>();
  const peripheral = new Set<string>();

  // User mentioned specific entities → they're deep focus
  for (const entity of mentioned) {
    deepFocus.add(entity);
  }

  // UI focus (activeTypeName) always deep
  if (activeTypeName && scopeEntityNames.includes(activeTypeName)) {
    deepFocus.add(activeTypeName);
  }

  // Mind's primary entity gets deep if no other focus
  if (deepFocus.size === 0 && mind.attention.primaryEntity &&
      scopeEntityNames.includes(mind.attention.primaryEntity)) {
    deepFocus.add(mind.attention.primaryEntity);
  }

  // High attention weight entities (≥0.5) become deep if close to focus
  for (const [name, weight] of Object.entries(mind.attention.attentionWeights)) {
    if (weight >= 0.5 && scopeEntityNames.includes(name) && !deepFocus.has(name)) {
      // If there's already a deep focus, high-weight entities go peripheral
      // unless it's very high (≥0.7)
      if (deepFocus.size > 0 && weight < 0.7) {
        peripheral.add(name);
      } else {
        deepFocus.add(name);
      }
    }
  }

  // All remaining scope entities → peripheral
  for (const name of scopeEntityNames) {
    if (!deepFocus.has(name) && !peripheral.has(name)) {
      peripheral.add(name);
    }
  }

  // ── 3. General/overview queries: everything is at least peripheral ──
  const isGeneralQuery = isOverviewQuestion(lower);
  if (isGeneralQuery && deepFocus.size === 0) {
    // For "how's my data?" — promote all to deep if ≤4 types
    if (scopeEntityNames.length <= 4) {
      for (const name of scopeEntityNames) {
        peripheral.delete(name);
        deepFocus.add(name);
      }
    } else {
      // Many types: focus on highest attention + worst health (determined at query time)
      // For now, promote top 3 by attention weight
      const topByAttention = Object.entries(mind.attention.attentionWeights)
        .filter(([name]) => scopeEntityNames.includes(name))
        .sort(([, a], [, b]) => b - a)
        .slice(0, 3)
        .map(([name]) => name);

      for (const name of topByAttention) {
        peripheral.delete(name);
        deepFocus.add(name);
      }

      // Still nothing? Use focus-role types from scope
      if (deepFocus.size === 0) {
        for (const name of scopeEntityNames.slice(0, 3)) {
          peripheral.delete(name);
          deepFocus.add(name);
        }
      }
    }
  }

  // ── 4. Detect required facets ──
  const facets: PerceptionFacet[] = [];

  if (ANOMALY_SIGNALS.some(s => lower.includes(s))) facets.push('anomalies');
  if (SCHEMA_SIGNALS.some(s => lower.includes(s))) facets.push('schema');
  if (POPULATION_SIGNALS.some(s => lower.includes(s))) facets.push('population');
  if (RELATIONSHIP_SIGNALS.some(s => lower.includes(s))) facets.push('relationships');
  if (TREND_SIGNALS.some(s => lower.includes(s))) facets.push('trends');

  // Default facets if none detected: anomalies + population (most common questions)
  if (facets.length === 0) {
    facets.push('anomalies', 'population');
  }

  // ── 5. Topology and pulse flags ──
  const includeTopology = facets.includes('relationships') || isGeneralQuery;
  const includePulse = facets.includes('trends') || isGeneralQuery;

  // ── 6. Build reasoning string ──
  const reasoning = [
    `Deep: [${Array.from(deepFocus).join(', ')}]`,
    `Peripheral: [${Array.from(peripheral).join(', ')}]`,
    `Facets: [${facets.join(', ')}]`,
    primaryFocus ? `Primary: ${primaryFocus}` : 'No specific entity focus',
    isGeneralQuery ? 'General overview query' : 'Targeted query',
  ].join(' | ');

  return {
    deepFocus: Array.from(deepFocus),
    peripheral: Array.from(peripheral),
    facets,
    includeTopology,
    includePulse,
    reasoning,
  };
}

function isOverviewQuestion(lower: string): boolean {
  const overviewSignals = [
    'cómo está', 'how is', 'how are', 'qué tal', 'overview',
    'resumen', 'summary', 'general', 'todo', 'everything',
    'mis datos', 'my data', 'el canvas', 'the canvas',
    'what do we have', 'qué tenemos', 'status', 'estado general',
    'dame un resumen', 'give me an overview', 'ponme al día',
    'catch me up', 'what\'s going on', 'qué pasa',
  ];
  return overviewSignals.some(s => lower.includes(s));
}

// ============================================================================
// FOCUSED QUERIES — Execute only what the plan requires
// ============================================================================

/**
 * Execute selective perception based on the plan.
 *
 * Returns a CanvasIntelligence-compatible structure that
 * ciro-context.ts can consume without changes.
 */
export async function executePerception(
  userId: string,
  canvasId: string,
  plan: PerceptionPlan,
): Promise<PerceivedIntelligence> {
  const t0 = Date.now();
  let queriesExecuted = 0;

  // All type names we need data for
  const allTypeNames = [...plan.deepFocus, ...plan.peripheral];

  // ── QUERY 1: Type metrics (always needed) ──
  // Deep types get full metrics; peripheral get lightweight
  const typeRows = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.id AS id, ot.name AS name, r.role AS role,
            COALESCE(ot.totalObjects, 0) AS totalObjects,
            COALESCE(ot.healthScore, 0) AS healthScore,
            COALESCE(ot.riskScore, 0) AS riskScore,
            COALESCE(ot.riskCategory, 'healthy') AS riskCategory,
            COALESCE(ot.hubScore, 0) AS hubScore,
            COALESCE(ot.flowRole, 'isolated') AS flowRole,
            COALESCE(ot.communityId, 0) AS communityId,
            ot.synthesis AS synthesis,
            ot.primaryKeyField AS primaryKey,
            ot.foreignKeyFields AS foreignKeys
     ORDER BY r.role ASC, ot.hubScore DESC`,
    { canvasId },
    'READ',
  );
  queriesExecuted++;

  const types = typeRows.map((t: any) => ({
    id: t.id,
    name: t.name,
    role: t.role || 'context',
    totalObjects: toNum(t.totalObjects),
    healthScore: toNum(t.healthScore),
    riskScore: toNum(t.riskScore),
    riskCategory: t.riskCategory,
    hubScore: toNum(t.hubScore),
    flowRole: t.flowRole,
    communityId: toNum(t.communityId),
    synthesis: t.synthesis || '',
    schemaDigest: {
      primaryKey: t.primaryKey || null,
      foreignKeys: safeParse(t.foreignKeys, []),
    },
  }));

  // ── QUERY 2: Properties — ONLY for deep focus types ──
  let properties: any[] = [];
  if (plan.deepFocus.length > 0 && (plan.facets.includes('schema') || plan.facets.includes('anomalies'))) {
    const propRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       WHERE ot.name IN $deepTypes
       MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
       RETURN prop.name AS name, prop.dataType AS dataType,
              prop.role AS role,
              COALESCE(prop.completeness, 1) AS completeness,
              ot.name AS parentTypeName
       ORDER BY prop.completeness ASC`,
      { canvasId, userId, deepTypes: plan.deepFocus },
      'READ',
    );
    queriesExecuted++;

    properties = propRows.map((p: any) => ({
      name: p.name,
      dataType: p.dataType || 'unknown',
      role: p.role || 'attribute',
      completeness: toNum(p.completeness),
      parentTypeName: p.parentTypeName,
    }));
  }

  // ── QUERY 3: Anomalies — deep types get all, peripheral get critical only ──
  let anomalies: any[] = [];
  if (plan.facets.includes('anomalies')) {
    // Deep types: all anomalies
    if (plan.deepFocus.length > 0) {
      const deepAnomalies = await neo4jQuery<any>(
        `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
         MATCH (ot:ObjectType {id: ano.parentTypeId})
         WHERE ot.name IN $deepTypes
         RETURN ano.id AS id, ano.anomalyType AS anomalyType,
                ano.severity AS severity, ano.description AS description,
                COALESCE(ano.metric, '') AS metric,
                COALESCE(ano.expected, '') AS expected,
                COALESCE(ano.actual, '') AS actual,
                ot.name AS parentTypeName
         ORDER BY CASE ano.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
                  WHEN 'medium' THEN 2 ELSE 3 END`,
        { canvasId, deepTypes: plan.deepFocus },
        'READ',
      );
      queriesExecuted++;
      anomalies.push(...deepAnomalies.map(mapAnomaly));
    }

    // Peripheral types: only critical/high severity
    if (plan.peripheral.length > 0) {
      const periphAnomalies = await neo4jQuery<any>(
        `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
         MATCH (ot:ObjectType {id: ano.parentTypeId})
         WHERE ot.name IN $peripheralTypes
           AND ano.severity IN ['critical', 'high']
         RETURN ano.id AS id, ano.anomalyType AS anomalyType,
                ano.severity AS severity, ano.description AS description,
                COALESCE(ano.metric, '') AS metric,
                COALESCE(ano.expected, '') AS expected,
                COALESCE(ano.actual, '') AS actual,
                ot.name AS parentTypeName`,
        { canvasId, peripheralTypes: plan.peripheral },
        'READ',
      );
      queriesExecuted++;
      anomalies.push(...periphAnomalies.map(mapAnomaly));
    }
  }

  // ── QUERY 4: Segments — ONLY for deep focus + population facet ──
  let segments: any[] = [];
  if (plan.deepFocus.length > 0 && plan.facets.includes('population')) {
    const segRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment)
       MATCH (ot:ObjectType {id: seg.parentTypeId})
       WHERE ot.name IN $deepTypes
       RETURN seg.id AS id, seg.name AS name,
              ot.name AS parentTypeName,
              COALESCE(seg.percentage, 0) AS percentage,
              COALESCE(seg.memberCount, 0) AS memberCount,
              COALESCE(seg.criteria, '') AS criteria
       ORDER BY seg.memberCount DESC`,
      { canvasId, deepTypes: plan.deepFocus },
      'READ',
    );
    queriesExecuted++;

    segments = segRows.map((s: any) => ({
      id: s.id,
      name: s.name,
      parentTypeName: s.parentTypeName,
      percentage: toNum(s.percentage),
      memberCount: toNum(s.memberCount),
      criteria: s.criteria || '',
    }));
  }

  // ── QUERY 5: Link patterns — only if topology or relationships facet ──
  let linkPatterns: any[] = [];
  if (plan.includeTopology || plan.facets.includes('relationships')) {
    const lpRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(srcOt:ObjectType)
       MATCH (lp:LinkPattern {userId: $userId})
       WHERE lp.sourceTypeId = srcOt.id
       MATCH (tgtOt:ObjectType {id: lp.targetTypeId})
       WHERE (c)-[:CANVAS_SCOPE]->(tgtOt)
       RETURN lp.id AS id, lp.name AS name, lp.linkType AS linkType,
              srcOt.name AS sourceName, tgtOt.name AS targetName,
              COALESCE(lp.coverage, 0) AS coverage,
              COALESCE(lp.matchedCount, 0) AS matchedCount`,
      { canvasId, userId },
      'READ',
    );
    queriesExecuted++;

    linkPatterns = lpRows.map((lp: any) => ({
      id: lp.id,
      name: lp.name || '',
      linkType: lp.linkType || 'unknown',
      sourceName: lp.sourceName,
      targetName: lp.targetName,
      coverage: toNum(lp.coverage),
      matchedCount: toNum(lp.matchedCount),
    }));
  }

  // ── QUERY 6: Relationships — only if topology ──
  let relationships: any[] = [];
  if (plan.includeTopology) {
    const relRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
       MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
       WHERE a.id < b.id
       MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
       RETURN DISTINCT a.name AS sourceName, b.name AS targetName,
              type(r) AS type, COALESCE(r.weight, 1) AS weight`,
      { canvasId },
      'READ',
    );
    queriesExecuted++;

    relationships = relRows.map((r: any) => ({
      sourceName: r.sourceName,
      targetName: r.targetName,
      type: r.type,
      weight: toNum(r.weight),
    }));
  }

  // ── QUERY 7: Narrative (always — cheap and essential for context) ──
  // Build narrative from type data rather than a separate query.
  // The narrative is the "feel" of the data — always needed.
  const narrative = buildNarrativeFromPerception(types, anomalies, relationships, plan);

  // ── Estimate token count ──
  const tokensEstimate = estimateTokens(types, properties, anomalies, segments, linkPatterns, relationships);

  const elapsed = Date.now() - t0;
  logger.info({
    canvasId,
    queriesExecuted,
    deepFocus: plan.deepFocus.length,
    peripheral: plan.peripheral.length,
    facets: plan.facets,
    tokensEstimate,
    durationMs: elapsed,
  }, '👁️ [Perception] Selective perception complete');

  return {
    scope: {
      types,
      properties,
      anomalies,
      segments,
      linkPatterns,
      relationships,
    },
    narrative,
    perception: {
      plan,
      queriesExecuted,
      tokensEstimate,
      timestamp: new Date().toISOString(),
    },
  };
}

// ============================================================================
// FULL PERCEPTION PIPELINE — One-call entry point
// ============================================================================

/**
 * The main entry point for selective perception.
 *
 * Given a user message + mind + canvas, builds a perception plan
 * and executes focused queries. Returns CanvasIntelligence-compatible
 * data that ciro-context.ts consumes without changes.
 *
 * Replaces: buildLiveContext(userId, canvasId) in the chat pipeline.
 *
 * Falls back to null if perception fails — route.ts can then
 * fall back to buildLiveContext().
 */
export async function perceive(
  userId: string,
  canvasId: string,
  message: string,
  mind: CiroMind,
  activeTypeName?: string | null,
): Promise<PerceivedIntelligence | null> {
  try {
    // 1. Get scope entity names
    const scopeTypes = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name ORDER BY r.role ASC`,
      { canvasId },
      'READ',
    );
    const scopeEntityNames = scopeTypes.map((t: any) => t.name);

    if (scopeEntityNames.length === 0) {
      logger.warn({ canvasId }, '👁️ [Perception] No scope entities — returning null');
      return null;
    }

    // 2. Build perception plan
    const plan = buildPerceptionPlan(message, mind, scopeEntityNames, activeTypeName);

    logger.debug({ canvasId, reasoning: plan.reasoning }, '👁️ [Perception] Plan built');

    // 3. Execute focused queries
    return executePerception(userId, canvasId, plan);

  } catch (err) {
    logger.error({ canvasId, err }, '👁️ [Perception] Failed — caller should fallback');
    return null;
  }
}

// ============================================================================
// NARRATIVE BUILDER — Domain-meaningful description from perceived data
// ============================================================================

function buildNarrativeFromPerception(
  types: any[],
  anomalies: any[],
  relationships: any[],
  plan: PerceptionPlan,
): PerceivedIntelligence['narrative'] {
  const typeCount = types.length;
  const totalObjects = types.reduce((s, t) => s + (t.totalObjects || 0), 0);
  const avgHealth = types.length > 0
    ? types.reduce((s, t) => s + (t.healthScore || 0), 0) / types.length
    : 0;

  // Identity
  const typeNames = types.map(t => t.name).join(', ');
  const identity = `Data workspace observing ${typeCount} entity types: ${typeNames}. ${totalObjects.toLocaleString()} total records.`;

  // State
  const criticalAnomalies = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  let state: string;
  if (criticalAnomalies.length > 0) {
    const topIssues = criticalAnomalies.slice(0, 3)
      .map(a => `${a.parentTypeName}: ${a.description || a.anomalyType}`)
      .join('; ');
    state = `Overall health: ${(avgHealth * 100).toFixed(0)}%. ${criticalAnomalies.length} critical/high issues: ${topIssues}.`;
  } else if (anomalies.length > 0) {
    state = `Overall health: ${(avgHealth * 100).toFixed(0)}%. ${anomalies.length} issues detected, none critical.`;
  } else {
    state = `Overall health: ${(avgHealth * 100).toFixed(0)}%. No significant issues detected.`;
  }

  // Topology
  let topology = '';
  if (relationships.length > 0) {
    const connectionSummary = relationships.slice(0, 5)
      .map(r => `${r.sourceName} ↔ ${r.targetName}`)
      .join(', ');
    topology = `Connected entities: ${connectionSummary}.`;
  }

  // Intelligence — per-type synthesis
  const intelligenceParts: string[] = [];
  for (const t of types) {
    if (t.synthesis) {
      intelligenceParts.push(`${t.name}: ${t.synthesis}`);
    }
  }
  const intelligence = intelligenceParts.length > 0
    ? intelligenceParts.join(' ')
    : '';

  return { identity, state, topology, intelligence };
}

// ============================================================================
// HELPERS
// ============================================================================

function mapAnomaly(a: any): any {
  return {
    id: a.id,
    anomalyType: a.anomalyType || 'unknown',
    severity: a.severity || 'low',
    description: a.description || '',
    metric: a.metric || '',
    expected: a.expected || '',
    actual: a.actual || '',
    parentTypeName: a.parentTypeName,
  };
}

function toNum(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return isNaN(n) ? 0 : n;
}

function safeParse(json: string | null | undefined, fallback: any): any {
  if (!json) return fallback;
  try { return JSON.parse(json); } catch { return fallback; }
}

function estimateTokens(
  types: any[], properties: any[], anomalies: any[],
  segments: any[], linkPatterns: any[], relationships: any[],
): number {
  return (
    types.length * 15 +
    properties.length * 8 +
    anomalies.length * 12 +
    segments.length * 8 +
    linkPatterns.length * 10 +
    relationships.length * 6 +
    100
  );
}

// ============================================================================
// CROSS-CANVAS PERCEPTION — Lightweight sibling awareness
// ============================================================================

import type { SiblingCanvasSummary } from '@/lib/ai/ciro-mind';

/**
 * Load lightweight summaries of the user's OTHER canvases.
 * ~30 tokens per sibling — trivial cost for cross-canvas awareness.
 *
 * Called during chat perception (not heartbeat — unnecessary there).
 */
export async function perceiveSiblings(
  userId: string, currentCanvasId: string,
): Promise<SiblingCanvasSummary[]> {
  const result = await neo4jQuery<any>(
    `MATCH (u:User {id: $userId})-[:OWNS_CANVAS]->(c:Canvas)
     WHERE c.id <> $currentCanvasId AND c.status <> 'archived'
     MATCH (c)-[:HAS_MIND]->(m:CiroMind)
     RETURN c.id AS canvasId, c.name AS canvasName,
            m.understanding AS understanding,
            m.awareness AS awareness,
            toString(m.updatedAt) AS lastUpdated
     LIMIT 5`,
    { userId, currentCanvasId }, 'READ',
  );

  return result.map((r: any) => {
    const understanding = safeParse(r.understanding, {});
    const awareness = safeParse(r.awareness, {});
    return {
      canvasId: r.canvasId,
      canvasName: r.canvasName || 'Untitled',
      domainModel: understanding.domainModel || '',
      knownPatterns: (understanding.knownPatterns || []).slice(0, 3).map((p: any) => p.pattern || p),
      sentiment: awareness.overallSentiment || 'stable',
      lastUpdated: r.lastUpdated || '',
    };
  });
}