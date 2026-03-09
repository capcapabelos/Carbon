// lib/workers/neo4j-sync.ts
/**
 * Neo4j Sync Worker v2.3 — EXPLICIT-DELETE-ONLY + ROUTE-DRIVEN CLEANUP
 *
 * v2.3 CHANGES (from v2.2):
 * ─────────────────────────────────────────────────────────────────────
 * ADDED:
 *   - deletedTypeIds in Neo4jSyncJobData: API routes can pass explicit
 *     ObjectType IDs to clean from Neo4j when a user deletes them.
 *     This decouples cleanup from the net row surviving FK cascades.
 *   - triggerType 'type_deleted': fast-path that skips sync phases
 *     and goes straight to cleanup.
 *   - cleanupDeletedTypes now accepts optional explicit IDs and merges
 *     them with any nets marked status='deleted' in Postgres.
 *
 * WHY: When a user deletes an ObjectType, the Supabase FK cascade may
 * also delete the net row. The previous approach (query nets WHERE
 * status='deleted') would find nothing. Now the API route passes the
 * deleted ObjectType ID directly in the job data, so cleanup works
 * regardless of Postgres cascade behavior.
 *
 * v2.2 CHANGES (from v2.1):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - pruneOrphanedNodes() — speculative reconciliation
 * REPLACED WITH:
 *   - cleanupDeletedTypes() — explicit-only cleanup
 *
 * v2.1 FIXES (retained):
 *   - pruneStaleRelationships: source-side only
 *   - nameToId: all user object types
 *
 * v2.0 (retained):
 *   - UNWIND batched sync for ObjectTypes, Nets, Relationships
 *   - Aura-tier-aware config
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
  BATCH_SIZE: parseInt(process.env.NEO4J_SYNC_BATCH_SIZE || '50', 10),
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
// JOB PROCESSOR — v2.3: type_deleted fast path
// ============================================================================

async function processJob(job: Job<Neo4jSyncJobData>): Promise<void> {
  const { userId, triggerType, objectTypeId, deletedTypeIds } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType, objectTypeId, deletedTypeIds },
    '🔵 [Neo4jSync] Starting');

  try {
    await ensureNeo4jSchema();
    await job.updateProgress(5);

    // ── v2.3: Fast path for type_deleted — skip sync, go straight to cleanup ──
    if (triggerType === 'type_deleted') {
      if (deletedTypeIds && deletedTypeIds.length > 0) {
        await cleanupDeletedTypes(userId, deletedTypeIds);
      }

      // Also chain to Digital Twin so it refreshes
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

    // ── Standard sync flow ──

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
    if (netRows.length === 0) {
      // Even with no ready nets, run cleanup for any pending deletes
      await cleanupDeletedTypes(userId, deletedTypeIds);
      workerLogger.info({ userId }, '⏭️ [Neo4jSync] No ready nets — skipping');
      return;
    }

    await job.updateProgress(10);

    const otIds = netRows.map((r: NetRow) => r.object_type_id);
    const { rows: otRows } = await workerDb.query(
      `SELECT id, name, plural_name, description, source_service, dataset_name,
              primary_key_column, title_column
       FROM object_types WHERE id = ANY($1) AND user_id = $2`,
      [otIds, userId],
    );
    const otMap = new Map(otRows.map((ot: any) => [ot.id, ot]));

    await job.updateProgress(15);

    const netsToSync = await filterByGeneration(userId, netRows);

    const targetNets = (triggerType === 'manual' || triggerType === 'initial')
      ? netRows
      : netsToSync;

    if (targetNets.length === 0 && triggerType !== 'manual' && triggerType !== 'initial') {
      await cleanupDeletedTypes(userId, deletedTypeIds);
      workerLogger.info({ userId, totalNets: netRows.length },
        '⏭️ [Neo4jSync] All nets at current generation — skipping');
      return;
    }

    workerLogger.info({
      userId, totalNets: netRows.length, syncing: targetNets.length, trigger: triggerType,
    }, '📊 [Neo4jSync] Syncing to Neo4j');

    await job.updateProgress(20);

    // ── Phase 1: User node ──
    await syncUserNode(userId);
    await job.updateProgress(25);

    // ── Phase 2: ObjectType nodes ──
    await syncObjectTypeNodesBatched(userId, targetNets, otMap);
    await job.updateProgress(55);

    // ── Phase 3: Relationships ──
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
    await job.updateProgress(80);

    // ── Phase 4: Net nodes ──
    await syncNetNodesBatched(userId, targetNets);
    await job.updateProgress(90);

    // ── Phase 5: Clean up explicitly deleted types ──
    await cleanupDeletedTypes(userId, deletedTypeIds);
    await job.updateProgress(95);

    const durationMs = Date.now() - t0;
    workerLogger.info({
      userId, netsSynced: targetNets.length, relationships: relationships.length, durationMs,
    }, '✅ [Neo4jSync] Done');

    // ── Chain → Digital Twin ──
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
// GENERATION FILTER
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
// SYNC: User node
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
// SYNC: ObjectType nodes — BATCHED WITH UNWIND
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
// SYNC: Relationships — BATCHED MERGE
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
// SYNC: Net nodes — BATCHED WITH UNWIND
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
// CLEANUP: Explicitly deleted types — v2.3: accepts explicit IDs
//
// Two sources of truth, merged:
//   1. explicitTypeIds — passed from API route via job data (Redis).
//      Works even if FK cascade already deleted the net row from Postgres.
//   2. net rows with status='deleted' — for any cleanup that was marked
//      but not yet processed.
//
// The system NEVER decides to delete anything on its own.
// ============================================================================

async function cleanupDeletedTypes(userId: string, explicitTypeIds?: string[]): Promise<void> {
  // Merge explicit IDs + any nets marked as deleted in Postgres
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
// HELPERS (unchanged)
// ============================================================================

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

  workerLogger.info(`🔵 [Neo4jSync] Worker v2.3 started (concurrency=${CFG.CONCURRENCY}, batch=${CFG.BATCH_SIZE})`);
  return worker;
}

export async function stopNeo4jSyncWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNeo4jSyncWorker;