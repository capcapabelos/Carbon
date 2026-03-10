// lib/workers/neo4j-sync.ts
/**
 * Neo4j Sync Worker v3.0.1 — REAL TWIN: Object Instances + Links
 *
 * v3.0.2 FIX:
 *   - extractGeoCoordinates(): multi-source fallback chain for geo coords.
 *     Priority: source_refs.coordinates → properties.geo_latitude/geo_longitude
 *     → properties.latitude/longitude → properties.lat/lon/lng
 *     → nested objects (coordinates, location, geo).
 *     Supports string coercion via parseFloat.
 *
 * v3.0.1 FIX:
 *   - syncObjectInstancesBatched: removed reference to non-existent
 *     `o.metadata` column. Geo coordinates are now extracted from
 *     `o.properties` (jsonb) instead. Selects `o.source_refs` in place
 *     of `o.metadata`.
 *   - syncObjectLinksBatched: changed JOIN → LEFT JOIN on link_types
 *     so links still sync if link_types row is missing.
 *
 * v3.0 CHANGES (from v2.3):
 * ─────────────────────────────────────────────────────────────────────
 * ADDED:
 *   - Phase 5: syncObjectInstancesBatched() — Reads ALL active objects
 *     from Supabase `objects` table, creates :Object nodes with UNWIND
 *     MERGE, links each to its :ObjectType via [:INSTANCE_OF].
 *     Supports geo coordinates → Neo4j point() for spatial queries.
 *
 *   - Phase 6: syncObjectLinksBatched() — Reads from `object_links`
 *     joined with `link_types`, creates [:LINKED_TO] edges between
 *     :Object nodes with linkTypeId as merge key (supports multiple
 *     relationship types between the same pair of objects).
 *
 *   - cleanupStaleObjects() — After sync, deletes :Object nodes and
 *     [:LINKED_TO] edges whose syncGen < current run. Handles
 *     deletions, status changes, and manual removals automatically.
 *
 *   - cleanupDeletedTypes() now also cascade-deletes :Object nodes
 *     belonging to deleted ObjectTypes.
 *
 *   - Object sync ALWAYS runs (even when no ObjectType nets changed),
 *     because objects can be created/edited/deleted manually at any
 *     time, independent of the Networker analysis cycle.
 *
 *   - INSTANCE_BATCH_SIZE config (default: 200) — larger batches for
 *     instance-level sync since Object nodes are lighter than
 *     ObjectType nodes.
 *
 * ARCHITECTURE:
 *   Phase 1: User node                          (always)
 *   Phase 2: ObjectType nodes                   (when nets changed)
 *   Phase 3: Relationships between types        (when nets changed)
 *   Phase 4: Net nodes                          (when nets changed)
 *   Phase 5: Object instances → :Object nodes   (ALWAYS)
 *   Phase 6: Object links → [:LINKED_TO] edges  (ALWAYS)
 *   Phase 7: Cleanup stale + deleted             (always)
 *   Phase 8: Chain → Digital Twin                (always)
 *
 * NEO4J GRAPH MODEL (after v3.0):
 *   (:User)-[:OWNS]->(:ObjectType)
 *   (:ObjectType)<-[:INSTANCE_OF]-(:Object)
 *   (:Object)-[:LINKED_TO {linkTypeId}]->(:Object)
 *   (:Net)-[:REPRESENTS]->(:ObjectType)
 *   (:ObjectType)-[:RELATES_TO]->(:ObjectType)
 *
 * v2.3 (retained): type_deleted fast path, explicit cleanup IDs
 * v2.2 (retained): cleanupDeletedTypes explicit-only
 * v2.1 (retained): pruneStaleRelationships source-side only
 * v2.0 (retained): UNWIND batched sync, Aura-tier-aware config
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import { getNeo4jSession, ensureNeo4jSchema } from '@/lib/db/neo4j';
import { enqueueDigitalTwinJob } from '@/lib/workers/digital-twin';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'neo4j-sync';

const CFG = {
  CONCURRENCY: parseInt(process.env.NEO4J_SYNC_CONCURRENCY || '1', 10),
  DEBOUNCE_MS: 15_000,
  /** Batch size for ObjectType/Net/Relationship UNWIND */
  BATCH_SIZE: parseInt(process.env.NEO4J_SYNC_BATCH_SIZE || '50', 10),
  /** Batch size for Object instance/link UNWIND — larger because nodes are lighter */
  INSTANCE_BATCH_SIZE: parseInt(process.env.NEO4J_INSTANCE_BATCH_SIZE || '200', 10),
};

// ============================================================================
// TYPES
// ============================================================================

export interface Neo4jSyncJobData {
  userId: string;
  triggerType: 'net_updated' | 'manual' | 'scheduled' | 'initial' | 'type_deleted';
  objectTypeId?: string;
  /** v2.3: Explicit ObjectType IDs to clean from Neo4j.
   *  Passed by API routes when user deletes ObjectTypes.
   *  Decoupled from net row survival — works even if FK cascade
   *  already deleted the net row from Postgres. */
  deletedTypeIds?: string[];
}

interface NetRow {
  id: string;
  user_id: string;
  object_type_id: string;
  schema_analysis: any;
  relationship_topology: any;
  population_analysis: any;
  cross_type_context: any;
  data_lineage: any;
  synthesis: string;
  data_fingerprint: any;
  status: string;
  generation: number;
  last_analyzed_at: string | null;
}

interface DerivedRelationship {
  sourceObjectTypeId: string;
  targetObjectTypeName: string;
  linkType: string;
  displayName: string;
  cardinality: string;
  linkCount: number;
  coveragePct: number;
  avgLinksPerObject: number;
  meaning: string;
}

// ============================================================================
// QUEUE + ENQUEUE (unchanged)
// ============================================================================

let queue: Queue | null = null;

function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: 3600, count: 50 },
        removeOnFail: { age: 86400, count: 100 },
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    });
  }
  return queue;
}

export async function enqueueNeo4jSyncJob(data: Neo4jSyncJobData): Promise<string> {
  const q = getQueue();
  const jobId = `neo4j-sync-${data.userId}-${data.triggerType}-${Date.now()}`;
  const job = await q.add('sync', data, {
    jobId,
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' || data.triggerType === 'type_deleted' ? 1 : 3,
    delay: data.triggerType === 'manual' || data.triggerType === 'initial' || data.triggerType === 'type_deleted' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '🔵 [Neo4jSync] Enqueued');
  return job.id || jobId;
}

// ============================================================================
// JOB PROCESSOR — v3.0: Always syncs Object instances + links
// ============================================================================

async function processJob(job: Job<Neo4jSyncJobData>): Promise<void> {
  const { userId, triggerType, objectTypeId, deletedTypeIds } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType, objectTypeId, deletedTypeIds },
    '🔵 [Neo4jSync] Starting');

  try {
    await ensureNeo4jSchema();
    await job.updateProgress(5);

    // ── v2.3: Fast path for type_deleted — cleanup + chain ──
    if (triggerType === 'type_deleted') {
      if (deletedTypeIds && deletedTypeIds.length > 0) {
        await cleanupDeletedTypes(userId, deletedTypeIds);
      }

      try {
        await enqueueDigitalTwinJob({ userId, triggerType: 'sync_complete' });
      } catch (chainErr: any) {
        workerLogger.warn({ userId, err: chainErr.message },
          '⚠️ [Neo4jSync] DigitalTwin chain failed');
      }

      await job.updateProgress(100);
      workerLogger.info({ userId, deletedTypeIds, durationMs: Date.now() - t0 },
        '✅ [Neo4jSync] Type deletion cleanup done');
      return;
    }

    // ── Load nets from Supabase ──
    let netQuery = `
      SELECT id, user_id, object_type_id,
             schema_analysis, relationship_topology,
             population_analysis, cross_type_context,
             data_lineage, synthesis, data_fingerprint,
             status, generation, last_analyzed_at
      FROM net WHERE user_id = $1 AND status = 'ready'
    `;
    const params: any[] = [userId];
    if (objectTypeId) {
      netQuery += ` AND object_type_id = $2`;
      params.push(objectTypeId);
    }

    const { rows: netRows } = await workerDb.query(netQuery, params);
    await job.updateProgress(10);

    // syncGen is used to mark all touched nodes/edges — stale ones get cleaned
    const syncGen = Date.now();

    // ── Phase 1: User node (always) ──
    await syncUserNode(userId);
    await job.updateProgress(12);

    // ── Phase 2–4: Type-level sync (conditional on nets) ──
    let netsSynced = 0;
    let relsSynced = 0;

    if (netRows.length > 0) {
      const otIds = netRows.map((r: NetRow) => r.object_type_id);
      const { rows: otRows } = await workerDb.query(
        `SELECT id, name, plural_name, description, source_service, dataset_name,
                primary_key_column, title_column
         FROM object_types WHERE id = ANY($1) AND user_id = $2`,
        [otIds, userId],
      );
      const otMap = new Map(otRows.map((ot: any) => [ot.id, ot]));

      const netsToSync = await filterByGeneration(userId, netRows);
      const targetNets = (triggerType === 'manual' || triggerType === 'initial')
        ? netRows
        : netsToSync;

      if (targetNets.length > 0) {
        workerLogger.info({
          userId, totalNets: netRows.length, syncing: targetNets.length, trigger: triggerType,
        }, '📊 [Neo4jSync] Syncing type-level to Neo4j');

        // Phase 2: ObjectType nodes
        await syncObjectTypeNodesBatched(userId, targetNets, otMap);
        await job.updateProgress(28);

        // Phase 3: Relationships between types
        const relationships = deriveRelationships(targetNets, otMap);

        const { rows: allUserOtRows } = await workerDb.query(
          `SELECT id, name FROM object_types WHERE user_id = $1 AND status = 'active'`,
          [userId],
        );
        const nameToId = new Map<string, string>();
        for (const row of allUserOtRows) {
          nameToId.set(row.name.toLowerCase(), row.id);
        }

        await syncRelationshipsBatched(userId, relationships, nameToId);

        const syncedOtIds = targetNets.map((n: NetRow) => n.object_type_id);
        const currentLinkKeys = relationships.map(r => {
          const targetId = nameToId.get(r.targetObjectTypeName.toLowerCase());
          return targetId ? `${r.sourceObjectTypeId}→${targetId}:${r.linkType}` : null;
        }).filter(Boolean) as string[];

        await pruneStaleRelationships(userId, syncedOtIds, currentLinkKeys);
        await job.updateProgress(42);

        // Phase 4: Net nodes
        await syncNetNodesBatched(userId, targetNets);
        await job.updateProgress(50);

        netsSynced = targetNets.length;
        relsSynced = relationships.length;
      }
    }

    // ══════════════════════════════════════════════════════════════════
    // Phase 5: Object instances — ALWAYS RUNS
    // ══════════════════════════════════════════════════════════════════

    const objSynced = await syncObjectInstancesBatched(userId, syncGen);
    await job.updateProgress(72);

    // ══════════════════════════════════════════════════════════════════
    // Phase 6: Object links — ALWAYS RUNS
    // ══════════════════════════════════════════════════════════════════

    const linksSynced = await syncObjectLinksBatched(userId, syncGen);
    await job.updateProgress(86);

    // ── Phase 7: Cleanup ──
    const stale = await cleanupStaleObjects(userId, syncGen);
    await cleanupDeletedTypes(userId, deletedTypeIds);
    await job.updateProgress(95);

    const durationMs = Date.now() - t0;
    workerLogger.info({
      userId, netsSynced, relsSynced, objSynced, linksSynced,
      staleObjects: stale.objects, staleLinks: stale.links,
      durationMs,
    }, '✅ [Neo4jSync] Done');

    // ── Phase 8: Chain → Digital Twin ──
    try {
      await enqueueDigitalTwinJob({ userId, triggerType: 'sync_complete' });
      workerLogger.info({ userId }, '🔗 [Neo4jSync] Chained → DigitalTwin');
    } catch (chainErr: any) {
      workerLogger.warn({ userId, err: chainErr.message },
        '⚠️ [Neo4jSync] DigitalTwin chain failed');
    }

    await job.updateProgress(100);

  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Neo4jSync] Failed');
    throw err;
  }
}

// ============================================================================
// GENERATION FILTER (unchanged)
// ============================================================================

async function filterByGeneration(userId: string, netRows: NetRow[]): Promise<NetRow[]> {
  const session = getNeo4jSession('READ');
  try {
    const result = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       RETURN ot.id AS id, ot.generation AS generation`,
      { userId },
    );

    const neo4jGenerations = new Map<string, number>();
    for (const record of result.records) {
      neo4jGenerations.set(
        record.get('id'),
        record.get('generation')?.toNumber?.() ?? record.get('generation') ?? 0,
      );
    }

    return netRows.filter((net: NetRow) => {
      const neo4jGen = neo4jGenerations.get(net.object_type_id);
      return neo4jGen === undefined || net.generation > neo4jGen;
    });
  } finally {
    await session.close();
  }
}

// ============================================================================
// SYNC: User node (unchanged)
// ============================================================================

async function syncUserNode(userId: string): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MERGE (u:User {id: $userId})
       ON CREATE SET u.createdAt = datetime()
       SET u.lastSyncAt = datetime()`,
      { userId },
    );
  } finally {
    await session.close();
  }
}

// ============================================================================
// SYNC: ObjectType nodes — BATCHED WITH UNWIND (unchanged)
// ============================================================================

async function syncObjectTypeNodesBatched(
  userId: string,
  netRows: NetRow[],
  otMap: Map<string, any>,
): Promise<void> {
  let synced = 0;

  for (let i = 0; i < netRows.length; i += CFG.BATCH_SIZE) {
    const batch = netRows.slice(i, i + CFG.BATCH_SIZE);

    const batchParams = batch.map(net => {
      const ot = otMap.get(net.object_type_id);
      if (!ot) return null;

      return sanitizeParams({
        id: net.object_type_id,
        netId: net.id,
        name: ot.name || 'Unknown',
        pluralName: ot.plural_name || `${ot.name}s`,
        description: ot.description || '',
        sourceService: ot.source_service || '',
        datasetName: ot.dataset_name || '',
        primaryKeyColumn: ot.primary_key_column || 'id',
        titleColumn: ot.title_column || 'name',
        schemaAnalysis: safeJsonString(net.schema_analysis),
        relationshipTopology: safeJsonString(net.relationship_topology),
        populationAnalysis: safeJsonString(net.population_analysis),
        crossTypeContext: safeJsonString(net.cross_type_context),
        dataLineage: safeJsonString(net.data_lineage),
        synthesis: net.synthesis || '',
        dataFingerprint: safeJsonString(net.data_fingerprint),
        generation: net.generation,
        status: net.status,
        lastAnalyzedAt: net.last_analyzed_at ? String(net.last_analyzed_at) : null,
        totalObjects: safeExtract(net.population_analysis, 'totalActive',
          safeExtract(net.data_fingerprint, 'objectCount', 0)),
        totalLinks: safeExtract(net.data_fingerprint, 'linkCount', 0),
        propertyCount: safeExtract(net.data_fingerprint, 'propertyCount', 0),
        dataQualityScore: safeExtract(net.population_analysis, 'dataQualityScore', null),
        graphPosition: safeExtract(net.relationship_topology, 'graphPosition', null),
        centralityScore: safeExtract(net.cross_type_context, 'centralityScore', null),
        workspaceRole: safeExtract(net.cross_type_context, 'workspaceRole', null),
      });
    }).filter(Boolean);

    if (batchParams.length === 0) continue;

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS item
         MERGE (ot:ObjectType {id: item.id})
         ON CREATE SET ot.createdAt = datetime()
         SET ot.userId = $userId,
             ot.netId = item.netId,
             ot.name = item.name,
             ot.pluralName = item.pluralName,
             ot.description = item.description,
             ot.sourceService = item.sourceService,
             ot.datasetName = item.datasetName,
             ot.primaryKeyColumn = item.primaryKeyColumn,
             ot.titleColumn = item.titleColumn,
             ot.schemaAnalysis = item.schemaAnalysis,
             ot.relationshipTopology = item.relationshipTopology,
             ot.populationAnalysis = item.populationAnalysis,
             ot.crossTypeContext = item.crossTypeContext,
             ot.dataLineage = item.dataLineage,
             ot.synthesis = item.synthesis,
             ot.dataFingerprint = item.dataFingerprint,
             ot.generation = item.generation,
             ot.status = item.status,
             ot.lastAnalyzedAt = item.lastAnalyzedAt,
             ot.totalObjects = item.totalObjects,
             ot.totalLinks = item.totalLinks,
             ot.propertyCount = item.propertyCount,
             ot.dataQualityScore = item.dataQualityScore,
             ot.graphPosition = item.graphPosition,
             ot.centralityScore = item.centralityScore,
             ot.workspaceRole = item.workspaceRole,
             ot.lastSyncAt = datetime()
         WITH ot
         MERGE (u:User {id: $userId})
         MERGE (u)-[:OWNS]->(ot)`,
        { userId, batch: batchParams },
      );

      synced += batchParams.length;
    } catch (err: any) {
      workerLogger.error({ userId, batchStart: i, batchSize: batch.length, err: err.message },
        '❌ [Neo4jSync] ObjectType batch failed — falling back to individual');

      for (const params of batchParams) {
        const singleSession = getNeo4jSession('WRITE');
        try {
          await singleSession.run(
            `MERGE (ot:ObjectType {id: $id})
             ON CREATE SET ot.createdAt = datetime()
             SET ot.userId = $userId, ot.name = $name, ot.generation = $generation,
                 ot.synthesis = $synthesis, ot.lastSyncAt = datetime()
             WITH ot
             MERGE (u:User {id: $userId})
             MERGE (u)-[:OWNS]->(ot)`,
            { userId, ...params },
          );
          synced++;
        } catch (innerErr: any) {
          workerLogger.error({ id: (params as any).id, err: innerErr.message },
            '❌ [Neo4jSync] Individual ObjectType sync failed — skipping');
        } finally {
          await singleSession.close();
        }
      }
    } finally {
      await session.close();
    }
  }

  workerLogger.info({ userId, synced, total: netRows.length },
    `🔵 [Neo4jSync] ObjectType nodes: ${synced}/${netRows.length}`);
}

// ============================================================================
// SYNC: Relationships — BATCHED MERGE (unchanged)
// ============================================================================

async function syncRelationshipsBatched(
  userId: string,
  relationships: DerivedRelationship[],
  nameToId: Map<string, string>,
): Promise<void> {
  if (relationships.length === 0) {
    workerLogger.info({ userId }, '🔵 [Neo4jSync] No relationships to sync');
    return;
  }

  const batchParams = relationships.map(rel => {
    const targetId = nameToId.get(rel.targetObjectTypeName.toLowerCase());
    if (!targetId) return null;

    return sanitizeParams({
      sourceId: rel.sourceObjectTypeId,
      targetId,
      linkType: rel.linkType,
      displayName: rel.displayName,
      cardinality: rel.cardinality,
      linkCount: rel.linkCount,
      coveragePct: rel.coveragePct,
      avgLinksPerObject: rel.avgLinksPerObject,
      meaning: rel.meaning,
    });
  }).filter(Boolean);

  if (batchParams.length === 0) return;

  for (let i = 0; i < batchParams.length; i += CFG.BATCH_SIZE) {
    const batch = batchParams.slice(i, i + CFG.BATCH_SIZE);

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS rel
         MATCH (source:ObjectType {id: rel.sourceId, userId: $userId})
         MATCH (target:ObjectType {id: rel.targetId, userId: $userId})
         MERGE (source)-[r:RELATES_TO {linkType: rel.linkType}]->(target)
         SET r.displayName = rel.displayName,
             r.cardinality = rel.cardinality,
             r.linkCount = rel.linkCount,
             r.coveragePct = rel.coveragePct,
             r.avgLinksPerObject = rel.avgLinksPerObject,
             r.meaning = rel.meaning,
             r.lastSyncAt = datetime()`,
        { userId, batch },
      );
    } finally {
      await session.close();
    }
  }

  workerLogger.info({ userId, relationships: batchParams.length },
    '🔵 [Neo4jSync] Relationships synced (MERGE)');
}

/**
 * Prune RELATES_TO edges no longer in the derived set.
 * Source-side only — edges owned by other types are their responsibility.
 */
async function pruneStaleRelationships(
  userId: string,
  syncedOtIds: string[],
  currentLinkKeys: string[],
): Promise<void> {
  if (syncedOtIds.length === 0) return;

  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
       WHERE a.id IN $ids
       RETURN a.id AS sourceId, b.id AS targetId, r.linkType AS linkType`,
      { userId, ids: syncedOtIds },
    );

    const currentSet = new Set(currentLinkKeys);
    const toDelete: Array<{ sourceId: string; targetId: string; linkType: string }> = [];

    for (const record of result.records) {
      const key = `${record.get('sourceId')}→${record.get('targetId')}:${record.get('linkType')}`;
      if (!currentSet.has(key)) {
        toDelete.push({
          sourceId: record.get('sourceId'),
          targetId: record.get('targetId'),
          linkType: record.get('linkType'),
        });
      }
    }

    if (toDelete.length > 0) {
      await session.run(
        `UNWIND $edges AS edge
         MATCH (a:ObjectType {id: edge.sourceId, userId: $userId})
               -[r:RELATES_TO {linkType: edge.linkType}]->
               (b:ObjectType {id: edge.targetId, userId: $userId})
         DELETE r`,
        { userId, edges: toDelete },
      );

      workerLogger.info({ userId, pruned: toDelete.length },
        '🧹 [Neo4jSync] Pruned stale relationships');
    }
  } finally {
    await session.close();
  }
}

// ============================================================================
// SYNC: Net nodes — BATCHED WITH UNWIND (unchanged)
// ============================================================================

async function syncNetNodesBatched(userId: string, netRows: NetRow[]): Promise<void> {
  for (let i = 0; i < netRows.length; i += CFG.BATCH_SIZE) {
    const batch = netRows.slice(i, i + CFG.BATCH_SIZE);

    const batchParams = batch.map(net => sanitizeParams({
      netId: net.id,
      objectTypeId: net.object_type_id,
      generation: net.generation,
      status: net.status,
      lastAnalyzedAt: net.last_analyzed_at ? String(net.last_analyzed_at) : null,
    }));

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS item
         MERGE (n:Net {id: item.netId})
         ON CREATE SET n.createdAt = datetime()
         SET n.userId = $userId,
             n.objectTypeId = item.objectTypeId,
             n.generation = item.generation,
             n.status = item.status,
             n.lastAnalyzedAt = item.lastAnalyzedAt,
             n.lastSyncAt = datetime()
         WITH n, item
         MATCH (ot:ObjectType {id: item.objectTypeId, userId: $userId})
         MERGE (n)-[:REPRESENTS]->(ot)`,
        { userId, batch: batchParams },
      );
    } catch (err: any) {
      workerLogger.error({ userId, batchStart: i, err: err.message },
        '❌ [Neo4jSync] Net batch failed — skipping');
    } finally {
      await session.close();
    }
  }
}

// ============================================================================
// SYNC: Object Instances — v3.0.2
//
// v3.0.2: Multi-source geo extraction via extractGeoCoordinates().
//   Fallback chain: source_refs.coordinates → properties.geo_latitude →
//   properties.latitude → properties.lat → properties.coordinates →
//   properties.location → properties.geo. Supports string coercion.
//
// v3.0.1: Removed `o.metadata` from SELECT — column does not exist on
// public.objects. The actual columns are:
//   id, object_type_id, user_id, name, primary_key, properties (jsonb),
//   source_dataset_ids, source_refs (jsonb), confidence (real), status,
//   version, merged_into_id, created_at, updated_at, created_by
//
// Uses cursor-based pagination to handle arbitrarily large object counts.
// syncGen marks every touched node — cleanup deletes anything older.
// ============================================================================

async function syncObjectInstancesBatched(
  userId: string,
  syncGen: number,
): Promise<number> {
  let synced = 0;
  let offset = 0;

  while (true) {
    // v3.0.1 FIX: Removed `o.metadata` (does not exist).
    // Added `o.source_refs` which is the actual jsonb metadata column.
    const { rows } = await workerDb.query(
      `SELECT o.id, o.name, o.object_type_id, o.primary_key,
              o.properties, o.source_refs, o.confidence
       FROM public.objects o
       WHERE o.user_id = $1 AND o.status = 'active'
       ORDER BY o.id
       LIMIT $2 OFFSET $3`,
      [userId, CFG.INSTANCE_BATCH_SIZE, offset],
    );

    if (rows.length === 0) break;

    const batchParams = rows.map((row: any) => {
      // v3.0.2: Multi-source geo extraction with fallback chain.
      // Each source is tried in priority order; first valid pair wins.
      //
      //   1. metadata.coordinates.lat/lon          ← Enrich job
      //   2. properties.geo_latitude/geo_longitude  ← AI Population
      //   3. properties.latitude/longitude          ← common formats
      //   4. properties.lat/lon/lng                 ← abbreviated formats
      //   5. properties.coordinates.lat/lon         ← nested object
      //   6. properties.location.lat/lon            ← nested object
      //   7. properties.geo.lat/lon                 ← nested object
      //
      // Each value is coerced via parseFloat to handle string numbers.

      const { lat, lon } = extractGeoCoordinates(row.properties, row.source_refs);

      return sanitizeParams({
        id: row.id,
        objectTypeId: row.object_type_id,
        name: row.name || 'Unnamed',
        primaryKey: row.primary_key || '',
        propertiesJson: safeJsonString(row.properties),
        confidence: typeof row.confidence === 'number' ? row.confidence : 1.0,
        lat,
        lon,
      });
    });

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS item
         MERGE (o:Object {id: item.id})
         ON CREATE SET o.createdAt = datetime()
         SET o.userId = $userId,
             o.objectTypeId = item.objectTypeId,
             o.name = item.name,
             o.primaryKey = item.primaryKey,
             o.propertiesJson = item.propertiesJson,
             o.confidence = item.confidence,
             o.syncGen = $syncGen,
             o.lastSyncAt = datetime(),
             o.location = CASE
               WHEN item.lat IS NOT NULL
               THEN point({latitude: toFloat(item.lat), longitude: toFloat(item.lon)})
               ELSE null
             END
         WITH o, item
         MATCH (ot:ObjectType {id: item.objectTypeId, userId: $userId})
         MERGE (o)-[:INSTANCE_OF]->(ot)`,
        { userId, batch: batchParams, syncGen },
      );

      synced += rows.length;
    } catch (err: any) {
      workerLogger.error({
        userId, batchStart: offset, batchSize: rows.length, err: err.message,
      }, '❌ [Neo4jSync] Object instance batch failed — falling back to individual');

      // Individual fallback so partial failure doesn't lose the entire batch
      for (const params of batchParams) {
        const singleSession = getNeo4jSession('WRITE');
        try {
          await singleSession.run(
            `MERGE (o:Object {id: $id})
             ON CREATE SET o.createdAt = datetime()
             SET o.userId = $userId,
                 o.objectTypeId = $objectTypeId,
                 o.name = $name,
                 o.primaryKey = $primaryKey,
                 o.propertiesJson = $propertiesJson,
                 o.confidence = $confidence,
                 o.syncGen = $syncGen,
                 o.lastSyncAt = datetime()
             WITH o
             MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
             MERGE (o)-[:INSTANCE_OF]->(ot)`,
            { userId, syncGen, ...(params as any) },
          );
          synced++;
        } catch (innerErr: any) {
          workerLogger.error({ id: (params as any).id, err: innerErr.message },
            '❌ [Neo4jSync] Individual Object sync failed — skipping');
        } finally {
          await singleSession.close();
        }
      }
    } finally {
      await session.close();
    }

    offset += rows.length;
    if (rows.length < CFG.INSTANCE_BATCH_SIZE) break;
  }

  if (synced > 0) {
    workerLogger.info({ userId, synced },
      `🔵 [Neo4jSync] Object instances: ${synced}`);
  }

  return synced;
}

// ============================================================================
// SYNC: Object Links — v3.0.1 FIX
//
// v3.0.1: Changed INNER JOIN → LEFT JOIN on link_types so that links
// still sync even if the link_types row is missing or the table
// doesn't have the expected columns.
//
// object_links schema:
//   id, link_type_id, source_object_id, target_object_id, user_id,
//   properties (jsonb), confidence (real), source_ref (jsonb),
//   created_at, created_by
//
// Uses cursor-based pagination like instances.
// ============================================================================

async function syncObjectLinksBatched(
  userId: string,
  syncGen: number,
): Promise<number> {
  let synced = 0;
  let offset = 0;

  while (true) {
    // v3.0.1 FIX: LEFT JOIN instead of INNER JOIN on link_types.
    // If link_types table doesn't exist or row is missing, lt.* will be NULL
    // and we fall back to empty strings for display names.
    const { rows } = await workerDb.query(
      `SELECT ol.id,
              ol.link_type_id,
              ol.source_object_id,
              ol.target_object_id,
              ol.confidence,
              ol.properties,
              lt.name AS link_type_name,
              lt.display_name AS link_display_name
       FROM public.object_links ol
       LEFT JOIN public.link_types lt ON ol.link_type_id = lt.id
       WHERE ol.user_id = $1
       ORDER BY ol.id
       LIMIT $2 OFFSET $3`,
      [userId, CFG.INSTANCE_BATCH_SIZE, offset],
    );

    if (rows.length === 0) break;

    const batchParams = rows.map((row: any) => sanitizeParams({
      id: row.id,
      linkTypeId: row.link_type_id,
      sourceObjectId: row.source_object_id,
      targetObjectId: row.target_object_id,
      linkTypeName: row.link_type_name || '',
      displayName: row.link_display_name || row.link_type_name || '',
      confidence: typeof row.confidence === 'number' ? row.confidence : 1.0,
    }));

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS item
         MATCH (src:Object {id: item.sourceObjectId})
         MATCH (tgt:Object {id: item.targetObjectId})
         MERGE (src)-[r:LINKED_TO {linkTypeId: item.linkTypeId}]->(tgt)
         SET r.id = item.id,
             r.linkTypeName = item.linkTypeName,
             r.displayName = item.displayName,
             r.confidence = item.confidence,
             r.userId = $userId,
             r.syncGen = $syncGen,
             r.lastSyncAt = datetime()`,
        { userId, batch: batchParams, syncGen },
      );

      synced += rows.length;
    } catch (err: any) {
      workerLogger.error({
        userId, batchStart: offset, batchSize: rows.length, err: err.message,
      }, '❌ [Neo4jSync] Object links batch failed — skipping batch');
      // For links, skip the batch rather than individual fallback
      // (link failures are less critical than node failures)
    } finally {
      await session.close();
    }

    offset += rows.length;
    if (rows.length < CFG.INSTANCE_BATCH_SIZE) break;
  }

  if (synced > 0) {
    workerLogger.info({ userId, synced },
      `🔵 [Neo4jSync] Object links: ${synced}`);
  }

  return synced;
}

// ============================================================================
// CLEANUP: Stale objects + links — v3.0
// ============================================================================

async function cleanupStaleObjects(
  userId: string,
  syncGen: number,
): Promise<{ objects: number; links: number }> {
  const session = getNeo4jSession('WRITE');
  try {
    // Step 1: Delete stale LINKED_TO edges (before deleting nodes)
    const linkResult = await session.run(
      `MATCH (:Object {userId: $userId})-[r:LINKED_TO]->(:Object {userId: $userId})
       WHERE r.syncGen < $syncGen OR r.syncGen IS NULL
       WITH r LIMIT 5000
       DELETE r
       RETURN count(r) AS deleted`,
      { userId, syncGen },
    );
    const linksDeleted = linkResult.records[0]?.get('deleted')?.toNumber?.()
      ?? linkResult.records[0]?.get('deleted') ?? 0;

    // Step 2: Delete stale Object nodes (DETACH removes any remaining edges)
    const objResult = await session.run(
      `MATCH (o:Object {userId: $userId})
       WHERE o.syncGen < $syncGen OR o.syncGen IS NULL
       WITH o LIMIT 5000
       DETACH DELETE o
       RETURN count(o) AS deleted`,
      { userId, syncGen },
    );
    const objectsDeleted = objResult.records[0]?.get('deleted')?.toNumber?.()
      ?? objResult.records[0]?.get('deleted') ?? 0;

    if (objectsDeleted > 0 || linksDeleted > 0) {
      workerLogger.info({ userId, objectsDeleted, linksDeleted },
        '🧹 [Neo4jSync] Stale objects/links cleaned');
    }

    return { objects: objectsDeleted, links: linksDeleted };
  } finally {
    await session.close();
  }
}

// ============================================================================
// CLEANUP: Explicitly deleted types — v3.0: also deletes :Object nodes
// ============================================================================

async function cleanupDeletedTypes(userId: string, explicitTypeIds?: string[]): Promise<void> {
  const typeIdsToClean = new Set<string>(explicitTypeIds || []);
  const netIdsToClean: string[] = [];

  const { rows: deletedNets } = await workerDb.query(
    `SELECT id, object_type_id FROM net WHERE user_id = $1 AND status = 'deleted'`,
    [userId],
  );

  for (const net of deletedNets) {
    typeIdsToClean.add(net.object_type_id);
    netIdsToClean.push(net.id);
  }

  if (typeIdsToClean.size === 0) return;

  const deletedOtIds = Array.from(typeIdsToClean);

  workerLogger.info({ userId, types: deletedOtIds.length, source: explicitTypeIds?.length ? 'api+db' : 'db' },
    '🧹 [Neo4jSync] Cleaning up user-deleted types');

  const session = getNeo4jSession('WRITE');
  try {
    // Step 0 (v3.0): Delete Object instances belonging to deleted types
    await session.run(
      `MATCH (o:Object {userId: $userId})
       WHERE o.objectTypeId IN $otIds
       DETACH DELETE o`,
      { userId, otIds: deletedOtIds },
    );

    // Step 1: Cascade-delete extracted children with parentTypeId
    await session.run(
      `MATCH (child {userId: $userId})
       WHERE (child:Segment OR child:Property OR child:Anomaly OR child:DataSource)
         AND child.parentTypeId IN $otIds
       DETACH DELETE child`,
      { userId, otIds: deletedOtIds },
    );

    // Step 2: Cascade-delete extracted children with sourceTypeId
    await session.run(
      `MATCH (child {userId: $userId})
       WHERE (child:LinkPattern OR child:CrossBridge)
         AND child.sourceTypeId IN $otIds
       DETACH DELETE child`,
      { userId, otIds: deletedOtIds },
    );

    // Step 3: Delete the ObjectType nodes (DETACH removes OWNS, RELATES_TO, etc.)
    await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WHERE ot.id IN $otIds
       DETACH DELETE ot`,
      { userId, otIds: deletedOtIds },
    );

    // Step 4: Delete the Net nodes
    await session.run(
      `MATCH (n:Net {userId: $userId})
       WHERE n.objectTypeId IN $otIds
       DETACH DELETE n`,
      { userId, otIds: deletedOtIds },
    );

    workerLogger.info({ userId, cleanedTypes: deletedOtIds.length },
      '🧹 [Neo4jSync] User-deleted types cleaned from Neo4j');
  } finally {
    await session.close();
  }

  // Step 5: Clean deleted net rows from Postgres (if they still exist)
  if (netIdsToClean.length > 0) {
    await workerDb.query(
      `DELETE FROM net WHERE id = ANY($1::uuid[])`,
      [netIdsToClean],
    );
  }
}

// ============================================================================
// RELATIONSHIP DERIVATION (unchanged)
// ============================================================================

function deriveRelationships(
  netRows: NetRow[],
  otMap: Map<string, any>,
): DerivedRelationship[] {
  const relationships: DerivedRelationship[] = [];
  const seen = new Set<string>();

  for (const net of netRows) {
    const ot = otMap.get(net.object_type_id);
    if (!ot) continue;

    const topology = net.relationship_topology;
    if (topology && Array.isArray(topology.linkTypes)) {
      for (const lt of topology.linkTypes) {
        const key = `${net.object_type_id}→${lt.targetType || lt.name}:${lt.name}`;
        if (seen.has(key)) continue;
        seen.add(key);

        relationships.push({
          sourceObjectTypeId: net.object_type_id,
          targetObjectTypeName: lt.targetType || lt.name,
          linkType: lt.name,
          displayName: lt.name,
          cardinality: lt.coverage || 'unknown',
          linkCount: 0, coveragePct: 0, avgLinksPerObject: 0,
          meaning: lt.meaning || lt.patterns || '',
        });
      }
    }

    const crossCtx = net.cross_type_context;
    if (crossCtx && Array.isArray(crossCtx.relatedTypes)) {
      for (const rt of crossCtx.relatedTypes) {
        const key = `${net.object_type_id}→${rt.name}:cross`;
        if (seen.has(key)) continue;
        seen.add(key);

        relationships.push({
          sourceObjectTypeId: net.object_type_id,
          targetObjectTypeName: rt.name,
          linkType: `cross_${rt.relationship || 'related'}`,
          displayName: rt.relationship || 'related',
          cardinality: rt.strength || 'moderate',
          linkCount: 0, coveragePct: 0, avgLinksPerObject: 0,
          meaning: rt.relationship || '',
        });
      }
    }
  }

  return relationships;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Multi-source geo coordinate extraction with fallback chain.
 *
 * Priority order:
 *   1. source_refs.coordinates.lat/lon         ← Enrich job puts here
 *   2. properties.geo_latitude/geo_longitude   ← AI Population puts here
 *   3. properties.latitude/longitude           ← common formats
 *   4. properties.lat / properties.lon|lng     ← abbreviated formats
 *   5. properties.coordinates.lat/lon          ← nested object
 *   6. properties.location.lat/lon             ← nested object
 *   7. properties.geo.lat/lon                  ← nested object
 *
 * Each raw value is coerced via parseFloat so string numbers ("40.7128")
 * work. The final validation (isFinite + range check) discards NaN from
 * unparseable strings.
 *
 * Returns { lat: number | null, lon: number | null }.
 */
function extractGeoCoordinates(
  properties: any,
  sourceRefs: any,
): { lat: number | null; lon: number | null } {
  const props = properties || {};
  const refs = sourceRefs || {};

  /** Coerce to number — handles number, string-number, null, undefined */
  const toNum = (v: any): number | null => {
    if (v === null || v === undefined) return null;
    const n = typeof v === 'number' ? v : parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };

  /** Validate a lat/lon pair and return it or null/null */
  const validate = (
    rawLat: any, rawLon: any,
  ): { lat: number | null; lon: number | null } => {
    const lat = toNum(rawLat);
    const lon = toNum(rawLon);
    if (lat !== null && lon !== null
      && lat >= -90 && lat <= 90
      && lon >= -180 && lon <= 180) {
      return { lat, lon };
    }
    return { lat: null, lon: null };
  };

  // 1. source_refs.coordinates (Enrich job)
  const refCoords = refs.coordinates;
  if (refCoords) {
    const r = validate(
      refCoords.lat ?? refCoords.latitude,
      refCoords.lon ?? refCoords.lng ?? refCoords.longitude,
    );
    if (r.lat !== null) return r;
  }

  // 2. properties.geo_latitude / geo_longitude (AI Population)
  {
    const r = validate(props.geo_latitude, props.geo_longitude);
    if (r.lat !== null) return r;
  }

  // 3. properties.latitude / longitude (common)
  {
    const r = validate(props.latitude, props.longitude);
    if (r.lat !== null) return r;
  }

  // 4. properties.lat / lon|lng (abbreviated)
  {
    const r = validate(props.lat, props.lon ?? props.lng);
    if (r.lat !== null) return r;
  }

  // 5–7. Nested objects: properties.coordinates, .location, .geo
  for (const nested of [props.coordinates, props.location, props.geo]) {
    if (nested && typeof nested === 'object') {
      const r = validate(
        nested.lat ?? nested.latitude,
        nested.lon ?? nested.lng ?? nested.longitude,
      );
      if (r.lat !== null) return r;
    }
  }

  return { lat: null, lon: null };
}

function safeJsonString(value: any): string {
  if (value === null || value === undefined) return '{}';
  if (typeof value === 'string') return value;
  try {
    if (value instanceof Map) return JSON.stringify(Object.fromEntries(value));
    if (typeof value === 'object' && Object.keys(value).length === 0) return '{}';
    return JSON.stringify(value);
  } catch {
    return '{}';
  }
}

function safeExtract(obj: any, key: string, fallback: any = null): string | number | boolean | null {
  if (obj === null || obj === undefined) return fallback;
  let source = obj;
  if (typeof obj === 'string') {
    try { source = JSON.parse(obj); } catch { return fallback; }
  }
  if (source instanceof Map) source = Object.fromEntries(source);
  if (typeof source !== 'object') return fallback;
  const val = source[key];
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  return fallback;
}

function sanitizeParams(params: Record<string, any>): Record<string, any> {
  let plain: Record<string, any>;
  try {
    plain = JSON.parse(JSON.stringify(params));
  } catch {
    plain = {};
    for (const [key, value] of Object.entries(params)) {
      try { plain[key] = JSON.parse(JSON.stringify(value)); }
      catch { plain[key] = String(value); }
    }
  }

  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(plain)) {
    if (value === null || value === undefined) {
      clean[key] = null;
    } else if (typeof value === 'string') {
      clean[key] = value;
    } else if (typeof value === 'number') {
      clean[key] = Number.isFinite(value) ? value : null;
    } else if (typeof value === 'boolean') {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value
        .map(v => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') ? v : String(v))
        .filter(v => v !== null && v !== undefined);
    } else if (typeof value === 'object') {
      clean[key] = JSON.stringify(value);
    } else {
      clean[key] = String(value);
    }
  }
  return clean;
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startNeo4jSyncWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [Neo4jSync] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [Neo4jSync] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[Neo4jSync] Worker error'));

  workerLogger.info(`🔵 [Neo4jSync] Worker v3.0.2 started (concurrency=${CFG.CONCURRENCY}, typeBatch=${CFG.BATCH_SIZE}, instanceBatch=${CFG.INSTANCE_BATCH_SIZE})`);
  return worker;
}

export async function stopNeo4jSyncWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNeo4jSyncWorker;