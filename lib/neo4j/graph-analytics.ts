// lib/neo4j/graph-analytics.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Analytics Engine v3.0 — GDS-READY + INSTANCE-AWARE
// ═══════════════════════════════════════════════════════════════════
//
// v3.0 CHANGES (from v2.0):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - Anomaly Contagion (step 5): now also propagates via REAL_LINK
//     edges between ObjectTypes. Real links carry HIGHER weight than
//     inferred RELATES_TO (1.0 vs 0.5 decay) because data actually
//     flows through them.
//
//   - Similarity (step 6): REAL_LINK between ObjectTypes is a strong
//     similarity signal (0.4 weight) alongside property Jaccard and
//     CrossBridge. Types with actual instance-level connections are
//     fundamentally related.
//
//   - Dependency Chains (step 7): Critical path computation now
//     traverses REAL_LINK in addition to RELATES_TO. Real links
//     represent confirmed data flow, not just inferred.
//
//   - On-demand functions: simulateCascadeImpact and findShortestPath
//     now traverse both RELATES_TO and REAL_LINK for more accurate
//     path finding across the real twin graph.
//
// UNCHANGED:
//   - Steps 1-4 (PageRank, Clustering, Structural Holes, Flow Depth)
//     — these operate on RELATES_TO topology which is correct
//   - GDS detection and fallback strategy
//   - Session reuse pattern
//   - All type definitions and public API
//   - getCommunityReport
//
// v2.0 (retained): GDS-ready, bounded similarity, session reuse
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';
import type { Session } from 'neo4j-driver';

// ============================================================================
// TYPES
// ============================================================================

export interface AnalyticsResult {
  algorithm: string;
  nodesProcessed: number;
  edgesCreated?: number;
  durationMs: number;
  details?: Record<string, any>;
}

// ============================================================================
// GDS DETECTION (unchanged)
// ============================================================================

let gdsAvailable: boolean | null = null;

async function isGdsAvailable(): Promise<boolean> {
  if (gdsAvailable !== null) return gdsAvailable;

  if (process.env.NEO4J_GDS_AVAILABLE === 'true') {
    gdsAvailable = true;
    return true;
  }
  if (process.env.NEO4J_GDS_AVAILABLE === 'false') {
    gdsAvailable = false;
    return false;
  }

  const session = getNeo4jSession('READ');
  try {
    await session.run('RETURN gds.version() AS v');
    gdsAvailable = true;
    workerLogger.info('🔬 [Analytics] GDS detected — using native algorithms');
  } catch {
    gdsAvailable = false;
    workerLogger.info('🔬 [Analytics] GDS not available — using optimized Cypher fallback');
  } finally {
    await session.close();
  }
  return gdsAvailable;
}

// ============================================================================
// MAIN: RUN ALL (unchanged orchestration)
// ============================================================================

export async function computeAllAnalytics(userId: string): Promise<AnalyticsResult[]> {
  const results: AnalyticsResult[] = [];
  const useGds = await isGdsAvailable();

  const session = getNeo4jSession('WRITE');
  try {
    results.push(await computePageRank(userId, session, useGds));
    results.push(await computeClusteringCoefficient(userId, session));
    results.push(await computeStructuralHoles(userId, session));
    results.push(await computeDataFlowDepth(userId, session));
    results.push(await computeAnomalyContagion(userId, session));
    results.push(await computeSimilarityEdges(userId, session));
    results.push(await computeDependencyChains(userId, session));
  } finally {
    await session.close();
  }

  workerLogger.info({ userId, algorithms: results.length, gds: useGds },
    '🔬 [Analytics] All analytics computed');
  return results;
}

// ============================================================================
// 1. PAGERANK (unchanged)
// ============================================================================

const PR_DAMPING = 0.85;
const PR_MAX_ITER = 20;
const PR_TOLERANCE = 0.001;

async function computePageRank(
  userId: string, session: Session, useGds: boolean,
): Promise<AnalyticsResult> {
  const t0 = Date.now();

  const countResult = await session.run(
    `MATCH (ot:ObjectType {userId: $userId}) RETURN count(ot) AS n`,
    { userId },
  );
  const n = toNum(countResult.records[0]?.get('n'));
  if (n === 0) return { algorithm: 'pageRank', nodesProcessed: 0, durationMs: Date.now() - t0 };

  if (useGds) {
    try {
      await session.run(
        `CALL gds.graph.project.cypher(
           'pr_${userId}',
           'MATCH (n:ObjectType {userId: "${userId}"}) RETURN id(n) AS id',
           'MATCH (a:ObjectType {userId: "${userId}"})-[:RELATES_TO]->(b:ObjectType {userId: "${userId}"}) RETURN id(a) AS source, id(b) AS target'
         )`,
        {},
      );

      await session.run(
        `CALL gds.pageRank.write('pr_${userId}', {
           writeProperty: 'pageRank',
           dampingFactor: ${PR_DAMPING},
           maxIterations: ${PR_MAX_ITER},
           tolerance: ${PR_TOLERANCE}
         })`,
        {},
      );

      await session.run(
        `MATCH (ot:ObjectType {userId: $userId})
         WITH max(ot.pageRank) AS maxPR
         MATCH (ot:ObjectType {userId: $userId})
         SET ot.pageRank = CASE WHEN maxPR > 0 THEN ot.pageRank / maxPR ELSE 0.0 END`,
        { userId },
      );

      await session.run(`CALL gds.graph.drop('pr_${userId}', false)`, {});

      return { algorithm: 'pageRank', nodesProcessed: n, durationMs: Date.now() - t0, details: { method: 'gds' } };
    } catch (err: any) {
      workerLogger.warn({ err: err.message }, '⚠️ [Analytics] GDS PageRank failed, falling back to Cypher');
    }
  }

  // Cypher fallback
  const initRank = 1.0 / n;
  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     SET ot.pageRank = $initRank, ot.pageRankPrev = 0.0`,
    { userId, initRank },
  );

  let converged = false;
  let iteration = 0;

  while (!converged && iteration < PR_MAX_ITER) {
    iteration++;

    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.pageRankPrev = ot.pageRank`,
      { userId },
    );

    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       OPTIONAL MATCH (neighbor:ObjectType {userId: $userId})-[:RELATES_TO]->(ot)
       OPTIONAL MATCH (neighbor)-[:RELATES_TO]->(anyOut:ObjectType {userId: $userId})
       WITH ot, neighbor, count(DISTINCT anyOut) AS outDeg
       WITH ot, sum(CASE
         WHEN neighbor IS NOT NULL AND outDeg > 0
         THEN neighbor.pageRankPrev / toFloat(outDeg)
         ELSE 0
       END) AS inboundSum
       SET ot.pageRank = (1.0 - $damping) / $n + $damping * inboundSum`,
      { userId, damping: PR_DAMPING, n },
    );

    const diffResult = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN max(abs(ot.pageRank - ot.pageRankPrev)) AS maxDiff`,
      { userId },
    );
    const maxDiff = toNum(diffResult.records[0]?.get('maxDiff'));
    converged = maxDiff < PR_TOLERANCE;
  }

  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH max(ot.pageRank) AS maxPR
     MATCH (ot:ObjectType {userId: $userId})
     SET ot.pageRank = CASE WHEN maxPR > 0 THEN ot.pageRank / maxPR ELSE 0.0 END
     REMOVE ot.pageRankPrev`,
    { userId },
  );

  return {
    algorithm: 'pageRank', nodesProcessed: n, durationMs: Date.now() - t0,
    details: { iterations: iteration, converged, method: 'cypher' },
  };
}

// ============================================================================
// 2. CLUSTERING COEFFICIENT (unchanged)
// ============================================================================

async function computeClusteringCoefficient(userId: string, session: Session): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const result = await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     OPTIONAL MATCH (ot)-[:RELATES_TO]-(neighbor:ObjectType {userId: $userId})
     WITH ot, collect(DISTINCT neighbor) AS neighbors, count(DISTINCT neighbor) AS deg
     UNWIND neighbors AS n1
     UNWIND neighbors AS n2
     WITH ot, deg, n1, n2, neighbors
     WHERE id(n1) < id(n2)
     OPTIONAL MATCH (n1)-[:RELATES_TO]-(n2)
     WITH ot, deg, count(CASE WHEN n1 IS NOT NULL AND n2 IS NOT NULL THEN 1 END) AS triangles
     SET ot.clusteringCoeff = CASE
           WHEN deg >= 2
           THEN 2.0 * toFloat(triangles) / (toFloat(deg) * (toFloat(deg) - 1.0))
           ELSE 0.0
         END
     RETURN count(ot) AS scored`,
    { userId },
  );
  const scored = toNum(result.records[0]?.get('scored'));
  return { algorithm: 'clusteringCoefficient', nodesProcessed: scored, durationMs: Date.now() - t0 };
}

// ============================================================================
// 3. STRUCTURAL HOLES (unchanged)
// ============================================================================

async function computeStructuralHoles(userId: string, session: Session): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const result = await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     SET ot.structuralHoleScore =
       COALESCE(ot.bridgeScore, 0.0) * (1.0 - COALESCE(ot.clusteringCoeff, 0.0))
     RETURN count(ot) AS scored`,
    { userId },
  );
  const scored = toNum(result.records[0]?.get('scored'));
  return { algorithm: 'structuralHoles', nodesProcessed: scored, durationMs: Date.now() - t0 };
}

// ============================================================================
// 4. DATA FLOW DEPTH (unchanged)
// ============================================================================

async function computeDataFlowDepth(userId: string, session: Session): Promise<AnalyticsResult> {
  const t0 = Date.now();

  const result = await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     OPTIONAL MATCH (ot)<-[:RELATES_TO]-(inbound:ObjectType {userId: $userId})
     WITH ot, count(DISTINCT inbound) AS inDeg
     OPTIONAL MATCH (ot)-[:RELATES_TO]->(outbound:ObjectType {userId: $userId})
     WITH ot, inDeg, count(DISTINCT outbound) AS outDeg
     OPTIONAL MATCH (ds:DataSource {userId: $userId, parentTypeId: ot.id})
     WITH ot, inDeg, outDeg, count(ds) AS hasDatasource
     SET ot.inboundDegree = inDeg,
         ot.outboundDegree = outDeg,
         ot.flowRole = CASE
           WHEN inDeg = 0 AND outDeg > 0 THEN 'source'
           WHEN inDeg > 0 AND outDeg = 0 THEN 'sink'
           WHEN inDeg > 0 AND outDeg > 0 THEN 'transform'
           ELSE 'isolated'
         END
     RETURN count(ot) AS scored`,
    { userId },
  );

  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     SET ot.flowDepth = CASE WHEN ot.flowRole = 'source' THEN 0 ELSE -1 END`,
    { userId },
  );

  let changed = true;
  let depth = 0;
  const maxDepth = 20;

  while (changed && depth < maxDepth) {
    depth++;
    const iterResult = await session.run(
      `MATCH (src:ObjectType {userId: $userId, flowDepth: $currentDepth})
       -[:RELATES_TO]->(tgt:ObjectType {userId: $userId})
       WHERE tgt.flowDepth = -1
       SET tgt.flowDepth = $nextDepth
       RETURN count(tgt) AS updated`,
      { userId, currentDepth: depth - 1, nextDepth: depth },
    );
    changed = toNum(iterResult.records[0]?.get('updated')) > 0;
  }

  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.flowDepth = -1
     SET ot.flowDepth = $fallback`,
    { userId, fallback: depth },
  );

  const scored = toNum(result.records[0]?.get('scored'));
  return { algorithm: 'dataFlowDepth', nodesProcessed: scored, durationMs: Date.now() - t0, details: { maxDepth: depth } };
}

// ============================================================================
// 5. ANOMALY CONTAGION — v3.0: +REAL_LINK propagation
//
// v2.0: Propagated anomaly weight via RELATES_TO (inferred edges).
// v3.0: ALSO propagates via REAL_LINK edges between ObjectTypes.
//       REAL_LINK contagion uses LOWER decay (0.7 vs 0.5) because
//       real data connections transmit data quality issues more
//       reliably than inferred schema connections.
//
// Formula:
//   contagionRisk = ownAnomalyWeight
//     + hop1_relates_to * 0.5     (inferred, less certain)
//     + hop1_real_link * 0.7      (real data, more certain)
//     + hop2_relates_to * 0.25    (2-hop inferred)
// ============================================================================

const CONTAGION_DECAY_INFERRED = 0.5;
const CONTAGION_DECAY_REAL = 0.7;

async function computeAnomalyContagion(userId: string, session: Session): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const result = await session.run(
    `MATCH (ot:ObjectType {userId: $userId})

     // Own anomaly weight
     OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
     WITH ot, sum(COALESCE(a.weight, 0)) AS ownAnomalyWeight

     // Hop-1 via RELATES_TO (inferred)
     OPTIONAL MATCH (ot)-[:RELATES_TO]-(n1:ObjectType {userId: $userId})
     OPTIONAL MATCH (a1:Anomaly {userId: $userId, parentTypeId: n1.id})
     WITH ot, ownAnomalyWeight,
          sum(COALESCE(a1.weight, 0)) * $decayInferred AS hop1InferredWeight

     // Hop-1 via REAL_LINK (real data connections — higher weight)
     OPTIONAL MATCH (ot)-[:REAL_LINK]-(n1r:ObjectType {userId: $userId})
     OPTIONAL MATCH (a1r:Anomaly {userId: $userId, parentTypeId: n1r.id})
     WITH ot, ownAnomalyWeight, hop1InferredWeight,
          sum(COALESCE(a1r.weight, 0)) * $decayReal AS hop1RealWeight

     // Hop-2 via RELATES_TO (inferred, 2 hops = squared decay)
     OPTIONAL MATCH (ot)-[:RELATES_TO]-(:ObjectType {userId: $userId})-[:RELATES_TO]-(n2:ObjectType {userId: $userId})
     WHERE n2 <> ot
     OPTIONAL MATCH (a2:Anomaly {userId: $userId, parentTypeId: n2.id})
     WITH ot, ownAnomalyWeight, hop1InferredWeight, hop1RealWeight,
          sum(COALESCE(a2.weight, 0)) * $decayInferredSq AS hop2Weight

     SET ot.contagionRisk = ownAnomalyWeight + hop1InferredWeight + hop1RealWeight + hop2Weight,
         ot.ownAnomalyWeight = ownAnomalyWeight
     RETURN count(ot) AS scored`,
    {
      userId,
      decayInferred: CONTAGION_DECAY_INFERRED,
      decayReal: CONTAGION_DECAY_REAL,
      decayInferredSq: CONTAGION_DECAY_INFERRED * CONTAGION_DECAY_INFERRED,
    },
  );
  const scored = toNum(result.records[0]?.get('scored'));
  return { algorithm: 'anomalyContagion', nodesProcessed: scored, durationMs: Date.now() - t0 };
}

// ============================================================================
// 6. SIMILARITY — v3.0: +REAL_LINK signal
//
// v2.0: Similarity based on property Jaccard + CrossBridge + community.
// v3.0: REAL_LINK between ObjectTypes is a powerful similarity signal.
//       If instances of type A actually link to instances of type B,
//       they are fundamentally related (0.4 weight — strongest signal).
//       Also adds REAL_LINK as a candidate pair source.
// ============================================================================

const SIMILARITY_THRESHOLD = 0.2;

async function computeSimilarityEdges(userId: string, session: Session): Promise<AnalyticsResult> {
  const t0 = Date.now();

  // Clear old
  await session.run(
    `MATCH (:ObjectType {userId: $userId})-[r:SIMILAR_TO]->(:ObjectType {userId: $userId})
     DELETE r`,
    { userId },
  );

  const result = await session.run(
    `// Candidate pairs: same community OR CrossBridge OR REAL_LINK
     MATCH (ot1:ObjectType {userId: $userId})
     MATCH (ot2:ObjectType {userId: $userId})
     WHERE id(ot1) < id(ot2)
       AND (
         // Same community
         (ot1.communityId IS NOT NULL AND ot1.communityId = ot2.communityId)
         OR
         // Shared CrossBridge
         EXISTS {
           MATCH (ot1)<-[:BRIDGES]-(cb:CrossBridge {userId: $userId})-[:BRIDGES]->(ot2)
         }
         OR
         // v3.0: Real link between their instances
         EXISTS {
           MATCH (ot1)-[:REAL_LINK]-(ot2)
         }
       )

     // Properties of ot1
     OPTIONAL MATCH (p1:Property {userId: $userId, parentTypeId: ot1.id})
     WITH ot1, ot2, collect(DISTINCT p1.name) AS props1

     // Properties of ot2
     OPTIONAL MATCH (p2:Property {userId: $userId, parentTypeId: ot2.id})
     WITH ot1, ot2, props1, collect(DISTINCT p2.name) AS props2

     // Shared CrossBridges count
     OPTIONAL MATCH (ot1)<-[:BRIDGES]-(cb:CrossBridge {userId: $userId})-[:BRIDGES]->(ot2)
     WITH ot1, ot2, props1, props2, count(cb) AS sharedBridges

     // v3.0: Real link signal
     OPTIONAL MATCH (ot1)-[rl:REAL_LINK]-(ot2)
     WITH ot1, ot2, props1, props2, sharedBridges,
          CASE WHEN rl IS NOT NULL THEN 0.4 ELSE 0.0 END AS realLinkBonus

     // Jaccard on properties
     WITH ot1, ot2, props1, props2, sharedBridges, realLinkBonus,
          [p IN props1 WHERE p IN props2] AS shared,
          props1 + [p IN props2 WHERE NOT p IN props1] AS allProps

     WITH ot1, ot2,
          CASE WHEN size(allProps) > 0
               THEN toFloat(size(shared)) / size(allProps)
               ELSE 0.0 END AS propSimilarity,
          sharedBridges,
          realLinkBonus,
          CASE WHEN ot1.communityId = ot2.communityId THEN 0.1 ELSE 0.0 END AS communityBonus

     WITH ot1, ot2,
          propSimilarity * 0.4
          + (CASE WHEN sharedBridges > 0 THEN 0.2 ELSE 0.0 END)
          + communityBonus
          + realLinkBonus AS similarity

     WHERE similarity >= $threshold

     CREATE (ot1)-[:SIMILAR_TO {
       similarity: similarity,
       userId: $userId,
       computedAt: datetime()
     }]->(ot2)

     RETURN count(*) AS edgesCreated`,
    { userId, threshold: SIMILARITY_THRESHOLD },
  );

  const edgesCreated = toNum(result.records[0]?.get('edgesCreated'));
  return { algorithm: 'similarity', nodesProcessed: 0, edgesCreated, durationMs: Date.now() - t0 };
}

// ============================================================================
// 7. DEPENDENCY CHAINS — v3.0: +REAL_LINK traversal
//
// v2.0: Only traversed RELATES_TO for chain length and critical path.
// v3.0: Also traverses REAL_LINK. Real links represent confirmed data
//       flow (instances actually reference each other), so they're
//       equally valid for dependency chain analysis.
// ============================================================================

async function computeDependencyChains(userId: string, session: Session): Promise<AnalyticsResult> {
  const t0 = Date.now();

  await session.run(
    `MATCH (:ObjectType {userId: $userId})-[r:CRITICAL_PATH]->(:ObjectType {userId: $userId})
     DELETE r`,
    { userId },
  );

  // v3.0: chainLength traverses both RELATES_TO and REAL_LINK
  const result = await session.run(
    `MATCH (source:ObjectType {userId: $userId})
     WHERE NOT ()-[:RELATES_TO]->(source)
       AND NOT ()-[:REAL_LINK]->(source)
     MATCH path = (source)-[:RELATES_TO|REAL_LINK*1..10]->(target:ObjectType {userId: $userId})
     WHERE target <> source
     WITH target, max(length(path)) AS maxChain
     SET target.chainLength = maxChain
     RETURN count(target) AS scored`,
    { userId },
  );

  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE NOT ()-[:RELATES_TO]->(ot)
       AND NOT ()-[:REAL_LINK]->(ot)
     SET ot.chainLength = 0`,
    { userId },
  );

  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.chainLength IS NULL
     SET ot.chainLength = 0`,
    { userId },
  );

  // v3.0: Critical path traverses both edge types
  await session.run(
    `MATCH (ot:ObjectType {userId: $userId})
     WITH max(ot.chainLength) AS maxChain
     WHERE maxChain > 0
     MATCH path = (source:ObjectType {userId: $userId})
           -[:RELATES_TO|REAL_LINK*]->(target:ObjectType {userId: $userId, chainLength: maxChain})
     WHERE NOT ()-[:RELATES_TO]->(source)
       AND NOT ()-[:REAL_LINK]->(source)
       AND length(path) = maxChain
     WITH relationships(path) AS rels
     LIMIT 1
     UNWIND rels AS r
     WITH startNode(r) AS a, endNode(r) AS b
     CREATE (a)-[:CRITICAL_PATH {computedAt: datetime()}]->(b)`,
    { userId },
  );

  const scored = toNum(result.records[0]?.get('scored'));
  return { algorithm: 'dependencyChains', nodesProcessed: scored, durationMs: Date.now() - t0 };
}

// ============================================================================
// ON-DEMAND FUNCTIONS — v3.0: traverse REAL_LINK alongside RELATES_TO
// ============================================================================

export async function simulateCascadeImpact(
  userId: string, sourceTypeId: string, maxHops: number = 5,
): Promise<Array<{ typeId: string; typeName: string; hop: number; impact: number }>> {
  const clampedHops = Math.min(maxHops, 10);
  // v3.0: traverse both RELATES_TO and REAL_LINK
  const results = await neo4jQuery<any>(
    `MATCH (source:ObjectType {id: $sourceTypeId, userId: $userId})
     MATCH path = (source)-[:RELATES_TO|REAL_LINK*1..${clampedHops}]-(reached:ObjectType {userId: $userId})
     WHERE reached <> source
     WITH reached, min(length(path)) AS shortestHop
     WITH reached, shortestHop, 1.0 / (2.0 * shortestHop) AS impact
     RETURN reached.id AS typeId, reached.name AS typeName, shortestHop AS hop, impact
     ORDER BY impact DESC`,
    { userId, sourceTypeId },
    'READ',
  );
  return results.map(r => ({ typeId: r.typeId, typeName: r.typeName, hop: toNum(r.hop), impact: toNum(r.impact) }));
}

export async function findShortestPath(
  userId: string, fromTypeId: string, toTypeId: string,
): Promise<Array<{ nodeId: string; nodeName: string; step: number }>> {
  // v3.0: traverse both RELATES_TO and REAL_LINK
  const results = await neo4jQuery<any>(
    `MATCH (from:ObjectType {id: $fromId, userId: $userId})
     MATCH (to:ObjectType {id: $toId, userId: $userId})
     MATCH path = shortestPath((from)-[:RELATES_TO|REAL_LINK*..10]-(to))
     WITH nodes(path) AS pathNodes
     UNWIND range(0, size(pathNodes)-1) AS idx
     WITH pathNodes[idx] AS node, idx AS step
     WHERE node:ObjectType
     RETURN node.id AS nodeId, node.name AS nodeName, step
     ORDER BY step`,
    { fromId: fromTypeId, toId: toTypeId, userId },
    'READ',
  );
  return results.map(r => ({ nodeId: r.nodeId, nodeName: r.nodeName, step: toNum(r.step) }));
}

export async function getCommunityReport(
  userId: string, communityId: string,
): Promise<{
  members: Array<{ id: string; name: string; hubScore: number; influenceScore: number }>;
  avgHealth: number; totalObjects: number; internalEdges: number; externalEdges: number; cohesion: number;
}> {
  const members = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId, communityId: $communityId})
     RETURN ot.id AS id, ot.name AS name, ot.hubScore AS hubScore,
            ot.influenceScore AS influenceScore, ot.healthScore AS healthScore,
            ot.totalObjects AS totalObjects
     ORDER BY ot.influenceScore DESC`,
    { userId, communityId }, 'READ',
  );

  // v3.0: Count both RELATES_TO and REAL_LINK edges
  const edgeStats = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId, communityId: $communityId})
     OPTIONAL MATCH (ot)-[r]-(other:ObjectType {userId: $userId})
     WHERE type(r) IN ['RELATES_TO', 'REAL_LINK']
     WITH ot, other, r,
          CASE WHEN other.communityId = $communityId THEN 'internal' ELSE 'external' END AS edgeClass
     RETURN count(CASE WHEN edgeClass = 'internal' THEN 1 END) AS internal,
            count(CASE WHEN edgeClass = 'external' THEN 1 END) AS external`,
    { userId, communityId }, 'READ',
  );

  const stats = edgeStats[0] || {};
  const internalEdges = toNum(stats.internal);
  const externalEdges = toNum(stats.external);

  return {
    members: members.map((m: any) => ({ id: m.id, name: m.name, hubScore: toNum(m.hubScore), influenceScore: toNum(m.influenceScore) })),
    avgHealth: members.length > 0 ? members.reduce((s: number, m: any) => s + toNum(m.healthScore), 0) / members.length : 0,
    totalObjects: members.reduce((s: number, m: any) => s + toNum(m.totalObjects), 0),
    internalEdges, externalEdges,
    cohesion: (internalEdges + externalEdges) > 0 ? internalEdges / (internalEdges + externalEdges) : 0,
  };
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
