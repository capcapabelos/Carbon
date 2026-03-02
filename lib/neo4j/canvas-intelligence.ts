// ═══════════════════════════════════════════════════════════════════
// lib/neo4j/canvas-intelligence.ts — Canvas Intelligence Engine v1.0
// ═══════════════════════════════════════════════════════════════════
//
// THE AI DOESN'T READ THE GRAPH — IT INHABITS IT.
//
// buildLiveContext() is NOT a document generator. It's a live query
// engine that traverses :CANVAS_SCOPE edges and assembles a structured
// intelligence field from the actual graph state at call time.
//
// Nothing here is cached. Every call produces fresh intelligence.
//
// INTELLIGENCE LAYERS:
//
//   1. IDENTITY   — What this canvas observes, its lens, its purpose
//   2. SCOPE      — Full type profiles, relationships, properties,
//                    segments, anomalies, link patterns — all LIVE
//   3. PULSE      — Current health/risk/momentum + drift events
//   4. TOPOLOGY   — How scoped types relate, dependency chains, flow
//   5. NARRATIVE  — Multi-section structured text built from 1-4
//
// Each layer is independently queryable. The AI receives the full
// CanvasIntelligence object and can navigate it like a map of the
// canvas's universe.
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES — The shape of intelligence
// ============================================================================

/** Full intelligence field for a canvas organism. */
export interface CanvasIntelligence {
  /** When this intelligence was computed. */
  computedAt: string;
  computeMs: number;

  /** Canvas identity. */
  canvas: {
    id: string;
    workflowId: string;
    name: string;
    status: string;
    sessionCount: number;
    bornAt: string;
    lastOpenedAt: string;
  };

  /** Lens configuration. */
  lens: {
    id: string;
    name: string;
    depth: string;
    purpose: string;
  };

  /** Live scope — every metric is from the graph at query time. */
  scope: {
    types: TypeIntelligence[];
    relationships: RelationshipEdge[];
    properties: PropertyProfile[];
    segments: SegmentProfile[];
    anomalies: AnomalyProfile[];
    linkPatterns: LinkPatternProfile[];
    totals: {
      types: number;
      objects: number;
      connections: number;
      properties: number;
      segments: number;
      anomalies: number;
    };
  };

  /** Current pulse with drift analysis. */
  pulse: {
    health: number;
    risk: number;
    momentum: string;
    driftScore: number;
    driftEvents: any[];
    computedAt: string;
    trend: PulseTrendPoint[];
  };

  /** Structured narrative — 5 sections the AI can consume independently. */
  narrative: {
    identity: string;
    state: string;
    drift: string;
    topology: string;
    intelligence: string;
  };
}

export interface TypeIntelligence {
  id: string;
  name: string;
  role: 'focus' | 'context';
  // Population
  totalObjects: number;
  // Graph metrics
  healthScore: number;
  riskScore: number;
  riskCategory: string;
  hubScore: number;
  bridgeScore: number;
  influenceScore: number;
  pageRank: number;
  // Flow
  flowRole: string;
  flowDepth: number;
  // Community
  communityId: number;
  communityLabel: string;
  // Cascade
  cascadeImpact: number;
  contagionRisk: number;
  // Raw intelligence (parsed facets)
  synthesis: string;
  schemaDigest: SchemaDigest | null;
  populationDigest: PopulationDigest | null;
  relationshipDigest: RelationshipDigest | null;
}

export interface SchemaDigest {
  columnCount: number;
  primaryKey: string | null;
  foreignKeys: string[];
  identifiers: string[];
  keyColumns: Array<{
    name: string;
    type: string;
    role: string;
    uniqueness: number;
    completeness: number;
  }>;
}

export interface PopulationDigest {
  totalActive: number;
  totalInactive: number;
  growthRate: number;
  topSegments: Array<{ name: string; count: number; percentage: number }>;
  recentTrend: string;
}

export interface RelationshipDigest {
  outgoing: Array<{ target: string; type: string; coverage: number }>;
  incoming: Array<{ source: string; type: string; coverage: number }>;
  density: number;
}

export interface RelationshipEdge {
  sourceId: string;
  sourceName: string;
  targetId: string;
  targetName: string;
  type: string;
  weight: number;
  properties: Record<string, any>;
}

export interface PropertyProfile {
  name: string;
  parentTypeName: string;
  dataType: string;
  role: string;
  uniqueness: number;
  completeness: number;
}

export interface SegmentProfile {
  name: string;
  parentTypeName: string;
  memberCount: number;
  percentage: number;
  criteria: string;
}

export interface LinkPatternProfile {
  sourceName: string;
  targetName: string;
  linkType: string;
  cardinality: string;
  coverage: number;
  inferredFK: string;
}

export interface AnomalyProfile {
  parentTypeName: string;
  anomalyType: string;
  severity: string;
  description: string;
  metric: string;
  expected: string;
  actual: string;
}

export interface PulseTrendPoint {
  health: number;
  risk: number;
  objectCount: number;
  anomalyCount: number;
  computedAt: string;
}

// ============================================================================
// BUILD LIVE CONTEXT — The core function
// ============================================================================

/**
 * Build a complete live intelligence field for a canvas organism.
 *
 * This function executes ~8 Cypher queries against the live graph.
 * Nothing is cached — every call produces fresh intelligence.
 *
 * @param userId  - The tenant
 * @param canvasId - The canvas organism to query
 * @returns Full CanvasIntelligence or null if canvas not found
 */
export async function buildLiveContext(
  userId: string,
  canvasId: string,
): Promise<CanvasIntelligence | null> {
  const t0 = Date.now();

  // ── QUERY 1: Canvas + Lens metadata ──
  const canvasMeta = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId, userId: $userId})
     OPTIONAL MATCH (c)-[:POWERED_BY]->(l:Lens)
     RETURN c.id AS id, c.workflowId AS workflowId, c.name AS name,
            c.status AS status, c.sessionCount AS sessionCount,
            toString(c.bornAt) AS bornAt, toString(c.lastOpenedAt) AS lastOpenedAt,
            l.id AS lensId, l.name AS lensName, l.depth AS lensDepth,
            l.purpose AS lensPurpose`,
    { canvasId, userId },
    'READ',
  );

  if (canvasMeta.length === 0) return null;
  const cm = canvasMeta[0];

  // ── QUERY 2: Scoped types with FULL intelligence ──
  const types = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[r:CANVAS_SCOPE]->(ot:ObjectType)
     RETURN ot.id AS id, ot.name AS name, r.role AS role,
            COALESCE(ot.totalObjects, 0) AS totalObjects,
            COALESCE(ot.healthScore, 0) AS healthScore,
            COALESCE(ot.riskScore, 0) AS riskScore,
            COALESCE(ot.riskCategory, 'healthy') AS riskCategory,
            COALESCE(ot.hubScore, 0) AS hubScore,
            COALESCE(ot.bridgeScore, 0) AS bridgeScore,
            COALESCE(ot.influenceScore, 0) AS influenceScore,
            COALESCE(ot.pageRank, 0) AS pageRank,
            COALESCE(ot.flowRole, 'isolated') AS flowRole,
            COALESCE(ot.flowDepth, 0) AS flowDepth,
            COALESCE(ot.communityId, 0) AS communityId,
            COALESCE(ot.communityLabel, '') AS communityLabel,
            COALESCE(ot.cascadeImpact, 0) AS cascadeImpact,
            COALESCE(ot.contagionRisk, 0) AS contagionRisk,
            ot.synthesis AS synthesis,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.populationAnalysis AS populationAnalysis,
            ot.relationshipTopology AS relationshipTopology
     ORDER BY r.role ASC, ot.hubScore DESC`,
    { canvasId },
    'READ',
  );

  // ── QUERY 3: Relationships between scoped types ──
  const rels = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(a:ObjectType)
     MATCH (c)-[:CANVAS_SCOPE]->(b:ObjectType)
     WHERE a.id < b.id
     MATCH (a)-[r:RELATES_TO|DEPENDS_ON|INFERRED_FK]-(b)
     RETURN a.id AS sourceId, a.name AS sourceName,
            b.id AS targetId, b.name AS targetName,
            type(r) AS relType,
            COALESCE(r.weight, 0.5) AS weight,
            properties(r) AS props`,
    { canvasId },
    'READ',
  );

  // ── QUERY 4: Properties of scoped types ──
  const props = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     MATCH (p:Property {userId: $userId, parentTypeId: ot.id})
     RETURN p.name AS name, ot.name AS parentTypeName,
            p.dataType AS dataType, p.role AS role,
            COALESCE(p.uniqueness, 0) AS uniqueness,
            COALESCE(p.completeness, 0) AS completeness
     ORDER BY ot.name, p.role DESC, p.uniqueness DESC`,
    { canvasId, userId },
    'READ',
  );

  // ── QUERY 5: Segments of scoped types ──
  const segments = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'segment'}]->(seg:Segment)
     MATCH (ot:ObjectType {id: seg.parentTypeId})
     RETURN seg.name AS name, ot.name AS parentTypeName,
            COALESCE(seg.memberCount, 0) AS memberCount,
            COALESCE(seg.percentage, 0) AS percentage,
            COALESCE(seg.criteria, '') AS criteria
     ORDER BY seg.memberCount DESC`,
    { canvasId },
    'READ',
  );

  // ── QUERY 6: Anomalies of scoped types ──
  const anomalies = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE {role: 'anomaly'}]->(ano:Anomaly)
     MATCH (ot:ObjectType {id: ano.parentTypeId})
     RETURN ot.name AS parentTypeName,
            ano.anomalyType AS anomalyType,
            ano.severity AS severity,
            ano.description AS description,
            COALESCE(ano.metric, '') AS metric,
            COALESCE(ano.expected, '') AS expected,
            COALESCE(ano.actual, '') AS actual
     ORDER BY CASE ano.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
              WHEN 'medium' THEN 2 ELSE 3 END`,
    { canvasId },
    'READ',
  );

  // ── QUERY 7: Link patterns ──
  const links = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:CANVAS_SCOPE]->(ot:ObjectType)
     MATCH (lp:LinkPattern {userId: $userId, parentTypeId: ot.id})
     RETURN COALESCE(lp.sourceName, ot.name) AS sourceName,
            lp.targetName AS targetName,
            COALESCE(lp.linkType, 'unknown') AS linkType,
            COALESCE(lp.cardinality, '') AS cardinality,
            COALESCE(lp.coverage, 0) AS coverage,
            COALESCE(lp.inferredFK, '') AS inferredFK
     ORDER BY lp.coverage DESC`,
    { canvasId, userId },
    'READ',
  );

  // ── QUERY 8: Current pulse + trend ──
  const pulseResult = await neo4jQuery<any>(
    `MATCH (c:Canvas {id: $canvasId})-[:HAS_PULSE]->(head:CanvasPulse)
     OPTIONAL MATCH path = (head)-[:PULSE_PREV*0..4]->(p:CanvasPulse)
     WITH head, p ORDER BY p.computedAt DESC
     RETURN head.health AS health, head.risk AS risk,
            head.momentum AS momentum, head.driftScore AS driftScore,
            head.driftEvents AS driftEventsJson,
            toString(head.computedAt) AS computedAt,
            collect({
              health: p.health, risk: p.risk,
              objectCount: p.objectCount, anomalyCount: p.anomalyCount,
              computedAt: toString(p.computedAt)
            }) AS trend`,
    { canvasId },
    'READ',
  );

  // ── ASSEMBLE TYPES WITH DIGESTS ──
  const typeIntel: TypeIntelligence[] = types.map((t: any) => ({
    id: t.id,
    name: t.name,
    role: t.role || 'context',
    totalObjects: toNum(t.totalObjects),
    healthScore: toNum(t.healthScore),
    riskScore: toNum(t.riskScore),
    riskCategory: t.riskCategory || 'healthy',
    hubScore: toNum(t.hubScore),
    bridgeScore: toNum(t.bridgeScore),
    influenceScore: toNum(t.influenceScore),
    pageRank: toNum(t.pageRank),
    flowRole: t.flowRole || 'isolated',
    flowDepth: toNum(t.flowDepth),
    communityId: toNum(t.communityId),
    communityLabel: t.communityLabel || '',
    cascadeImpact: toNum(t.cascadeImpact),
    contagionRisk: toNum(t.contagionRisk),
    synthesis: t.synthesis || '',
    schemaDigest: digestSchema(t.schemaAnalysis),
    populationDigest: digestPopulation(t.populationAnalysis),
    relationshipDigest: digestRelationships(t.relationshipTopology),
  }));

  // ── ASSEMBLE RELATIONSHIPS ──
  const relationships: RelationshipEdge[] = rels.map((r: any) => ({
    sourceId: r.sourceId,
    sourceName: r.sourceName,
    targetId: r.targetId,
    targetName: r.targetName,
    type: r.relType,
    weight: toNum(r.weight),
    properties: r.props || {},
  }));

  // ── ASSEMBLE PROPERTIES ──
  const properties: PropertyProfile[] = props.map((p: any) => ({
    name: p.name,
    parentTypeName: p.parentTypeName,
    dataType: p.dataType || 'unknown',
    role: p.role || '',
    uniqueness: toNum(p.uniqueness),
    completeness: toNum(p.completeness),
  }));

  // ── ASSEMBLE SEGMENTS ──
  const segmentProfiles: SegmentProfile[] = segments.map((s: any) => ({
    name: s.name,
    parentTypeName: s.parentTypeName,
    memberCount: toNum(s.memberCount),
    percentage: toNum(s.percentage),
    criteria: s.criteria || '',
  }));

  // ── ASSEMBLE ANOMALIES ──
  const anomalyProfiles: AnomalyProfile[] = anomalies.map((a: any) => ({
    parentTypeName: a.parentTypeName,
    anomalyType: a.anomalyType || 'unknown',
    severity: a.severity || 'low',
    description: a.description || '',
    metric: a.metric || '',
    expected: a.expected || '',
    actual: a.actual || '',
  }));

  // ── ASSEMBLE LINK PATTERNS ──
  const linkPatterns: LinkPatternProfile[] = links.map((l: any) => ({
    sourceName: l.sourceName,
    targetName: l.targetName,
    linkType: l.linkType,
    cardinality: l.cardinality || '',
    coverage: toNum(l.coverage),
    inferredFK: l.inferredFK || '',
  }));

  // ── ASSEMBLE PULSE ──
  const pr = pulseResult[0];
  const driftEvents = safeParse(pr?.driftEventsJson, []);
  const trend: PulseTrendPoint[] = (pr?.trend || [])
    .filter((t: any) => t.computedAt)
    .map((t: any) => ({
      health: toNum(t.health),
      risk: toNum(t.risk),
      objectCount: toNum(t.objectCount),
      anomalyCount: toNum(t.anomalyCount),
      computedAt: t.computedAt || '',
    }));

  // ── BUILD NARRATIVE ──
  const narrative = synthesizeNarrative(
    { id: cm.id, name: cm.name, sessionCount: toNum(cm.sessionCount) },
    { name: cm.lensName, depth: cm.lensDepth, purpose: cm.lensPurpose },
    typeIntel,
    relationships,
    segmentProfiles,
    anomalyProfiles,
    linkPatterns,
    { health: toNum(pr?.health), risk: toNum(pr?.risk), momentum: pr?.momentum || 'stable', driftScore: toNum(pr?.driftScore) },
    driftEvents,
  );

  const computeMs = Date.now() - t0;

  const intelligence: CanvasIntelligence = {
    computedAt: new Date().toISOString(),
    computeMs,

    canvas: {
      id: cm.id,
      workflowId: cm.workflowId,
      name: cm.name || 'Canvas',
      status: cm.status || 'alive',
      sessionCount: toNum(cm.sessionCount),
      bornAt: cm.bornAt || '',
      lastOpenedAt: cm.lastOpenedAt || '',
    },

    lens: {
      id: cm.lensId || '',
      name: cm.lensName || '',
      depth: cm.lensDepth || 'connected',
      purpose: cm.lensPurpose || '',
    },

    scope: {
      types: typeIntel,
      relationships,
      properties,
      segments: segmentProfiles,
      anomalies: anomalyProfiles,
      linkPatterns,
      totals: {
        types: typeIntel.length,
        objects: typeIntel.reduce((s, t) => s + t.totalObjects, 0),
        connections: relationships.length,
        properties: properties.length,
        segments: segmentProfiles.length,
        anomalies: anomalyProfiles.length,
      },
    },

    pulse: {
      health: toNum(pr?.health),
      risk: toNum(pr?.risk),
      momentum: pr?.momentum || 'stable',
      driftScore: toNum(pr?.driftScore),
      driftEvents,
      computedAt: pr?.computedAt || '',
      trend,
    },

    narrative,
  };

  logger.info({
    canvasId, types: typeIntel.length, rels: relationships.length,
    props: properties.length, anomalies: anomalyProfiles.length,
    computeMs,
  }, '🧠 [Intelligence] Live context built');

  return intelligence;
}

// ============================================================================
// SYNTHESIZE NARRATIVE — Multi-section AI briefing
// ============================================================================

/**
 * Build a 5-section narrative from live intelligence.
 * Each section is independently consumable by the AI.
 *
 * The AI sees this as a structured awareness field, not a document.
 */
function synthesizeNarrative(
  canvas: { id: string; name: string; sessionCount: number },
  lens: { name: string; depth: string; purpose: string },
  types: TypeIntelligence[],
  rels: RelationshipEdge[],
  segments: SegmentProfile[],
  anomalies: AnomalyProfile[],
  linkPatterns: LinkPatternProfile[],
  pulse: { health: number; risk: number; momentum: string; driftScore: number },
  driftEvents: any[],
): { identity: string; state: string; drift: string; topology: string; intelligence: string } {

  const focusTypes = types.filter(t => t.role === 'focus');
  const contextTypes = types.filter(t => t.role === 'context');
  const totalObj = types.reduce((s, t) => s + t.totalObjects, 0);

  // ── IDENTITY — What world are we in? ──
  const typeNames = types.map(t => t.name);
  let identity = `This workspace tracks ${typeNames.join(', ')}`;
  identity += ` — ${totalObj.toLocaleString()} records total.`;
  if (focusTypes.length > 0) {
    identity += ` Primary focus: ${focusTypes.map(t => `${t.name} (${t.totalObjects.toLocaleString()})`).join(', ')}.`;
  }
  if (lens.purpose) {
    identity += ` Purpose: ${lens.purpose}.`;
  }

  // ── STATE — What's the situation? ──
  const qualitative = pulse.health >= 0.8 ? 'strong'
    : pulse.health >= 0.6 ? 'reasonable'
    : pulse.health >= 0.4 ? 'incomplete'
    : pulse.health >= 0.2 ? 'concerning'
    : 'critical';

  const momentumText = pulse.momentum === 'improving' ? 'and improving'
    : pulse.momentum === 'declining' ? 'and getting worse'
    : '';

  let state = `Overall data readiness is ${qualitative} ${momentumText}.`.replace(/\s+/g, ' ').trim();

  // Per-type situation
  for (const t of types) {
    const tQual = t.healthScore >= 0.8 ? 'well-documented'
      : t.healthScore >= 0.6 ? 'partially documented'
      : t.healthScore >= 0.3 ? 'has significant gaps'
      : 'largely undocumented';

    state += ` ${t.name} (${t.totalObjects.toLocaleString()} records): ${tQual}`;

    if (t.cascadeImpact > 0.5) state += ` — central to the ecosystem, problems here ripple outward`;
    if (t.hubScore > 0.7) state += ` — many other records depend on this`;
    state += '.';
  }

  // Risks and blind spots — framed as what information is MISSING and why it matters
  const criticalAnomalies = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  if (criticalAnomalies.length > 0) {
    state += ` Key risks:`;
    for (const a of criticalAnomalies) {
      state += ` ${translateAnomaly(a)}.`;
    }
  }

  // ── DRIFT — What changed recently? ──
  let drift: string;
  if (driftEvents.length === 0) {
    drift = 'No recent changes detected. The environment is stable.';
  } else {
    drift = `${driftEvents.length} recent change${driftEvents.length !== 1 ? 's' : ''}:`;
    for (const event of driftEvents) {
      drift += ` ${event.description || 'data shift detected'}.`;
    }
  }

  // ── TOPOLOGY — How do these entities relate in the real world? ──
  let topology = '';
  if (rels.length === 0 && linkPatterns.length === 0) {
    topology = `These data entities appear to operate independently — no connections detected yet.`;
  } else {
    const connections: string[] = [];
    for (const r of rels) {
      connections.push(`${r.sourceName} connects to ${r.targetName}`);
    }
    for (const l of linkPatterns.slice(0, 5)) {
      if (!connections.some(c => c.includes(l.sourceName) && c.includes(l.targetName))) {
        const coverage = l.coverage >= 0.8 ? 'strong' : l.coverage >= 0.5 ? 'partial' : 'weak';
        connections.push(`${l.sourceName} links to ${l.targetName} (${coverage} connection)`);
      }
    }
    topology = `Connections: ${connections.join('; ')}.`;
  }

  // Flow roles in domain language
  const sources = types.filter(t => t.flowRole === 'source');
  const sinks = types.filter(t => t.flowRole === 'sink');
  if (sources.length > 0 || sinks.length > 0) {
    const parts: string[] = [];
    if (sources.length > 0) parts.push(`${sources.map(t => t.name).join(', ')} ${sources.length > 1 ? 'are' : 'is'} where data originates`);
    if (sinks.length > 0) parts.push(`${sinks.map(t => t.name).join(', ')} ${sinks.length > 1 ? 'are' : 'is'} where data flows to`);
    topology += ` Data flow: ${parts.join(', and ')}.`;
  }

  // ── INTELLIGENCE — What we know from the data itself ──
  // NOTE: Synthesis is NOT included here — it goes in <world> via typeProfiles
  let intelligence = '';

  // Population dynamics
  for (const t of types) {
    if (!t.populationDigest) continue;
    const d = t.populationDigest;
    if (d.totalInactive > 0) {
      intelligence += ` ${t.name} has ${d.totalActive.toLocaleString()} active and ${d.totalInactive.toLocaleString()} inactive records.`;
    }
    if (d.growthRate > 0.05) intelligence += ` ${t.name} is growing.`;
    if (d.growthRate < -0.05) intelligence += ` ${t.name} is shrinking.`;
    if (d.topSegments.length > 0) {
      const nonEmpty = d.topSegments.filter(s => s.count > 0).slice(0, 3);
      if (nonEmpty.length > 0) {
        intelligence += ` Notable groups in ${t.name}: ${nonEmpty.map(s => `${s.name} (${s.count.toLocaleString()})`).join(', ')}.`;
      }
    }
  }

  // Medium anomalies as opportunities
  const mediumAnomalies = anomalies.filter(a => a.severity === 'medium');
  if (mediumAnomalies.length > 0) {
    intelligence += ` Improvement opportunities:`;
    for (const a of mediumAnomalies.slice(0, 3)) {
      intelligence += ` ${translateAnomaly(a)}.`;
    }
  }

  // Segments as meaningful groups (only non-empty ones)
  const nonEmptySegments = segments.filter(s => s.memberCount > 0);
  if (nonEmptySegments.length > 0) {
    intelligence += ` Meaningful groups: ${nonEmptySegments.slice(0, 5).map(s =>
      `${s.name} (${s.memberCount.toLocaleString()} ${s.parentTypeName}${s.criteria ? `, ${s.criteria}` : ''})`
    ).join(', ')}.`;
  }

  return { identity, state, drift, topology, intelligence };
}

/**
 * Translate a raw anomaly into domain-meaningful language.
 * Handles both English anomalyTypes AND Spanish descriptions from Neo4j.
 */
function translateAnomaly(a: AnomalyProfile): string {
  const entity = a.parentTypeName;
  const type = (a.anomalyType || '').toLowerCase();
  const desc = (a.description || '').toLowerCase();

  // High null rate / missing data — check both type and description
  if (type.includes('null') || type.includes('missing') || type.includes('completeness')
    || desc.includes('nulo') || desc.includes('nulos') || desc.includes('missing')
    || desc.includes('vacío') || desc.includes('faltante')) {
    if (desc.includes('id') || desc.includes('identif') || desc.includes('primary') || desc.includes('key') || desc.includes('clave')) {
      return `Most ${entity} records lack identification — they can't be uniquely traced or referenced`;
    }
    if (desc.includes('nombre') || desc.includes('name')) {
      return `Many ${entity} records have no name — making them hard to distinguish`;
    }
    return `Significant information gaps in ${entity} — some records are incomplete and may need enrichment`;
  }

  // Data contamination — wrong data in the dataset
  if (type.includes('contamination') || type.includes('outlier') || type.includes('mismatch')
    || desc.includes('no relacionad') || desc.includes('unrelated') || desc.includes('contaminat')
    || desc.includes('transaccion') || desc.includes('transaction')) {
    return `Some ${entity} records appear to contain unrelated data that doesn't belong in this dataset`;
  }

  // Missing info (generic coverage issues)
  if (desc.includes('sin nombre') || desc.includes('sin propósito') || desc.includes('sin especific')
    || desc.includes('without') || desc.includes('lacking')) {
    return `Many ${entity} records are missing key details like name, purpose, or specifications`;
  }

  // Duplicates
  if (type.includes('duplicate') || type.includes('redundan')
    || desc.includes('duplic') || desc.includes('repetid')) {
    return `${entity} contains duplicate records that may cause inconsistencies`;
  }

  // Schema / format issues
  if (type.includes('schema') || type.includes('type_mismatch') || type.includes('format')
    || desc.includes('formato') || desc.includes('inconsisten')) {
    return `${entity} has inconsistent record formats that could affect analysis`;
  }

  // Orphan / disconnected
  if (type.includes('orphan') || type.includes('disconnected')
    || desc.includes('huérfan') || desc.includes('desconectad')) {
    return `Some ${entity} records are disconnected from the rest of the ecosystem`;
  }

  // Stale / outdated
  if (type.includes('stale') || type.includes('outdated')
    || desc.includes('obsolet') || desc.includes('desactualiz') || desc.includes('antiguo')) {
    return `Some ${entity} data hasn't been updated recently and may be outdated`;
  }

  // Generic fallback — clean up the raw description
  return `${entity}: ${(a.description || 'data issue detected')
    .replace(/\bnull\b/gi, 'missing')
    .replace(/\bnulo[s]?\b/gi, 'missing')
    .replace(/\bcompleteness\b/gi, 'coverage')
    .replace(/\bfield\b/gi, 'information')
    .replace(/\bcolumn\b/gi, 'information')
    .replace(/\bcampo\b/gi, 'information')
    .trim()}`;
}

// ============================================================================
// FACET DIGESTERS — Parse raw JSON strings into structured digests
// ============================================================================

function digestSchema(raw: string | null): SchemaDigest | null {
  const data = safeParse(raw, null);
  if (!data) return null;

  const columns = data.columns || data.properties || data.fields || [];
  const keyColumns = Array.isArray(columns) ? columns
    .filter((c: any) => c.name)
    .slice(0, 20)
    .map((c: any) => ({
      name: String(c.name),
      type: String(c.type || c.dataType || 'unknown'),
      role: String(c.role || ''),
      uniqueness: toNum(c.uniqueness),
      completeness: toNum(c.completeness),
    })) : [];

  const pk = columns.find((c: any) => c.role === 'primary' || c.role === 'identifier');
  const fks = columns
    .filter((c: any) => c.role === 'foreign_key' || c.role === 'fk' || String(c.name || '').endsWith('_id'))
    .map((c: any) => String(c.name));
  const ids = columns
    .filter((c: any) => c.role === 'identifier' || c.role === 'primary')
    .map((c: any) => String(c.name));

  return {
    columnCount: Array.isArray(columns) ? columns.length : 0,
    primaryKey: pk ? String(pk.name) : null,
    foreignKeys: fks,
    identifiers: ids,
    keyColumns,
  };
}

function digestPopulation(raw: string | null): PopulationDigest | null {
  const data = safeParse(raw, null);
  if (!data) return null;

  const segs = Array.isArray(data.segments) ? data.segments : [];

  return {
    totalActive: toNum(data.totalActive || data.total || data.count),
    totalInactive: toNum(data.totalInactive || data.inactive),
    growthRate: toNum(data.growthRate || data.growth),
    topSegments: segs.slice(0, 5).map((s: any) => ({
      name: s.name || 'Unknown',
      count: toNum(s.count || s.memberCount),
      percentage: toNum(s.percentage || s.pct),
    })),
    recentTrend: data.recentTrend || data.trend || 'unknown',
  };
}

function digestRelationships(raw: string | null): RelationshipDigest | null {
  const data = safeParse(raw, null);
  if (!data) return null;

  const links = Array.isArray(data.linkTypes) ? data.linkTypes : [];
  const outgoing = links
    .filter((l: any) => l.target || l.targetEntity)
    .slice(0, 5)
    .map((l: any) => ({
      target: String(l.target || l.targetEntity || 'unknown'),
      type: String(l.type || l.linkType || 'related'),
      coverage: toNum(l.coverage || l.strength),
    }));

  const incoming = links
    .filter((l: any) => l.source || l.sourceEntity)
    .slice(0, 5)
    .map((l: any) => ({
      source: String(l.source || l.sourceEntity || 'unknown'),
      type: String(l.type || l.linkType || 'related'),
      coverage: toNum(l.coverage || l.strength),
    }));

  return {
    outgoing,
    incoming,
    density: toNum(data.density || data.graphDensity),
  };
}

// ============================================================================
// RENDER FOR AI — Compact prompt-ready format
// ============================================================================

/**
 * Render the full intelligence as a prompt-ready text block.
 *
 * This is what gets injected into the AI system prompt as the
 * canvas awareness layer. It's structured with XML-like sections
 * so the AI can parse it efficiently.
 */
export function renderForAI(intel: CanvasIntelligence): string {
  const sections: string[] = [];

  sections.push(`<canvas_intelligence computed="${intel.computedAt}" ms="${intel.computeMs}">`);

  // Identity
  sections.push(`<identity>`);
  sections.push(intel.narrative.identity);
  sections.push(`</identity>`);

  // Live state
  sections.push(`<state>`);
  sections.push(intel.narrative.state);
  sections.push(`</state>`);

  // Drift
  if (intel.pulse.driftScore > 0 || intel.pulse.driftEvents.length > 0) {
    sections.push(`<drift score="${(intel.pulse.driftScore * 100).toFixed(0)}%" momentum="${intel.pulse.momentum}">`);
    sections.push(intel.narrative.drift);
    sections.push(`</drift>`);
  }

  // Topology
  if (intel.scope.relationships.length > 0 || intel.scope.linkPatterns.length > 0) {
    sections.push(`<topology connections="${intel.scope.totals.connections}">`);
    sections.push(intel.narrative.topology);
    sections.push(`</topology>`);
  }

  // Deep intelligence
  if (intel.narrative.intelligence) {
    sections.push(`<intelligence>`);
    sections.push(intel.narrative.intelligence);
    sections.push(`</intelligence>`);
  }

  // Scope summary (structured, not narrative)
  sections.push(`<scope types="${intel.scope.totals.types}" objects="${intel.scope.totals.objects}" properties="${intel.scope.totals.properties}" segments="${intel.scope.totals.segments}" anomalies="${intel.scope.totals.anomalies}">`);
  for (const t of intel.scope.types) {
    const role = t.role === 'focus' ? '★' : '·';
    sections.push(`  ${role} ${t.name}: ${t.totalObjects}obj, ${(t.healthScore * 100).toFixed(0)}%hp, hub=${t.hubScore.toFixed(2)}, flow=${t.flowRole}, risk=${t.riskCategory}`);
  }
  sections.push(`</scope>`);

  // Pulse trend
  if (intel.pulse.trend.length > 1) {
    sections.push(`<pulse_trend points="${intel.pulse.trend.length}">`);
    for (const p of intel.pulse.trend.slice(0, 5)) {
      sections.push(`  ${p.computedAt}: health=${(p.health * 100).toFixed(0)}% objects=${p.objectCount} anomalies=${p.anomalyCount}`);
    }
    sections.push(`</pulse_trend>`);
  }

  sections.push(`</canvas_intelligence>`);

  return sections.join('\n');
}

// ============================================================================
// HELPERS
// ============================================================================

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