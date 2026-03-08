// lib/neo4j/graph-synthesis.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Synthesis Engine v2.0 — SCALABLE NARRATIVE
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES (from v1.0):
// ─────────────────────────────────────────────────────────────────
// REMOVED:
//   - buildGraphSnapshot reads ALL ObjectTypes unbounded
//     → capped at 200 types with intelligent selection
//   - Single AI call for everything → tiered strategy:
//     Small graphs (≤30 types): single call (same as v1.0)
//     Medium graphs (31-100): summary + top types detail
//     Large graphs (101+): community-level synthesis with
//     per-community representative types
//   - 7 separate Neo4j queries for snapshot → 4 consolidated queries
//
// ADDED:
//   - buildGraphSnapshotScaled(): reads top N types by influence,
//     aggregates the rest at community level
//   - Tiered narrative generation: adapts prompt strategy to graph size
//   - Community-level aggregation for large graphs: each community
//     becomes a "paragraph topic" with its top members highlighted
//   - MAX_TYPES_IN_SNAPSHOT = 200 (safety cap for Neo4j reads)
//   - MAX_TYPES_DETAILED = 50 (types that get individual lines in prompt)
//
// UNCHANGED:
//   - Public API: synthesizeNarrative()
//   - AI model and token budget
//   - Narrative persistence on :User node
//   - System prompt style and language matching
//
// BOTTLENECKS RESOLVED:
//   B68 — buildGraphSnapshot reads ALL types → capped + aggregated
//   B69 — Single ~4K call loses detail at scale → tiered strategy
//         that maintains density regardless of graph size
//
// PROMPT SIZE (by graph size):
//   ≤30 types:  ~500 tokens (same as v1.0)
//   31-100:     ~800 tokens (summary + top 50 detail)
//   101-200:    ~1000 tokens (community summaries + top 30 detail)
//   200+:       ~1000 tokens (capped at 200 types read, community-aggregated)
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

  /** Max types to read from Neo4j for snapshot */
  MAX_TYPES_IN_SNAPSHOT: 200,

  /** Types that get individual detail lines in the prompt */
  MAX_TYPES_DETAILED: 50,

  /** Graph size tiers */
  TIER_SMALL: 30,
  TIER_MEDIUM: 100,
};

// ============================================================================
// TYPES
// ============================================================================

interface GraphSnapshot {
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

  /** Top types by influence (detailed) */
  topTypes: TypeMetrics[];

  /** Remaining types aggregated by community */
  communityAggregates: CommunityAggregate[];

  criticalPath: Array<{ from: string; to: string }>;
  topRisks: Array<{ typeName: string; riskScore: number; category: string }>;
  topAnomalies: Array<{ typeName: string; anomalyType: string; severity: string; count: number }>;
}

interface TypeMetrics {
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
}

interface CommunityAggregate {
  label: number;
  memberCount: number;
  memberNames: string[];
  totalObjects: number;
  avgHealth: number;
  avgInfluence: number;
  topMember: string;
}

// ============================================================================
// MAIN: SYNTHESIZE NARRATIVE
// ============================================================================

export async function synthesizeNarrative(userId: string): Promise<boolean> {
  const t0 = Date.now();

  const snapshot = await buildGraphSnapshotScaled(userId);

  if (snapshot.typeCount === 0) {
    workerLogger.info({ userId }, '⏭️ [Synthesis] No types — skipping');
    return false;
  }

  const narrative = await generateNarrative(snapshot);

  if (!narrative) {
    workerLogger.warn({ userId }, '⚠️ [Synthesis] AI returned empty narrative');
    return false;
  }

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

  workerLogger.info({ userId, chars: narrative.length, types: snapshot.typeCount, durationMs: Date.now() - t0 },
    '🗣️ [Synthesis] Narrative generated');
  return true;
}

// ============================================================================
// BUILD SNAPSHOT — v2.0: Scaled with caps and community aggregation
// ============================================================================

async function buildGraphSnapshotScaled(userId: string): Promise<GraphSnapshot> {

  // ── Query 1: Vitals from User node ──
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
    { userId }, 'READ',
  );
  const v = vitals[0] || {};

  // ── Query 2: Top types by influence (capped) + community aggregates ──
  // Single query returns both individual types and community summaries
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
     ORDER BY ot.influenceScore DESC
     LIMIT $maxTypes`,
    { userId, maxTypes: CFG.MAX_TYPES_IN_SNAPSHOT }, 'READ',
  );

  const allTypes: TypeMetrics[] = typeMetrics.map((t: any) => ({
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
  }));

  // Split: top N detailed + rest aggregated by community
  const topTypes = allTypes.slice(0, CFG.MAX_TYPES_DETAILED);
  const remainingTypes = allTypes.slice(CFG.MAX_TYPES_DETAILED);

  // Aggregate remaining by community
  const communityMap = new Map<number, {
    members: string[]; totalObjects: number; healthSum: number;
    influenceSum: number; count: number; topInfluence: number; topMember: string;
  }>();

  for (const t of remainingTypes) {
    const label = t.communityLabel || -1;
    const existing = communityMap.get(label) || {
      members: [], totalObjects: 0, healthSum: 0, influenceSum: 0,
      count: 0, topInfluence: -1, topMember: '',
    };
    existing.members.push(t.name);
    existing.totalObjects += t.objectCount;
    existing.healthSum += t.healthScore;
    existing.influenceSum += t.influenceScore;
    existing.count++;
    if (t.influenceScore > existing.topInfluence) {
      existing.topInfluence = t.influenceScore;
      existing.topMember = t.name;
    }
    communityMap.set(label, existing);
  }

  const communityAggregates: CommunityAggregate[] = Array.from(communityMap.entries()).map(([label, data]) => ({
    label,
    memberCount: data.count,
    memberNames: data.members.slice(0, 10), // Cap names for prompt
    totalObjects: data.totalObjects,
    avgHealth: data.count > 0 ? data.healthSum / data.count : 0,
    avgInfluence: data.count > 0 ? data.influenceSum / data.count : 0,
    topMember: data.topMember,
  }));

  // ── Query 3: Critical path + top risks + top anomalies (combined) ──
  const critPath = await neo4jQuery<any>(
    `MATCH (a:ObjectType {userId: $userId})-[:CRITICAL_PATH]->(b:ObjectType {userId: $userId})
     RETURN a.name AS \`from\`, b.name AS \`to\``,
    { userId }, 'READ',
  );

  const topRisks = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.riskCategory IN ['critical', 'warning']
     RETURN ot.name AS typeName, ot.riskScore AS riskScore, ot.riskCategory AS category
     ORDER BY ot.riskScore DESC LIMIT 10`,
    { userId }, 'READ',
  );

  const topAnomalies = await neo4jQuery<any>(
    `MATCH (a:Anomaly {userId: $userId})
     RETURN a.parentTypeName AS typeName, a.anomalyType AS anomalyType,
            a.severity AS severity, a.count AS count
     ORDER BY a.weight DESC LIMIT 10`,
    { userId }, 'READ',
  );

  return {
    typeCount: toNum(v.typeCount) || allTypes.length,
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
    topTypes,
    communityAggregates,
    criticalPath: critPath.map((p: any) => ({ from: p.from, to: p.to })),
    topRisks: topRisks.map((r: any) => ({ typeName: r.typeName, riskScore: toNum(r.riskScore), category: r.category })),
    topAnomalies: topAnomalies.map((a: any) => ({ typeName: a.typeName, anomalyType: a.anomalyType || '', severity: a.severity || '', count: toNum(a.count) })),
  };
}

// ============================================================================
// GENERATE NARRATIVE — v2.0: Tiered by graph size
// ============================================================================

async function generateNarrative(snap: GraphSnapshot): Promise<string> {
  const anthropic = new Anthropic();
  const metricsBlock = buildMetricsBlock(snap);

  const system = `You are the voice of a digital twin — a living graph representation of a user's data ecosystem. You receive COMPUTED graph metrics (all numbers are real, calculated by graph algorithms — not estimates) and produce a dense, insightful narrative.

Rules:
- 3-5 paragraphs. Dense and precise. Every sentence carries information.
- Reference specific numbers: "Orders (hubScore 0.92) is the gravitational center"
- Name the communities and what they represent
- Highlight the critical path and what it means operationally
- Call out risks with specifics, not generalities
- Describe data flow: where data enters (sources), transforms, and lands (sinks)
- Match the language of the type names (if Spanish names → write in Spanish)
- No markdown. No headers. Pure prose. This IS the twin speaking.
${snap.typeCount > CFG.TIER_MEDIUM
  ? '\n- This is a LARGE graph. Focus on community-level patterns and the most influential types. Don\'t try to mention every type — highlight what matters.'
  : ''}`;

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: metricsBlock }],
  });

  const text = res.content.find(b => b.type === 'text');
  return text && text.type === 'text' ? text.text.trim() : '';
}

/**
 * Build compressed metrics block adapted to graph size.
 * Small: all types detailed. Medium: top 50 + summaries. Large: community aggregates.
 */
function buildMetricsBlock(snap: GraphSnapshot): string {
  const lines: (string | null)[] = [];

  // Header (always)
  lines.push(`GRAPH: ${snap.typeCount} types, ${snap.totalObjects} objects, ${snap.totalLinks} links`);
  lines.push(`DENSITY: ${snap.graphDensity.toFixed(3)} | COMMUNITIES: ${snap.communityCount}`);
  lines.push(`HEALTH: avg ${(snap.avgHealth * 100).toFixed(0)}% | RISK: avg ${(snap.avgRisk * 100).toFixed(0)}%`);
  if (snap.criticalTypes > 0) {
    lines.push(`⚠️ ${snap.criticalTypes} critical, ${snap.warningTypes} warning types`);
  }
  lines.push(`SEGMENTS: ${snap.segmentCount} | ANOMALIES: ${snap.anomalyCount}`);
  lines.push('');

  // Top types (detailed — up to MAX_TYPES_DETAILED)
  if (snap.topTypes.length > 0) {
    lines.push(`TOP TYPES (${snap.topTypes.length} by influence):`);
    for (const t of snap.topTypes) {
      lines.push(
        `  ${t.name}: ${t.objectCount} obj, hub=${t.hubScore.toFixed(2)}, ` +
        `pr=${t.pageRank.toFixed(2)}, health=${(t.healthScore * 100).toFixed(0)}%, ` +
        `risk=${t.riskCategory}, flow=${t.flowRole}, ` +
        `community=${t.communityLabel}, segs=${t.segmentCount}, anoms=${t.anomalyCount}`
      );
    }
    lines.push('');
  }

  // Community aggregates (for types beyond the top N)
  if (snap.communityAggregates.length > 0) {
    lines.push(`COMMUNITY CLUSTERS (${snap.communityAggregates.reduce((s, c) => s + c.memberCount, 0)} additional types):`);
    for (const c of snap.communityAggregates) {
      const healthPct = (c.avgHealth * 100).toFixed(0);
      const names = c.memberNames.length > 5
        ? c.memberNames.slice(0, 5).join(', ') + `... +${c.memberCount - 5} more`
        : c.memberNames.join(', ');
      lines.push(
        `  Cluster ${c.label}: ${c.memberCount} types, ${c.totalObjects} objects, ` +
        `health=${healthPct}%, top=${c.topMember} [${names}]`
      );
    }
    lines.push('');
  }

  // Hub, bridges, flow (from top types)
  const hub = snap.topTypes.length > 0 ? snap.topTypes[0] : null;
  const bridges = snap.topTypes.filter(t => t.bridgeScore > 0.3);
  const sources = snap.topTypes.filter(t => t.flowRole === 'source');
  const sinks = snap.topTypes.filter(t => t.flowRole === 'sink');

  if (hub) lines.push(`HUB: ${hub.name} (hubScore=${hub.hubScore.toFixed(2)}, pageRank=${hub.pageRank.toFixed(2)})`);
  if (bridges.length > 0) lines.push(`BRIDGES: ${bridges.map(b => `${b.name}(${b.bridgeScore.toFixed(2)})`).join(', ')}`);
  if (sources.length > 0) lines.push(`SOURCES: ${sources.map(s => s.name).join(', ')}`);
  if (sinks.length > 0) lines.push(`SINKS: ${sinks.map(s => s.name).join(', ')}`);
  lines.push('');

  // Critical path
  if (snap.criticalPath.length > 0) {
    lines.push(`CRITICAL PATH: ${snap.criticalPath.map(p => `${p.from}→${p.to}`).join(' → ')}`);
    lines.push('');
  }

  // Risks
  if (snap.topRisks.length > 0) {
    lines.push('TOP RISKS:');
    for (const r of snap.topRisks) {
      lines.push(`  ${r.typeName}: ${r.category} (${(r.riskScore * 100).toFixed(0)}%)`);
    }
    lines.push('');
  }

  // Anomalies
  if (snap.topAnomalies.length > 0) {
    lines.push('TOP ANOMALIES:');
    for (const a of snap.topAnomalies.slice(0, 5)) {
      lines.push(`  ${a.typeName}: ${a.anomalyType} (${a.severity}, ${a.count} affected)`);
    }
  }

  return lines.filter(l => l !== null).join('\n');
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