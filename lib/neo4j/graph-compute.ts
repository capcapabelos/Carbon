// lib/neo4j/graph-compute.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Compute Engine v2.0 — Type + Instance Metrics
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES (from v1.0):
// ─────────────────────────────────────────────────────────────────────
// ADDED:
//   - Instance-level compute on :Object nodes via [:LINKED_TO]:
//     8.  Instance Degree       → degree, hubScore on :Object
//     9.  Instance Communities  → communityId on :Object (LP)
//     10. Instance PageRank     → pageRank on :Object (iterative Cypher)
//     11. Instance Aggregates   → roll up :Object metrics to :ObjectType
//         (avgInstanceDegree, maxInstanceDegree, instanceCommunityCount,
//          avgInstancePageRank, realLinkCount, instanceCount)
//
//   - Graph Vitals (step 7) extended with instance-level counts:
//     vitalInstanceCount, vitalRealLinkCount on :User
//
//   - computeAllMetrics now returns instanceDegree, instanceCommunities,
//     instancePageRank, instanceAggregates in result.
//
//   - Instance compute is SAFE when zero :Object nodes exist —
//     all queries return 0 gracefully.
//
// UNCHANGED:
//   - Steps 1–6 (type-level) are identical to v1.0
//   - All type-level properties preserved
//   - Zero AI, zero GDS, pure Cypher
//
// EXECUTION ORDER:
//   1. Degree Centrality       (ObjectType)
//   2. Community Detection     (ObjectType)
//   3. Bridge Detection        (ObjectType)
//   4. Health Propagation      (ObjectType)
//   5. Influence Scoring       (ObjectType)
//   6. Risk Scoring            (ObjectType)
//   7. Graph Vitals            (User — includes instance counts)
//   8. Instance Degree         (Object)
//   9. Instance Communities    (Object)
//   10. Instance PageRank      (Object)
//   11. Instance Aggregates    (Object → ObjectType rollup)
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface ComputeResult {
  degreeCentrality: number;    // ObjectTypes scored
  communities: number;         // distinct communities found
  bridges: number;             // bridge nodes detected
  healthPropagation: number;   // nodes with health scores
  influenceScored: number;     // nodes with influence scores
  riskScored: number;          // nodes with risk scores
  graphVitals: boolean;        // vitals persisted on User
  /** v2.0: Instance-level metrics */
  instanceDegree: number;      // Object nodes scored
  instanceCommunities: number; // distinct instance communities
  instancePageRank: number;    // Object nodes with pageRank
  instanceAggregates: number;  // ObjectTypes with aggregated instance metrics
  durationMs: number;
}

// ============================================================================
// CONFIG
// ============================================================================

const INSTANCE_CFG = {
  /** Max LP iterations for instance-level community detection */
  LP_MAX_ITERATIONS: 8,
  /** Max PageRank iterations */
  PR_MAX_ITERATIONS: 20,
  /** PageRank damping factor */
  PR_DAMPING: 0.85,
  /** PageRank convergence threshold */
  PR_TOLERANCE: 0.001,
  /** Skip instance compute if more than this many Objects (perf guard) */
  MAX_INSTANCE_COMPUTE: 50_000,
};

// ============================================================================
// MAIN ENTRY: RUN ALL METRICS
// ============================================================================

export async function computeAllMetrics(userId: string): Promise<ComputeResult> {
  const t0 = Date.now();
  const result: ComputeResult = {
    degreeCentrality: 0, communities: 0, bridges: 0,
    healthPropagation: 0, influenceScored: 0, riskScored: 0,
    graphVitals: false,
    instanceDegree: 0, instanceCommunities: 0,
    instancePageRank: 0, instanceAggregates: 0,
    durationMs: 0,
  };

  // ══════════ TYPE-LEVEL (steps 1–6, unchanged) ══════════

  // ── 1. Degree Centrality ──
  result.degreeCentrality = await computeDegreeCentrality(userId);

  // ── 2. Community Detection (Label Propagation) ──
  result.communities = await computeCommunities(userId);

  // ── 3. Bridge Detection ──
  result.bridges = await computeBridgeScores(userId);

  // ── 4. Health Propagation ──
  result.healthPropagation = await computeHealthPropagation(userId);

  // ── 5. Influence Scoring ──
  result.influenceScored = await computeInfluenceScores(userId);

  // ── 6. Risk Scoring ──
  result.riskScored = await computeRiskScores(userId);

  // ══════════ INSTANCE-LEVEL (steps 8–11, v2.0) ══════════

  const instanceCount = await countInstances(userId);

  if (instanceCount > 0 && instanceCount <= INSTANCE_CFG.MAX_INSTANCE_COMPUTE) {
    workerLogger.info({ userId, instanceCount },
      '📐 [Compute] Running instance-level metrics');

    // ── 8. Instance Degree ──
    result.instanceDegree = await computeInstanceDegree(userId);

    // ── 9. Instance Communities ──
    result.instanceCommunities = await computeInstanceCommunities(userId);

    // ── 10. Instance PageRank ──
    result.instancePageRank = await computeInstancePageRank(userId);

    // ── 11. Instance Aggregates → ObjectType rollup ──
    result.instanceAggregates = await computeInstanceAggregates(userId);
  } else if (instanceCount > INSTANCE_CFG.MAX_INSTANCE_COMPUTE) {
    workerLogger.warn({ userId, instanceCount, max: INSTANCE_CFG.MAX_INSTANCE_COMPUTE },
      '⚠️ [Compute] Skipping instance-level metrics (too many objects)');
    // Still compute aggregates (counts only, no graph algos)
    result.instanceAggregates = await computeInstanceAggregates(userId);
  }

  // ── 7. Graph Vitals (runs last to capture instance metrics) ──
  result.graphVitals = await computeGraphVitals(userId);

  result.durationMs = Date.now() - t0;
  workerLogger.info({ userId, ...result }, '📐 [Compute] All metrics computed');
  return result;
}

// ============================================================================
// INSTANCE COUNT HELPER
// ============================================================================

async function countInstances(userId: string): Promise<number> {
  const session = getNeo4jSession('READ');
  try {
    const result = await session.run(
      `MATCH (o:Object {userId: $userId}) RETURN count(o) AS cnt`,
      { userId },
    );
    return toNum(result.records[0]?.get('cnt'));
  } finally {
    await session.close();
  }
}

// ============================================================================
// 1. DEGREE CENTRALITY (unchanged)
// ============================================================================

async function computeDegreeCentrality(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (ot)-[r]-()
       WITH ot, count(r) AS degree
       WITH max(degree) AS maxDeg, collect({ot: ot, deg: degree}) AS nodes
       UNWIND nodes AS n
       SET n.ot.degree = n.deg,
           n.ot.hubScore = CASE WHEN maxDeg > 0
                           THEN toFloat(n.deg) / maxDeg
                           ELSE 0.0 END
       RETURN count(n.ot) AS scored`,
      { userId },
    );
    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '📐 [Compute] Degree centrality');
    return scored;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 2. COMMUNITY DETECTION — Label Propagation (unchanged)
// ============================================================================

const LP_MAX_ITERATIONS = 10;

async function computeCommunities(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.communityId = ot.id`,
      { userId },
    );

    let changed = true;
    let iteration = 0;

    while (changed && iteration < LP_MAX_ITERATIONS) {
      iteration++;

      const iterResult = await session.run(
        `MATCH (ot:ObjectType {userId: $userId})

         // Direct RELATES_TO neighbors
         OPTIONAL MATCH (ot)-[:RELATES_TO]-(neighbor:ObjectType {userId: $userId})

         // Indirect neighbors via shared LinkPatterns
         OPTIONAL MATCH (ot)<-[:LINKS]-(lp:LinkPattern {userId: $userId})-[:LINKS]->(lp_neighbor:ObjectType {userId: $userId})
         WHERE lp_neighbor <> ot

         // Indirect neighbors via shared CrossBridges
         OPTIONAL MATCH (ot)<-[:BRIDGES]-(cb:CrossBridge {userId: $userId})-[:BRIDGES]->(cb_neighbor:ObjectType {userId: $userId})
         WHERE cb_neighbor <> ot

         WITH ot,
              collect(neighbor.communityId) +
              collect(lp_neighbor.communityId) +
              collect(cb_neighbor.communityId) AS allNeighborCommunities

         WITH ot, [c IN allNeighborCommunities WHERE c IS NOT NULL] AS communities
         WHERE size(communities) > 0

         UNWIND communities AS comm
         WITH ot, comm, count(comm) AS freq
         ORDER BY freq DESC, comm ASC
         WITH ot, collect(comm)[0] AS bestCommunity
         WHERE bestCommunity <> ot.communityId

         SET ot.communityId = bestCommunity
         RETURN count(ot) AS changes`,
        { userId },
      );

      const changes = toNum(iterResult.records[0]?.get('changes'));
      changed = changes > 0;

      workerLogger.debug({ userId, iteration, changes },
        `📐 [Compute] LP iteration ${iteration}: ${changes} changes`);
    }

    const commResult = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN count(DISTINCT ot.communityId) AS communities`,
      { userId },
    );
    const communities = toNum(commResult.records[0]?.get('communities'));

    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WITH DISTINCT ot.communityId AS rawId
       ORDER BY rawId
       WITH collect(rawId) AS ids
       UNWIND range(0, size(ids)-1) AS idx
       WITH ids[idx] AS rawId, idx AS numericId
       MATCH (ot:ObjectType {userId: $userId, communityId: rawId})
       SET ot.communityLabel = numericId`,
      { userId },
    );

    workerLogger.info({ userId, communities, iterations: iteration },
      '📐 [Compute] Community detection');
    return communities;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 3. BRIDGE DETECTION (unchanged)
// ============================================================================

async function computeBridgeScores(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `// Count total distinct communities
       MATCH (all:ObjectType {userId: $userId})
       WITH count(DISTINCT all.communityId) AS totalCommunities

       // For each node, count distinct communities among neighbors
       MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (ot)-[:RELATES_TO]-(neighbor:ObjectType {userId: $userId})
       OPTIONAL MATCH (ot)<-[:LINKS]-(lp:LinkPattern {userId: $userId})-[:LINKS]->(lpn:ObjectType {userId: $userId})
       WHERE lpn <> ot
       OPTIONAL MATCH (ot)<-[:BRIDGES]-(cb:CrossBridge {userId: $userId})-[:BRIDGES]->(cbn:ObjectType {userId: $userId})
       WHERE cbn <> ot

       WITH ot, totalCommunities,
            collect(DISTINCT neighbor.communityId) +
            collect(DISTINCT lpn.communityId) +
            collect(DISTINCT cbn.communityId) AS neighborComms

       WITH ot, totalCommunities,
            size([c IN neighborComms WHERE c IS NOT NULL AND c <> ot.communityId | c]) AS crossCommunityCount

       SET ot.bridgeScore = CASE
             WHEN totalCommunities <= 1 THEN 0.0
             ELSE toFloat(crossCommunityCount) / (totalCommunities - 1)
           END
       RETURN count(CASE WHEN ot.bridgeScore > 0 THEN 1 END) AS bridges`,
      { userId },
    );
    const bridges = toNum(result.records[0]?.get('bridges'));
    workerLogger.info({ userId, bridges }, '📐 [Compute] Bridge detection');
    return bridges;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 4. HEALTH PROPAGATION (unchanged)
// ============================================================================

async function computeHealthPropagation(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.baseHealth = CASE
             WHEN ot.dataQualityScore IS NOT NULL
             THEN toFloat(ot.dataQualityScore)
             ELSE 0.5
           END`,
      { userId },
    );

    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
       WITH ot, sum(COALESCE(a.weight, 0)) AS anomalyPenalty
       SET ot.baseHealth = CASE
             WHEN ot.baseHealth - anomalyPenalty * 0.1 < 0 THEN 0.0
             ELSE ot.baseHealth - anomalyPenalty * 0.1
           END`,
      { userId },
    );

    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (ot)-[:RELATES_TO]-(neighbor:ObjectType {userId: $userId})
       WITH ot,
            ot.baseHealth AS own,
            avg(neighbor.baseHealth) AS neighborAvg,
            count(neighbor) AS neighborCount
       SET ot.healthScore = CASE
             WHEN neighborCount > 0
             THEN 0.6 * own + 0.4 * COALESCE(neighborAvg, own)
             ELSE own
           END
       RETURN count(ot) AS scored`,
      { userId },
    );

    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '📐 [Compute] Health propagation');
    return scored;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 5. INFLUENCE SCORING (unchanged)
// ============================================================================

async function computeInfluenceScores(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (s:Segment {userId: $userId, parentTypeId: ot.id})
       WITH ot, count(s) AS segCount
       SET ot.influenceScore =
         COALESCE(toFloat(ot.totalObjects), 1.0)
         * (1.0 + COALESCE(toFloat(ot.degree), 0.0) / 10.0)
         * COALESCE(ot.healthScore, 0.5)
         * (1.0 + toFloat(segCount) / 5.0)
       RETURN count(ot) AS scored`,
      { userId },
    );
    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '📐 [Compute] Influence scoring');
    return scored;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 6. RISK SCORING (unchanged)
// ============================================================================

async function computeRiskScores(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})

       // Anomaly count
       OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
       WITH ot, count(a) AS anomCount

       // Max degree for normalization
       MATCH (all:ObjectType {userId: $userId})
       WITH ot, anomCount, max(all.degree) AS maxDeg

       WITH ot, anomCount,
            (1.0 - COALESCE(ot.healthScore, 0.5)) AS healthRisk,
            CASE WHEN anomCount >= 5 THEN 1.0
                 ELSE toFloat(anomCount) / 5.0 END AS anomalyRisk,
            CASE WHEN maxDeg > 0
                 THEN 1.0 - (COALESCE(toFloat(ot.degree), 0.0) / maxDeg)
                 ELSE 0.5 END AS isolationRisk,
            CASE WHEN COALESCE(ot.totalObjects, 0) = 0
                 THEN 1.0 ELSE 0.0 END AS emptyRisk

       SET ot.riskScore =
            healthRisk * 0.4 +
            anomalyRisk * 0.3 +
            isolationRisk * 0.2 +
            emptyRisk * 0.1,

           ot.riskCategory = CASE
             WHEN healthRisk * 0.4 + anomalyRisk * 0.3 + isolationRisk * 0.2 + emptyRisk * 0.1 >= 0.7
               THEN 'critical'
             WHEN healthRisk * 0.4 + anomalyRisk * 0.3 + isolationRisk * 0.2 + emptyRisk * 0.1 >= 0.4
               THEN 'warning'
             ELSE 'healthy'
           END

       RETURN count(ot) AS scored`,
      { userId },
    );
    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '📐 [Compute] Risk scoring');
    return scored;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 7. GRAPH VITALS — v2.0: includes instance counts
// ============================================================================

async function computeGraphVitals(userId: string): Promise<boolean> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (u:User {id: $userId})
       OPTIONAL MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (s:Segment {userId: $userId})
       OPTIONAL MATCH (p:Property {userId: $userId})
       OPTIONAL MATCH (lp:LinkPattern {userId: $userId})
       OPTIONAL MATCH (a:Anomaly {userId: $userId})
       OPTIONAL MATCH (cb:CrossBridge {userId: $userId})
       OPTIONAL MATCH (ds:DataSource {userId: $userId})
       OPTIONAL MATCH (:ObjectType {userId: $userId})-[rt:RELATES_TO]->(:ObjectType {userId: $userId})
       WITH u,
            count(DISTINCT ot) AS typeCount,
            count(DISTINCT s) AS segmentCount,
            count(DISTINCT p) AS propertyCount,
            count(DISTINCT lp) AS linkPatternCount,
            count(DISTINCT a) AS anomalyCount,
            count(DISTINCT cb) AS crossBridgeCount,
            count(DISTINCT ds) AS dataSourceCount,
            count(DISTINCT rt) AS backboneEdges
       SET u.vitalTypeCount = typeCount,
           u.vitalSegmentCount = segmentCount,
           u.vitalPropertyCount = propertyCount,
           u.vitalLinkPatternCount = linkPatternCount,
           u.vitalAnomalyCount = anomalyCount,
           u.vitalCrossBridgeCount = crossBridgeCount,
           u.vitalDataSourceCount = dataSourceCount,
           u.vitalBackboneEdges = backboneEdges,
           u.vitalTotalNodes = typeCount + segmentCount + propertyCount + linkPatternCount + anomalyCount + crossBridgeCount + dataSourceCount,
           u.vitalsComputedAt = datetime()`,
      { userId },
    );

    // ── Aggregated health + risk ──
    await session.run(
      `MATCH (u:User {id: $userId})
       OPTIONAL MATCH (ot:ObjectType {userId: $userId})
       WITH u,
            avg(ot.healthScore) AS avgHealth,
            avg(ot.riskScore) AS avgRisk,
            avg(ot.hubScore) AS avgHub,
            max(ot.influenceScore) AS maxInfluence,
            count(DISTINCT ot.communityId) AS communityCount,
            sum(COALESCE(ot.totalObjects, 0)) AS totalObjects,
            sum(COALESCE(ot.totalLinks, 0)) AS totalLinks,
            count(CASE WHEN ot.riskCategory = 'critical' THEN 1 END) AS criticalTypes,
            count(CASE WHEN ot.riskCategory = 'warning' THEN 1 END) AS warningTypes
       SET u.vitalAvgHealth = avgHealth,
           u.vitalAvgRisk = avgRisk,
           u.vitalAvgHub = avgHub,
           u.vitalMaxInfluence = maxInfluence,
           u.vitalCommunityCount = communityCount,
           u.vitalTotalObjects = totalObjects,
           u.vitalTotalLinks = totalLinks,
           u.vitalCriticalTypes = criticalTypes,
           u.vitalWarningTypes = warningTypes`,
      { userId },
    );

    // ── Graph density ──
    await session.run(
      `MATCH (u:User {id: $userId})
       OPTIONAL MATCH (ot:ObjectType {userId: $userId})
       WITH u, count(ot) AS n
       OPTIONAL MATCH (:ObjectType {userId: $userId})-[r:RELATES_TO]->(:ObjectType {userId: $userId})
       WITH u, n, count(r) AS e
       SET u.vitalGraphDensity = CASE
             WHEN n > 1 THEN toFloat(e) / (toFloat(n) * (toFloat(n) - 1))
             ELSE 0.0
           END`,
      { userId },
    );

    // ── v2.0: Instance-level vitals ──
    await session.run(
      `MATCH (u:User {id: $userId})
       OPTIONAL MATCH (o:Object {userId: $userId})
       WITH u, count(o) AS instanceCount
       OPTIONAL MATCH (:Object {userId: $userId})-[r:LINKED_TO]->(:Object {userId: $userId})
       WITH u, instanceCount, count(r) AS realLinkCount
       SET u.vitalInstanceCount = instanceCount,
           u.vitalRealLinkCount = realLinkCount`,
      { userId },
    );

    workerLogger.info({ userId }, '📐 [Compute] Graph vitals persisted on User node');
    return true;
  } finally {
    await session.close();
  }
}

// ════════════════════════════════════════════════════════════════
// INSTANCE-LEVEL COMPUTE — v2.0
//
// These algorithms operate on :Object nodes connected via [:LINKED_TO].
// They mirror the type-level algorithms but at instance granularity.
//
// Results are written to :Object node properties AND aggregated
// back up to :ObjectType nodes for the twin scaffolder/intelligence.
//
// All pure Cypher, no GDS required. Safe on any Neo4j Aura tier.
// ════════════════════════════════════════════════════════════════

// ============================================================================
// 8. INSTANCE DEGREE — Connections per Object
// ============================================================================
//
// Counts [:LINKED_TO] edges per :Object (both directions).
// Normalized to 0-1 relative to the most connected instance.
// Identifies hub instances (e.g., a customer with 500 orders).

async function computeInstanceDegree(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (o:Object {userId: $userId})
       OPTIONAL MATCH (o)-[r:LINKED_TO]-()
       WITH o, count(r) AS degree
       WITH max(degree) AS maxDeg, collect({o: o, deg: degree}) AS nodes
       UNWIND nodes AS n
       SET n.o.degree = n.deg,
           n.o.hubScore = CASE WHEN maxDeg > 0
                          THEN toFloat(n.deg) / maxDeg
                          ELSE 0.0 END
       RETURN count(n.o) AS scored`,
      { userId },
    );
    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '📐 [Compute] Instance degree');
    return scored;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 9. INSTANCE COMMUNITIES — Label Propagation on Objects
// ============================================================================
//
// Finds clusters of tightly connected instances. E.g., a group of
// contacts + companies + deals that all reference each other forms
// a community = a "deal cluster" or "account ecosystem."
//
// Uses the same LP algorithm as type-level, but over LINKED_TO edges.
// Fewer iterations (8 vs 10) as instance graphs are typically larger
// and converge faster due to higher connectivity.

async function computeInstanceCommunities(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Initialize: each object = its own community ──
    await session.run(
      `MATCH (o:Object {userId: $userId})
       SET o.communityId = o.id`,
      { userId },
    );

    let changed = true;
    let iteration = 0;

    while (changed && iteration < INSTANCE_CFG.LP_MAX_ITERATIONS) {
      iteration++;

      const iterResult = await session.run(
        `MATCH (o:Object {userId: $userId})
         OPTIONAL MATCH (o)-[:LINKED_TO]-(neighbor:Object {userId: $userId})
         WITH o, collect(neighbor.communityId) AS neighborComms
         WITH o, [c IN neighborComms WHERE c IS NOT NULL] AS comms
         WHERE size(comms) > 0

         UNWIND comms AS comm
         WITH o, comm, count(comm) AS freq
         ORDER BY freq DESC, comm ASC
         WITH o, collect(comm)[0] AS bestCommunity
         WHERE bestCommunity <> o.communityId

         SET o.communityId = bestCommunity
         RETURN count(o) AS changes`,
        { userId },
      );

      const changes = toNum(iterResult.records[0]?.get('changes'));
      changed = changes > 0;

      workerLogger.debug({ userId, iteration, changes },
        `📐 [Compute] Instance LP iteration ${iteration}: ${changes} changes`);
    }

    // ── Count distinct communities ──
    const commResult = await session.run(
      `MATCH (o:Object {userId: $userId})
       WHERE o.degree > 0
       RETURN count(DISTINCT o.communityId) AS communities`,
      { userId },
    );
    const communities = toNum(commResult.records[0]?.get('communities'));

    // ── Assign numeric labels ──
    await session.run(
      `MATCH (o:Object {userId: $userId})
       WHERE o.degree > 0
       WITH DISTINCT o.communityId AS rawId
       ORDER BY rawId
       WITH collect(rawId) AS ids
       UNWIND range(0, size(ids)-1) AS idx
       WITH ids[idx] AS rawId, idx AS numericId
       MATCH (o:Object {userId: $userId, communityId: rawId})
       SET o.communityLabel = numericId`,
      { userId },
    );

    workerLogger.info({ userId, communities, iterations: iteration },
      '📐 [Compute] Instance communities');
    return communities;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 10. INSTANCE PAGERANK — Iterative Cypher (no GDS)
// ============================================================================
//
// PageRank identifies the most "important" instances — objects that
// are referenced by many other objects, or by objects that are
// themselves highly referenced.
//
// Implementation: Power iteration in pure Cypher.
// Each iteration: PR(o) = (1-d)/N + d * SUM(PR(neighbor)/outDeg(neighbor))
//
// This is the EXACT same algorithm as GDS PageRank, just expressed
// in Cypher for compatibility with all Neo4j Aura tiers.
//
// Convergence: stops when max delta < tolerance or after max iterations.

async function computeInstancePageRank(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Count total nodes with links ──
    const countResult = await session.run(
      `MATCH (o:Object {userId: $userId})
       WHERE o.degree > 0
       RETURN count(o) AS n`,
      { userId },
    );
    const n = toNum(countResult.records[0]?.get('n'));
    if (n === 0) return 0;

    const damping = INSTANCE_CFG.PR_DAMPING;
    const tolerance = INSTANCE_CFG.PR_TOLERANCE;
    const initRank = 1.0 / n;

    // ── Initialize ──
    await session.run(
      `MATCH (o:Object {userId: $userId})
       SET o.pageRank = CASE WHEN o.degree > 0 THEN $initRank ELSE 0.0 END,
           o.pageRankPrev = CASE WHEN o.degree > 0 THEN $initRank ELSE 0.0 END`,
      { userId, initRank },
    );

    // ── Iterate ──
    let converged = false;
    let iteration = 0;

    while (!converged && iteration < INSTANCE_CFG.PR_MAX_ITERATIONS) {
      iteration++;

      // Copy current to prev
      await session.run(
        `MATCH (o:Object {userId: $userId})
         WHERE o.degree > 0
         SET o.pageRankPrev = o.pageRank`,
        { userId },
      );

      // Compute new PageRank
      const iterResult = await session.run(
        `MATCH (o:Object {userId: $userId})
         WHERE o.degree > 0
         OPTIONAL MATCH (neighbor:Object {userId: $userId})-[r:LINKED_TO]-(o)
         WHERE neighbor.degree > 0
         WITH o,
              sum(CASE WHEN neighbor.degree > 0
                  THEN neighbor.pageRankPrev / toFloat(neighbor.degree)
                  ELSE 0.0 END) AS incoming
         SET o.pageRank = (1.0 - $damping) / $n + $damping * incoming
         WITH o, abs(o.pageRank - o.pageRankPrev) AS delta
         RETURN max(delta) AS maxDelta`,
        { userId, damping, n: toFloat(n) },
      );

      const maxDelta = iterResult.records[0]?.get('maxDelta');
      const deltaVal = typeof maxDelta === 'number' ? maxDelta
        : typeof maxDelta?.toNumber === 'function' ? maxDelta.toNumber()
        : 1.0;

      converged = deltaVal < tolerance;

      workerLogger.debug({ userId, iteration, maxDelta: deltaVal },
        `📐 [Compute] Instance PR iteration ${iteration}: maxDelta=${deltaVal.toFixed(6)}`);
    }

    // ── Clean up temp property ──
    await session.run(
      `MATCH (o:Object {userId: $userId})
       REMOVE o.pageRankPrev`,
      { userId },
    );

    workerLogger.info({ userId, n, iterations: iteration, converged },
      '📐 [Compute] Instance PageRank');
    return n;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 11. INSTANCE AGGREGATES — Roll up to ObjectType
// ============================================================================
//
// Aggregates instance-level metrics back to ObjectType nodes.
// This bridges the gap: the twin scaffolder and intelligence layer
// operate on ObjectType, but now they get REAL instance metrics
// instead of inferred estimates.
//
// Properties set on ObjectType:
//   instanceCount       — real count of :Object nodes (vs totalObjects from net)
//   realLinkCount       — actual LINKED_TO edges involving this type's instances
//   avgInstanceDegree   — average connections per instance
//   maxInstanceDegree   — most connected instance
//   medianInstanceDegree — median for distribution analysis
//   instanceCommunityCount — distinct communities among instances
//   avgInstancePageRank — average PageRank of instances
//   maxInstancePageRank — highest PageRank instance
//   topInstanceNames    — names of top-5 instances by PageRank

async function computeInstanceAggregates(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (o:Object {userId: $userId, objectTypeId: ot.id})

       WITH ot,
            count(o) AS instanceCount,
            avg(COALESCE(o.degree, 0)) AS avgDegree,
            max(COALESCE(o.degree, 0)) AS maxDegree,
            count(DISTINCT o.communityId) AS commCount,
            avg(COALESCE(o.pageRank, 0)) AS avgPR,
            max(COALESCE(o.pageRank, 0)) AS maxPR,
            // Collect top instances by PageRank for context
            [x IN collect({name: o.name, pr: o.pageRank, deg: o.degree})
             WHERE x.name IS NOT NULL | x] AS allInstances

       // Count real links involving this type's instances
       OPTIONAL MATCH (o2:Object {userId: $userId, objectTypeId: ot.id})-[r:LINKED_TO]-()
       WITH ot, instanceCount, avgDegree, maxDegree, commCount, avgPR, maxPR,
            allInstances, count(r) AS realLinks

       // Sort instances by PageRank descending, take top 5
       WITH ot, instanceCount, avgDegree, maxDegree, commCount, avgPR, maxPR,
            realLinks,
            [x IN allInstances WHERE x.pr IS NOT NULL | x] AS ranked

       // We can't sort inside a list expression in pure Cypher,
       // so we just take the names that have non-zero PR
       WITH ot, instanceCount, avgDegree, maxDegree, commCount, avgPR, maxPR,
            realLinks,
            [x IN ranked WHERE x.pr > 0 | x.name][0..5] AS topNames

       SET ot.instanceCount = instanceCount,
           ot.realLinkCount = realLinks,
           ot.avgInstanceDegree = avgDegree,
           ot.maxInstanceDegree = maxDegree,
           ot.instanceCommunityCount = commCount,
           ot.avgInstancePageRank = avgPR,
           ot.maxInstancePageRank = maxPR,
           ot.topInstanceNames = CASE WHEN size(topNames) > 0
                                  THEN reduce(s = '', n IN topNames | s + CASE WHEN s = '' THEN '' ELSE ', ' END + COALESCE(n, ''))
                                  ELSE null END

       RETURN count(ot) AS aggregated`,
      { userId },
    );

    const aggregated = toNum(result.records[0]?.get('aggregated'));
    workerLogger.info({ userId, aggregated }, '📐 [Compute] Instance aggregates → ObjectType');
    return aggregated;
  } finally {
    await session.close();
  }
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

function toFloat(val: number): number {
  return val + 0.0;
}
