// lib/neo4j/graph-synthesis.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Synthesis Engine v1.0 — AI Narrative from Computed Metrics
// ═══════════════════════════════════════════════════════════════════
//
// The ONLY component that touches AI. Everything else is pure Cypher.
//
// What it does:
//   1. Reads COMPUTED properties from Neo4j (not raw facets)
//   2. Builds a compressed metrics summary (~500 tokens input)
//   3. ONE AI call (~4K tokens total) for human-readable narrative
//   4. Persists synthesis on the :User node
//
// What it does NOT do:
//   - Parse raw JSONB facets (that's graph-extraction.ts)
//   - Invent graph structure (that's extracted from real data)
//   - Compute metrics (that's graph-compute.ts + graph-analytics.ts)
//
// The AI sees ONLY the final computed numbers: hubScores, communities,
// health scores, risk categories, influence rankings, critical paths.
// It produces a prose narrative — the "voice" of the digital twin.
//
// Cost: ~2K input + ~2K output = ~4K tokens per synthesis.
// Frequency: Only when fingerprint changed (most syncs skip this).
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';
import Anthropic from '@anthropic-ai/sdk';

// ============================================================================
// CONFIG
// ============================================================================

const CFG = {
  AI_MODEL: 'claude-sonnet-4-20250514',
  MAX_TOKENS: 4_000,
};

// ============================================================================
// TYPES
// ============================================================================

interface GraphSnapshot {
  // Vitals from User node
  typeCount: number;
  totalObjects: number;
  totalLinks: number;
  segmentCount: number;
  anomalyCount: number;
  communityCount: number;
  avgHealth: number;
  avgRisk: number;
  graphDensity: number;
  criticalTypes: number;
  warningTypes: number;

  // Per-type metrics
  types: Array<{
    name: string;
    objectCount: number;
    hubScore: number;
    pageRank: number;
    healthScore: number;
    riskScore: number;
    riskCategory: string;
    influenceScore: number;
    communityLabel: number;
    bridgeScore: number;
    flowRole: string;
    flowDepth: number;
    chainLength: number;
    segmentCount: number;
    anomalyCount: number;
    contagionRisk: number;
  }>;

  // Community summary
  communities: Array<{
    label: number;
    memberCount: number;
    memberNames: string[];
  }>;

  // Critical edges
  criticalPath: Array<{ from: string; to: string }>;

  // Top risks
  topRisks: Array<{ typeName: string; riskScore: number; category: string }>;

  // Top anomalies
  topAnomalies: Array<{ typeName: string; anomalyType: string; severity: string; count: number }>;
}

// ============================================================================
// MAIN: SYNTHESIZE NARRATIVE
// ============================================================================

/**
 * Read computed graph metrics, generate AI narrative, persist on User node.
 * Returns true if synthesis was generated, false if skipped.
 */
export async function synthesizeNarrative(userId: string): Promise<boolean> {
  const t0 = Date.now();

  // ── Build graph snapshot from computed properties ──
  const snapshot = await buildGraphSnapshot(userId);

  if (snapshot.typeCount === 0) {
    workerLogger.info({ userId }, '⏭️ [Synthesis] No types — skipping');
    return false;
  }

  // ── Generate narrative via AI ──
  const narrative = await generateNarrative(snapshot);

  if (!narrative) {
    workerLogger.warn({ userId }, '⚠️ [Synthesis] AI returned empty narrative');
    return false;
  }

  // ── Persist on User node ──
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (u:User {id: $userId})
       SET u.twinSynthesis = $synthesis,
           u.synthesisGeneratedAt = datetime()`,
      { userId, synthesis: narrative },
    );
  } finally {
    await session.close();
  }

  workerLogger.info({ userId, chars: narrative.length, durationMs: Date.now() - t0 },
    '🗣️ [Synthesis] Narrative generated and persisted');
  return true;
}

// ============================================================================
// BUILD GRAPH SNAPSHOT FROM COMPUTED PROPERTIES
// ============================================================================

async function buildGraphSnapshot(userId: string): Promise<GraphSnapshot> {

  // ── Vitals from User node ──
  const vitals = await neo4jQuery<any>(
    `MATCH (u:User {id: $userId})
     RETURN u.vitalTypeCount AS typeCount,
            u.vitalTotalObjects AS totalObjects,
            u.vitalTotalLinks AS totalLinks,
            u.vitalSegmentCount AS segmentCount,
            u.vitalAnomalyCount AS anomalyCount,
            u.vitalCommunityCount AS communityCount,
            u.vitalAvgHealth AS avgHealth,
            u.vitalAvgRisk AS avgRisk,
            u.vitalGraphDensity AS graphDensity,
            u.vitalCriticalTypes AS criticalTypes,
            u.vitalWarningTypes AS warningTypes`,
    { userId },
    'READ',
  );
  const v = vitals[0] || {};

  // ── Per-type computed metrics ──
  const typeMetrics = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     OPTIONAL MATCH (s:Segment {userId: $userId, parentTypeId: ot.id})
     OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
     WITH ot, count(DISTINCT s) AS segs, count(DISTINCT a) AS anoms
     RETURN ot.name AS name,
            ot.totalObjects AS objectCount,
            ot.hubScore AS hubScore,
            ot.pageRank AS pageRank,
            ot.healthScore AS healthScore,
            ot.riskScore AS riskScore,
            ot.riskCategory AS riskCategory,
            ot.influenceScore AS influenceScore,
            ot.communityLabel AS communityLabel,
            ot.bridgeScore AS bridgeScore,
            ot.flowRole AS flowRole,
            ot.flowDepth AS flowDepth,
            ot.chainLength AS chainLength,
            ot.contagionRisk AS contagionRisk,
            segs AS segmentCount,
            anoms AS anomalyCount
     ORDER BY ot.influenceScore DESC`,
    { userId },
    'READ',
  );

  // ── Communities ──
  const communities = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH ot.communityLabel AS label, collect(ot.name) AS names, count(ot) AS cnt
     WHERE label IS NOT NULL
     RETURN label, cnt AS memberCount, names AS memberNames
     ORDER BY cnt DESC`,
    { userId },
    'READ',
  );

  // ── Critical path ──
  const critPath = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId})
     RETURN a.name AS from, b.name AS to`,
    { userId },
    'READ',
  );

  // ── Top risks ──
  const topRisks = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.riskCategory IN ['critical', 'warning']
     RETURN ot.name AS typeName, ot.riskScore AS riskScore, ot.riskCategory AS category
     ORDER BY ot.riskScore DESC
     LIMIT 5`,
    { userId },
    'READ',
  );

  // ── Top anomalies ──
  const topAnomalies = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     RETURN a.parentTypeName AS typeName, a.anomalyType AS anomalyType,
            a.severity AS severity, a.count AS count
     ORDER BY a.weight DESC
     LIMIT 10`,
    { userId },
    'READ',
  );

  return {
    typeCount: toNum(v.typeCount),
    totalObjects: toNum(v.totalObjects),
    totalLinks: toNum(v.totalLinks),
    segmentCount: toNum(v.segmentCount),
    anomalyCount: toNum(v.anomalyCount),
    communityCount: toNum(v.communityCount),
    avgHealth: toNum(v.avgHealth),
    avgRisk: toNum(v.avgRisk),
    graphDensity: toNum(v.graphDensity),
    criticalTypes: toNum(v.criticalTypes),
    warningTypes: toNum(v.warningTypes),

    types: typeMetrics.map((t: any) => ({
      name: t.name,
      objectCount: toNum(t.objectCount),
      hubScore: toNum(t.hubScore),
      pageRank: toNum(t.pageRank),
      healthScore: toNum(t.healthScore),
      riskScore: toNum(t.riskScore),
      riskCategory: t.riskCategory || 'healthy',
      influenceScore: toNum(t.influenceScore),
      communityLabel: toNum(t.communityLabel),
      bridgeScore: toNum(t.bridgeScore),
      flowRole: t.flowRole || 'isolated',
      flowDepth: toNum(t.flowDepth),
      chainLength: toNum(t.chainLength),
      segmentCount: toNum(t.segmentCount),
      anomalyCount: toNum(t.anomalyCount),
      contagionRisk: toNum(t.contagionRisk),
    })),

    communities: communities.map((c: any) => ({
      label: toNum(c.label),
      memberCount: toNum(c.memberCount),
      memberNames: c.memberNames || [],
    })),

    criticalPath: critPath.map((p: any) => ({ from: p.from, to: p.to })),
    topRisks: topRisks.map((r: any) => ({
      typeName: r.typeName,
      riskScore: toNum(r.riskScore),
      category: r.category,
    })),
    topAnomalies: topAnomalies.map((a: any) => ({
      typeName: a.typeName,
      anomalyType: a.anomalyType || '',
      severity: a.severity || '',
      count: toNum(a.count),
    })),
  };
}

// ============================================================================
// GENERATE NARRATIVE VIA AI
// ============================================================================

async function generateNarrative(snap: GraphSnapshot): Promise<string> {
  const anthropic = new Anthropic();

  // ── Build compressed metrics block (~500 tokens) ──
  const hub = snap.types.length > 0 ? snap.types[0] : null;
  const bridges = snap.types.filter(t => t.bridgeScore > 0.3);
  const sources = snap.types.filter(t => t.flowRole === 'source');
  const sinks = snap.types.filter(t => t.flowRole === 'sink');

  const metricsBlock = [
    `GRAPH: ${snap.typeCount} types, ${snap.totalObjects} objects, ${snap.totalLinks} links`,
    `DENSITY: ${snap.graphDensity.toFixed(3)} | COMMUNITIES: ${snap.communityCount}`,
    `HEALTH: avg ${(snap.avgHealth * 100).toFixed(0)}% | RISK: avg ${(snap.avgRisk * 100).toFixed(0)}%`,
    snap.criticalTypes > 0 ? `⚠️ ${snap.criticalTypes} critical, ${snap.warningTypes} warning types` : null,
    `SEGMENTS: ${snap.segmentCount} | ANOMALIES: ${snap.anomalyCount}`,
    '',
    'TYPES (by influence):',
    ...snap.types.map(t =>
      `  ${t.name}: ${t.objectCount} obj, hub=${t.hubScore.toFixed(2)}, ` +
      `pr=${t.pageRank.toFixed(2)}, health=${(t.healthScore * 100).toFixed(0)}%, ` +
      `risk=${t.riskCategory}, flow=${t.flowRole}, ` +
      `community=${t.communityLabel}, segs=${t.segmentCount}, anoms=${t.anomalyCount}`
    ),
    '',
    snap.communities.length > 0 ? 'COMMUNITIES:' : null,
    ...snap.communities.map(c =>
      `  Cluster ${c.label}: [${c.memberNames.join(', ')}]`
    ),
    '',
    hub ? `HUB: ${hub.name} (hubScore=${hub.hubScore.toFixed(2)}, pageRank=${hub.pageRank.toFixed(2)})` : null,
    bridges.length > 0 ? `BRIDGES: ${bridges.map(b => `${b.name}(${b.bridgeScore.toFixed(2)})`).join(', ')}` : null,
    sources.length > 0 ? `SOURCES: ${sources.map(s => s.name).join(', ')}` : null,
    sinks.length > 0 ? `SINKS: ${sinks.map(s => s.name).join(', ')}` : null,
    '',
    snap.criticalPath.length > 0
      ? `CRITICAL PATH: ${snap.criticalPath.map(p => `${p.from}→${p.to}`).join(' → ')}`
      : null,
    '',
    snap.topRisks.length > 0 ? 'TOP RISKS:' : null,
    ...snap.topRisks.map(r => `  ${r.typeName}: ${r.category} (${(r.riskScore * 100).toFixed(0)}%)`),
    '',
    snap.topAnomalies.length > 0 ? 'TOP ANOMALIES:' : null,
    ...snap.topAnomalies.slice(0, 5).map(a =>
      `  ${a.typeName}: ${a.anomalyType} (${a.severity}, ${a.count} affected)`
    ),
  ].filter(Boolean).join('\n');

  const system = `You are the voice of a digital twin — a living graph representation of a user's data ecosystem. You receive COMPUTED graph metrics (all numbers are real, calculated by graph algorithms — not estimates) and produce a dense, insightful narrative.

Rules:
- 3-5 paragraphs. Dense and precise. Every sentence carries information.
- Reference specific numbers: "Orders (hubScore 0.92) is the gravitational center"
- Name the communities and what they represent
- Highlight the critical path and what it means operationally
- Call out risks with specifics, not generalities
- Describe data flow: where data enters (sources), transforms, and lands (sinks)
- Match the language of the type names (if Spanish names → write in Spanish)
- No markdown. No headers. Pure prose. This IS the twin speaking.`;

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: metricsBlock }],
  });

  const text = res.content.find(b => b.type === 'text');
  return text && text.type === 'text' ? text.text.trim() : '';
}

// ============================================================================
// HELPERS
// ============================================================================

function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}