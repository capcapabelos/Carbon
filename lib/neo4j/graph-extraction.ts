// lib/neo4j/graph-extraction.ts
// ═══════════════════════════════════════════════════════════════════
// Graph Extraction Engine v2.0 — BATCHED UNWIND EXTRACTION
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES (from v1.0):
// ─────────────────────────────────────────────────────────────────
// REMOVED:
//   - 1 session per ObjectType per facet (6 facets × N types = 6N sessions)
//     → batched UNWIND: 1 session per facet type for ALL ObjectTypes
//   - clearExtractedForType per type (3 queries × N types)
//     → single batched clear for all types being processed
//   - Final edge count via MATCH ... WHERE type(r) IN [...] full scan
//     → accumulate counts during extraction (zero additional queries)
//   - Individual CREATE per extracted node
//     → UNWIND $batch → CREATE (server-side batch)
//
// ADDED:
//   - extractAllBatched(): collects all items to extract per facet,
//     then writes them in a single UNWIND per facet type
//   - clearExtractedBatched(): single query clears all extracted nodes
//     for all types being processed
//   - Edge count accumulated during extraction (no final scan)
//
// UNCHANGED:
//   - Public API: extractGraphStructure(), clearAllExtracted()
//   - Delta processing by generation
//   - Extraction logic per facet (what gets extracted)
//   - Node labels and relationship types
//   - ExtractionResult interface
//
// BOTTLENECKS RESOLVED:
//   B63 — Process types one by one → batched UNWIND for all types
//   B64 — clearExtractedForType per type → single batched clear
//   B65 — Final edge count full scan → accumulated during extraction
//
// SESSION COUNT (20 types, 6 facets):
//   v1.0: 20 × 6 = 120 sessions + 20 clear + 1 edge count = ~141
//   v2.0: 1 clear + 6 UNWIND writes + 1 mark gen = 8 sessions
//         → 17x fewer sessions
//
// ═══════════════════════════════════════════════════════════════════

import { getNeo4jSession, neo4jQuery } from '@/lib/db/neo4j';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

interface ExtractionResult {
  processed: number;
  skipped: number;
  segments: number;
  properties: number;
  linkPatterns: number;
  anomalies: number;
  crossBridges: number;
  dataSources: number;
  edgesCreated: number;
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
// MAIN ENTRY POINT — v2.0: Batched extraction
// ============================================================================

export async function extractGraphStructure(userId: string): Promise<ExtractionResult> {
  const t0 = Date.now();
  const result: ExtractionResult = {
    processed: 0, skipped: 0,
    segments: 0, properties: 0, linkPatterns: 0,
    anomalies: 0, crossBridges: 0, dataSources: 0,
    edgesCreated: 0,
  };

  // ── Read all ObjectTypes ──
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

  // ── Build name→id map ──
  const nameToId = new Map<string, string>();
  for (const ot of otRecords) {
    nameToId.set(String(ot.name).toLowerCase(), ot.id);
  }

  // ── Filter types that need extraction (delta by generation) ──
  const toProcess: ObjectTypeRaw[] = [];
  for (const ot of otRecords) {
    const gen = toNum(ot.generation);
    const lastGen = toNum(ot.lastExtractedGen);
    if (gen <= lastGen && lastGen > 0) {
      result.skipped++;
    } else {
      toProcess.push(ot);
    }
  }

  if (toProcess.length === 0) {
    workerLogger.info({ userId, skipped: result.skipped },
      '⏭️ [Extract] All types at current generation');
    return result;
  }

  // ── Clear extracted nodes for ALL types being processed (single query) ──
  const typeIds = toProcess.map(ot => ot.id);
  await clearExtractedBatched(userId, typeIds);

  // ── Collect all items to extract ──
  const segmentItems: any[] = [];
  const propertyItems: any[] = [];
  const linkPatternItems: any[] = [];
  const anomalyItems: any[] = [];
  const crossBridgeItems: any[] = [];
  const dataSourceItems: any[] = [];

  for (const ot of toProcess) {
    // Segments
    const pop = safeParse(ot.populationAnalysis);
    if (Array.isArray(pop.segments)) {
      for (const seg of pop.segments) {
        if (!seg.name) continue;
        segmentItems.push({
          parentTypeId: ot.id,
          parentTypeName: ot.name,
          slug: slugify(seg.name),
          name: String(seg.name),
          estimatedCount: toNum(seg.count || seg.estimatedCount),
          percentage: toNum(seg.percentage || seg.pct),
          description: String(seg.description || ''),
          filterDescription: typeof seg.filters === 'object' ? JSON.stringify(seg.filters) : String(seg.filters || ''),
          gen: toNum(ot.generation),
        });
      }
    }

    // Properties (key properties only)
    const schema = safeParse(ot.schemaAnalysis);
    const columns = schema.columns || schema.properties || schema.fields || [];
    if (Array.isArray(columns)) {
      const keyProps = columns.filter((col: any) => {
        if (!col.name) return false;
        const role = String(col.role || '').toLowerCase();
        const name = String(col.name).toLowerCase();
        return role === 'identifier' || role === 'primary' || role === 'foreign_key' ||
               role === 'fk' || role === 'title' || role === 'name' ||
               (col.uniqueness && toNum(col.uniqueness) > 0.8) ||
               name.endsWith('_id') || name === 'id' || name === 'email' ||
               name === 'name' || name === 'title';
      }).slice(0, 10);

      for (const prop of keyProps) {
        propertyItems.push({
          parentTypeId: ot.id,
          parentTypeName: ot.name,
          name: String(prop.name),
          dataType: String(prop.type || prop.dataType || 'unknown'),
          role: String(prop.role || ''),
          uniqueness: toNum(prop.uniqueness),
          completeness: toNum(prop.completeness),
          nullable: prop.nullable === true,
          gen: toNum(ot.generation),
        });
      }
    }

    // Link patterns
    const topo = safeParse(ot.relationshipTopology);
    if (Array.isArray(topo.linkTypes)) {
      for (const lt of topo.linkTypes) {
        if (!lt.name) continue;
        const targetName = lt.targetType || lt.name;
        const targetId = nameToId.get(String(targetName).toLowerCase()) || '';
        const linkCount = toNum(lt.count || lt.linkCount);
        const weight = Math.min(1.0, 0.3 + (linkCount > 0 ? Math.log10(linkCount) / 5 : 0));

        linkPatternItems.push({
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
        });
      }
    }

    // Anomalies
    if (Array.isArray(pop.anomalies)) {
      for (const anom of pop.anomalies) {
        const severity = String(anom.severity || 'medium').toLowerCase();
        const weight = severity === 'critical' ? 0.95 :
                       severity === 'high' ? 0.8 :
                       severity === 'low' ? 0.3 : 0.5;

        anomalyItems.push({
          parentTypeId: ot.id,
          parentTypeName: ot.name,
          anomalyType: String(anom.type || 'unknown'),
          field: String(anom.field || anom.column || ''),
          count: toNum(anom.count),
          severity,
          description: String(anom.description || ''),
          weight,
          gen: toNum(ot.generation),
        });
      }
    }

    // Cross bridges
    const ctx = safeParse(ot.crossTypeContext);
    if (Array.isArray(ctx.relatedTypes)) {
      for (const rt of ctx.relatedTypes) {
        if (!rt.name) continue;
        const targetId = nameToId.get(String(rt.name).toLowerCase()) || '';
        if (!targetId) continue;

        const strength = String(rt.strength || 'moderate').toLowerCase();
        const weight = strength === 'strong' ? 0.8 : strength === 'weak' ? 0.3 : 0.55;

        crossBridgeItems.push({
          sourceTypeId: ot.id,
          sourceTypeName: ot.name,
          targetTypeId: targetId,
          targetTypeName: String(rt.name),
          relationship: String(rt.relationship || ''),
          strength,
          sharedFields: JSON.stringify(rt.sharedFields || []),
          weight,
          gen: toNum(ot.generation),
        });
      }
    }

    // Data sources
    const lineage = safeParse(ot.dataLineage);
    const sourceName = lineage.originDataset || lineage.sourceService ||
                       lineage.source || lineage.dataset || '';
    if (sourceName) {
      dataSourceItems.push({
        parentTypeId: ot.id,
        parentTypeName: ot.name,
        sourceName: String(sourceName),
        sourceService: String(lineage.sourceService || lineage.service || ''),
        ingestionPath: String(lineage.ingestionPath || lineage.path || ''),
        freshness: String(lineage.freshness || lineage.updateFrequency || ''),
        gen: toNum(ot.generation),
      });
    }
  }

  // ── BATCHED WRITES: One UNWIND per facet type ──

  if (segmentItems.length > 0) {
    await batchCreateSegments(userId, segmentItems);
    result.segments = segmentItems.length;
    result.edgesCreated += segmentItems.length;
  }

  if (propertyItems.length > 0) {
    await batchCreateProperties(userId, propertyItems);
    result.properties = propertyItems.length;
    result.edgesCreated += propertyItems.length;
  }

  if (linkPatternItems.length > 0) {
    await batchCreateLinkPatterns(userId, linkPatternItems);
    result.linkPatterns = linkPatternItems.length;
    // Each LP creates 1-2 edges (source + optional target)
    result.edgesCreated += linkPatternItems.length + linkPatternItems.filter(lp => lp.targetTypeId).length;
  }

  if (anomalyItems.length > 0) {
    await batchCreateAnomalies(userId, anomalyItems);
    result.anomalies = anomalyItems.length;
    result.edgesCreated += anomalyItems.length;
  }

  if (crossBridgeItems.length > 0) {
    await batchCreateCrossBridges(userId, crossBridgeItems);
    result.crossBridges = crossBridgeItems.length;
    result.edgesCreated += crossBridgeItems.length * 2; // source + target edge
  }

  if (dataSourceItems.length > 0) {
    await batchCreateDataSources(userId, dataSourceItems);
    result.dataSources = dataSourceItems.length;
    result.edgesCreated += dataSourceItems.length;
  }

  result.processed = toProcess.length;

  // ── Mark all processed types as extracted (single query) ──
  const genUpdates = toProcess.map(ot => ({ id: ot.id, gen: toNum(ot.generation) }));
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `UNWIND $updates AS u
       MATCH (ot:ObjectType {id: u.id, userId: $userId})
       SET ot.lastExtractedGen = u.gen`,
      { userId, updates: genUpdates },
    );
  } finally {
    await session.close();
  }

  const durationMs = Date.now() - t0;
  workerLogger.info({
    userId, ...result, durationMs,
  }, `🧬 [Extract] Done: ${result.processed} types, ${result.edgesCreated} edges`);

  return result;
}

// ============================================================================
// BATCHED CLEAR — Single query for all types being processed
// ============================================================================

async function clearExtractedBatched(userId: string, typeIds: string[]): Promise<void> {
  if (typeIds.length === 0) return;

  const session = getNeo4jSession('WRITE');
  try {
    // Clear all extracted node types in one query using label-based matching
    await session.run(
      `MATCH (n {userId: $userId})
       WHERE (n:Segment OR n:Property OR n:Anomaly OR n:DataSource)
         AND n.parentTypeId IN $typeIds
       DETACH DELETE n`,
      { userId, typeIds },
    );

    await session.run(
      `MATCH (n {userId: $userId})
       WHERE (n:LinkPattern OR n:CrossBridge)
         AND n.sourceTypeId IN $typeIds
       DETACH DELETE n`,
      { userId, typeIds },
    );
  } finally {
    await session.close();
  }
}

// ============================================================================
// BATCHED CREATES — One UNWIND per facet type
// ============================================================================

async function batchCreateSegments(userId: string, items: any[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `UNWIND $items AS item
       CREATE (s:Segment {
         userId: $userId,
         parentTypeId: item.parentTypeId,
         parentTypeName: item.parentTypeName,
         slug: item.slug,
         name: item.name,
         estimatedCount: item.estimatedCount,
         percentage: item.percentage,
         description: item.description,
         filterDescription: item.filterDescription,
         extractedGen: item.gen
       })
       WITH s, item
       MATCH (ot:ObjectType {id: item.parentTypeId})
       CREATE (s)-[:SEGMENT_OF {weight: 0.9}]->(ot)`,
      { userId, items },
    );
  } finally {
    await session.close();
  }
}

async function batchCreateProperties(userId: string, items: any[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `UNWIND $items AS item
       CREATE (p:Property {
         userId: $userId,
         parentTypeId: item.parentTypeId,
         parentTypeName: item.parentTypeName,
         name: item.name,
         dataType: item.dataType,
         role: item.role,
         uniqueness: item.uniqueness,
         completeness: item.completeness,
         nullable: item.nullable,
         extractedGen: item.gen
       })
       WITH p, item
       MATCH (ot:ObjectType {id: item.parentTypeId})
       CREATE (p)-[:PROPERTY_OF {weight: 0.7}]->(ot)`,
      { userId, items },
    );
  } finally {
    await session.close();
  }
}

async function batchCreateLinkPatterns(userId: string, items: any[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    // Create LinkPattern nodes + source edge
    await session.run(
      `UNWIND $items AS item
       CREATE (lp:LinkPattern {
         userId: $userId,
         sourceTypeId: item.sourceTypeId,
         sourceTypeName: item.sourceTypeName,
         targetTypeId: item.targetTypeId,
         targetTypeName: item.targetTypeName,
         linkName: item.linkName,
         cardinality: item.cardinality,
         linkCount: item.linkCount,
         coverage: item.coverage,
         avgLinksPerObject: item.avg,
         meaning: item.meaning,
         weight: item.weight,
         extractedGen: item.gen
       })
       WITH lp, item
       MATCH (src:ObjectType {id: item.sourceTypeId})
       CREATE (lp)-[:LINKS {weight: item.weight, direction: 'outbound'}]->(src)`,
      { userId, items },
    );

    // Create target edges (separate query — only for items with targetTypeId)
    const withTarget = items.filter(i => i.targetTypeId);
    if (withTarget.length > 0) {
      await session.run(
        `UNWIND $items AS item
         MATCH (lp:LinkPattern {userId: $userId, sourceTypeId: item.sourceTypeId, linkName: item.linkName})
         MATCH (tgt:ObjectType {id: item.targetTypeId})
         CREATE (lp)-[:LINKS {weight: item.weight, direction: 'inbound'}]->(tgt)`,
        { userId, items: withTarget },
      );
    }
  } finally {
    await session.close();
  }
}

async function batchCreateAnomalies(userId: string, items: any[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `UNWIND $items AS item
       CREATE (a:Anomaly {
         userId: $userId,
         parentTypeId: item.parentTypeId,
         parentTypeName: item.parentTypeName,
         anomalyType: item.anomalyType,
         field: item.field,
         count: item.count,
         severity: item.severity,
         description: item.description,
         weight: item.weight,
         extractedGen: item.gen
       })
       WITH a, item
       MATCH (ot:ObjectType {id: item.parentTypeId})
       CREATE (a)-[:ANOMALY_IN {weight: item.weight}]->(ot)`,
      { userId, items },
    );
  } finally {
    await session.close();
  }
}

async function batchCreateCrossBridges(userId: string, items: any[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `UNWIND $items AS item
       CREATE (cb:CrossBridge {
         userId: $userId,
         sourceTypeId: item.sourceTypeId,
         sourceTypeName: item.sourceTypeName,
         targetTypeId: item.targetTypeId,
         targetTypeName: item.targetTypeName,
         relationship: item.relationship,
         strength: item.strength,
         sharedFields: item.sharedFields,
         weight: item.weight,
         extractedGen: item.gen
       })
       WITH cb, item
       MATCH (src:ObjectType {id: item.sourceTypeId})
       CREATE (cb)-[:BRIDGES {weight: item.weight, role: 'source'}]->(src)
       WITH cb, item
       MATCH (tgt:ObjectType {id: item.targetTypeId})
       CREATE (cb)-[:BRIDGES {weight: item.weight, role: 'target'}]->(tgt)`,
      { userId, items },
    );
  } finally {
    await session.close();
  }
}

async function batchCreateDataSources(userId: string, items: any[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `UNWIND $items AS item
       CREATE (ds:DataSource {
         userId: $userId,
         parentTypeId: item.parentTypeId,
         parentTypeName: item.parentTypeName,
         sourceName: item.sourceName,
         sourceService: item.sourceService,
         ingestionPath: item.ingestionPath,
         freshness: item.freshness,
         extractedGen: item.gen
       })
       WITH ds, item
       MATCH (ot:ObjectType {id: item.parentTypeId})
       CREATE (ds)-[:FEEDS {weight: 0.8}]->(ot)`,
      { userId, items },
    );
  } finally {
    await session.close();
  }
}

// ============================================================================
// FULL CLEAR (unchanged logic, slightly optimized)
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
  if (typeof jsonStr === 'object') return jsonStr;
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
