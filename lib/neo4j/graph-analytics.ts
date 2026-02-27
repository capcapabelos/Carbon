// lib/neo4j/graph-analytics.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Analytics Engine v1.0 — Advanced Algorithms
// ═══════════════════════════════════════════════════════════════════
//
// Advanced graph algorithms for deep analysis of the digital twin.
// These go beyond core metrics to provide intelligence that makes
// the digital twin truly alive: cascade simulation, influence
// propagation, structural analysis, similarity detection.
//
// All pure Cypher. No GDS. No AI. No external dependencies.
//
// ALGORITHMS:
//
//   1. PageRank (iterative)         → pageRank on :ObjectType
//   2. Cascade Impact Simulation    → cascadeImpact per node
//   3. Clustering Coefficient       → clusteringCoeff on :ObjectType
//   4. Dependency Chain Detection   → critical paths as relationships
//   5. Structural Hole Detection    → structuralHole on :ObjectType
//   6. Data Flow Tracing            → flowDepth, flowUpstream, flowDownstream
//   7. Anomaly Contagion Analysis   → contagionRisk on :ObjectType
//   8. Similarity Scoring           → :SIMILAR_TO edges between ObjectTypes
//
// These algorithms are designed to be called ON DEMAND or after
// core metrics are computed. They persist results on nodes/edges.
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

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
// MAIN: RUN ALL ADVANCED ANALYTICS
// ============================================================================

export async function computeAllAnalytics(userId: string): Promise<AnalyticsResult[]> {
  const results: AnalyticsResult[] = [];

  results.push(await computePageRank(userId));
  results.push(await computeClusteringCoefficient(userId));
  results.push(await computeStructuralHoles(userId));
  results.push(await computeDataFlowDepth(userId));
  results.push(await computeAnomalyContagion(userId));
  results.push(await computeSimilarityEdges(userId));
  results.push(await computeDependencyChains(userId));

  workerLogger.info({ userId, algorithms: results.length },
    '🔬 [Analytics] All advanced analytics computed');
  return results;
}

// ============================================================================
// 1. PAGERANK — Iterative Influence Propagation
// ============================================================================
//
// Classic PageRank adapted for the digital twin graph.
// Unlike simple degree centrality, PageRank considers the QUALITY
// of connections: being connected to a highly-ranked node counts more
// than being connected to a peripheral one.
//
// Runs on the ObjectType backbone (RELATES_TO + indirect via LinkPattern).
// Damping factor: 0.85 (standard). Max iterations: 20.
//
// Result: pageRank (0-1 normalized) on each ObjectType.

const PR_DAMPING = 0.85;
const PR_MAX_ITER = 20;
const PR_TOLERANCE = 0.001;

export async function computePageRank(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    // ── Count nodes for initial rank ──
    const countResult = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN count(ot) AS n`,
      { userId },
    );
    const n = toNum(countResult.records[0]?.get('n'));
    if (n === 0) return { algorithm: 'pageRank', nodesProcessed: 0, durationMs: Date.now() - t0 };

    const initRank = 1.0 / n;

    // ── Initialize all PageRanks ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.pageRank = $initRank,
           ot.pageRankPrev = 0.0`,
      { userId, initRank },
    );

    // ── Iterate ──
    let converged = false;
    let iteration = 0;

    while (!converged && iteration < PR_MAX_ITER) {
      iteration++;

      // Save current as prev
      await session.run(
        `MATCH (ot:ObjectType {userId: $userId})
         SET ot.pageRankPrev = ot.pageRank`,
        { userId },
      );

      // PageRank formula:
      // PR(A) = (1 - d) / N + d * SUM(PR(B) / outDegree(B)) for all B linking to A
      //
      // We compute outgoing degree per node, then propagate.
      await session.run(
        `MATCH (ot:ObjectType {userId: $userId})

         // Get all nodes that point TO this node (inbound neighbors)
         OPTIONAL MATCH (neighbor:ObjectType {userId: $userId})-[:RELATES_TO]->(ot)

         // Get outDegree of each inbound neighbor
         OPTIONAL MATCH (neighbor)-[:RELATES_TO]->(anyOut:ObjectType {userId: $userId})
         WITH ot, neighbor, count(DISTINCT anyOut) AS outDeg

         // Sum contributions from all inbound neighbors
         WITH ot, sum(CASE
           WHEN neighbor IS NOT NULL AND outDeg > 0
           THEN neighbor.pageRankPrev / toFloat(outDeg)
           ELSE 0
         END) AS inboundSum

         SET ot.pageRank = (1.0 - $damping) / $n + $damping * inboundSum`,
        { userId, damping: PR_DAMPING, n },
      );

      // Check convergence: max absolute change
      const diffResult = await session.run(
        `MATCH (ot:ObjectType {userId: $userId})
         RETURN max(abs(ot.pageRank - ot.pageRankPrev)) AS maxDiff`,
        { userId },
      );
      const maxDiff = toNum(diffResult.records[0]?.get('maxDiff'));
      converged = maxDiff < PR_TOLERANCE;
    }

    // ── Normalize to 0-1 ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WITH max(ot.pageRank) AS maxPR
       MATCH (ot:ObjectType {userId: $userId})
       SET ot.pageRank = CASE WHEN maxPR > 0 THEN ot.pageRank / maxPR ELSE 0.0 END
       REMOVE ot.pageRankPrev`,
      { userId },
    );

    workerLogger.info({ userId, iterations: iteration, converged },
      '🔬 [Analytics] PageRank');
    return {
      algorithm: 'pageRank',
      nodesProcessed: n,
      durationMs: Date.now() - t0,
      details: { iterations: iteration, converged },
    };
  } finally {
    await session.close();
  }
}

// ============================================================================
// 2. CLUSTERING COEFFICIENT
// ============================================================================
//
// Measures how tightly connected a node's neighbors are to each other.
// clusteringCoeff = 2 * triangles / (degree * (degree - 1))
//
// High clustering = node lives in a tight-knit group.
// Low clustering = node connects otherwise disconnected parts.
//
// Computed on RELATES_TO backbone.

export async function computeClusteringCoefficient(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})

       // Get all neighbors via RELATES_TO (undirected)
       OPTIONAL MATCH (ot)-[:RELATES_TO]-(neighbor:ObjectType {userId: $userId})
       WITH ot, collect(DISTINCT neighbor) AS neighbors, count(DISTINCT neighbor) AS deg

       // Count edges between neighbors (triangles involving ot)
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
    workerLogger.info({ userId, scored }, '🔬 [Analytics] Clustering coefficient');
    return { algorithm: 'clusteringCoefficient', nodesProcessed: scored, durationMs: Date.now() - t0 };
  } finally {
    await session.close();
  }
}

// ============================================================================
// 3. STRUCTURAL HOLE DETECTION
// ============================================================================
//
// Structural holes are gaps between clusters that certain nodes bridge.
// A node sitting in a structural hole has HIGH bridgeScore but LOW
// clusteringCoeff — its neighbors don't know each other, but they
// all know THIS node.
//
// structuralHoleScore = bridgeScore * (1 - clusteringCoeff)
//
// High score = the node IS the bridge, removing it would disconnect parts.
// This is Burt's structural holes theory applied to the graph.

export async function computeStructuralHoles(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.structuralHoleScore =
         COALESCE(ot.bridgeScore, 0.0) * (1.0 - COALESCE(ot.clusteringCoeff, 0.0))
       RETURN count(ot) AS scored`,
      { userId },
    );
    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '🔬 [Analytics] Structural holes');
    return { algorithm: 'structuralHoles', nodesProcessed: scored, durationMs: Date.now() - t0 };
  } finally {
    await session.close();
  }
}

// ============================================================================
// 4. DATA FLOW DEPTH ANALYSIS
// ============================================================================
//
// Traces data flow through the graph using RELATES_TO edges and
// LinkPattern direction to determine:
//   - flowDepth: how deep this type is in the data pipeline (0 = source)
//   - flowRole: 'source' (no inbound), 'sink' (no outbound),
//               'transform' (both), 'isolated' (neither)
//
// Uses directed RELATES_TO edges to infer upstream/downstream.
// DataSource nodes indicate true sources.

export async function computeDataFlowDepth(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    // ── Classify flow role based on directed edges ──
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})

       // Count inbound and outbound RELATES_TO
       OPTIONAL MATCH (ot)<-[:RELATES_TO]-(inbound:ObjectType {userId: $userId})
       WITH ot, count(DISTINCT inbound) AS inDeg
       OPTIONAL MATCH (ot)-[:RELATES_TO]->(outbound:ObjectType {userId: $userId})
       WITH ot, inDeg, count(DISTINCT outbound) AS outDeg

       // Check if has DataSource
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

    // ── Compute flow depth (BFS from sources) ──
    // Sources are nodes with flowRole = 'source' or with DataSource nodes
    // Depth 0 = source, depth 1 = directly connected, etc.
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.flowDepth = CASE WHEN ot.flowRole = 'source' THEN 0 ELSE -1 END`,
      { userId },
    );

    // Iterative BFS — propagate depth through directed edges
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

    // Remaining -1 nodes get depth = max observed + 1 (disconnected from sources)
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WHERE ot.flowDepth = -1
       SET ot.flowDepth = $fallback`,
      { userId, fallback: depth },
    );

    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored, maxDepth: depth },
      '🔬 [Analytics] Data flow depth');
    return {
      algorithm: 'dataFlowDepth',
      nodesProcessed: scored,
      durationMs: Date.now() - t0,
      details: { maxDepth: depth },
    };
  } finally {
    await session.close();
  }
}

// ============================================================================
// 5. ANOMALY CONTAGION ANALYSIS
// ============================================================================
//
// Simulates how data quality issues propagate through the graph.
// A type with anomalies "infects" connected types with diminishing impact.
//
// contagionRisk = own anomaly weight + SUM(neighbor anomaly weight × decay)
//
// Decay per hop: 0.5 (1-hop neighbors feel 50% of the anomaly impact)
// This identifies types that are CLEAN themselves but at risk because
// their data dependencies have quality issues.

const CONTAGION_DECAY = 0.5;

export async function computeAnomalyContagion(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})

       // Own anomaly weight
       OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
       WITH ot, sum(COALESCE(a.weight, 0)) AS ownAnomalyWeight

       // 1-hop neighbor anomaly weight
       OPTIONAL MATCH (ot)-[:RELATES_TO]-(n1:ObjectType {userId: $userId})
       OPTIONAL MATCH (a1:Anomaly {userId: $userId, parentTypeId: n1.id})
       WITH ot, ownAnomalyWeight,
            sum(COALESCE(a1.weight, 0)) * $decay AS hop1Weight

       // 2-hop neighbor anomaly weight (decay squared)
       OPTIONAL MATCH (ot)-[:RELATES_TO]-(:ObjectType {userId: $userId})-[:RELATES_TO]-(n2:ObjectType {userId: $userId})
       WHERE n2 <> ot
       OPTIONAL MATCH (a2:Anomaly {userId: $userId, parentTypeId: n2.id})
       WITH ot, ownAnomalyWeight, hop1Weight,
            sum(COALESCE(a2.weight, 0)) * $decaySq AS hop2Weight

       SET ot.contagionRisk = ownAnomalyWeight + hop1Weight + hop2Weight,
           ot.ownAnomalyWeight = ownAnomalyWeight
       RETURN count(ot) AS scored`,
      { userId, decay: CONTAGION_DECAY, decaySq: CONTAGION_DECAY * CONTAGION_DECAY },
    );
    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '🔬 [Analytics] Anomaly contagion');
    return { algorithm: 'anomalyContagion', nodesProcessed: scored, durationMs: Date.now() - t0 };
  } finally {
    await session.close();
  }
}

// ============================================================================
// 6. SIMILARITY SCORING — :SIMILAR_TO edges
// ============================================================================
//
// Computes structural similarity between ObjectTypes based on shared
// properties in the extracted layer. Two types are similar if they:
//   - Share property names (Jaccard similarity on Property nodes)
//   - Have similar segment structures
//   - Connect to the same CrossBridges
//
// Creates :SIMILAR_TO edges between types that exceed a threshold.
// These edges enable "if you're looking at X, you might also want Y."

const SIMILARITY_THRESHOLD = 0.2;

export async function computeSimilarityEdges(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    // ── Clear old similarity edges ──
    await session.run(
      `MATCH (:ObjectType {userId: $userId})-[r:SIMILAR_TO]->(:ObjectType {userId: $userId})
       DELETE r`,
      { userId },
    );

    // ── Compute Jaccard similarity on shared property names ──
    // For each pair of ObjectTypes, count shared property names
    // vs total unique property names across both.
    const result = await session.run(
      `MATCH (ot1:ObjectType {userId: $userId})
       MATCH (ot2:ObjectType {userId: $userId})
       WHERE id(ot1) < id(ot2)

       // Properties of ot1
       OPTIONAL MATCH (p1:Property {userId: $userId, parentTypeId: ot1.id})
       WITH ot1, ot2, collect(DISTINCT p1.name) AS props1

       // Properties of ot2
       OPTIONAL MATCH (p2:Property {userId: $userId, parentTypeId: ot2.id})
       WITH ot1, ot2, props1, collect(DISTINCT p2.name) AS props2

       // Shared CrossBridges
       OPTIONAL MATCH (ot1)<-[:BRIDGES]-(cb:CrossBridge {userId: $userId})-[:BRIDGES]->(ot2)
       WITH ot1, ot2, props1, props2, count(cb) AS sharedBridges

       // Jaccard on properties
       WITH ot1, ot2, props1, props2, sharedBridges,
            [p IN props1 WHERE p IN props2] AS shared,
            props1 + [p IN props2 WHERE NOT p IN props1] AS allProps

       WITH ot1, ot2,
            CASE WHEN size(allProps) > 0
                 THEN toFloat(size(shared)) / size(allProps)
                 ELSE 0.0 END AS propSimilarity,
            sharedBridges,
            // Community bonus: same community = more similar
            CASE WHEN ot1.communityId = ot2.communityId THEN 0.1 ELSE 0.0 END AS communityBonus

       WITH ot1, ot2,
            propSimilarity * 0.5 + (CASE WHEN sharedBridges > 0 THEN 0.3 ELSE 0.0 END) + communityBonus AS similarity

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
    workerLogger.info({ userId, edgesCreated }, '🔬 [Analytics] Similarity edges');
    return {
      algorithm: 'similarity',
      nodesProcessed: 0,
      edgesCreated,
      durationMs: Date.now() - t0,
    };
  } finally {
    await session.close();
  }
}

// ============================================================================
// 7. DEPENDENCY CHAIN DETECTION
// ============================================================================
//
// Identifies critical dependency chains: sequences of types where
// each depends on the previous one via directed RELATES_TO.
//
// A chain A → B → C → D means D depends transitively on A.
// If A fails, the cascade reaches D.
//
// Persists:
//   - chainLength on each ObjectType (longest chain it belongs to)
//   - chainPosition (its position in the longest chain: 0=root)
//   - Marks :CRITICAL_PATH edges on the longest chains

export async function computeDependencyChains(userId: string): Promise<AnalyticsResult> {
  const t0 = Date.now();
  const session = getNeo4jSession('WRITE');
  try {
    // ── Clear old critical path markers ──
    await session.run(
      `MATCH (:ObjectType {userId: $userId})-[r:CRITICAL_PATH]->(:ObjectType {userId: $userId})
       DELETE r`,
      { userId },
    );

    // ── Find all directed paths from sources ──
    // Sources = nodes with no inbound RELATES_TO
    const result = await session.run(
      `MATCH (source:ObjectType {userId: $userId})
       WHERE NOT ()-[:RELATES_TO]->(source)

       // Find all paths from this source
       MATCH path = (source)-[:RELATES_TO*1..10]->(target:ObjectType {userId: $userId})
       WITH source, target, path, length(path) AS chainLen

       // Keep longest path per target
       ORDER BY chainLen DESC
       WITH target, collect(path)[0] AS longestPath, max(chainLen) AS maxChain

       SET target.chainLength = maxChain
       RETURN count(target) AS scored`,
      { userId },
    );

    // ── Sources themselves get chainLength = 0 ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WHERE NOT ()-[:RELATES_TO]->(ot)
       SET ot.chainLength = 0`,
      { userId },
    );

    // ── Nodes not in any chain ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WHERE ot.chainLength IS NULL
       SET ot.chainLength = 0`,
      { userId },
    );

    // ── Mark critical path edges (longest chain in the graph) ──
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WITH max(ot.chainLength) AS maxChain
       WHERE maxChain > 0

       MATCH path = (source:ObjectType {userId: $userId})
             -[:RELATES_TO*]->(target:ObjectType {userId: $userId, chainLength: maxChain})
       WHERE NOT ()-[:RELATES_TO]->(source)
         AND length(path) = maxChain
       WITH relationships(path) AS rels
       LIMIT 1
       UNWIND rels AS r
       WITH startNode(r) AS a, endNode(r) AS b
       CREATE (a)-[:CRITICAL_PATH {computedAt: datetime()}]->(b)`,
      { userId },
    );

    const scored = toNum(result.records[0]?.get('scored'));
    workerLogger.info({ userId, scored }, '🔬 [Analytics] Dependency chains');
    return { algorithm: 'dependencyChains', nodesProcessed: scored, durationMs: Date.now() - t0 };
  } finally {
    await session.close();
  }
}

// ============================================================================
// ON-DEMAND: CASCADE IMPACT SIMULATION
// ============================================================================
//
// Given a specific ObjectType, simulate what happens if it goes down.
// Returns all affected types with impact severity (decays per hop).
//
// NOT persisted — this is a query-time simulation.
// Called from the API when a user selects a node and asks "what if?"

export async function simulateCascadeImpact(
  userId: string,
  sourceTypeId: string,
  maxHops: number = 5,
): Promise<Array<{ typeId: string; typeName: string; hop: number; impact: number }>> {
  const results = await neo4jQuery<{
    typeId: string; typeName: string; hop: number; impact: number;
  }>(
    `MATCH (source:ObjectType {id: $sourceTypeId, userId: $userId})

     // Find all reachable nodes within maxHops
     MATCH path = (source)-[:RELATES_TO*1..${maxHops}]-(reached:ObjectType {userId: $userId})
     WHERE reached <> source

     WITH reached, min(length(path)) AS shortestHop

     // Impact decays exponentially: 1.0 at hop 1, 0.5 at hop 2, 0.25 at hop 3...
     WITH reached, shortestHop,
          1.0 / (2.0 * shortestHop) AS impact

     RETURN reached.id AS typeId,
            reached.name AS typeName,
            shortestHop AS hop,
            impact
     ORDER BY impact DESC`,
    { userId, sourceTypeId },
    'READ',
  );

  return results.map(r => ({
    typeId: r.typeId,
    typeName: r.typeName,
    hop: toNum(r.hop),
    impact: toNum(r.impact),
  }));
}

// ============================================================================
// ON-DEMAND: SHORTEST PATH BETWEEN TWO TYPES
// ============================================================================
//
// Finds the shortest path between two ObjectTypes through ANY
// relationship type. Returns the full path with node details.

export async function findShortestPath(
  userId: string,
  fromTypeId: string,
  toTypeId: string,
): Promise<Array<{ nodeId: string; nodeName: string; step: number }>> {
  const results = await neo4jQuery<{ nodeId: string; nodeName: string; step: number }>(
    `MATCH (from:ObjectType {id: $fromId, userId: $userId})
     MATCH (to:ObjectType {id: $toId, userId: $userId})
     MATCH path = shortestPath((from)-[*..10]-(to))

     WITH nodes(path) AS pathNodes
     UNWIND range(0, size(pathNodes)-1) AS idx
     WITH pathNodes[idx] AS node, idx AS step
     WHERE node:ObjectType

     RETURN node.id AS nodeId, node.name AS nodeName, step
     ORDER BY step`,
    { fromId: fromTypeId, toId: toTypeId, userId },
    'READ',
  );

  return results.map(r => ({
    nodeId: r.nodeId,
    nodeName: r.nodeName,
    step: toNum(r.step),
  }));
}

// ============================================================================
// ON-DEMAND: COMMUNITY REPORT
// ============================================================================
//
// Returns detailed information about a specific community.

export async function getCommunityReport(
  userId: string,
  communityId: string,
): Promise<{
  members: Array<{ id: string; name: string; hubScore: number; influenceScore: number }>;
  avgHealth: number;
  totalObjects: number;
  internalEdges: number;
  externalEdges: number;
  cohesion: number;
}> {
  const members = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId, communityId: $communityId})
     RETURN ot.id AS id, ot.name AS name,
            ot.hubScore AS hubScore,
            ot.influenceScore AS influenceScore,
            ot.healthScore AS healthScore,
            ot.totalObjects AS totalObjects
     ORDER BY ot.influenceScore DESC`,
    { userId, communityId },
    'READ',
  );

  const edgeStats = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId, communityId: $communityId})
     OPTIONAL MATCH (ot)-[r:RELATES_TO]-(other:ObjectType {userId: $userId})
     WITH ot, other, r,
          CASE WHEN other.communityId = $communityId THEN 'internal' ELSE 'external' END AS edgeClass
     RETURN
       count(CASE WHEN edgeClass = 'internal' THEN 1 END) AS internal,
       count(CASE WHEN edgeClass = 'external' THEN 1 END) AS external`,
    { userId, communityId },
    'READ',
  );

  const stats = edgeStats[0] || {};
  const internalEdges = toNum(stats.internal);
  const externalEdges = toNum(stats.external);
  const totalEdges = internalEdges + externalEdges;

  return {
    members: members.map((m: any) => ({
      id: m.id,
      name: m.name,
      hubScore: toNum(m.hubScore),
      influenceScore: toNum(m.influenceScore),
    })),
    avgHealth: members.length > 0
      ? members.reduce((s: number, m: any) => s + toNum(m.healthScore), 0) / members.length
      : 0,
    totalObjects: members.reduce((s: number, m: any) => s + toNum(m.totalObjects), 0),
    internalEdges,
    externalEdges,
    // Cohesion: ratio of internal to total edges
    cohesion: totalEdges > 0 ? internalEdges / totalEdges : 0,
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