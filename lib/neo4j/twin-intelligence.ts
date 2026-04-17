// ═══════════════════════════════════════════════════════════════════
// lib/neo4j/twin-intelligence.ts — Twin Intelligence Engine v2.0
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES (from v1.0):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - Query 2 extended: reads instance-level aggregates from ObjectType
//     (instanceCount, realLinkCount, avgInstanceDegree, maxInstanceDegree,
//      instanceCommunityCount, avgInstancePageRank, topInstanceNames)
//     These come from graph-compute v2.0's Instance Aggregates step.
//
//   - Query 9 (NEW): Instance-level cross-type link statistics.
//     Reads :REAL_LINK edges between ObjectTypes (from graph-connections v2.0)
//     to provide ground-truth relationship data.
//
//   - TypeIntelligence extended with `instanceMetrics` field:
//     Real counts, degree stats, community count, PageRank, top instances.
//
//   - TwinIntelligence extended with `instanceStats` field:
//     Global instance count, link count, cross-type link summary,
//     top hub instances across all types.
//
//   - Vitals extended: totalRealInstances, totalRealLinks from User node.
//
//   - Narrative enriched with instance insights:
//     "Contacts has 1,247 real instances with avg 3.2 connections each"
//     "Top hub: 'Acme Corp' (Company) with 47 connections"
//
//   - renderForAI includes <instances> section with real data.
//
// UNCHANGED:
//   - Queries 1, 3–8 (twin identity, relationships, properties,
//     segments, anomalies, link patterns, communities) are identical.
//   - All types and interfaces backward-compatible (new fields optional).
//   - synthesizeNarrative structure (5 sections).
//   - Facet digesters, anomaly translator, helpers.
//
// ═══════════════════════════════════════════════════════════════════

import { neo4jQuery } from '@/lib/db/neo4j';
import { logger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

/** Full intelligence field for the entire digital twin. */
export interface TwinIntelligence {
  computedAt: string;
  computeMs: number;

  twin: {
    status: string;
    lastTwinAt: string | null;
    synthesis: string | null;
    synthesisAt: string | null;
  };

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

  vitals: {
    health: number;
    risk: number;
    typeCount: number;
    totalObjects: number;
    totalLinks: number;
    segmentCount: number;
    anomalyCount: number;
    communityCount: number;
    graphDensity: number;
    criticalTypes: number;
    warningTypes: number;
    /** v2.0: Real instance counts from Neo4j :Object nodes */
    totalRealInstances: number;
    totalRealLinks: number;
  };

  communities: CommunityProfile[];
  criticalPath: Array<{ from: string; to: string }>;

  /** v2.0: Global instance-level statistics */
  instanceStats: InstanceStats;

  narrative: {
    identity: string;
    state: string;
    topology: string;
    intelligence: string;
    risks: string;
  };
}

export interface TypeIntelligence {
  id: string;
  name: string;
  totalObjects: number;
  healthScore: number;
  riskScore: number;
  riskCategory: string;
  hubScore: number;
  bridgeScore: number;
  influenceScore: number;
  pageRank: number;
  flowRole: string;
  flowDepth: number;
  communityId: string;
  communityLabel: number;
  cascadeImpact: number;
  contagionRisk: number;
  degree: number;
  synthesis: string;
  schemaDigest: SchemaDigest | null;
  populationDigest: PopulationDigest | null;
  relationshipDigest: RelationshipDigest | null;
  /** v2.0: Real instance-level metrics from graph-compute aggregates */
  instanceMetrics: InstanceMetrics | null;
}

/** v2.0: Instance-level metrics per ObjectType */
export interface InstanceMetrics {
  instanceCount: number;
  realLinkCount: number;
  avgDegree: number;
  maxDegree: number;
  communityCount: number;
  avgPageRank: number;
  maxPageRank: number;
  topInstances: string | null;
}

/** v2.0: Global instance statistics */
export interface InstanceStats {
  totalInstances: number;
  totalLinks: number;
  /** Cross-type link summaries from :REAL_LINK edges */
  crossTypeLinks: Array<{
    sourceName: string;
    targetName: string;
    linkCount: number;
    avgConfidence: number;
    linkTypeNames: string;
  }>;
  /** Top hub instances across all types */
  topHubs: Array<{
    name: string;
    typeName: string;
    degree: number;
    pageRank: number;
  }>;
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

export interface CommunityProfile {
  label: number;
  memberCount: number;
  memberNames: string[];
  avgHealth: number;
  totalObjects: number;
}

// ============================================================================
// BUILD GLOBAL INTELLIGENCE — v2.0: Instance-aware
// ============================================================================

export async function buildGlobalIntelligence(
  userId: string,
): Promise<TwinIntelligence | null> {
  const t0 = Date.now();

  // ── QUERY 1: Twin identity from User node (v2.0: +instance vitals) ──
  const twinMeta = await neo4jQuery<any>(
    `MATCH (u:User {id: $userId})
     RETURN u.twinStatus AS status,
            toString(u.lastTwinAt) AS lastTwinAt,
            u.twinSynthesis AS synthesis,
            toString(u.synthesisGeneratedAt) AS synthesisAt,
            u.vitalTypeCount AS typeCount,
            u.vitalTotalObjects AS totalObjects,
            u.vitalTotalLinks AS totalLinks,
            u.vitalSegmentCount AS segmentCount,
            u.vitalAnomalyCount AS anomalyCount,
            u.vitalCommunityCount AS communityCount,
            u.vitalAvgHealth AS avgHealth,
            u.vitalAvgRisk AS avgRisk,
            u.vitalGraphDensity AS graphDensity,
            u.vitalCriticalTypes AS criticalTypes,
            u.vitalWarningTypes AS warningTypes,
            COALESCE(u.vitalInstanceCount, 0) AS instanceCount,
            COALESCE(u.vitalRealLinkCount, 0) AS realLinkCount`,
    { userId },
    'READ',
  );

  if (twinMeta.length === 0) return null;
  const u = twinMeta[0];

  // ── QUERY 2: All ObjectTypes with full intelligence (v2.0: +instance metrics) ──
  const types = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.name AS name,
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
            COALESCE(ot.communityId, '') AS communityId,
            COALESCE(ot.communityLabel, 0) AS communityLabel,
            COALESCE(ot.cascadeImpact, 0) AS cascadeImpact,
            COALESCE(ot.contagionRisk, 0) AS contagionRisk,
            COALESCE(ot.degree, 0) AS degree,
            ot.synthesis AS synthesis,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.populationAnalysis AS populationAnalysis,
            ot.relationshipTopology AS relationshipTopology,
            COALESCE(ot.instanceCount, 0) AS instanceCount,
            COALESCE(ot.realLinkCount, 0) AS realLinkCount,
            COALESCE(ot.avgInstanceDegree, 0) AS avgInstanceDegree,
            COALESCE(ot.maxInstanceDegree, 0) AS maxInstanceDegree,
            COALESCE(ot.instanceCommunityCount, 0) AS instanceCommunityCount,
            COALESCE(ot.avgInstancePageRank, 0) AS avgInstancePageRank,
            COALESCE(ot.maxInstancePageRank, 0) AS maxInstancePageRank,
            ot.topInstanceNames AS topInstanceNames
     ORDER BY ot.influenceScore DESC`,
    { userId },
    'READ',
  );

  if (types.length === 0) return null;

  // ── QUERY 3: All cross-type relationships (v2.0: +REAL_LINK, +CO_PATH) ──
  const rels = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[r]->(b:ObjectType {userId: $userId})
     WHERE type(r) IN ['RELATES_TO', 'DEPENDS_ON', 'INFERRED_FK',
                        'SHARED_KEY', 'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT',
                        'STRUCTURALLY_SIMILAR', 'REAL_LINK', 'CO_PATH']
     RETURN a.id AS sourceId, a.name AS sourceName,
            b.id AS targetId, b.name AS targetName,
            type(r) AS relType,
            COALESCE(r.weight, 0.5) AS weight,
            properties(r) AS props`,
    { userId },
    'READ',
  );

  // ── QUERY 4: All properties ──
  const props = await neo4jQuery<any>(
    `MATCH (p:Property {userId: $userId})
     MATCH (ot:ObjectType {id: p.parentTypeId, userId: $userId})
     RETURN p.name AS name, ot.name AS parentTypeName,
            COALESCE(p.dataType, 'unknown') AS dataType,
            COALESCE(p.role, '') AS role,
            COALESCE(p.uniqueness, 0) AS uniqueness,
            COALESCE(p.completeness, 0) AS completeness
     ORDER BY ot.name, p.role DESC, p.uniqueness DESC`,
    { userId },
    'READ',
  );

  // ── QUERY 5: All segments ──
  const segments = await neo4jQuery<any>(
    `MATCH (seg:Segment {userId: $userId})
     MATCH (ot:ObjectType {id: seg.parentTypeId, userId: $userId})
     RETURN seg.name AS name, ot.name AS parentTypeName,
            COALESCE(seg.memberCount, seg.estimatedCount, 0) AS memberCount,
            COALESCE(seg.percentage, 0) AS percentage,
            COALESCE(seg.criteria, seg.description, '') AS criteria
     ORDER BY seg.memberCount DESC`,
    { userId },
    'READ',
  );

  // ── QUERY 6: All anomalies ──
  const anomalies = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     MATCH (ot:ObjectType {id: a.parentTypeId, userId: $userId})
     RETURN ot.name AS parentTypeName,
            a.anomalyType AS anomalyType,
            a.severity AS severity,
            a.description AS description,
            COALESCE(a.metric, '') AS metric,
            COALESCE(a.expected, '') AS expected,
            COALESCE(a.actual, '') AS actual
     ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1
              WHEN 'medium' THEN 2 ELSE 3 END`,
    { userId },
    'READ',
  );

  // ── QUERY 7: All link patterns ──
  const links = await neo4jQuery<any>(
    `MATCH (lp:LinkPattern {userId: $userId})
     MATCH (ot:ObjectType {id: lp.parentTypeId, userId: $userId})
     RETURN COALESCE(lp.sourceName, ot.name) AS sourceName,
            lp.targetName AS targetName,
            COALESCE(lp.linkType, 'unknown') AS linkType,
            COALESCE(lp.cardinality, '') AS cardinality,
            COALESCE(lp.coverage, 0) AS coverage,
            COALESCE(lp.inferredFK, '') AS inferredFK
     ORDER BY lp.coverage DESC`,
    { userId },
    'READ',
  );

  // ── QUERY 8: Communities + Critical path ──
  const commRaw = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH ot.communityLabel AS label, collect(ot.name) AS names,
          count(ot) AS cnt, avg(ot.healthScore) AS avgHealth,
          sum(COALESCE(ot.totalObjects, 0)) AS totalObjects
     WHERE label IS NOT NULL
     RETURN label, cnt AS memberCount, names AS memberNames,
            avgHealth, totalObjects
     ORDER BY cnt DESC`,
    { userId },
    'READ',
  );

  const critPathRaw = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId})
     RETURN a.name AS \`from\`, b.name AS \`to\`
     ORDER BY a.flowDepth ASC`,
    { userId },
    'READ',
  );

  // ── QUERY 9 (v2.0 NEW): Instance-level cross-type link stats ──
  const crossTypeLinksRaw = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[r:REAL_LINK]->(b:ObjectType {userId: $userId})
     RETURN a.name AS sourceName, b.name AS targetName,
            r.realLinkCount AS linkCount,
            r.avgConfidence AS avgConfidence,
            COALESCE(r.linkTypeNames, '') AS linkTypeNames
     ORDER BY r.realLinkCount DESC
     LIMIT 20`,
    { userId },
    'READ',
  );

  // ── QUERY 10 (v2.0 NEW): Top hub instances across all types ──
  const topHubsRaw = await neo4jQuery<any>(
    `MATCH (o:Object {userId: $userId})
     WHERE o.degree > 0
     MATCH (ot:ObjectType {id: o.objectTypeId, userId: $userId})
     RETURN o.name AS name, ot.name AS typeName,
            COALESCE(o.degree, 0) AS degree,
            COALESCE(o.pageRank, 0) AS pageRank
     ORDER BY o.degree DESC
     LIMIT 10`,
    { userId },
    'READ',
  );

  // ── ASSEMBLE TYPES WITH DIGESTS + INSTANCE METRICS ──
  const typeIntel: TypeIntelligence[] = types.map((t: any) => {
    const instCount = toNum(t.instanceCount);
    return {
      id: t.id,
      name: t.name,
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
      communityId: t.communityId || '',
      communityLabel: toNum(t.communityLabel),
      cascadeImpact: toNum(t.cascadeImpact),
      contagionRisk: toNum(t.contagionRisk),
      degree: toNum(t.degree),
      synthesis: t.synthesis || '',
      schemaDigest: digestSchema(t.schemaAnalysis),
      populationDigest: digestPopulation(t.populationAnalysis),
      relationshipDigest: digestRelationships(t.relationshipTopology),
      instanceMetrics: instCount > 0 ? {
        instanceCount: instCount,
        realLinkCount: toNum(t.realLinkCount),
        avgDegree: toNum(t.avgInstanceDegree),
        maxDegree: toNum(t.maxInstanceDegree),
        communityCount: toNum(t.instanceCommunityCount),
        avgPageRank: toNum(t.avgInstancePageRank),
        maxPageRank: toNum(t.maxInstancePageRank),
        topInstances: t.topInstanceNames || null,
      } : null,
    };
  });

  const relationships: RelationshipEdge[] = rels.map((r: any) => ({
    sourceId: r.sourceId,
    sourceName: r.sourceName,
    targetId: r.targetId,
    targetName: r.targetName,
    type: r.relType,
    weight: toNum(r.weight),
    properties: r.props || {},
  }));

  const propertyProfiles: PropertyProfile[] = props.map((p: any) => ({
    name: p.name,
    parentTypeName: p.parentTypeName,
    dataType: p.dataType || 'unknown',
    role: p.role || '',
    uniqueness: toNum(p.uniqueness),
    completeness: toNum(p.completeness),
  }));

  const segmentProfiles: SegmentProfile[] = segments.map((s: any) => ({
    name: s.name,
    parentTypeName: s.parentTypeName,
    memberCount: toNum(s.memberCount),
    percentage: toNum(s.percentage),
    criteria: s.criteria || '',
  }));

  const anomalyProfiles: AnomalyProfile[] = anomalies.map((a: any) => ({
    parentTypeName: a.parentTypeName,
    anomalyType: a.anomalyType || 'unknown',
    severity: a.severity || 'low',
    description: a.description || '',
    metric: a.metric || '',
    expected: a.expected || '',
    actual: a.actual || '',
  }));

  const linkPatternProfiles: LinkPatternProfile[] = links.map((l: any) => ({
    sourceName: l.sourceName,
    targetName: l.targetName,
    linkType: l.linkType,
    cardinality: l.cardinality || '',
    coverage: toNum(l.coverage),
    inferredFK: l.inferredFK || '',
  }));

  const communityProfiles: CommunityProfile[] = commRaw.map((c: any) => ({
    label: toNum(c.label),
    memberCount: toNum(c.memberCount),
    memberNames: c.memberNames || [],
    avgHealth: toNum(c.avgHealth),
    totalObjects: toNum(c.totalObjects),
  }));

  const criticalPath = critPathRaw.map((p: any) => ({ from: p.from, to: p.to }));

  // ── v2.0: Instance stats ──
  const crossTypeLinks = crossTypeLinksRaw.map((r: any) => ({
    sourceName: r.sourceName,
    targetName: r.targetName,
    linkCount: toNum(r.linkCount),
    avgConfidence: toNum(r.avgConfidence),
    linkTypeNames: r.linkTypeNames || '',
  }));

  const topHubs = topHubsRaw.map((h: any) => ({
    name: h.name || 'Unknown',
    typeName: h.typeName || 'Unknown',
    degree: toNum(h.degree),
    pageRank: toNum(h.pageRank),
  }));

  const instanceStats: InstanceStats = {
    totalInstances: toNum(u.instanceCount),
    totalLinks: toNum(u.realLinkCount),
    crossTypeLinks,
    topHubs,
  };

  // ── BUILD NARRATIVE (v2.0: enriched with instance data) ──
  const narrative = buildNarrative(
    typeIntel, relationships, segmentProfiles,
    anomalyProfiles, linkPatternProfiles, communityProfiles,
    criticalPath, instanceStats,
    { health: toNum(u.avgHealth), risk: toNum(u.avgRisk) },
  );

  const computeMs = Date.now() - t0;

  const intelligence: TwinIntelligence = {
    computedAt: new Date().toISOString(),
    computeMs,

    twin: {
      status: u.status || 'pending',
      lastTwinAt: u.lastTwinAt || null,
      synthesis: u.synthesis || null,
      synthesisAt: u.synthesisAt || null,
    },

    scope: {
      types: typeIntel,
      relationships,
      properties: propertyProfiles,
      segments: segmentProfiles,
      anomalies: anomalyProfiles,
      linkPatterns: linkPatternProfiles,
      totals: {
        types: typeIntel.length,
        objects: typeIntel.reduce((s, t) => s + t.totalObjects, 0),
        connections: relationships.length,
        properties: propertyProfiles.length,
        segments: segmentProfiles.length,
        anomalies: anomalyProfiles.length,
      },
    },

    vitals: {
      health: toNum(u.avgHealth),
      risk: toNum(u.avgRisk),
      typeCount: toNum(u.typeCount) || typeIntel.length,
      totalObjects: toNum(u.totalObjects) || typeIntel.reduce((s, t) => s + t.totalObjects, 0),
      totalLinks: toNum(u.totalLinks),
      segmentCount: toNum(u.segmentCount) || segmentProfiles.length,
      anomalyCount: toNum(u.anomalyCount) || anomalyProfiles.length,
      communityCount: toNum(u.communityCount) || communityProfiles.length,
      graphDensity: toNum(u.graphDensity),
      criticalTypes: toNum(u.criticalTypes),
      warningTypes: toNum(u.warningTypes),
      totalRealInstances: toNum(u.instanceCount),
      totalRealLinks: toNum(u.realLinkCount),
    },

    communities: communityProfiles,
    criticalPath,
    instanceStats,
    narrative,
  };

  logger.info({
    userId, types: typeIntel.length, rels: relationships.length,
    props: propertyProfiles.length, anomalies: anomalyProfiles.length,
    communities: communityProfiles.length,
    instances: instanceStats.totalInstances,
    realLinks: instanceStats.totalLinks,
    topHubs: topHubs.length,
    computeMs,
  }, '🧠 [TwinIntelligence] Global intelligence built (v2.0, instance-aware)');

  return intelligence;
}

// ============================================================================
// SYNTHESIZE NARRATIVE — v2.0: Enriched with instance insights
// ============================================================================

function buildNarrative(
  types: TypeIntelligence[],
  rels: RelationshipEdge[],
  segments: SegmentProfile[],
  anomalies: AnomalyProfile[],
  linkPatterns: LinkPatternProfile[],
  communities: CommunityProfile[],
  criticalPath: Array<{ from: string; to: string }>,
  instanceStats: InstanceStats,
  pulse: { health: number; risk: number },
): { identity: string; state: string; topology: string; intelligence: string; risks: string } {
  const totalObj = types.reduce((s, t) => s + t.totalObjects, 0);
  const typeNames = types.map(t => t.name);

  // ── IDENTITY (v2.0: includes instance counts) ──
  let identity = `This digital twin tracks ${typeNames.join(', ')}`;
  identity += ` — ${totalObj.toLocaleString()} records across ${types.length} entity types.`;
  if (instanceStats.totalInstances > 0) {
    identity += ` ${instanceStats.totalInstances.toLocaleString()} real instances in the graph`;
    if (instanceStats.totalLinks > 0) {
      identity += ` connected by ${instanceStats.totalLinks.toLocaleString()} relationships.`;
    } else {
      identity += '.';
    }
  }
  if (communities.length > 0) {
    identity += ` Organized into ${communities.length} communit${communities.length === 1 ? 'y' : 'ies'}.`;
  }

  // ── STATE (v2.0: includes per-type instance stats) ──
  const qualitative = pulse.health >= 0.8 ? 'strong'
    : pulse.health >= 0.6 ? 'reasonable'
    : pulse.health >= 0.4 ? 'incomplete'
    : pulse.health >= 0.2 ? 'concerning'
    : 'critical';

  let state = `Overall data readiness is ${qualitative}.`;

  for (const t of types) {
    const tQual = t.healthScore >= 0.8 ? 'well-documented'
      : t.healthScore >= 0.6 ? 'partially documented'
      : t.healthScore >= 0.3 ? 'has significant gaps'
      : 'largely undocumented';
    state += ` ${t.name} (${t.totalObjects.toLocaleString()}): ${tQual}`;
    if (t.instanceMetrics && t.instanceMetrics.instanceCount > 0) {
      state += `, ${t.instanceMetrics.instanceCount.toLocaleString()} instances`;
      if (t.instanceMetrics.avgDegree > 0) {
        state += ` avg ${t.instanceMetrics.avgDegree.toFixed(1)} connections`;
      }
    }
    if (t.cascadeImpact > 0.5) state += `, central to ecosystem`;
    if (t.hubScore > 0.7) state += `, many dependencies`;
    state += '.';
  }

  // ── TOPOLOGY (v2.0: includes real link data) ──
  let topology = '';
  if (rels.length === 0 && linkPatterns.length === 0) {
    topology = 'These entities appear to operate independently — no connections detected yet.';
  } else {
    const connStrs: string[] = [];
    for (const r of rels.slice(0, 10)) {
      connStrs.push(`${r.sourceName} → ${r.targetName} (${r.type})`);
    }
    topology = `${rels.length} relationships: ${connStrs.join('; ')}.`;
  }

  // Real link summary
  if (instanceStats.crossTypeLinks.length > 0) {
    const topLinks = instanceStats.crossTypeLinks.slice(0, 5);
    topology += ` Real data connections: ${topLinks.map(l =>
      `${l.sourceName}→${l.targetName}: ${l.linkCount.toLocaleString()} links`
    ).join('; ')}.`;
  }

  if (communities.length > 0) {
    topology += ` Communities: ${communities.map(c => `[${c.memberNames.join(', ')}]`).join(', ')}.`;
  }

  const sources = types.filter(t => t.flowRole === 'source');
  const sinks = types.filter(t => t.flowRole === 'sink');
  if (sources.length > 0 || sinks.length > 0) {
    const parts: string[] = [];
    if (sources.length > 0) parts.push(`sources: ${sources.map(t => t.name).join(', ')}`);
    if (sinks.length > 0) parts.push(`sinks: ${sinks.map(t => t.name).join(', ')}`);
    topology += ` Data flow — ${parts.join('; ')}.`;
  }

  if (criticalPath.length > 0) {
    const pathStr = criticalPath.map(p => p.from).join(' → ') + ' → ' + (criticalPath[criticalPath.length - 1]?.to || '');
    topology += ` Critical path: ${pathStr}.`;
  }

  // ── INTELLIGENCE (v2.0: includes instance insights) ──
  let intelligence = '';

  for (const t of types) {
    if (!t.populationDigest) continue;
    const d = t.populationDigest;
    if (d.totalInactive > 0) {
      intelligence += ` ${t.name}: ${d.totalActive.toLocaleString()} active, ${d.totalInactive.toLocaleString()} inactive.`;
    }
    if (d.growthRate > 0.05) intelligence += ` ${t.name} is growing.`;
    if (d.growthRate < -0.05) intelligence += ` ${t.name} is shrinking.`;
  }

  const nonEmptySegs = segments.filter(s => s.memberCount > 0);
  if (nonEmptySegs.length > 0) {
    intelligence += ` Notable segments: ${nonEmptySegs.slice(0, 5).map(s =>
      `${s.name} (${s.memberCount.toLocaleString()} ${s.parentTypeName})`
    ).join(', ')}.`;
  }

  // v2.0: Top hub instances
  if (instanceStats.topHubs.length > 0) {
    intelligence += ` Most connected instances:`;
    for (const h of instanceStats.topHubs.slice(0, 5)) {
      intelligence += ` ${h.name} (${h.typeName}, ${h.degree} connections)`;
    }
    intelligence += '.';
  }

  // v2.0: Instance community insights
  const typesWithCommunities = types.filter(t => t.instanceMetrics && t.instanceMetrics.communityCount > 1);
  if (typesWithCommunities.length > 0) {
    intelligence += ` Instance clusters detected:`;
    for (const t of typesWithCommunities.slice(0, 3)) {
      intelligence += ` ${t.name} has ${t.instanceMetrics!.communityCount} distinct clusters.`;
    }
  }

  // ── RISKS ──
  let risks = '';
  const critAnomalies = anomalies.filter(a => a.severity === 'critical' || a.severity === 'high');
  if (critAnomalies.length > 0) {
    risks = `${critAnomalies.length} high-severity issue${critAnomalies.length !== 1 ? 's' : ''}:`;
    for (const a of critAnomalies.slice(0, 5)) {
      risks += ` ${a.parentTypeName}: ${translateAnomaly(a)}.`;
    }
  }

  const cascadeRisks = types.filter(t => t.contagionRisk > 0.5 && t.healthScore < 0.6);
  if (cascadeRisks.length > 0) {
    risks += ` Cascade risk: ${cascadeRisks.map(t => `${t.name} (${(t.contagionRisk * 100).toFixed(0)}% contagion)`).join(', ')}.`;
  }

  // v2.0: Instance-level risk — types with high max degree (concentration risk)
  const concentrationRisks = types.filter(t =>
    t.instanceMetrics && t.instanceMetrics.maxDegree > 20 &&
    t.instanceMetrics.avgDegree < t.instanceMetrics.maxDegree * 0.1
  );
  if (concentrationRisks.length > 0) {
    risks += ` Concentration risk: ${concentrationRisks.map(t =>
      `${t.name} has extreme hub dependency (max ${t.instanceMetrics!.maxDegree} vs avg ${t.instanceMetrics!.avgDegree.toFixed(1)})`
    ).join('; ')}.`;
  }

  if (!risks) risks = 'No critical risks detected.';

  return { identity, state, topology, intelligence, risks };
}

// ============================================================================
// RENDER FOR AI — v2.0: Includes instance data
// ============================================================================

export function renderForAI(intel: TwinIntelligence): string {
  const sections: string[] = [];

  sections.push(`<twin_intelligence computed="${intel.computedAt}" ms="${intel.computeMs}">`);

  sections.push(`<identity>`);
  sections.push(intel.narrative.identity);
  sections.push(`</identity>`);

  sections.push(`<state>`);
  sections.push(intel.narrative.state);
  sections.push(`</state>`);

  if (intel.narrative.topology) {
    sections.push(`<topology connections="${intel.scope.totals.connections}" communities="${intel.communities.length}">`);
    sections.push(intel.narrative.topology);
    sections.push(`</topology>`);
  }

  if (intel.narrative.intelligence) {
    sections.push(`<intelligence>`);
    sections.push(intel.narrative.intelligence);
    sections.push(`</intelligence>`);
  }

  if (intel.narrative.risks) {
    sections.push(`<risks>`);
    sections.push(intel.narrative.risks);
    sections.push(`</risks>`);
  }

  sections.push(`<scope types="${intel.scope.totals.types}" objects="${intel.scope.totals.objects}" properties="${intel.scope.totals.properties}" segments="${intel.scope.totals.segments}" anomalies="${intel.scope.totals.anomalies}">`);
  for (const t of intel.scope.types) {
    let line = `  ${t.name}: ${t.totalObjects}obj, ${(t.healthScore * 100).toFixed(0)}%hp, hub=${t.hubScore.toFixed(2)}, flow=${t.flowRole}, risk=${t.riskCategory}, community=${t.communityLabel}`;
    if (t.instanceMetrics) {
      line += `, instances=${t.instanceMetrics.instanceCount}, avgDeg=${t.instanceMetrics.avgDegree.toFixed(1)}, communities=${t.instanceMetrics.communityCount}`;
    }
    sections.push(line);
  }
  sections.push(`</scope>`);

  // v2.0: Instance section
  if (intel.instanceStats.totalInstances > 0) {
    sections.push(`<instances total="${intel.instanceStats.totalInstances}" links="${intel.instanceStats.totalLinks}">`);

    if (intel.instanceStats.crossTypeLinks.length > 0) {
      sections.push(`  Cross-type links:`);
      for (const l of intel.instanceStats.crossTypeLinks.slice(0, 10)) {
        sections.push(`    ${l.sourceName} → ${l.targetName}: ${l.linkCount} links (${l.linkTypeNames})`);
      }
    }

    if (intel.instanceStats.topHubs.length > 0) {
      sections.push(`  Top hub instances:`);
      for (const h of intel.instanceStats.topHubs) {
        sections.push(`    ${h.name} (${h.typeName}): degree=${h.degree}, pr=${h.pageRank.toFixed(4)}`);
      }
    }

    sections.push(`</instances>`);
  }

  if (intel.communities.length > 0) {
    sections.push(`<communities count="${intel.communities.length}">`);
    for (const c of intel.communities) {
      sections.push(`  Cluster ${c.label}: [${c.memberNames.join(', ')}] health=${(c.avgHealth * 100).toFixed(0)}% objects=${c.totalObjects}`);
    }
    sections.push(`</communities>`);
  }

  sections.push(`</twin_intelligence>`);

  return sections.join('\n');
}

// ============================================================================
// ANOMALY TRANSLATOR (unchanged)
// ============================================================================

function translateAnomaly(a: AnomalyProfile): string {
  const type = (a.anomalyType || '').toLowerCase();
  const desc = (a.description || '').toLowerCase();

  if (type.includes('null') || type.includes('missing') || type.includes('completeness')
    || desc.includes('nulo') || desc.includes('missing') || desc.includes('vacío')) {
    return 'significant information gaps — records are incomplete';
  }
  if (type.includes('contamination') || type.includes('outlier')
    || desc.includes('no relacionad') || desc.includes('contaminat')) {
    return 'records contain unrelated or contaminated data';
  }
  if (type.includes('duplicate') || desc.includes('duplic')) {
    return 'duplicate records causing inconsistencies';
  }
  if (type.includes('orphan') || desc.includes('huérfan') || desc.includes('desconectad')) {
    return 'disconnected records not linked to the ecosystem';
  }
  return (a.description || 'data issue detected').slice(0, 100);
}

// ============================================================================
// FACET DIGESTERS (unchanged)
// ============================================================================

function digestSchema(raw: string | null): SchemaDigest | null {
  const data = safeParse(raw, null);
  if (!data) return null;

  const columns = data.columns || data.properties || data.fields || [];
  if (!Array.isArray(columns)) return null;

  const keyColumns = columns.slice(0, 20).map((c: any) => ({
    name: String(c.name || ''),
    type: String(c.type || c.dataType || 'unknown'),
    role: String(c.role || ''),
    uniqueness: toNum(c.uniqueness),
    completeness: toNum(c.completeness),
  }));

  const pk = columns.find((c: any) => c.role === 'primary' || c.role === 'identifier');
  const fks = columns
    .filter((c: any) => c.role === 'foreign_key' || c.role === 'fk' || String(c.name || '').endsWith('_id'))
    .map((c: any) => String(c.name));
  const ids = columns
    .filter((c: any) => c.role === 'identifier' || c.role === 'primary')
    .map((c: any) => String(c.name));

  return {
    columnCount: columns.length,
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
  return {
    outgoing: links
      .filter((l: any) => l.target || l.targetEntity)
      .slice(0, 5)
      .map((l: any) => ({
        target: String(l.target || l.targetEntity || 'unknown'),
        type: String(l.type || l.linkType || 'related'),
        coverage: toNum(l.coverage || l.strength),
      })),
    incoming: links
      .filter((l: any) => l.source || l.sourceEntity)
      .slice(0, 5)
      .map((l: any) => ({
        source: String(l.source || l.sourceEntity || 'unknown'),
        type: String(l.type || l.linkType || 'related'),
        coverage: toNum(l.coverage || l.strength),
      })),
    density: toNum(data.density || data.graphDensity),
  };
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
