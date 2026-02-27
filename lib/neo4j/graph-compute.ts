// lib/neo4j/graph-compute.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Compute Engine v1.0 — Core Metrics & Algorithms
// ═══════════════════════════════════════════════════════════════════
//
// Pure Cypher algorithms that compute properties directly on Neo4j
// nodes. No AI, no GDS plugin, no external dependencies.
// Compatible with any Neo4j Aura tier.
//
// ALGORITHMS:
//
//   1. Degree Centrality       → hubScore on :ObjectType
//   2. Community Detection     → communityId on :ObjectType (Label Propagation)
//   3. Bridge Detection        → bridgeScore on :ObjectType
//   4. Health Propagation      → healthScore on :ObjectType (weighted cascade)
//   5. Influence Scoring       → influenceScore on :ObjectType
//   6. Risk Scoring            → riskScore on :ObjectType
//   7. Graph Vitals            → global metrics on :User node
//
// All computed properties are written directly to nodes.
// Subsequent queries can filter/sort by these properties natively.
//
// USAGE:
//   await computeAllMetrics(userId);  // runs all 7 in sequence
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
  durationMs: number;
}

// ============================================================================
// MAIN ENTRY: RUN ALL METRICS
// ============================================================================

export async function computeAllMetrics(userId: string): Promise<ComputeResult> {
  const t0 = Date.now();
  const result: ComputeResult = {
    degreeCentrality: 0, communities: 0, bridges: 0,
    healthPropagation: 0, influenceScored: 0, riskScored: 0,
    graphVitals: false, durationMs: 0,
  };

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

  // ── 7. Graph Vitals ──
  result.graphVitals = await computeGraphVitals(userId);

  result.durationMs = Date.now() - t0;
  workerLogger.info({ userId, ...result }, '📐 [Compute] All metrics computed');
  return result;
}

// ============================================================================
// 1. DEGREE CENTRALITY
// ============================================================================
//
// Counts ALL connections per ObjectType (backbone + extracted layer).
// Normalized to 0-1 range relative to the most connected node.
//
// hubScore: How central is this type in the overall graph?
// A type with many segments, link patterns, cross-bridges, and
// RELATES_TO connections scores high.

async function computeDegreeCentrality(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // Count all relationships touching each ObjectType
    // This includes: OWNS, RELATES_TO, SEGMENT_OF, PROPERTY_OF,
    // LINKS, ANOMALY_IN, BRIDGES, FEEDS, REPRESENTS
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
// 2. COMMUNITY DETECTION — Label Propagation (Pure Cypher)
// ============================================================================
//
// Iterative Label Propagation implemented in pure Cypher.
// Each ObjectType starts with its own id as communityId.
// Each iteration, every node adopts the most frequent communityId
// among its neighbors (weighted by relationship strength).
// Converges when no more changes happen, or after MAX_ITERATIONS.
//
// This is the same algorithm used by Neo4j GDS, implemented without GDS.
//
// Communities are detected across the FULL graph topology:
// ObjectType-to-ObjectType via RELATES_TO, and via shared extracted
// nodes (two types connected to the same CrossBridge or LinkPattern
// end up in the same community).

const LP_MAX_ITERATIONS = 10;

async function computeCommunities(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Initialize: each node = its own community ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.communityId = ot.id`,
      { userId },
    );

    // ── Iterate Label Propagation ──
    let changed = true;
    let iteration = 0;

    while (changed && iteration < LP_MAX_ITERATIONS) {
      iteration++;

      // For each ObjectType, find the most common communityId
      // among its RELATES_TO neighbors and shared-node neighbors.
      //
      // Neighbor via RELATES_TO (direct backbone link)
      // Neighbor via shared extracted nodes:
      //   (ot1)<-[:LINKS]-(lp)-[:LINKS]->(ot2) = same LinkPattern
      //   (ot1)<-[:BRIDGES]-(cb)-[:BRIDGES]->(ot2) = same CrossBridge
      //
      // We collect all neighbor communityIds, count occurrences,
      // and pick the most frequent. On tie, pick lexicographically smallest
      // (deterministic convergence).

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

         // Collect all neighbor community IDs
         WITH ot,
              collect(neighbor.communityId) +
              collect(lp_neighbor.communityId) +
              collect(cb_neighbor.communityId) AS allNeighborCommunities

         // Filter nulls and empty
         WITH ot, [c IN allNeighborCommunities WHERE c IS NOT NULL] AS communities
         WHERE size(communities) > 0

         // Find most frequent community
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

    // ── Count distinct communities ──
    const commResult = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN count(DISTINCT ot.communityId) AS communities`,
      { userId },
    );
    const communities = toNum(commResult.records[0]?.get('communities'));

    // ── Assign numeric community labels (0, 1, 2...) for cleaner queries ──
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
// 3. BRIDGE DETECTION
// ============================================================================
//
// Bridges are nodes that connect different communities.
// bridgeScore = (number of distinct neighbor communities - 1) / (total communities - 1)
//
// A node that connects to 3 out of 4 communities is a strong bridge (0.67).
// A node whose neighbors are all in the same community is not a bridge (0.0).
//
// Bridge detection runs AFTER community detection.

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
// 4. HEALTH PROPAGATION
// ============================================================================
//
// Base health = dataQualityScore from population analysis (0-1).
// Propagated health considers neighbors' health with decay.
//
// Formula:
//   healthScore = 0.6 * ownHealth + 0.4 * avg(neighborHealth)
//
// Where neighborHealth considers:
//   - Connected ObjectTypes (via RELATES_TO)
//   - Anomaly penalty: each anomaly reduces health by its weight
//
// This creates "health clusters" — if one type has bad data quality,
// connected types' health scores drop too.

async function computeHealthPropagation(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Base health from dataQualityScore ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.baseHealth = CASE
             WHEN ot.dataQualityScore IS NOT NULL
             THEN toFloat(ot.dataQualityScore)
             ELSE 0.5
           END`,
      { userId },
    );

    // ── Anomaly penalty: reduce health by anomaly severity ──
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

    // ── Propagate: own health + neighbor influence ──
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
// 5. INFLUENCE SCORING
// ============================================================================
//
// Measures how much impact a type has across the workspace.
//
// influenceScore = objectCount × (1 + degree/10) × healthScore × (1 + segmentCount/5)
//
// Types with many objects, many connections, good health, and
// rich segmentation are the most influential.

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
// 6. RISK SCORING
// ============================================================================
//
// Identifies types at risk based on multiple signals:
//   - Low health score (data quality issues)
//   - High anomaly count
//   - Low connectivity (isolated types are risky)
//   - Zero objects (empty types)
//
// riskScore = (1 - healthScore) * 0.4
//           + anomalyFactor * 0.3
//           + isolationFactor * 0.2
//           + emptyFactor * 0.1
//
// Result: 0 (no risk) to 1 (critical risk)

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
            // Health component (inverted: low health = high risk)
            (1.0 - COALESCE(ot.healthScore, 0.5)) AS healthRisk,
            // Anomaly component (normalized, cap at 1.0)
            CASE WHEN anomCount >= 5 THEN 1.0
                 ELSE toFloat(anomCount) / 5.0 END AS anomalyRisk,
            // Isolation component (low degree = high isolation risk)
            CASE WHEN maxDeg > 0
                 THEN 1.0 - (COALESCE(toFloat(ot.degree), 0.0) / maxDeg)
                 ELSE 0.5 END AS isolationRisk,
            // Empty type component
            CASE WHEN COALESCE(ot.totalObjects, 0) = 0
                 THEN 1.0 ELSE 0.0 END AS emptyRisk

       SET ot.riskScore =
            healthRisk * 0.4 +
            anomalyRisk * 0.3 +
            isolationRisk * 0.2 +
            emptyRisk * 0.1,

           // Risk category for fast filtering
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
// 7. GRAPH VITALS — Global metrics persisted on User node
// ============================================================================
//
// Aggregates all computed metrics into a summary on the User node.
// This powers the dashboard: "your digital twin at a glance."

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

    // ── Graph density: edges / (nodes * (nodes - 1)) ──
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

    workerLogger.info({ userId }, '📐 [Compute] Graph vitals persisted on User node');
    return true;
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