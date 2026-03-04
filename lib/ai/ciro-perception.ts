// ═══════════════════════════════════════════════════════════════════
// lib/ai/ciro-perception.ts — Selective Perception v4.0 (Metabolism)
// ═══════════════════════════════════════════════════════════════════
//
// WHAT THIS IS:
//   Ciro's eyes. Decides WHAT to look at based on the message,
//   the mind state, and the scope. Selective, not exhaustive.
//
// v4.0 CHANGES (EMERGENT METABOLISM):
//   1. perceiveCapabilities() is mind-informed: results from the
//      Capability Organism are re-ranked using technique effectiveness
//      from mind.capabilitySemantics. High-success techniques float
//      up; blind-spot techniques are penalized.
//
//   2. buildPerceptionPlan() uses capability experience: if the mind
//      has learned that certain entities produce better results,
//      they're promoted to deep focus even at lower attention weights.
//
//   3. perceiveForIntention() checks mind's technique history to
//      decide which facets to include (if cypher_read with schema
//      inspection has been effective for this category, include schema).
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import type { CiroMind } from '@/lib/ai/ciro-mind';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface PerceptionPlan {
  deepFocus: string[];
  peripheral: string[];
  facets: PerceptionFacet[];
  includeTopology: boolean;
  includePulse: boolean;
  reasoning: string;
}

export type PerceptionFacet =
  | 'anomalies'      // anomaly details for deep types, critical only for peripheral
  | 'schema'         // property-level detail (completeness, types, roles)
  | 'population'     // segments, distributions, counts
  | 'relationships'  // link patterns, foreign keys, topology
  | 'trends';        // pulse history, health drift

export interface PerceivedIntelligence {
  scope: {
    types: PerceivedType[];
    properties: PerceivedProperty[];
    anomalies: PerceivedAnomaly[];
    segments: PerceivedSegment[];
    linkPatterns: PerceivedLinkPattern[];
    relationships: PerceivedRelationship[];
  };
  narrative: {
    identity: string;
    state: string;
    topology: string;
    intelligence: string;
  };
  perception: {
    plan: PerceptionPlan;
    queriesExecuted: number;
    tokensEstimate: number;
    timestamp: string;
  };
  stackDiscovery?: {
    typeNames: string[];
    fieldNames: string[];
    };
}

export interface PerceivedType {
  id: string; name: string; role: string;
  totalObjects: number; healthScore: number; riskScore: number;
  riskCategory: string; hubScore: number; flowRole: string;
  communityId: number; synthesis: string;
  schemaDigest: { primaryKey: string | null; foreignKeys: string[] };
}

export interface PerceivedProperty {
  name: string; dataType: string; role: string;
  completeness: number; parentTypeName: string;
}

export interface PerceivedAnomaly {
  id: string; anomalyType: string; severity: string;
  description: string; metric: string; expected: string;
  actual: string; parentTypeName: string;
}

export interface PerceivedSegment {
  id: string; name: string; parentTypeName: string;
  percentage: number; memberCount: number; criteria: string;
}

export interface PerceivedLinkPattern {
  id: string; name: string; linkType: string;
  sourceName: string; targetName: string;
  coverage: number; matchedCount: number;
}

export interface PerceivedRelationship {
  sourceName: string; targetName: string; type: string; weight: number;
}

export interface BeyondScopeResult {
  suggestions: Array<{
    typeId: string; name: string; connectionCount: number;
    connectedTo: string[]; totalObjects: number; healthScore: number;
    gapRelevance?: string;
  }>;
}

export interface SiblingCanvasSummary {
  canvasId: string; canvasName: string; domainModel: string;
  knownPatterns: string[]; sentiment: string; lastUpdated: string;
}

export interface PerceivedCapability {
  domainName: string; nodeName: string; nodeDisplayName: string;
  actionId: string; actionDisplayName: string; intent: string;
  sideEffect: string; complexity: number;
  /** v4.0: Effectiveness from mind's experience (0-1, null if no data) */
  learnedEffectiveness: number | null;
}

// ============================================================================
// FACET DETECTION SIGNALS
// ============================================================================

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
const OVERVIEW_SIGNALS = [
  'cómo está', 'how is', 'how are', 'qué tal', 'overview',
  'resumen', 'summary', 'general', 'todo', 'everything',
  'mis datos', 'my data', 'el canvas', 'the canvas',
  'what do we have', 'qué tenemos', 'status', 'estado general',
  'dame un resumen', 'give me an overview', 'ponme al día',
  'catch me up', 'what\'s going on', 'qué pasa',
];

// ============================================================================
// MAIN ENTRY — Perceive the world for a message
// ============================================================================

export async function perceive(
  userId: string,
  canvasId: string,
  message: string,
  mind: CiroMind,
  activeTypeName?: string | null,
): Promise<PerceivedIntelligence | null> {
  try {
    const scopeTypes = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name, ot.id AS id, COALESCE(r.role, 'context') AS role
       ORDER BY r.role ASC, ot.hubScore DESC`,
      { canvasId }, 'READ',
    );
    const scopeEntityNames = scopeTypes.map((t: any) => t.name);
    if (scopeEntityNames.length === 0) {
      logger.warn({ canvasId }, '👁️ [Perception] No scope entities');
      return null;
    }
    const plan = buildPerceptionPlan(message, mind, scopeEntityNames, activeTypeName);
    logger.debug({ canvasId, reasoning: plan.reasoning }, '👁️ [Perception] Plan built');
    return executePerception(userId, canvasId, plan);
  } catch (err) {
    logger.error({ canvasId, err }, '👁️ [Perception] Failed');
    return null;
  }
}

// ============================================================================
// PERCEPTION FOR INTENTIONS — Targeted (v3.0, enhanced v4.0)
// ============================================================================

/**
 * Perceive for an intention's targets. v4.0: uses mind's technique
 * history to decide which facets are most useful for this category.
 */
export async function perceiveForIntention(
  userId: string,
  canvasId: string,
  targets: string[],
  mind: CiroMind,
  /** v4.0: intention category for experience-driven facet selection */
  category?: string,
): Promise<PerceivedIntelligence | null> {
  if (targets.length === 0) return perceive(userId, canvasId, '', mind, null);

  try {
    const scopeTypes = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
       RETURN ot.name AS name, ot.id AS id, COALESCE(r.role, 'context') AS role
       ORDER BY r.role ASC`, { canvasId }, 'READ',
    );
    if (scopeTypes.length === 0) return null;

    const scopeEntityNames = scopeTypes.map((t: any) => t.name);
    const validTargets = targets.filter(t =>
      scopeEntityNames.some(sn => sn.toLowerCase() === t.toLowerCase()),
    );
    const deepFocus = validTargets.map(t =>
      scopeEntityNames.find(sn => sn.toLowerCase() === t.toLowerCase()) || t,
    ).slice(0, 4);
    const peripheral = scopeEntityNames.filter(n => !deepFocus.includes(n)).slice(0, 3);

    // v4.0: Experience-driven facet selection
    const facets = selectFacetsByExperience(mind, category);

    const plan: PerceptionPlan = {
      deepFocus, peripheral, facets,
      includeTopology: false, includePulse: false,
      reasoning: `Intention-targeted: deep=[${deepFocus.join(', ')}] facets=[${facets.join(', ')}]`,
    };
    return executePerception(userId, canvasId, plan);
  } catch (err) {
    logger.error({ canvasId, err }, '👁️ [Perception] Intention perception failed');
    return null;
  }
}

/**
 * v4.0: Select facets based on technique history.
 * If schema inspection has been effective for this category, include schema.
 * If relationship queries have been effective, include relationships.
 */
function selectFacetsByExperience(mind: CiroMind, category?: string): PerceptionFacet[] {
  const base: PerceptionFacet[] = ['anomalies', 'population'];
  if (!category || !mind.capabilitySemantics) return [...base, 'schema'];

  const techniques = mind.capabilitySemantics.techniqueEffectiveness || [];
  const relevant = techniques.filter(t => t.context.includes(category) && t.useCount >= 2);

  // Check which facets have been useful
  for (const t of relevant) {
    if (t.successRate > 0.6) {
      // Look at what kind of data this technique used
      const ctx = t.context.toLowerCase();
      if (ctx.includes('schema') || ctx.includes('field') || ctx.includes('completeness')) {
        if (!base.includes('schema')) base.push('schema');
      }
      if (ctx.includes('relationship') || ctx.includes('connection')) {
        if (!base.includes('relationships')) base.push('relationships');
      }
    }
  }

  // Default: always include schema for investigate/diagnose/audit
  if (!base.includes('schema') && ['investigate', 'diagnose', 'audit', 'fill_gap'].includes(category)) {
    base.push('schema');
  }

  return base;
}

// ============================================================================
// CAPABILITY PERCEPTION — v4.0: Mind-informed ranking
// ============================================================================

/**
 * Perceive relevant capabilities from the Capability Organism.
 *
 * v4.0: Results are re-ranked using mind's technique effectiveness.
 * If the mind has learned that certain capability intents work well
 * in certain contexts, those float to the top. Blind-spot approaches
 * are penalized in ranking.
 */
export async function perceiveCapabilities(
  category: string,
  targets: string[],
  mind?: CiroMind,
): Promise<PerceivedCapability[]> {
  try {
    const intentMap: Record<string, string[]> = {
      investigate: ['analyze', 'query', 'inspect', 'audit'],
      repair: ['clean', 'fix', 'normalize', 'deduplicate'],
      enrich: ['derive', 'compute', 'enrich', 'fill'],
      monitor: ['alert', 'monitor', 'watch', 'track'],
      report: ['export', 'report', 'summarize', 'generate'],
      integrate: ['import', 'sync', 'connect', 'webhook'],
      predict: ['predict', 'classify', 'forecast', 'model'],
      automate: ['trigger', 'schedule', 'automate', 'workflow'],
    };
    const relevantIntents = intentMap[category] || ['analyze', 'query'];

    const rows = await neo4jQuery<any>(
      `MATCH (cd:CapabilityDomain)-[:HAS_NODE]->(nc:NodeCapability)-[:HAS_ACTION]->(na:NodeAction)
       WHERE ANY(intent IN $intents WHERE
         toLower(na.intent) CONTAINS intent OR
         toLower(cd.intent) CONTAINS intent OR
         toLower(nc.description) CONTAINS intent
       )
       RETURN cd.name AS domainName, nc.name AS nodeName,
              nc.displayName AS nodeDisplayName,
              na.actionId AS actionId, na.displayName AS actionDisplayName,
              na.intent AS intent, na.sideEffect AS sideEffect,
              COALESCE(na.complexity, 3) AS complexity
       ORDER BY na.complexity ASC
       LIMIT 20`,
      { intents: relevantIntents }, 'READ',
    );

    let capabilities: PerceivedCapability[] = rows.map((r: any) => ({
      domainName: r.domainName || '',
      nodeName: r.nodeName || '',
      nodeDisplayName: r.nodeDisplayName || '',
      actionId: r.actionId || '',
      actionDisplayName: r.actionDisplayName || '',
      intent: r.intent || '',
      sideEffect: r.sideEffect || 'mixed',
      complexity: toNum(r.complexity),
      learnedEffectiveness: null,
    }));

    // ── v4.0: Mind-informed re-ranking ──
    if (mind) {
      capabilities = rerankByExperience(capabilities, category, mind);
    }

    return capabilities;

  } catch (err) {
    logger.warn({ category, err }, '👁️ [Perception] Capability perception failed');
    return [];
  }
}

/**
 * Re-rank capabilities using mind's technique effectiveness and blind spots.
 *
 * Capabilities whose intent matches high-success techniques get boosted.
 * Capabilities whose intent matches blind spots get penalized.
 */
function rerankByExperience(
  capabilities: PerceivedCapability[],
  category: string,
  mind: CiroMind,
): PerceivedCapability[] {
  const techniques = mind.capabilitySemantics?.techniqueEffectiveness || [];
  const blindSpots = mind.capabilitySemantics?.blindSpots || [];
  const now = Date.now();

  // Build lookup: intent keyword → effectiveness
  const effectivenessMap = new Map<string, number>();
  for (const t of techniques) {
    if (t.context.includes(category) && t.useCount >= 2) {
      // Extract the step type as a key
      effectivenessMap.set(t.stepType, t.successRate);
    }
  }

  // Build blind spot set
  const blindApproaches = new Set<string>();
  for (const bs of blindSpots) {
    if (bs.context.includes(category) && new Date(bs.expiresAt).getTime() > now) {
      blindApproaches.add(bs.approach.toLowerCase());
    }
  }

  return capabilities.map(cap => {
    let score = 1 - (cap.complexity / 10); // base: lower complexity = higher score
    const intentLower = cap.intent.toLowerCase();

    // Boost if intent matches effective technique
    for (const [stepType, rate] of effectivenessMap) {
      if (intentLower.includes(stepType) || stepType.includes(intentLower.slice(0, 6))) {
        score += rate * 0.5;
        cap.learnedEffectiveness = rate;
        break;
      }
    }

    // Penalize if intent matches blind spot
    for (const blindApproach of blindApproaches) {
      if (blindApproach.includes(intentLower) || intentLower.includes(blindApproach.slice(0, 10))) {
        score -= 0.3;
        break;
      }
    }

    return { ...cap, _score: score };
  })
    .sort((a: any, b: any) => b._score - a._score)
    .map(({ _score, ...cap }: any) => cap as PerceivedCapability);
}

// ============================================================================
// PERCEPTION PLAN — Deterministic, zero LLM
// ============================================================================

export function buildPerceptionPlan(
  message: string,
  mind: CiroMind,
  scopeEntityNames: string[],
  activeTypeName?: string | null,
): PerceptionPlan {
  const lower = message.toLowerCase();
  const mentioned = extractMentionedEntities(lower, scopeEntityNames);

  const deepFocus = new Set<string>();
  const peripheral = new Set<string>();

  // User mentioned → deep
  for (const entity of mentioned) deepFocus.add(entity);

  // UI focus → deep
  if (activeTypeName && scopeEntityNames.includes(activeTypeName)) {
    deepFocus.add(activeTypeName);
  }

  // Mind's primary entity if no other focus
  if (deepFocus.size === 0 && mind.attention.primaryEntity &&
      scopeEntityNames.includes(mind.attention.primaryEntity)) {
    deepFocus.add(mind.attention.primaryEntity);
  }

  // High attention → deep or peripheral
  for (const [name, weight] of Object.entries(mind.attention.attentionWeights)) {
    if (weight >= 0.5 && scopeEntityNames.includes(name) && !deepFocus.has(name)) {
      if (deepFocus.size > 0 && weight < 0.7) peripheral.add(name);
      else deepFocus.add(name);
    }
  }

  // ── v4.0: Experience-driven promotion ──
  // If the mind has learned effective techniques for entities that
  // appear in recent action memory, promote them even at lower weights
  if (mind.actionMemory && deepFocus.size < 3) {
    const recentSuccessEntities = (mind.actionMemory as any[])
      .filter(a => a.outcome === 'success' && a.targets?.length > 0)
      .slice(-5)
      .flatMap(a => a.targets as string[]);
    for (const entity of recentSuccessEntities) {
      if (scopeEntityNames.includes(entity) && !deepFocus.has(entity) && !peripheral.has(entity)) {
        const weight = mind.attention.attentionWeights[entity] || 0;
        if (weight >= 0.3) { // lower threshold than normal (0.5)
          deepFocus.add(entity);
          if (deepFocus.size >= 4) break;
        }
      }
    }
  }

  // Remaining → peripheral
  for (const name of scopeEntityNames) {
    if (!deepFocus.has(name) && !peripheral.has(name)) peripheral.add(name);
  }

  // General/overview queries
  const isGeneralQuery = OVERVIEW_SIGNALS.some(s => lower.includes(s));
  if (isGeneralQuery && deepFocus.size === 0) {
    if (scopeEntityNames.length <= 4) {
      for (const name of scopeEntityNames) { peripheral.delete(name); deepFocus.add(name); }
    } else {
      const topByAttention = Object.entries(mind.attention.attentionWeights)
        .filter(([name]) => scopeEntityNames.includes(name))
        .sort(([, a], [, b]) => b - a)
        .slice(0, 3)
        .map(([name]) => name);
      for (const name of topByAttention) { peripheral.delete(name); deepFocus.add(name); }
      if (deepFocus.size === 0) {
        for (const name of scopeEntityNames.slice(0, 3)) { peripheral.delete(name); deepFocus.add(name); }
      }
    }
  }

  // Detect facets
  const facets: PerceptionFacet[] = [];
  if (ANOMALY_SIGNALS.some(s => lower.includes(s))) facets.push('anomalies');
  if (SCHEMA_SIGNALS.some(s => lower.includes(s))) facets.push('schema');
  if (POPULATION_SIGNALS.some(s => lower.includes(s))) facets.push('population');
  if (RELATIONSHIP_SIGNALS.some(s => lower.includes(s))) facets.push('relationships');
  if (TREND_SIGNALS.some(s => lower.includes(s))) facets.push('trends');
  if (facets.length === 0) facets.push('anomalies', 'population');

  const includeTopology = facets.includes('relationships') || isGeneralQuery;
  const includePulse = facets.includes('trends') || isGeneralQuery;

  const reasoning = [
    `Deep: [${Array.from(deepFocus).join(', ')}]`,
    `Peripheral: [${Array.from(peripheral).join(', ')}]`,
    `Facets: [${facets.join(', ')}]`,
    isGeneralQuery ? 'General overview' : 'Targeted query',
  ].join(' | ');

  return { deepFocus: Array.from(deepFocus), peripheral: Array.from(peripheral), facets, includeTopology, includePulse, reasoning };
}

// ============================================================================
// PLAN EXECUTION — Focused Cypher queries
// ============================================================================

async function executePerception(
  userId: string, canvasId: string, plan: PerceptionPlan,
): Promise<PerceivedIntelligence> {
  const t0 = Date.now();
  let queriesExecuted = 0;

  // Q1: Type metrics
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
    { canvasId }, 'READ',
  );
  queriesExecuted++;
  const types: PerceivedType[] = typeRows.map((t: any) => ({
    id: t.id, name: t.name, role: t.role || 'context',
    totalObjects: toNum(t.totalObjects), healthScore: toNum(t.healthScore),
    riskScore: toNum(t.riskScore), riskCategory: t.riskCategory,
    hubScore: toNum(t.hubScore), flowRole: t.flowRole,
    communityId: toNum(t.communityId), synthesis: t.synthesis || '',
    schemaDigest: { primaryKey: t.primaryKey || null, foreignKeys: safeParse(t.foreignKeys, []) },
  }));

  // Q2: Properties — deep focus only
  let properties: PerceivedProperty[] = [];
  if (plan.deepFocus.length > 0 && (plan.facets.includes('schema') || plan.facets.includes('anomalies'))) {
    const propRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
       WHERE ot.name IN $deepTypes
       MATCH (prop:Property {userId: $userId, parentTypeId: ot.id})
       RETURN prop.name AS name, prop.dataType AS dataType, prop.role AS role,
              COALESCE(prop.completeness, 1) AS completeness, ot.name AS parentTypeName
       ORDER BY prop.completeness ASC`,
      { canvasId, userId, deepTypes: plan.deepFocus }, 'READ',
    );
    queriesExecuted++;
    properties = propRows.map((p: any) => ({
      name: p.name, dataType: p.dataType || 'unknown', role: p.role || 'attribute',
      completeness: toNum(p.completeness), parentTypeName: p.parentTypeName,
    }));
  }

  // Q3: Anomalies — deep get all, peripheral get critical
  let anomalies: PerceivedAnomaly[] = [];
  if (plan.facets.includes('anomalies')) {
    if (plan.deepFocus.length > 0) {
      const deepAno = await neo4jQuery<any>(
        `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
         MATCH (ot:ObjectType {id: ano.parentTypeId})
         WHERE ot.name IN $deepTypes
         RETURN ano.id AS id, ano.anomalyType AS anomalyType, ano.severity AS severity,
                ano.description AS description, COALESCE(ano.metric, '') AS metric,
                COALESCE(ano.expected, '') AS expected, COALESCE(ano.actual, '') AS actual,
                ot.name AS parentTypeName
         ORDER BY CASE ano.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`,
        { canvasId, deepTypes: plan.deepFocus }, 'READ',
      );
      queriesExecuted++;
      anomalies.push(...deepAno.map(mapAnomaly));
    }
    if (plan.peripheral.length > 0) {
      const periphAno = await neo4jQuery<any>(
        `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
         MATCH (ot:ObjectType {id: ano.parentTypeId})
         WHERE ot.name IN $peripheralTypes AND ano.severity IN ['critical', 'high']
         RETURN ano.id AS id, ano.anomalyType AS anomalyType, ano.severity AS severity,
                ano.description AS description, COALESCE(ano.metric, '') AS metric,
                COALESCE(ano.expected, '') AS expected, COALESCE(ano.actual, '') AS actual,
                ot.name AS parentTypeName`,
        { canvasId, peripheralTypes: plan.peripheral }, 'READ',
      );
      queriesExecuted++;
      anomalies.push(...periphAno.map(mapAnomaly));
    }
  }

  // Q4: Segments — deep + population
  let segments: PerceivedSegment[] = [];
  if (plan.deepFocus.length > 0 && plan.facets.includes('population')) {
    const segRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment)
       MATCH (ot:ObjectType {id: seg.parentTypeId})
       WHERE ot.name IN $deepTypes
       RETURN seg.id AS id, seg.name AS name, ot.name AS parentTypeName,
              COALESCE(seg.percentage, 0) AS percentage,
              COALESCE(seg.memberCount, 0) AS memberCount,
              COALESCE(seg.criteria, '') AS criteria
       ORDER BY seg.memberCount DESC`,
      { canvasId, deepTypes: plan.deepFocus }, 'READ',
    );
    queriesExecuted++;
    segments = segRows.map((s: any) => ({
      id: s.id, name: s.name, parentTypeName: s.parentTypeName,
      percentage: toNum(s.percentage), memberCount: toNum(s.memberCount), criteria: s.criteria || '',
    }));
  }

  // Q5: Link patterns — topology/relationships facet
  let linkPatterns: PerceivedLinkPattern[] = [];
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
      { canvasId, userId }, 'READ',
    );
    queriesExecuted++;
    linkPatterns = lpRows.map((lp: any) => ({
      id: lp.id, name: lp.name || '', linkType: lp.linkType || 'unknown',
      sourceName: lp.sourceName, targetName: lp.targetName,
      coverage: toNum(lp.coverage), matchedCount: toNum(lp.matchedCount),
    }));
  }

  // Q6: Relationships — topology
  let relationships: PerceivedRelationship[] = [];
  if (plan.includeTopology) {
    const relRows = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
       MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
       WHERE a.id < b.id
       MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
       RETURN DISTINCT a.name AS sourceName, b.name AS targetName,
              type(r) AS type, COALESCE(r.weight, 1) AS weight`,
      { canvasId }, 'READ',
    );
    queriesExecuted++;
    relationships = relRows.map((r: any) => ({
      sourceName: r.sourceName, targetName: r.targetName,
      type: r.type, weight: toNum(r.weight),
    }));
  }

  const narrative = buildNarrativeFromPerception(types, anomalies, relationships, plan);
  const tokensEstimate = estimateTokens(types, properties, anomalies, segments, linkPatterns, relationships);

  // ── Tool stack discovery: infer user's services from data patterns ──
  const typeNames = types.map((t: any) => t.name || '');
  const fieldNames = properties.flatMap((p: any) =>
    (p.fields || []).map((f: any) => f.name || '')
  );
  // Return discovered fields alongside perception for mind update
  const stackDiscovery = { typeNames, fieldNames };

  logger.info({
    canvasId, queriesExecuted, deepFocus: plan.deepFocus.length,
    peripheral: plan.peripheral.length, facets: plan.facets,
    tokensEstimate, durationMs: Date.now() - t0,
  }, '👁️ [Perception] Selective perception complete');

  return {
    scope: { types, properties, anomalies, segments, linkPatterns, relationships },
    narrative,
    perception: { plan, queriesExecuted, tokensEstimate, timestamp: new Date().toISOString() },
    stackDiscovery,
  };
}

// ============================================================================
// BEYOND SCOPE — Enhanced with mind-driven relevance (v3.0)
// ============================================================================

export async function perceiveBeyondScope(
  userId: string, canvasId: string, mind: CiroMind,
): Promise<BeyondScopeResult> {
  const rows = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(inScope:ObjectType)
     MATCH (inScope)-[:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(outside:ObjectType {userId: $userId})
     WHERE NOT (c)-[:CANVAS_SCOPE]->(outside)
     WITH outside, collect(DISTINCT inScope.name) AS connections
     RETURN outside.id AS typeId, outside.name AS name,
            size(connections) AS connectionCount, connections AS connectedTo,
            COALESCE(outside.totalObjects, 0) AS totalObjects,
            COALESCE(outside.healthScore, 0) AS healthScore,
            outside.synthesis AS synthesis
     ORDER BY connectionCount DESC LIMIT 8`,
    { canvasId, userId }, 'READ',
  );

  const gapKeywords = (mind.understanding.knownGaps || [])
    .flatMap(g => (g.description || '').toLowerCase().split(/\s+/))
    .filter(w => w.length > 3);

  const suggestions = rows
    .filter((r: any) => toNum(r.connectionCount) >= 2 || (toNum(r.connectionCount) >= 1 && toNum(r.totalObjects) > 100))
    .map((r: any) => {
      const nameLower = (r.name || '').toLowerCase();
      const synthLower = (r.synthesis || '').toLowerCase();
      const matchedGap = gapKeywords.find(kw => nameLower.includes(kw) || synthLower.includes(kw));
      return {
        typeId: r.typeId, name: r.name,
        connectionCount: toNum(r.connectionCount), connectedTo: r.connectedTo || [],
        totalObjects: toNum(r.totalObjects), healthScore: toNum(r.healthScore),
        gapRelevance: matchedGap
          ? `May fill gap: "${(mind.understanding.knownGaps || []).find(g => (g.description || '').toLowerCase().includes(matchedGap))?.description || matchedGap}"`
          : undefined,
      };
    })
    .sort((a: any, b: any) => {
      if (a.gapRelevance && !b.gapRelevance) return -1;
      if (!a.gapRelevance && b.gapRelevance) return 1;
      return b.connectionCount - a.connectionCount;
    })
    .slice(0, 5);

  return { suggestions };
}

// ============================================================================
// SIBLING CANVAS PERCEPTION
// ============================================================================

export async function perceiveSiblings(
  userId: string, currentCanvasId: string,
): Promise<SiblingCanvasSummary[]> {
  const result = await neo4jQuery<any>(
    `MATCH (u:User {id: $userId})-[:OWNS_CANVAS]->(c:Canvas)
     WHERE c.id <> $currentCanvasId AND c.status <> 'archived'
     MATCH (c)-[:HAS_MIND]->(m:CiroMind)
     RETURN c.id AS canvasId, c.name AS canvasName,
            m.understanding AS understanding, m.awareness AS awareness,
            toString(m.updatedAt) AS lastUpdated
     LIMIT 5`,
    { userId, currentCanvasId }, 'READ',
  );
  return result.map((r: any) => {
    const understanding = safeParse(r.understanding, {});
    const awareness = safeParse(r.awareness, {});
    return {
      canvasId: r.canvasId, canvasName: r.canvasName || 'Untitled',
      domainModel: understanding.domainModel || '',
      knownPatterns: (understanding.knownPatterns || []).slice(0, 3).map((p: any) => p.pattern || p),
      sentiment: awareness.overallSentiment || 'stable',
      lastUpdated: r.lastUpdated || '',
    };
  });
}

// ============================================================================
// NARRATIVE BUILDER
// ============================================================================

function buildNarrativeFromPerception(
  types: PerceivedType[], anomalies: PerceivedAnomaly[],
  relationships: PerceivedRelationship[], plan: PerceptionPlan,
): PerceivedIntelligence['narrative'] {
  const typeCount = types.length;
  const totalObjects = types.reduce((s, t) => s + (t.totalObjects || 0), 0);
  const avgHealth = types.length > 0 ? types.reduce((s, t) => s + (t.healthScore || 0), 0) / types.length : 0;

  const typeNames = types.map(t => t.name).join(', ');
  const identity = `Data workspace observing ${typeCount} entity types: ${typeNames}. ${totalObjects.toLocaleString()} total records.`;

  const criticalAnomalies = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  let state: string;
  if (criticalAnomalies.length > 0) {
    const topIssues = criticalAnomalies.slice(0, 3)
      .map(a => `${a.parentTypeName}: ${a.description || a.anomalyType}`).join('; ');
    state = `Overall health: ${(avgHealth * 100).toFixed(0)}%. ${criticalAnomalies.length} critical/high issues: ${topIssues}.`;
  } else if (anomalies.length > 0) {
    state = `Overall health: ${(avgHealth * 100).toFixed(0)}%. ${anomalies.length} issues detected, none critical.`;
  } else {
    state = `Overall health: ${(avgHealth * 100).toFixed(0)}%. No significant issues detected.`;
  }

  let topology = '';
  if (relationships.length > 0) {
    topology = `Connected entities: ${relationships.slice(0, 5).map(r => `${r.sourceName} ↔ ${r.targetName}`).join(', ')}.`;
  }

  const intelligenceParts: string[] = [];
  for (const t of types) { if (t.synthesis) intelligenceParts.push(`${t.name}: ${t.synthesis}`); }
  const intelligence = intelligenceParts.join(' ');

  return { identity, state, topology, intelligence };
}

// ============================================================================
// HELPERS
// ============================================================================

function extractMentionedEntities(lowerMessage: string, scopeEntityNames: string[]): string[] {
  if (!lowerMessage.trim()) return [];
  const mentioned: string[] = [];
  for (const name of scopeEntityNames) {
    if (lowerMessage.includes(name.toLowerCase())) mentioned.push(name);
  }
  return mentioned;
}

function mapAnomaly(a: any): PerceivedAnomaly {
  return {
    id: a.id, anomalyType: a.anomalyType || 'unknown', severity: a.severity || 'low',
    description: a.description || '', metric: a.metric || '',
    expected: a.expected || '', actual: a.actual || '', parentTypeName: a.parentTypeName,
  };
}

function toNum(val: any): number {
  if (val == null) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val); return isNaN(n) ? 0 : n;
}

function safeParse(json: string | null | undefined, fallback: any): any {
  if (!json) return fallback;
  if (typeof json === 'object') return json;
  try { return JSON.parse(json); } catch { return fallback; }
}

function estimateTokens(
  types: any[], properties: any[], anomalies: any[],
  segments: any[], linkPatterns: any[], relationships: any[],
): number {
  return types.length * 15 + properties.length * 8 + anomalies.length * 12 +
    segments.length * 8 + linkPatterns.length * 10 + relationships.length * 6 + 100;
}