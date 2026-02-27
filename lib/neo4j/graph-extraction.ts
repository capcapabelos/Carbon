// lib/neo4j/graph-extraction.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Extraction Engine v1.0 — Real Data → Native Graph Structure
// ═══════════════════════════════════════════════════════════════════
//
// This engine reads the JSONB facets stored as strings on :ObjectType
// nodes (materialized by Neo4jSyncWorker) and extracts REAL structure
// into native Neo4j nodes and relationships.
//
// ZERO AI. Pure data extraction and graph engineering.
//
// What it extracts:
//
//   populationAnalysis.segments[]    → :Segment nodes
//   schemaAnalysis.columns/props     → :Property nodes (key properties only)
//   relationshipTopology.linkTypes[] → :LinkPattern nodes
//   populationAnalysis.anomalies[]   → :Anomaly nodes
//   crossTypeContext.relatedTypes[]  → :CrossBridge nodes
//   dataLineage                      → :DataSource nodes
//
// Delta processing:
//   Each ObjectType has a `generation` property set by Neo4jSyncWorker.
//   We track `lastExtractedGen` on each ObjectType.
//   Only ObjectTypes where generation > lastExtractedGen get processed.
//
// Relationships created:
//   :Segment     -[:SEGMENT_OF]->     :ObjectType     (weight: 0.9)
//   :Property    -[:PROPERTY_OF]->    :ObjectType     (weight: 0.7)
//   :LinkPattern -[:LINKS]->          :ObjectType x2  (weight: linkCount-based)
//   :Anomaly     -[:ANOMALY_IN]->     :ObjectType     (weight: severity-based)
//   :CrossBridge -[:BRIDGES]->        :ObjectType x2+ (weight: 0.6)
//   :DataSource  -[:FEEDS]->          :ObjectType     (weight: 0.8)
//   :Segment     -[:OVERLAPS]->       :Segment        (within same type, inferred)
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

interface ExtractionResult {
  processed: number;       // ObjectTypes processed
  skipped: number;         // ObjectTypes skipped (generation unchanged)
  segments: number;        // Segment nodes created
  properties: number;      // Property nodes created
  linkPatterns: number;    // LinkPattern nodes created
  anomalies: number;       // Anomaly nodes created
  crossBridges: number;    // CrossBridge nodes created
  dataSources: number;     // DataSource nodes created
  edgesCreated: number;    // Total relationships created
}

interface ObjectTypeRaw {
  id: string;
  name: string;
  userId: string;
  generation: number;
  lastExtractedGen: number | null;
  totalObjects: number;
  totalLinks: number;
  propertyCount: number;
  dataQualityScore: number | null;
  populationAnalysis: string;
  schemaAnalysis: string;
  relationshipTopology: string;
  crossTypeContext: string;
  dataLineage: string;
}

// ============================================================================
// MAIN ENTRY POINT
// ============================================================================

/**
 * Extract graph structure from ObjectType facets.
 * Delta processing: only processes ObjectTypes with new generations.
 *
 * @returns Extraction stats
 */
export async function extractGraphStructure(userId: string): Promise<ExtractionResult> {
  const t0 = Date.now();
  const result: ExtractionResult = {
    processed: 0, skipped: 0,
    segments: 0, properties: 0, linkPatterns: 0,
    anomalies: 0, crossBridges: 0, dataSources: 0,
    edgesCreated: 0,
  };

  // ── Read ObjectTypes that need extraction ──
  const otRecords = await neo4jQuery<ObjectTypeRaw>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.name AS name, ot.userId AS userId,
            ot.generation AS generation,
            ot.lastExtractedGen AS lastExtractedGen,
            ot.totalObjects AS totalObjects,
            ot.totalLinks AS totalLinks,
            ot.propertyCount AS propertyCount,
            ot.dataQualityScore AS dataQualityScore,
            ot.populationAnalysis AS populationAnalysis,
            ot.schemaAnalysis AS schemaAnalysis,
            ot.relationshipTopology AS relationshipTopology,
            ot.crossTypeContext AS crossTypeContext,
            ot.dataLineage AS dataLineage`,
    { userId },
    'READ',
  );

  if (otRecords.length === 0) {
    workerLogger.info({ userId }, '⏭️ [Extract] No ObjectTypes found');
    return result;
  }

  // ── Build name→id map for cross-references ──
  const nameToId = new Map<string, string>();
  for (const ot of otRecords) {
    nameToId.set(String(ot.name).toLowerCase(), ot.id);
  }

  // ── Process each ObjectType (delta by generation) ──
  for (const ot of otRecords) {
    const gen = toNum(ot.generation);
    const lastGen = toNum(ot.lastExtractedGen);

    if (gen <= lastGen && lastGen > 0) {
      result.skipped++;
      continue;
    }

    // Clear previous extracted nodes for THIS ObjectType only
    await clearExtractedForType(userId, ot.id);

    // Extract from each facet
    const segCount = await extractSegments(userId, ot);
    const propCount = await extractProperties(userId, ot);
    const lpCount = await extractLinkPatterns(userId, ot, nameToId);
    const anomCount = await extractAnomalies(userId, ot);
    const cbCount = await extractCrossBridges(userId, ot, nameToId);
    const dsCount = await extractDataSources(userId, ot);

    result.segments += segCount;
    result.properties += propCount;
    result.linkPatterns += lpCount;
    result.anomalies += anomCount;
    result.crossBridges += cbCount;
    result.dataSources += dsCount;
    result.processed++;

    // Mark as extracted
    await neo4jQuery(
      `MATCH (ot:ObjectType {id: $id, userId: $userId})
       SET ot.lastExtractedGen = $gen`,
      { id: ot.id, userId, gen },
    );
  }

  // ── Count total edges created ──
  const edgeResult = await neo4jQuery<{ count: number }>(
    `MATCH (a {userId: $userId})-[r]->(b {userId: $userId})
     WHERE type(r) IN ['SEGMENT_OF','PROPERTY_OF','LINKS','ANOMALY_IN','BRIDGES','FEEDS']
     RETURN count(r) AS count`,
    { userId },
    'READ',
  );
  result.edgesCreated = toNum(edgeResult[0]?.count);

  const durationMs = Date.now() - t0;
  workerLogger.info({
    userId, ...result, durationMs,
  }, `🧬 [Extract] Done: ${result.processed} types processed, ${result.skipped} skipped`);

  return result;
}

// ============================================================================
// CLEAR EXTRACTED NODES FOR A SINGLE OBJECT TYPE
// ============================================================================

async function clearExtractedForType(userId: string, objectTypeId: string): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // Delete all extracted nodes that reference this ObjectType
    await session.run(
      `MATCH (n {userId: $userId, parentTypeId: $typeId})
       WHERE n:Segment OR n:Property OR n:Anomaly OR n:DataSource
       DETACH DELETE n`,
      { userId, typeId: objectTypeId },
    );
    // LinkPatterns reference sourceTypeId
    await session.run(
      `MATCH (lp:LinkPattern {userId: $userId, sourceTypeId: $typeId})
       DETACH DELETE lp`,
      { userId, typeId: objectTypeId },
    );
    // CrossBridges reference sourceTypeId
    await session.run(
      `MATCH (cb:CrossBridge {userId: $userId, sourceTypeId: $typeId})
       DETACH DELETE cb`,
      { userId, typeId: objectTypeId },
    );
  } finally {
    await session.close();
  }
}

// ============================================================================
// EXTRACTION: SEGMENTS from populationAnalysis.segments[]
// ============================================================================
//
// Input shape (from Networker AI output):
// {
//   "segments": [
//     { "name": "Premium Customers", "count": 142, "percentage": 23.5,
//       "description": "High-value repeat buyers", "filters": {...} }
//   ]
// }

async function extractSegments(userId: string, ot: ObjectTypeRaw): Promise<number> {
  const pop = safeParse(ot.populationAnalysis);
  if (!Array.isArray(pop.segments) || pop.segments.length === 0) return 0;

  let created = 0;
  const session = getNeo4jSession('WRITE');
  try {
    for (const seg of pop.segments) {
      if (!seg.name) continue;
      const slug = slugify(seg.name);

      await session.run(
        `CREATE (s:Segment {
           userId: $userId,
           parentTypeId: $parentTypeId,
           parentTypeName: $parentTypeName,
           slug: $slug,
           name: $name,
           estimatedCount: $count,
           percentage: $pct,
           description: $desc,
           filterDescription: $filters,
           extractedGen: $gen
         })
         WITH s
         MATCH (ot:ObjectType {id: $parentTypeId})
         CREATE (s)-[:SEGMENT_OF {weight: 0.9}]->(ot)`,
        {
          userId,
          parentTypeId: ot.id,
          parentTypeName: ot.name,
          slug,
          name: String(seg.name),
          count: toNum(seg.count || seg.estimatedCount),
          pct: toNum(seg.percentage || seg.pct),
          desc: String(seg.description || ''),
          filters: typeof seg.filters === 'object' ? JSON.stringify(seg.filters) : String(seg.filters || ''),
          gen: toNum(ot.generation),
        },
      );
      created++;
    }
  } catch (err: any) {
    workerLogger.error({ userId, typeId: ot.id, err: err.message }, '❌ [Extract] Segment extraction failed');
  } finally {
    await session.close();
  }
  return created;
}

// ============================================================================
// EXTRACTION: PROPERTIES from schemaAnalysis
// ============================================================================
//
// Input shape:
// {
//   "columns": [
//     { "name": "email", "type": "text", "nullable": false,
//       "uniqueness": 0.98, "completeness": 0.95, "role": "identifier" }
//   ]
// }
// We only extract KEY properties (identifiers, high-uniqueness, foreign keys)

async function extractProperties(userId: string, ot: ObjectTypeRaw): Promise<number> {
  const schema = safeParse(ot.schemaAnalysis);
  const columns = schema.columns || schema.properties || schema.fields || [];
  if (!Array.isArray(columns) || columns.length === 0) return 0;

  // Filter to key properties: identifiers, foreign keys, high uniqueness, primary
  const keyProps = columns.filter((col: any) => {
    if (!col.name) return false;
    const role = String(col.role || '').toLowerCase();
    const name = String(col.name).toLowerCase();
    // Keep: identifiers, FKs, high uniqueness, primary keys, names/titles
    return role === 'identifier' || role === 'primary' || role === 'foreign_key' ||
           role === 'fk' || role === 'title' || role === 'name' ||
           (col.uniqueness && toNum(col.uniqueness) > 0.8) ||
           name.endsWith('_id') || name === 'id' || name === 'email' ||
           name === 'name' || name === 'title';
  });

  // Cap at 10 properties per type to keep graph manageable
  const toExtract = keyProps.slice(0, 10);
  if (toExtract.length === 0) return 0;

  let created = 0;
  const session = getNeo4jSession('WRITE');
  try {
    for (const prop of toExtract) {
      await session.run(
        `CREATE (p:Property {
           userId: $userId,
           parentTypeId: $parentTypeId,
           parentTypeName: $parentTypeName,
           name: $name,
           dataType: $dataType,
           role: $role,
           uniqueness: $uniqueness,
           completeness: $completeness,
           nullable: $nullable,
           extractedGen: $gen
         })
         WITH p
         MATCH (ot:ObjectType {id: $parentTypeId})
         CREATE (p)-[:PROPERTY_OF {weight: 0.7}]->(ot)`,
        {
          userId,
          parentTypeId: ot.id,
          parentTypeName: ot.name,
          name: String(prop.name),
          dataType: String(prop.type || prop.dataType || 'unknown'),
          role: String(prop.role || ''),
          uniqueness: toNum(prop.uniqueness),
          completeness: toNum(prop.completeness),
          nullable: prop.nullable === true,
          gen: toNum(ot.generation),
        },
      );
      created++;
    }
  } catch (err: any) {
    workerLogger.error({ userId, typeId: ot.id, err: err.message }, '❌ [Extract] Property extraction failed');
  } finally {
    await session.close();
  }
  return created;
}

// ============================================================================
// EXTRACTION: LINK PATTERNS from relationshipTopology.linkTypes[]
// ============================================================================
//
// Input shape:
// {
//   "linkTypes": [
//     { "name": "has_items", "targetType": "Line Items",
//       "cardinality": "one-to-many", "coverage": "85%",
//       "count": 1420, "meaning": "Order contains line items",
//       "avgLinksPerObject": 3.2 }
//   ]
// }

async function extractLinkPatterns(
  userId: string,
  ot: ObjectTypeRaw,
  nameToId: Map<string, string>,
): Promise<number> {
  const topo = safeParse(ot.relationshipTopology);
  if (!Array.isArray(topo.linkTypes) || topo.linkTypes.length === 0) return 0;

  let created = 0;
  const session = getNeo4jSession('WRITE');
  try {
    for (const lt of topo.linkTypes) {
      if (!lt.name) continue;

      const targetName = lt.targetType || lt.name;
      const targetId = nameToId.get(String(targetName).toLowerCase()) || '';
      const linkCount = toNum(lt.count || lt.linkCount);

      // Weight based on link volume: high count = strong pattern
      const weight = Math.min(1.0, 0.3 + (linkCount > 0 ? Math.log10(linkCount) / 5 : 0));

      await session.run(
        `CREATE (lp:LinkPattern {
           userId: $userId,
           sourceTypeId: $sourceTypeId,
           sourceTypeName: $sourceTypeName,
           targetTypeId: $targetTypeId,
           targetTypeName: $targetTypeName,
           linkName: $linkName,
           cardinality: $cardinality,
           linkCount: $linkCount,
           coverage: $coverage,
           avgLinksPerObject: $avg,
           meaning: $meaning,
           weight: $weight,
           extractedGen: $gen
         })
         WITH lp
         MATCH (src:ObjectType {id: $sourceTypeId})
         CREATE (lp)-[:LINKS {weight: $weight, direction: 'outbound'}]->(src)
         WITH lp
         MATCH (tgt:ObjectType {id: $targetTypeId})
         WHERE $targetTypeId <> ''
         CREATE (lp)-[:LINKS {weight: $weight, direction: 'inbound'}]->(tgt)`,
        {
          userId,
          sourceTypeId: ot.id,
          sourceTypeName: ot.name,
          targetTypeId: targetId,
          targetTypeName: String(targetName),
          linkName: String(lt.name),
          cardinality: String(lt.cardinality || 'unknown'),
          linkCount,
          coverage: String(lt.coverage || ''),
          avg: toNum(lt.avgLinksPerObject),
          meaning: String(lt.meaning || lt.patterns || ''),
          weight,
          gen: toNum(ot.generation),
        },
      );
      created++;
    }
  } catch (err: any) {
    workerLogger.error({ userId, typeId: ot.id, err: err.message }, '❌ [Extract] LinkPattern extraction failed');
  } finally {
    await session.close();
  }
  return created;
}

// ============================================================================
// EXTRACTION: ANOMALIES from populationAnalysis.anomalies[]
// ============================================================================
//
// Input shape:
// {
//   "anomalies": [
//     { "type": "missing_data", "field": "email", "count": 23,
//       "severity": "high", "description": "23 records missing email" }
//   ]
// }

async function extractAnomalies(userId: string, ot: ObjectTypeRaw): Promise<number> {
  const pop = safeParse(ot.populationAnalysis);
  if (!Array.isArray(pop.anomalies) || pop.anomalies.length === 0) return 0;

  let created = 0;
  const session = getNeo4jSession('WRITE');
  try {
    for (const anom of pop.anomalies) {
      const severity = String(anom.severity || 'medium').toLowerCase();
      // Weight by severity: critical=0.95, high=0.8, medium=0.5, low=0.3
      const weight = severity === 'critical' ? 0.95 :
                     severity === 'high' ? 0.8 :
                     severity === 'low' ? 0.3 : 0.5;

      await session.run(
        `CREATE (a:Anomaly {
           userId: $userId,
           parentTypeId: $parentTypeId,
           parentTypeName: $parentTypeName,
           anomalyType: $type,
           field: $field,
           count: $count,
           severity: $severity,
           description: $desc,
           weight: $weight,
           extractedGen: $gen
         })
         WITH a
         MATCH (ot:ObjectType {id: $parentTypeId})
         CREATE (a)-[:ANOMALY_IN {weight: $weight}]->(ot)`,
        {
          userId,
          parentTypeId: ot.id,
          parentTypeName: ot.name,
          type: String(anom.type || 'unknown'),
          field: String(anom.field || anom.column || ''),
          count: toNum(anom.count),
          severity,
          desc: String(anom.description || ''),
          weight,
          gen: toNum(ot.generation),
        },
      );
      created++;
    }
  } catch (err: any) {
    workerLogger.error({ userId, typeId: ot.id, err: err.message }, '❌ [Extract] Anomaly extraction failed');
  } finally {
    await session.close();
  }
  return created;
}

// ============================================================================
// EXTRACTION: CROSS BRIDGES from crossTypeContext.relatedTypes[]
// ============================================================================
//
// Input shape:
// {
//   "relatedTypes": [
//     { "name": "Customers", "relationship": "purchaser",
//       "strength": "strong", "sharedFields": ["customer_id"] }
//   ]
// }

async function extractCrossBridges(
  userId: string,
  ot: ObjectTypeRaw,
  nameToId: Map<string, string>,
): Promise<number> {
  const ctx = safeParse(ot.crossTypeContext);
  if (!Array.isArray(ctx.relatedTypes) || ctx.relatedTypes.length === 0) return 0;

  let created = 0;
  const session = getNeo4jSession('WRITE');
  try {
    for (const rt of ctx.relatedTypes) {
      if (!rt.name) continue;
      const targetId = nameToId.get(String(rt.name).toLowerCase()) || '';
      if (!targetId) continue; // Skip if target type doesn't exist

      const strength = String(rt.strength || 'moderate').toLowerCase();
      const weight = strength === 'strong' ? 0.8 :
                     strength === 'weak' ? 0.3 : 0.55;

      await session.run(
        `CREATE (cb:CrossBridge {
           userId: $userId,
           sourceTypeId: $sourceTypeId,
           sourceTypeName: $sourceTypeName,
           targetTypeId: $targetTypeId,
           targetTypeName: $targetTypeName,
           relationship: $rel,
           strength: $strength,
           sharedFields: $shared,
           weight: $weight,
           extractedGen: $gen
         })
         WITH cb
         MATCH (src:ObjectType {id: $sourceTypeId})
         CREATE (cb)-[:BRIDGES {weight: $weight, role: 'source'}]->(src)
         WITH cb
         MATCH (tgt:ObjectType {id: $targetTypeId})
         CREATE (cb)-[:BRIDGES {weight: $weight, role: 'target'}]->(tgt)`,
        {
          userId,
          sourceTypeId: ot.id,
          sourceTypeName: ot.name,
          targetTypeId: targetId,
          targetTypeName: String(rt.name),
          rel: String(rt.relationship || ''),
          strength,
          shared: JSON.stringify(rt.sharedFields || []),
          weight,
          gen: toNum(ot.generation),
        },
      );
      created++;
    }
  } catch (err: any) {
    workerLogger.error({ userId, typeId: ot.id, err: err.message }, '❌ [Extract] CrossBridge extraction failed');
  } finally {
    await session.close();
  }
  return created;
}

// ============================================================================
// EXTRACTION: DATA SOURCES from dataLineage
// ============================================================================
//
// Input shape varies, but typically:
// {
//   "originDataset": "shopify_orders",
//   "sourceService": "shopify",
//   "ingestionPath": "webhook → pipeline → objects",
//   "freshness": "real-time"
// }

async function extractDataSources(userId: string, ot: ObjectTypeRaw): Promise<number> {
  const lineage = safeParse(ot.dataLineage);
  if (Object.keys(lineage).length === 0) return 0;

  const sourceName = lineage.originDataset || lineage.sourceService ||
                     lineage.source || lineage.dataset || '';
  if (!sourceName) return 0;

  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `CREATE (ds:DataSource {
         userId: $userId,
         parentTypeId: $parentTypeId,
         parentTypeName: $parentTypeName,
         sourceName: $sourceName,
         sourceService: $service,
         ingestionPath: $path,
         freshness: $freshness,
         extractedGen: $gen
       })
       WITH ds
       MATCH (ot:ObjectType {id: $parentTypeId})
       CREATE (ds)-[:FEEDS {weight: 0.8}]->(ot)`,
      {
        userId,
        parentTypeId: ot.id,
        parentTypeName: ot.name,
        sourceName: String(sourceName),
        service: String(lineage.sourceService || lineage.service || ''),
        path: String(lineage.ingestionPath || lineage.path || ''),
        freshness: String(lineage.freshness || lineage.updateFrequency || ''),
        gen: toNum(ot.generation),
      },
    );
    return 1;
  } catch (err: any) {
    workerLogger.error({ userId, typeId: ot.id, err: err.message }, '❌ [Extract] DataSource extraction failed');
    return 0;
  } finally {
    await session.close();
  }
}

// ============================================================================
// FULL CLEAR — Remove ALL extracted nodes for a user (used on manual rebuild)
// ============================================================================

export async function clearAllExtracted(userId: string): Promise<number> {
  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (n {userId: $userId})
       WHERE n:Segment OR n:Property OR n:LinkPattern OR n:Anomaly OR n:CrossBridge OR n:DataSource
       DETACH DELETE n
       RETURN count(n) AS cleared`,
      { userId },
    );
    const cleared = toNum(result.records[0]?.get('cleared'));

    // Reset lastExtractedGen on all ObjectTypes
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       SET ot.lastExtractedGen = 0`,
      { userId },
    );

    workerLogger.info({ userId, cleared }, '🧹 [Extract] Cleared all extracted nodes');
    return cleared;
  } finally {
    await session.close();
  }
}

// ============================================================================
// HELPERS
// ============================================================================

function safeParse(jsonStr: any): any {
  if (!jsonStr || jsonStr === '{}' || jsonStr === '') return {};
  if (typeof jsonStr === 'object') return jsonStr; // already parsed
  try { return JSON.parse(jsonStr); } catch { return {}; }
}

function toNum(val: any): number {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return val;
  if (typeof val?.toNumber === 'function') return val.toNumber();
  return Number(val) || 0;
}

function slugify(s: string): string {
  return s.toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 50);
}