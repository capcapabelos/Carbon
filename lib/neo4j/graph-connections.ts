// lib/neo4j/graph-connections.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Connections Engine v2.0 — Cross-Type Intelligence + Real Links
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES (from v1.0):
// ─────────────────────────────────────────────────────────────────────
// ADDED:
//   - Engine 0: computeRealLinkStats() — Runs FIRST, before any
//     inference. Counts actual [:LINKED_TO] edges between :Object
//     instances, grouped by source/target ObjectType. Creates or
//     enriches edges between ObjectTypes with real link statistics:
//       * :REAL_LINK edges with realLinkCount, avgConfidence,
//         linkTypeName, bidirectional flag
//       * Updates RELATES_TO edges with realLinkCount where they
//         overlap with real data
//     This gives subsequent engines (FK inference, gravity, etc.)
//     ground truth to validate against.
//
//   - Engine 9: discoverInstanceCoPaths() — Detects objects from
//     different types that share many common neighbors. If Contact A
//     and Company B are both linked to the same 5 Deals, they have
//     a co-path pattern. Creates :CO_PATH between ObjectTypes with
//     coPathScore based on Jaccard similarity of shared neighbors.
//
//   - clearInferredEdges updated to also clear :REAL_LINK and :CO_PATH
//
//   - ConnectionResult extended with realLinks and coPaths counts
//
// UNCHANGED:
//   - Engines 1–8 (FK, SharedKey, SegmentCorrelation, AnomalyResonance,
//     DataGravity, TemporalCohort, Dependencies, StructuralSimilarity)
//     are identical to v1.0. They remain valuable for:
//       * Types that don't have real instance links yet
//       * Schema-level patterns invisible at instance level
//       * Types from sources without FK metadata
//
// EXECUTION ORDER:
//   0. Real Link Stats     (LINKED_TO → REAL_LINK + RELATES_TO enrichment)
//   1. FK Inference         (Property analysis → INFERRED_FK)
//   2. Shared Key Discovery (Homonymous properties → SHARED_KEY)
//   3. Segment Correlation  (Volume/name similarity → SEGMENT_CORRELATION)
//   4. Anomaly Resonance    (Cross-type anomaly impact → ANOMALY_RESONANCE)
//   5. Data Gravity         (Mass-based attraction → GRAVITATIONAL_PULL)
//   6. Temporal Cohort      (Lifecycle alignment → TEMPORAL_COHORT)
//   7. Dependency Inference (Directional → DEPENDS_ON)
//   8. Schema Fingerprint   (Jaccard similarity → STRUCTURALLY_SIMILAR)
//   9. Instance Co-Paths    (Shared neighbors → CO_PATH)
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface ConnectionResult {
  /** v2.0: Real link statistics computed from Object instances */
  realLinks: number;
  inferredFKs: number;
  sharedKeys: number;
  segmentCorrelations: number;
  anomalyResonances: number;
  gravitationalPulls: number;
  temporalCohorts: number;
  dependencies: number;
  structuralSimilarities: number;
  /** v2.0: Co-path patterns from instance neighbor overlap */
  coPaths: number;
  totalEdgesCreated: number;
  durationMs: number;
}

// ============================================================================
// MAIN ENTRY POINT
// ============================================================================

export async function discoverConnections(userId: string): Promise<ConnectionResult> {
  const t0 = Date.now();
  const result: ConnectionResult = {
    realLinks: 0, inferredFKs: 0, sharedKeys: 0, segmentCorrelations: 0,
    anomalyResonances: 0, gravitationalPulls: 0, temporalCohorts: 0,
    dependencies: 0, structuralSimilarities: 0, coPaths: 0,
    totalEdgesCreated: 0, durationMs: 0,
  };

  // ── Clear all previously inferred edges ──
  await clearInferredEdges(userId);

  // ── Engine 0: Real link statistics (v2.0, runs FIRST) ──
  result.realLinks = await computeRealLinkStats(userId);

  // ── Engines 1–8: Inference (unchanged) ──
  result.inferredFKs = await discoverForeignKeys(userId);
  result.sharedKeys = await discoverSharedKeys(userId);
  result.segmentCorrelations = await discoverSegmentCorrelations(userId);
  result.anomalyResonances = await discoverAnomalyResonance(userId);
  result.gravitationalPulls = await discoverDataGravity(userId);
  result.temporalCohorts = await discoverTemporalCohorts(userId);
  result.dependencies = await discoverDependencies(userId);
  result.structuralSimilarities = await discoverStructuralSimilarity(userId);

  // ── Engine 9: Instance co-paths (v2.0) ──
  result.coPaths = await discoverInstanceCoPaths(userId);

  result.totalEdgesCreated = result.realLinks + result.inferredFKs +
    result.sharedKeys + result.segmentCorrelations +
    result.anomalyResonances + result.gravitationalPulls +
    result.temporalCohorts + result.dependencies +
    result.structuralSimilarities + result.coPaths;

  result.durationMs = Date.now() - t0;

  workerLogger.info({
    userId, ...result,
  }, '🔗 [Connections] Cross-type intelligence complete');

  return result;
}

// ============================================================================
// CLEAR PREVIOUS INFERRED EDGES — v2.0: +REAL_LINK, +CO_PATH
// ============================================================================

const INFERRED_EDGE_TYPES = [
  'INFERRED_FK', 'SHARED_KEY', 'SEGMENT_CORRELATION',
  'ANOMALY_RESONANCE', 'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT',
  'DEPENDS_ON', 'STRUCTURALLY_SIMILAR',
  'REAL_LINK',     // v2.0
  'CO_PATH',       // v2.0
];

async function clearInferredEdges(userId: string): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    for (const edgeType of INFERRED_EDGE_TYPES) {
      await session.run(
        `MATCH (a {userId: $userId})-[r:${edgeType}]->(b {userId: $userId})
         DELETE r`,
        { userId },
      );
    }
    workerLogger.debug({ userId }, '🧹 [Connections] Cleared previous inferred edges');
  } finally {
    await session.close();
  }
}

// ============================================================================
// 0. REAL LINK STATISTICS — v2.0 NEW
// ============================================================================
//
// THE GROUND TRUTH ENGINE
//
// Before any inference, we look at what ACTUALLY exists: real [:LINKED_TO]
// edges between :Object instances. We aggregate these by ObjectType pairs
// to create type-level relationship statistics grounded in real data.
//
// What this produces:
//
//   1. :REAL_LINK edges between ObjectType pairs with:
//      - realLinkCount: actual number of instance-level links
//      - avgConfidence: average confidence of those links
//      - linkTypeNames: which link_types are involved
//      - bidirectional: whether links go both ways
//      - avgLinksPerSource: how many targets per source instance
//
//   2. Enrichment of existing :RELATES_TO edges:
//      - Adds realLinkCount, realConfidence properties where
//        RELATES_TO overlaps with real data
//
// This gives the inference engines VALIDATION data. If FK inference
// says "Orders→Customers", and REAL_LINK already shows 5,000 actual
// links between those types, the inference is confirmed with evidence.
//
// If REAL_LINK shows connections that no inference engine detects,
// those are DISCOVERED relationships from the data itself.

async function computeRealLinkStats(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Aggregate LINKED_TO edges by source/target ObjectType pair ──
    const result = await session.run(
      `// Find all LINKED_TO edges and group by ObjectType pair + linkType
       MATCH (src:Object {userId: $userId})-[r:LINKED_TO]->(tgt:Object {userId: $userId})
       WITH src.objectTypeId AS srcTypeId,
            tgt.objectTypeId AS tgtTypeId,
            r.linkTypeId AS ltId,
            r.linkTypeName AS ltName,
            count(r) AS linkCount,
            avg(COALESCE(r.confidence, 1.0)) AS avgConf,
            count(DISTINCT src.id) AS distinctSources,
            count(DISTINCT tgt.id) AS distinctTargets

       // Group all link types between the same pair into one REAL_LINK edge
       WITH srcTypeId, tgtTypeId,
            collect({ltId: ltId, ltName: ltName, count: linkCount}) AS linkTypes,
            sum(linkCount) AS totalLinks,
            avg(avgConf) AS overallConf,
            sum(distinctSources) AS totalSources,
            sum(distinctTargets) AS totalTargets

       WHERE totalLinks > 0

       // Match ObjectType nodes to create the edge
       MATCH (srcOt:ObjectType {id: srcTypeId, userId: $userId})
       MATCH (tgtOt:ObjectType {id: tgtTypeId, userId: $userId})

       CREATE (srcOt)-[:REAL_LINK {
         realLinkCount: totalLinks,
         avgConfidence: overallConf,
         distinctSources: totalSources,
         distinctTargets: totalTargets,
         avgLinksPerSource: CASE WHEN totalSources > 0
                            THEN toFloat(totalLinks) / totalSources
                            ELSE 0.0 END,
         linkTypeCount: size(linkTypes),
         linkTypeNames: reduce(s = '', lt IN linkTypes |
           s + CASE WHEN s = '' THEN '' ELSE ', ' END +
           COALESCE(lt.ltName, 'unknown') + '(' + toString(lt.count) + ')'),
         // Is this a bidirectional relationship?
         // We'll check the reverse direction separately
         userId: $userId,
         discoveredAt: datetime()
       }]->(tgtOt)

       RETURN count(*) AS created`,
      { userId },
    );

    let totalCreated = toNum(result.records[0]?.get('created'));

    // ── Mark bidirectional REAL_LINK edges ──
    await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[r1:REAL_LINK]->(b:ObjectType {userId: $userId})
       MATCH (b)-[r2:REAL_LINK]->(a)
       SET r1.bidirectional = true,
           r2.bidirectional = true`,
      { userId },
    );

    // ── Enrich existing RELATES_TO with real link data ──
    // Where RELATES_TO overlaps with REAL_LINK, add evidence
    const enrichResult = await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[rt:RELATES_TO]->(b:ObjectType {userId: $userId})
       MATCH (a)-[rl:REAL_LINK]->(b)
       SET rt.realLinkCount = rl.realLinkCount,
           rt.realConfidence = rl.avgConfidence,
           rt.realAvgLinksPerSource = rl.avgLinksPerSource,
           rt.evidenceLevel = 'confirmed'
       RETURN count(rt) AS enriched`,
      { userId },
    );

    const enriched = toNum(enrichResult.records[0]?.get('enriched'));
    if (enriched > 0) {
      workerLogger.info({ userId, enriched },
        '🔗 [Connections] RELATES_TO edges enriched with real link data');
    }

    workerLogger.info({ userId, realLinks: totalCreated },
      '🔗 [Connections] Real link statistics');
    return totalCreated;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 1. FK INFERENCE (unchanged from v1.0)
// ============================================================================

async function discoverForeignKeys(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    let totalCreated = 0;

    // ── EXACT PATTERN ──
    const exactResult = await session.run(
      `MATCH (srcProp:Property {userId: $userId})
       WHERE srcProp.name ENDS WITH '_id'
         AND srcProp.name <> 'id'

       WITH srcProp,
            substring(srcProp.name, 0, size(srcProp.name) - 3) AS prefix

       MATCH (targetOt:ObjectType {userId: $userId})
       WHERE targetOt.id <> srcProp.parentTypeId
         AND (
           toLower(targetOt.name) = toLower(prefix)
           OR toLower(targetOt.name) = toLower(prefix) + 's'
           OR toLower(targetOt.name) = toLower(prefix) + 'es'
           OR toLower(targetOt.name) = toLower(prefix) + 'ies'
           OR replace(toLower(targetOt.name), '_', '') = toLower(prefix)
           OR replace(toLower(targetOt.name), ' ', '') = toLower(prefix)
           OR replace(toLower(targetOt.name), ' ', '_') = toLower(prefix)
         )

       MATCH (srcOt:ObjectType {id: srcProp.parentTypeId, userId: $userId})

       WHERE NOT (srcOt)-[:INFERRED_FK]->(targetOt)
         AND NOT (targetOt)-[:INFERRED_FK]->(srcOt)

       CREATE (srcOt)-[:INFERRED_FK {
         fkProperty: srcProp.name,
         pkProperty: 'id',
         confidence: 0.9,
         matchType: 'exact_pattern',
         userId: $userId,
         discoveredAt: datetime()
       }]->(targetOt)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(exactResult.records[0]?.get('created'));

    // ── NAME CONTAINS ──
    const containsResult = await session.run(
      `MATCH (srcProp:Property {userId: $userId})
       WHERE srcProp.name ENDS WITH '_id'
         AND srcProp.name <> 'id'
         AND size(srcProp.name) > 5

       WITH srcProp, toLower(srcProp.name) AS lowerName

       MATCH (targetOt:ObjectType {userId: $userId})
       WHERE targetOt.id <> srcProp.parentTypeId
         AND size(toLower(targetOt.name)) >= 3
         AND lowerName CONTAINS replace(toLower(targetOt.name), 's', '')

       MATCH (srcOt:ObjectType {id: srcProp.parentTypeId, userId: $userId})

       WHERE NOT (srcOt)-[:INFERRED_FK]->(targetOt)
         AND NOT (targetOt)-[:INFERRED_FK]->(srcOt)

       CREATE (srcOt)-[:INFERRED_FK {
         fkProperty: srcProp.name,
         pkProperty: 'id',
         confidence: 0.6,
         matchType: 'name_contains',
         userId: $userId,
         discoveredAt: datetime()
       }]->(targetOt)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(containsResult.records[0]?.get('created'));

    // ── SHARED FK ──
    const sharedFkResult = await session.run(
      `MATCH (p1:Property {userId: $userId})
       MATCH (p2:Property {userId: $userId})
       WHERE p1.name = p2.name
         AND p1.name ENDS WITH '_id'
         AND p1.parentTypeId < p2.parentTypeId

       MATCH (ot1:ObjectType {id: p1.parentTypeId, userId: $userId})
       MATCH (ot2:ObjectType {id: p2.parentTypeId, userId: $userId})

       WHERE NOT (ot1)-[:INFERRED_FK]-(ot2)
         AND NOT (ot1)-[:SHARED_KEY]-(ot2)

       CREATE (ot1)-[:INFERRED_FK {
         fkProperty: p1.name,
         pkProperty: p1.name,
         confidence: 0.5,
         matchType: 'shared_fk',
         meaning: 'Both types reference the same entity via ' + p1.name,
         userId: $userId,
         discoveredAt: datetime()
       }]->(ot2)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(sharedFkResult.records[0]?.get('created'));

    workerLogger.info({ userId, fks: totalCreated }, '🔗 [Connections] FK inference');
    return totalCreated;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 2. SHARED KEY DISCOVERY (unchanged)
// ============================================================================

const UTILITY_COLUMNS = new Set([
  'id', 'created_at', 'updated_at', 'deleted_at', 'created_by',
  'updated_by', 'is_active', 'is_deleted', 'status', 'type',
  'name', 'description', 'notes', 'metadata', 'uuid', 'tenant_id',
  'user_id', 'org_id', 'organization_id',
]);

async function discoverSharedKeys(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const excludeList = Array.from(UTILITY_COLUMNS);

    const result = await session.run(
      `MATCH (p1:Property {userId: $userId})
       MATCH (p2:Property {userId: $userId})
       WHERE p1.name = p2.name
         AND p1.parentTypeId < p2.parentTypeId
         AND NOT p1.name IN $excludeList
         AND NOT p1.name ENDS WITH '_id'

       WITH p1, p2,
            (COALESCE(p1.uniqueness, 0.5) + COALESCE(p2.uniqueness, 0.5)) / 2 AS avgUniqueness

       CREATE (p1)-[:SHARED_KEY {
         sharedName: p1.name,
         avgUniqueness: avgUniqueness,
         weight: CASE
           WHEN avgUniqueness > 0.8 THEN 0.9
           WHEN avgUniqueness > 0.5 THEN 0.6
           ELSE 0.3
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(p2)

       WITH p1, p2, avgUniqueness
       MATCH (ot1:ObjectType {id: p1.parentTypeId, userId: $userId})
       MATCH (ot2:ObjectType {id: p2.parentTypeId, userId: $userId})
       WHERE NOT (ot1)-[:SHARED_KEY]->(ot2)
         AND NOT (ot2)-[:SHARED_KEY]->(ot1)

       CREATE (ot1)-[:SHARED_KEY {
         sharedProperties: p1.name,
         avgUniqueness: avgUniqueness,
         weight: CASE
           WHEN avgUniqueness > 0.8 THEN 0.9
           WHEN avgUniqueness > 0.5 THEN 0.6
           ELSE 0.3
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(ot2)

       RETURN count(*) AS created`,
      { userId, excludeList },
    );

    const created = toNum(result.records[0]?.get('created'));
    workerLogger.info({ userId, sharedKeys: created }, '🔗 [Connections] Shared key discovery');
    return created;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 3. SEGMENT CORRELATION (unchanged)
// ============================================================================

async function discoverSegmentCorrelations(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const volumeResult = await session.run(
      `MATCH (s1:Segment {userId: $userId})
       MATCH (s2:Segment {userId: $userId})
       WHERE s1.parentTypeId < s2.parentTypeId
         AND s1.percentage > 0 AND s2.percentage > 0

       WITH s1, s2,
            abs(s1.percentage - s2.percentage) AS pctDiff

       WHERE pctDiff < 8

       WITH s1, s2, pctDiff,
            1.0 - (pctDiff / 8.0) AS correlation

       WHERE correlation > 0.3

       CREATE (s1)-[:SEGMENT_CORRELATION {
         correlationType: 'volume',
         correlation: correlation,
         pctDiff: pctDiff,
         weight: correlation * 0.7,
         userId: $userId,
         discoveredAt: datetime()
       }]->(s2)

       RETURN count(*) AS created`,
      { userId },
    );

    let totalCreated = toNum(volumeResult.records[0]?.get('created'));

    const nameResult = await session.run(
      `MATCH (s1:Segment {userId: $userId})
       MATCH (s2:Segment {userId: $userId})
       WHERE s1.parentTypeId < s2.parentTypeId
         AND s1.name IS NOT NULL AND s2.name IS NOT NULL
         AND size(s1.name) > 3 AND size(s2.name) > 3
         AND NOT (s1)-[:SEGMENT_CORRELATION]-(s2)

       WITH s1, s2,
            toLower(s1.name) AS n1,
            toLower(s2.name) AS n2

       WHERE (size(n1) >= 4 AND n2 CONTAINS n1)
          OR (size(n2) >= 4 AND n1 CONTAINS n2)
          OR (
            any(word IN split(n1, ' ') WHERE size(word) > 3 AND n2 CONTAINS word)
          )

       CREATE (s1)-[:SEGMENT_CORRELATION {
         correlationType: 'semantic',
         correlation: 0.6,
         weight: 0.5,
         matchedTerms: CASE
           WHEN n2 CONTAINS n1 THEN n1
           WHEN n1 CONTAINS n2 THEN n2
           ELSE 'keyword_overlap'
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(s2)

       RETURN count(*) AS created`,
      { userId },
    );

    totalCreated += toNum(nameResult.records[0]?.get('created'));

    workerLogger.info({ userId, correlations: totalCreated }, '🔗 [Connections] Segment correlations');
    return totalCreated;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 4. ANOMALY RESONANCE (unchanged)
// ============================================================================

async function discoverAnomalyResonance(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    let totalCreated = 0;

    const fieldResult = await session.run(
      `MATCH (a:Anomaly {userId: $userId})
       WHERE a.field IS NOT NULL
         AND a.field ENDS WITH '_id'
         AND a.field <> 'id'

       WITH a, substring(a.field, 0, size(a.field) - 3) AS prefix

       MATCH (targetOt:ObjectType {userId: $userId})
       WHERE targetOt.id <> a.parentTypeId
         AND (
           toLower(targetOt.name) = toLower(prefix)
           OR toLower(targetOt.name) = toLower(prefix) + 's'
           OR toLower(targetOt.name) = toLower(prefix) + 'es'
         )

       CREATE (a)-[:ANOMALY_RESONANCE {
         resonanceType: 'field_to_type',
         impact: a.weight * 0.7,
         field: a.field,
         meaning: a.anomalyType + ' in ' + a.parentTypeName + '.' + a.field + ' impacts ' + targetOt.name + ' integrity',
         userId: $userId,
         discoveredAt: datetime()
       }]->(targetOt)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(fieldResult.records[0]?.get('created'));

    const sharedResult = await session.run(
      `MATCH (a1:Anomaly {userId: $userId})
       MATCH (a2:Anomaly {userId: $userId})
       WHERE a1.parentTypeId < a2.parentTypeId
         AND a1.anomalyType = a2.anomalyType

       MATCH (ot1:ObjectType {id: a1.parentTypeId, userId: $userId})
       MATCH (ot2:ObjectType {id: a2.parentTypeId, userId: $userId})
       WHERE (ot1)-[:RELATES_TO]-(ot2)
         OR (ot1)-[:INFERRED_FK]-(ot2)

       CREATE (a1)-[:ANOMALY_RESONANCE {
         resonanceType: 'systemic',
         impact: (a1.weight + a2.weight) / 2,
         sharedAnomalyType: a1.anomalyType,
         meaning: 'Systemic ' + a1.anomalyType + ' across ' + a1.parentTypeName + ' and ' + a2.parentTypeName,
         userId: $userId,
         discoveredAt: datetime()
       }]->(a2)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(sharedResult.records[0]?.get('created'));

    workerLogger.info({ userId, resonances: totalCreated }, '🔗 [Connections] Anomaly resonance');
    return totalCreated;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 5. DATA GRAVITY (unchanged)
// ============================================================================

async function discoverDataGravity(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot1:ObjectType {userId: $userId})
       MATCH (ot2:ObjectType {userId: $userId})
       WHERE id(ot1) < id(ot2)

       WITH ot1, ot2,
            (CASE WHEN COALESCE(ot1.totalObjects, 0) > 0
                  THEN log10(toFloat(ot1.totalObjects) + 1)
                  ELSE 0.1 END)
            * (1.0 + COALESCE(toFloat(ot1.totalLinks), 0) / 100.0) AS mass1,

            (CASE WHEN COALESCE(ot2.totalObjects, 0) > 0
                  THEN log10(toFloat(ot2.totalObjects) + 1)
                  ELSE 0.1 END)
            * (1.0 + COALESCE(toFloat(ot2.totalLinks), 0) / 100.0) AS mass2

       OPTIONAL MATCH path = shortestPath((ot1)-[*..6]-(ot2))
       WITH ot1, ot2, mass1, mass2,
            CASE WHEN path IS NOT NULL
                 THEN toFloat(length(path))
                 ELSE 6.0 END AS distance

       WITH ot1, ot2, mass1, mass2, distance,
            (mass1 * mass2) / (distance * distance) AS gravity

       WHERE gravity > 0.05

       CREATE (ot1)-[:GRAVITATIONAL_PULL {
         gravity: gravity,
         mass1: mass1,
         mass2: mass2,
         distance: distance,
         weight: CASE
           WHEN gravity > 1.0 THEN 1.0
           ELSE gravity
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(ot2)

       RETURN count(*) AS created`,
      { userId },
    );

    const created = toNum(result.records[0]?.get('created'));
    workerLogger.info({ userId, gravitationalPulls: created }, '🔗 [Connections] Data gravity');
    return created;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 6. TEMPORAL COHORT (unchanged)
// ============================================================================

async function discoverTemporalCohorts(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (p1:Property {userId: $userId})
       WHERE p1.dataType IN ['timestamp', 'timestamptz', 'date', 'datetime', 'timestamp with time zone']
          OR p1.name ENDS WITH '_at'
          OR p1.name ENDS WITH '_date'
          OR p1.name CONTAINS 'date'
          OR p1.name CONTAINS 'time'

       WITH p1.parentTypeId AS typeId1, collect(p1.name) AS temporalProps1

       MATCH (p2:Property {userId: $userId})
       WHERE p2.parentTypeId > typeId1
         AND (p2.dataType IN ['timestamp', 'timestamptz', 'date', 'datetime', 'timestamp with time zone']
              OR p2.name ENDS WITH '_at'
              OR p2.name ENDS WITH '_date'
              OR p2.name CONTAINS 'date'
              OR p2.name CONTAINS 'time')

       WITH typeId1, temporalProps1, p2.parentTypeId AS typeId2, collect(p2.name) AS temporalProps2

       WITH typeId1, typeId2, temporalProps1, temporalProps2,
            [p IN temporalProps1 WHERE p IN temporalProps2] AS sharedTemporal,
            size(temporalProps1) AS t1Count,
            size(temporalProps2) AS t2Count

       WITH typeId1, typeId2, sharedTemporal,
            toFloat(size(sharedTemporal)) AS shared,
            toFloat(t1Count + t2Count) AS total

       MATCH (ot1:ObjectType {id: typeId1, userId: $userId})
       MATCH (ot2:ObjectType {id: typeId2, userId: $userId})

       WHERE NOT (ot1)-[:TEMPORAL_COHORT]-(ot2)

       WITH ot1, ot2, sharedTemporal, shared, total,
            CASE WHEN total > 0 THEN shared / total ELSE 0 END AS alignment,
            CASE WHEN size(sharedTemporal) > 0 THEN 0.6 ELSE 0.3 END AS baseWeight

       WHERE alignment > 0 OR size(sharedTemporal) > 0

       CREATE (ot1)-[:TEMPORAL_COHORT {
         sharedTemporalProps: CASE WHEN size(sharedTemporal) > 0
                              THEN reduce(s = '', p IN sharedTemporal | s + p + ',')
                              ELSE 'temporal_pattern' END,
         alignment: alignment,
         weight: CASE
           WHEN size(sharedTemporal) >= 3 THEN 0.9
           WHEN size(sharedTemporal) >= 1 THEN 0.6
           ELSE 0.3
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(ot2)

       RETURN count(*) AS created`,
      { userId },
    );

    const created = toNum(result.records[0]?.get('created'));
    workerLogger.info({ userId, temporalCohorts: created }, '🔗 [Connections] Temporal cohorts');
    return created;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 7. DEPENDENCY INFERENCE (unchanged)
// ============================================================================

async function discoverDependencies(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    let totalCreated = 0;

    // ── From INFERRED_FK ──
    const fkResult = await session.run(
      `MATCH (dependent:ObjectType {userId: $userId})
             -[fk:INFERRED_FK]->(dependency:ObjectType {userId: $userId})
       WHERE fk.confidence >= 0.5
         AND NOT (dependent)-[:DEPENDS_ON]->(dependency)

       CREATE (dependent)-[:DEPENDS_ON {
         reason: 'foreign_key',
         fkProperty: fk.fkProperty,
         confidence: fk.confidence,
         weight: fk.confidence * 0.8,
         userId: $userId,
         discoveredAt: datetime()
       }]->(dependency)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(fkResult.records[0]?.get('created'));

    // ── From LinkPatterns ──
    const lpResult = await session.run(
      `MATCH (lp:LinkPattern {userId: $userId})
       WHERE lp.cardinality IS NOT NULL
         AND lp.sourceTypeId IS NOT NULL
         AND lp.targetTypeId IS NOT NULL
         AND lp.targetTypeId <> ''

       WITH lp,
            toLower(lp.cardinality) AS card

       WHERE card CONTAINS 'one-to-many'
          OR card CONTAINS 'one_to_many'
          OR card CONTAINS '1:n'
          OR card CONTAINS '1:many'

       MATCH (oneType:ObjectType {id: lp.sourceTypeId, userId: $userId})
       MATCH (manyType:ObjectType {id: lp.targetTypeId, userId: $userId})

       WHERE NOT (manyType)-[:DEPENDS_ON]->(oneType)

       CREATE (manyType)-[:DEPENDS_ON {
         reason: 'cardinality',
         linkName: lp.linkName,
         cardinality: lp.cardinality,
         coverage: lp.coverage,
         weight: CASE
           WHEN lp.weight > 0.7 THEN 0.9
           WHEN lp.weight > 0.4 THEN 0.7
           ELSE 0.5
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(oneType)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(lpResult.records[0]?.get('created'));

    // ── v2.0: From REAL_LINK — real data confirms dependency direction ──
    const realResult = await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[rl:REAL_LINK]->(b:ObjectType {userId: $userId})
       WHERE rl.avgLinksPerSource > 1.0
         AND NOT (a)-[:DEPENDS_ON]->(b)
         AND NOT (b)-[:DEPENDS_ON]->(a)

       CREATE (a)-[:DEPENDS_ON {
         reason: 'real_link_density',
         realLinkCount: rl.realLinkCount,
         avgLinksPerSource: rl.avgLinksPerSource,
         confidence: CASE
           WHEN rl.avgLinksPerSource > 5.0 THEN 0.95
           WHEN rl.avgLinksPerSource > 2.0 THEN 0.8
           ELSE 0.6
         END,
         weight: CASE
           WHEN rl.avgLinksPerSource > 5.0 THEN 0.95
           WHEN rl.avgLinksPerSource > 2.0 THEN 0.8
           ELSE 0.6
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(b)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(realResult.records[0]?.get('created'));

    // ── From RELATES_TO with high link count ──
    const relatesToResult = await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
       WHERE r.linkCount IS NOT NULL

       WITH a, b, r,
            CASE WHEN COALESCE(a.totalObjects, 1) > 0
                 THEN toFloat(r.linkCount) / toFloat(a.totalObjects)
                 ELSE 0 END AS linksPerObject

       WHERE linksPerObject > 0.5
         AND NOT (a)-[:DEPENDS_ON]->(b)

       CREATE (a)-[:DEPENDS_ON {
         reason: 'link_density',
         linksPerObject: linksPerObject,
         linkCount: r.linkCount,
         weight: CASE
           WHEN linksPerObject > 2.0 THEN 0.9
           WHEN linksPerObject > 1.0 THEN 0.7
           ELSE 0.5
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(b)

       RETURN count(*) AS created`,
      { userId },
    );
    totalCreated += toNum(relatesToResult.records[0]?.get('created'));

    workerLogger.info({ userId, dependencies: totalCreated }, '🔗 [Connections] Dependency inference');
    return totalCreated;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 8. SCHEMA FINGERPRINT (unchanged)
// ============================================================================

const STRUCTURAL_THRESHOLD = 0.25;

async function discoverStructuralSimilarity(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (p:Property {userId: $userId})
       WITH p.parentTypeId AS typeId, collect(p.name) AS propNames
       WITH collect({typeId: typeId, props: propNames}) AS allTypes

       UNWIND range(0, size(allTypes)-2) AS i
       UNWIND range(i+1, size(allTypes)-1) AS j
       WITH allTypes[i] AS t1, allTypes[j] AS t2

       WITH t1, t2,
            [p IN t1.props WHERE p IN t2.props] AS intersection,
            t1.props + [p IN t2.props WHERE NOT p IN t1.props] AS union

       WITH t1, t2, intersection, union,
            CASE WHEN size(union) > 0
                 THEN toFloat(size(intersection)) / size(union)
                 ELSE 0.0 END AS jaccard

       WHERE jaccard >= $threshold
         AND size(intersection) >= 2

       MATCH (ot1:ObjectType {id: t1.typeId, userId: $userId})
       MATCH (ot2:ObjectType {id: t2.typeId, userId: $userId})
       WHERE NOT (ot1)-[:STRUCTURALLY_SIMILAR]-(ot2)

       CREATE (ot1)-[:STRUCTURALLY_SIMILAR {
         similarity: jaccard,
         sharedPropertyCount: size(intersection),
         totalPropertyCount: size(union),
         sharedProperties: reduce(s = '', p IN intersection | s + p + ','),
         weight: jaccard,
         userId: $userId,
         discoveredAt: datetime()
       }]->(ot2)

       RETURN count(*) AS created`,
      { userId, threshold: STRUCTURAL_THRESHOLD },
    );

    const created = toNum(result.records[0]?.get('created'));
    workerLogger.info({ userId, structuralSimilar: created }, '🔗 [Connections] Structural similarity');
    return created;
  } finally {
    await session.close();
  }
}

// ============================================================================
// 9. INSTANCE CO-PATHS — v2.0 NEW
// ============================================================================
//
// SHARED NEIGHBOR DISCOVERY
//
// Two ObjectTypes have a "co-path" when their instances share many
// common neighbors. This reveals hidden relationships invisible at
// the schema level.
//
// Example:
//   Contact A --LINKED_TO--> Deal X
//   Company B --LINKED_TO--> Deal X
//   Contact A --LINKED_TO--> Deal Y
//   Company B --LINKED_TO--> Deal Y
//
//   → Contacts and Companies have a co-path score via shared Deals.
//     This suggests a triangular relationship even if no direct
//     Contact↔Company link exists.
//
// Algorithm:
//   For each pair of ObjectTypes (A, B):
//     1. Find all instances of A that share a neighbor with instances of B
//     2. Count shared neighbors as a Jaccard-like score
//     3. Create :CO_PATH edge if score exceeds threshold
//
// Creates :CO_PATH between ObjectType pairs with:
//   - coPathScore: normalized overlap measure
//   - sharedNeighborCount: how many shared neighbor instances
//   - viaTypes: which ObjectType(s) the shared neighbors belong to
//   - examplePairs: sample instance pairs for context

async function discoverInstanceCoPaths(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // Check if we have enough instances to make this meaningful
    const countResult = await session.run(
      `MATCH (:Object {userId: $userId})-[:LINKED_TO]-(:Object {userId: $userId})
       RETURN count(*) AS linkCount`,
      { userId },
    );
    const linkCount = toNum(countResult.records[0]?.get('linkCount'));
    if (linkCount < 3) return 0;

    const result = await session.run(
      `// For each pair of ObjectTypes, find shared neighbors via instances
       MATCH (a:Object {userId: $userId})-[:LINKED_TO]-(shared:Object {userId: $userId})-[:LINKED_TO]-(b:Object {userId: $userId})
       WHERE a.objectTypeId < b.objectTypeId
         AND a.objectTypeId <> shared.objectTypeId
         AND b.objectTypeId <> shared.objectTypeId

       // Group by ObjectType pair and shared neighbor type
       WITH a.objectTypeId AS typeA,
            b.objectTypeId AS typeB,
            shared.objectTypeId AS viaType,
            count(DISTINCT shared.id) AS sharedCount,
            count(DISTINCT a.id) AS aCount,
            count(DISTINCT b.id) AS bCount,
            collect(DISTINCT a.name)[0..3] AS sampleA,
            collect(DISTINCT b.name)[0..3] AS sampleB

       // Aggregate across all "via" types
       WITH typeA, typeB,
            sum(sharedCount) AS totalShared,
            max(aCount) AS maxA,
            max(bCount) AS maxB,
            collect(viaType) AS viaTypes,
            collect(sampleA[0])[0] AS exampleA,
            collect(sampleB[0])[0] AS exampleB

       // Jaccard-like score: shared / (A + B - shared)
       WITH typeA, typeB, totalShared, maxA, maxB, viaTypes,
            exampleA, exampleB,
            CASE WHEN (maxA + maxB - totalShared) > 0
                 THEN toFloat(totalShared) / (maxA + maxB - totalShared)
                 ELSE 0.0 END AS coPathScore

       WHERE coPathScore > 0.05 AND totalShared >= 2

       MATCH (otA:ObjectType {id: typeA, userId: $userId})
       MATCH (otB:ObjectType {id: typeB, userId: $userId})

       CREATE (otA)-[:CO_PATH {
         coPathScore: coPathScore,
         sharedNeighborCount: totalShared,
         weight: CASE
           WHEN coPathScore > 0.5 THEN 0.9
           WHEN coPathScore > 0.2 THEN 0.7
           WHEN coPathScore > 0.1 THEN 0.5
           ELSE 0.3
         END,
         viaTypeCount: size(viaTypes),
         exampleA: COALESCE(exampleA, ''),
         exampleB: COALESCE(exampleB, ''),
         meaning: otA.name + ' and ' + otB.name + ' share ' + toString(totalShared) + ' common neighbors',
         userId: $userId,
         discoveredAt: datetime()
       }]->(otB)

       RETURN count(*) AS created`,
      { userId },
    );

    const created = toNum(result.records[0]?.get('created'));
    workerLogger.info({ userId, coPaths: created }, '🔗 [Connections] Instance co-paths');
    return created;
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
