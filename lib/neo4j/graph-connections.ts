// lib/neo4j/graph-connections.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Connections Engine v1.0 — Cross-Type Intelligence
// ═══════════════════════════════════════════════════════════════════
//
// THE NERVOUS SYSTEM OF THE DIGITAL TWIN
//
// Without this engine, each ObjectType is a brilliant island —
// rich internal structure (segments, properties, anomalies) but
// blind to its siblings. The twin has organs but no nervous system.
//
// This engine discovers HIDDEN connections between ObjectTypes by
// analyzing the extracted layer. It doesn't invent relationships —
// it INFERS them from structural evidence in the real data:
//
//   "Orders has customer_id (FK) → Customers has id (PK)"
//   "Both types share email column → same entity domain"
//   "Anomaly in Orders.supplier_id → Suppliers has data quality issues"
//   "LineItems DEPENDS on Orders (95% coverage, one-to-many)"
//
// DISCOVERY ENGINES (all pure Cypher, zero AI):
//
//   1. FK Inference          → :INFERRED_FK between ObjectTypes
//   2. Shared Key Discovery  → :SHARED_KEY between Properties
//   3. Segment Correlation   → :SEGMENT_CORRELATION between Segments
//   4. Anomaly Resonance     → :ANOMALY_RESONANCE between Anomaly + ObjectType
//   5. Data Gravity          → :GRAVITATIONAL_PULL between ObjectTypes
//   6. Temporal Cohort       → :TEMPORAL_COHORT between ObjectTypes
//   7. Dependency Inference  → :DEPENDS_ON (directional) between ObjectTypes
//   8. Schema Fingerprint    → :STRUCTURALLY_SIMILAR between ObjectTypes
//
// EXECUTION ORDER IN PIPELINE:
//
//   Extraction → ★ CONNECTIONS ★ → Compute → Analytics → Synthesis
//
// Connections run AFTER extraction (needs Property, Segment, Anomaly
// nodes to exist) and BEFORE compute (so community detection, PageRank,
// health propagation all benefit from the richer edge topology).
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface ConnectionResult {
  inferredFKs: number;
  sharedKeys: number;
  segmentCorrelations: number;
  anomalyResonances: number;
  gravitationalPulls: number;
  temporalCohorts: number;
  dependencies: number;
  structuralSimilarities: number;
  totalEdgesCreated: number;
  durationMs: number;
}

// ============================================================================
// MAIN ENTRY POINT
// ============================================================================

/**
 * Discover and materialize cross-type connections.
 * Clears previous inferred edges before rebuilding.
 * Must run AFTER extractGraphStructure() and BEFORE computeAllMetrics().
 */
export async function discoverConnections(userId: string): Promise<ConnectionResult> {
  const t0 = Date.now();
  const result: ConnectionResult = {
    inferredFKs: 0, sharedKeys: 0, segmentCorrelations: 0,
    anomalyResonances: 0, gravitationalPulls: 0, temporalCohorts: 0,
    dependencies: 0, structuralSimilarities: 0, totalEdgesCreated: 0,
    durationMs: 0,
  };

  // ── Clear all previously inferred edges ──
  await clearInferredEdges(userId);

  // ── Run all discovery engines ──
  result.inferredFKs = await discoverForeignKeys(userId);
  result.sharedKeys = await discoverSharedKeys(userId);
  result.segmentCorrelations = await discoverSegmentCorrelations(userId);
  result.anomalyResonances = await discoverAnomalyResonance(userId);
  result.gravitationalPulls = await discoverDataGravity(userId);
  result.temporalCohorts = await discoverTemporalCohorts(userId);
  result.dependencies = await discoverDependencies(userId);
  result.structuralSimilarities = await discoverStructuralSimilarity(userId);

  result.totalEdgesCreated = result.inferredFKs + result.sharedKeys +
    result.segmentCorrelations + result.anomalyResonances +
    result.gravitationalPulls + result.temporalCohorts +
    result.dependencies + result.structuralSimilarities;

  result.durationMs = Date.now() - t0;

  workerLogger.info({
    userId, ...result,
  }, '🔗 [Connections] Cross-type intelligence complete');

  return result;
}

// ============================================================================
// CLEAR PREVIOUS INFERRED EDGES
// ============================================================================

const INFERRED_EDGE_TYPES = [
  'INFERRED_FK', 'SHARED_KEY', 'SEGMENT_CORRELATION',
  'ANOMALY_RESONANCE', 'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT',
  'DEPENDS_ON', 'STRUCTURALLY_SIMILAR',
];

async function clearInferredEdges(userId: string): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // Clear all inferred edge types in one pass
    // We match on userId property on source/target nodes for tenant isolation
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
// 1. FK INFERENCE — Foreign Key Discovery
// ============================================================================
//
// The most powerful connection engine. Discovers FK→PK relationships
// by matching Property nodes across ObjectTypes.
//
// Patterns detected:
//
//   EXACT MATCH:
//     Orders has "customer_id" → Customers has "id"
//     LineItems has "order_id" → Orders has "id"
//
//   SINGULAR MATCH:
//     Invoices has "customer_id" → match type name "Customers" (singular: "customer")
//
//   TYPE NAME IN PROPERTY:
//     Orders has "created_by_user" → Users (type name "user" found in prop name)
//
//   SHARED ID PATTERN:
//     Both types have "project_id" but neither IS "Projects" → both FK to same parent
//
// Creates :INFERRED_FK edges between ObjectTypes with:
//   - fkProperty: the foreign key property name
//   - pkProperty: the matched primary key property name
//   - confidence: 0-1 score based on match quality
//   - matchType: 'exact' | 'singular' | 'name_contains' | 'shared_fk'

async function discoverForeignKeys(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    let totalCreated = 0;

    // ── EXACT PATTERN: property "{typename}_id" matches ObjectType name ──
    // E.g., Orders.customer_id → Customers (strip "s", match "customer")
    const exactResult = await session.run(
      `MATCH (srcProp:Property {userId: $userId})
       WHERE srcProp.name ENDS WITH '_id'
         AND srcProp.name <> 'id'

       // Extract the prefix: "customer_id" → "customer"
       WITH srcProp,
            substring(srcProp.name, 0, size(srcProp.name) - 3) AS prefix

       // Find target ObjectTypes whose name matches the prefix
       MATCH (targetOt:ObjectType {userId: $userId})
       WHERE targetOt.id <> srcProp.parentTypeId
         AND (
           toLower(targetOt.name) = toLower(prefix)                          // exact: "customer"
           OR toLower(targetOt.name) = toLower(prefix) + 's'                 // plural: "customers"
           OR toLower(targetOt.name) = toLower(prefix) + 'es'                // plural: "processes"
           OR toLower(targetOt.name) = toLower(prefix) + 'ies'               // plural: "companies" (prefix "compan")
           OR replace(toLower(targetOt.name), '_', '') = toLower(prefix)      // underscore: "line_items" vs "lineitem"
           OR replace(toLower(targetOt.name), ' ', '') = toLower(prefix)      // space: "Line Items" vs "lineitem"
           OR replace(toLower(targetOt.name), ' ', '_') = toLower(prefix)     // "Line Items" → "line_items" vs "line_item"
         )

       MATCH (srcOt:ObjectType {id: srcProp.parentTypeId, userId: $userId})

       // Avoid duplicates (check both directions)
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

    // ── NAME CONTAINS: type name appears inside property name ──
    // E.g., "created_by_user_id" contains "user" → match ObjectType "Users"
    // Lower confidence because it's more speculative.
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

       // Don't create if we already have a higher-confidence FK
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

    // ── SHARED FK: Multiple types have the same *_id property ──
    // E.g., Orders.project_id AND Invoices.project_id → both point to "Projects"
    // If "Projects" type doesn't exist, link them to each other as siblings.
    const sharedFkResult = await session.run(
      `MATCH (p1:Property {userId: $userId})
       MATCH (p2:Property {userId: $userId})
       WHERE p1.name = p2.name
         AND p1.name ENDS WITH '_id'
         AND p1.parentTypeId < p2.parentTypeId    // avoid duplicates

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
// 2. SHARED KEY DISCOVERY — Homonymous Properties
// ============================================================================
//
// Two types sharing a property name suggests they operate on the same
// entity domain. "email" in Customers AND "email" in Contacts means
// both types handle the same kind of entity.
//
// Excludes common utility columns (id, created_at, updated_at, etc.)
// and columns already matched by FK inference.
//
// Creates :SHARED_KEY between Property nodes (not ObjectTypes) because
// the connection is at the property level — which specific fields overlap.

const UTILITY_COLUMNS = new Set([
  'id', 'created_at', 'updated_at', 'deleted_at', 'created_by',
  'updated_by', 'is_active', 'is_deleted', 'status', 'type',
  'name', 'description', 'notes', 'metadata', 'uuid', 'tenant_id',
  'user_id', 'org_id', 'organization_id',
]);

async function discoverSharedKeys(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // Build the exclusion list as Cypher parameter
    const excludeList = Array.from(UTILITY_COLUMNS);

    const result = await session.run(
      `MATCH (p1:Property {userId: $userId})
       MATCH (p2:Property {userId: $userId})
       WHERE p1.name = p2.name
         AND p1.parentTypeId < p2.parentTypeId
         AND NOT p1.name IN $excludeList
         AND NOT p1.name ENDS WITH '_id'

       // Weight by uniqueness: high-uniqueness shared columns are more meaningful
       WITH p1, p2,
            (COALESCE(p1.uniqueness, 0.5) + COALESCE(p2.uniqueness, 0.5)) / 2 AS avgUniqueness

       CREATE (p1)-[:SHARED_KEY {
         sharedName: p1.name,
         avgUniqueness: avgUniqueness,
         weight: CASE
           WHEN avgUniqueness > 0.8 THEN 0.9   // high uniqueness = strong signal
           WHEN avgUniqueness > 0.5 THEN 0.6   // moderate
           ELSE 0.3                              // low uniqueness (could be coincidence)
         END,
         userId: $userId,
         discoveredAt: datetime()
       }]->(p2)

       // Also create ObjectType-level edge for graph algorithms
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
// 3. SEGMENT CORRELATION — Cross-Type Segment Overlap
// ============================================================================
//
// If Customers has segment "Premium" (142 objects, 23%) and Orders
// has segment "High Value" (138 objects, 22%), the similar volume
// and percentage suggests correlation: premium customers → high value orders.
//
// Detection methods:
//   A) Volume correlation: similar percentage (±5%) across types
//   B) Name similarity: shared keywords in segment names
//   C) Description overlap: shared concepts in descriptions
//
// Creates :SEGMENT_CORRELATION between Segment nodes.

async function discoverSegmentCorrelations(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // ── Volume-based correlation ──
    // Two segments from different types with similar percentages
    const volumeResult = await session.run(
      `MATCH (s1:Segment {userId: $userId})
       MATCH (s2:Segment {userId: $userId})
       WHERE s1.parentTypeId < s2.parentTypeId
         AND s1.percentage > 0 AND s2.percentage > 0

       // Percentage similarity: within 8 percentage points
       WITH s1, s2,
            abs(s1.percentage - s2.percentage) AS pctDiff

       WHERE pctDiff < 8

       // Correlation strength inversely proportional to pctDiff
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

    // ── Name-based correlation ──
    // Segments from different types whose names share meaningful words
    // E.g., "Premium Customers" ↔ "Premium Orders"
    const nameResult = await session.run(
      `MATCH (s1:Segment {userId: $userId})
       MATCH (s2:Segment {userId: $userId})
       WHERE s1.parentTypeId < s2.parentTypeId
         AND s1.name IS NOT NULL AND s2.name IS NOT NULL
         AND size(s1.name) > 3 AND size(s2.name) > 3
         AND NOT (s1)-[:SEGMENT_CORRELATION]-(s2)

       // Extract key terms (lowercase, split conceptually)
       WITH s1, s2,
            toLower(s1.name) AS n1,
            toLower(s2.name) AS n2

       // Check if any significant word from one appears in the other
       // We check containment both ways for short meaningful terms
       WHERE (size(n1) >= 4 AND n2 CONTAINS n1)
          OR (size(n2) >= 4 AND n1 CONTAINS n2)
          OR (
            // Check individual meaningful words (>3 chars)
            // Split on space and check overlap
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
// 4. ANOMALY RESONANCE — Cross-Type Anomaly Impact
// ============================================================================
//
// An anomaly in one type often signals a problem in a related type.
//
// Detection:
//   A) Field-to-type: Anomaly on "customer_id" in Orders resonates
//      with Customers type (data integrity issue crosses the boundary)
//   B) Shared anomaly: Same anomaly type in connected types suggests
//      a systemic issue, not a local one
//   C) Missing data cascade: If type A has missing FK to type B,
//      type B's segments may be skewed
//
// Creates :ANOMALY_RESONANCE from Anomaly to impacted ObjectType.

async function discoverAnomalyResonance(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    let totalCreated = 0;

    // ── Field-to-type resonance ──
    // Anomaly on a field that looks like an FK to another type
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

    // ── Shared anomaly type resonance ──
    // Same anomaly type in related (RELATES_TO) types = systemic issue
    const sharedResult = await session.run(
      `MATCH (a1:Anomaly {userId: $userId})
       MATCH (a2:Anomaly {userId: $userId})
       WHERE a1.parentTypeId < a2.parentTypeId
         AND a1.anomalyType = a2.anomalyType

       // Check that the parent types are connected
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
// 5. DATA GRAVITY — Mass-Based Attraction
// ============================================================================
//
// Inspired by physics: massive types (high objectCount × linkCount)
// exert gravitational pull on smaller types. The closer two types
// are in the graph, the stronger the attraction.
//
// Formula:
//   gravity = (mass_A × mass_B) / distance²
//   where mass = log10(objectCount + 1) × (1 + linkCount/100)
//   and distance = shortest path length
//
// Creates :GRAVITATIONAL_PULL between ObjectType pairs with weight.
// This gives community detection a physics-based signal.

async function discoverDataGravity(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (ot1:ObjectType {userId: $userId})
       MATCH (ot2:ObjectType {userId: $userId})
       WHERE id(ot1) < id(ot2)

       // Compute mass for each
       WITH ot1, ot2,
            // Mass = log scale of objects × link density
            (CASE WHEN COALESCE(ot1.totalObjects, 0) > 0
                  THEN log10(toFloat(ot1.totalObjects) + 1)
                  ELSE 0.1 END)
            * (1.0 + COALESCE(toFloat(ot1.totalLinks), 0) / 100.0) AS mass1,

            (CASE WHEN COALESCE(ot2.totalObjects, 0) > 0
                  THEN log10(toFloat(ot2.totalObjects) + 1)
                  ELSE 0.1 END)
            * (1.0 + COALESCE(toFloat(ot2.totalLinks), 0) / 100.0) AS mass2

       // Get distance (shortest path via any relationship)
       OPTIONAL MATCH path = shortestPath((ot1)-[*..6]-(ot2))
       WITH ot1, ot2, mass1, mass2,
            CASE WHEN path IS NOT NULL
                 THEN toFloat(length(path))
                 ELSE 6.0 END AS distance

       // Gravity formula
       WITH ot1, ot2, mass1, mass2, distance,
            (mass1 * mass2) / (distance * distance) AS gravity

       // Only create edge for meaningful gravitational pull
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
// 6. TEMPORAL COHORT — Lifecycle Alignment
// ============================================================================
//
// Types that share temporal columns (created_at, order_date, invoice_date)
// and have similar temporal patterns belong to the same business lifecycle.
//
// Detection: Both types have temporal properties (date/timestamp types)
// with similar names or roles. Types in the same temporal cohort evolve
// together — when one grows, the other grows.
//
// Creates :TEMPORAL_COHORT between ObjectTypes.

const TEMPORAL_PATTERNS = [
  'created_at', 'updated_at', 'date', 'timestamp', 'time',
  '_date', '_at', 'starts_at', 'ends_at', 'due_date',
  'order_date', 'invoice_date', 'payment_date', 'ship_date',
];

async function discoverTemporalCohorts(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    // Find pairs of types that both have temporal properties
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

       // Find shared temporal property names
       WITH typeId1, typeId2, temporalProps1, temporalProps2,
            [p IN temporalProps1 WHERE p IN temporalProps2] AS sharedTemporal,
            size(temporalProps1) AS t1Count,
            size(temporalProps2) AS t2Count

       // Cohort strength based on shared temporal props + total temporal richness
       WITH typeId1, typeId2, sharedTemporal,
            toFloat(size(sharedTemporal)) AS shared,
            toFloat(t1Count + t2Count) AS total

       MATCH (ot1:ObjectType {id: typeId1, userId: $userId})
       MATCH (ot2:ObjectType {id: typeId2, userId: $userId})

       WHERE NOT (ot1)-[:TEMPORAL_COHORT]-(ot2)

       // Temporal alignment: shared / min(t1, t2) — how aligned are their lifecycles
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
// 7. DEPENDENCY INFERENCE — Directional Dependencies
// ============================================================================
//
// Converts undirected RELATES_TO and LinkPattern data into directional
// DEPENDS_ON edges. The direction matters: "LineItems DEPENDS ON Orders"
// means if Orders breaks, LineItems is affected.
//
// Inference rules:
//   - One-to-many: the "many" side depends on the "one" side
//   - FK direction: the type WITH the FK depends on the type it points to
//   - Coverage: high coverage (>70%) = strong dependency
//   - Cardinality + coverage combined give dependency weight
//
// Creates :DEPENDS_ON from dependent → dependency (the arrow points
// to what you depend ON).

async function discoverDependencies(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    let totalCreated = 0;

    // ── From INFERRED_FK: FK source DEPENDS ON FK target ──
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

    // ── From LinkPatterns: one-to-many cardinality ──
    // The "many" side depends on the "one" side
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

       // Many side depends on the one side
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

    // ── From RELATES_TO with high link count (one direction dominates) ──
    const relatesToResult = await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
       WHERE r.linkCount IS NOT NULL

       // If A→B has way more links than A has objects, B is the parent
       WITH a, b, r,
            CASE WHEN COALESCE(a.totalObjects, 1) > 0
                 THEN toFloat(r.linkCount) / toFloat(a.totalObjects)
                 ELSE 0 END AS linksPerObject

       // High links-per-object = A has many references to B = A depends on B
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
// 8. SCHEMA FINGERPRINT — Structural Similarity
// ============================================================================
//
// Types with similar schema "shapes" are structurally related even if
// they don't share explicit FKs. This uses a fingerprint comparison:
//
//   fingerprint = set of (property_name, data_type, role) tuples
//
// Jaccard similarity on these tuples. Higher similarity = similar domain.
//
// E.g., Customers and Vendors might both have: name, email, phone,
// address, created_at → high structural similarity.
//
// Different from Shared Key (which finds individual property matches).
// This looks at OVERALL schema shape — the gestalt.
//
// Creates :STRUCTURALLY_SIMILAR between ObjectTypes with a similarity score.

const STRUCTURAL_THRESHOLD = 0.25;

async function discoverStructuralSimilarity(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `// Collect property names per ObjectType
       MATCH (p:Property {userId: $userId})
       WITH p.parentTypeId AS typeId, collect(p.name) AS propNames
       WITH collect({typeId: typeId, props: propNames}) AS allTypes

       // Compare all pairs
       UNWIND range(0, size(allTypes)-2) AS i
       UNWIND range(i+1, size(allTypes)-1) AS j
       WITH allTypes[i] AS t1, allTypes[j] AS t2

       // Jaccard similarity on property names
       WITH t1, t2,
            [p IN t1.props WHERE p IN t2.props] AS intersection,
            t1.props + [p IN t2.props WHERE NOT p IN t1.props] AS union

       WITH t1, t2, intersection, union,
            CASE WHEN size(union) > 0
                 THEN toFloat(size(intersection)) / size(union)
                 ELSE 0.0 END AS jaccard

       WHERE jaccard >= $threshold
         AND size(intersection) >= 2    // at least 2 shared properties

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
// HELPERS
// ============================================================================

function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}