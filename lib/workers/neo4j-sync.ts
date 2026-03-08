// lib/workers/neo4j-sync.ts
/**
 * Neo4j Sync Worker v2.0 — SESSION-EFFICIENT BATCH SYNC
 *
 * v2.0 CHANGES (from v1.0):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - 1 session per ObjectType node → single session with UNWIND batch
 *   - 1 session per Net node → single session with UNWIND batch
 *   - clearUserRelationships DELETE all → incremental MERGE (no wipe)
 *   - syncRelationships 1 write per relationship → UNWIND batch
 *   - pruneOrphanedNodes as separate 2 queries → single combined query
 *
 * ADDED:
 *   - syncObjectTypeNodesBatched(): UNWIND $batch → MERGE per node
 *     1 session, 1 query, N nodes. Neo4j processes the UNWIND server-side.
 *   - syncNetNodesBatched(): same UNWIND pattern for :Net nodes
 *   - syncRelationshipsBatched(): UNWIND $rels → MERGE per relationship
 *     Relationships are upserted (MERGE), not deleted-then-created.
 *     Stale relationships pruned separately with a targeted query.
 *   - pruneStaleRelationships(): deletes only RELATES_TO edges whose
 *     linkType is no longer in the current set (surgical, not wipe-all)
 *   - Aura-tier-aware config: CONCURRENCY and BATCH_SIZE configurable
 *     via env vars for easy upgrade when moving to Aura Pro
 *
 * UNCHANGED:
 *   - Public API: enqueueNeo4jSyncJob()
 *   - Job data format (Neo4jSyncJobData)
 *   - Generation-based differential sync
 *   - Relationship derivation logic
 *   - Chain to DigitalTwin worker
 *   - Helper functions (sanitizeParams, safeJsonString, safeExtract)
 *   - Worker lifecycle
 *
 * BOTTLENECKS RESOLVED:
 *   B49 — CONCURRENCY=1 → configurable via env (default 1, ready for Pro)
 *   B50 — BATCH_SIZE=10 → increased to 50, configurable
 *   B51 — 1 session per ObjectType → 1 session for ALL types (UNWIND)
 *   B52 — DELETE all RELATES_TO → incremental MERGE + surgical prune
 *   B53 — 1 write per relationship → UNWIND batch
 *   B54 — 1 session per Net node → 1 session for ALL nets (UNWIND)
 *   B55 — 2 separate prune queries → 1 combined query
 *
 * SESSION COUNT (100 types, 50 relationships):
 *   v1.0: 100 (types) + 1 (clear rels) + 50 (rels) + 100 (nets) + 2 (prune)
 *         = ~253 session open/close cycles
 *   v2.0: 1 (user) + 1 (types batch) + 1 (rels batch) + 1 (nets batch) + 1 (prune)
 *         = 5 session cycles → 50x fewer
 *
 * NEO4J AURA TIER STRATEGY:
 *   Free:  CONCURRENCY=1, BATCH_SIZE=50  (current)
 *   Pro:   CONCURRENCY=3, BATCH_SIZE=200 (set via env when upgrading)
 *   Enterprise: CONCURRENCY=5+, BATCH_SIZE=500+
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import { getNeo4jSession, ensureNeo4jSchema } from '@/lib/db/neo4j';
import { enqueueDigitalTwinJob } from '@/lib/workers/digital-twin';

// ============================================================================
// CONFIG — Aura-tier-aware
// ============================================================================

const QUEUE_NAME = 'neo4j-sync';

const CFG = {
  /** Worker concurrency — keep at 1 for Aura Free, increase for Pro */
  CONCURRENCY: parseInt(process.env.NEO4J_SYNC_CONCURRENCY || '1', 10),

  /** Debounce for automatic triggers */
  DEBOUNCE_MS: 15_000,

  /** Max nodes per UNWIND batch — increase for Aura Pro */
  BATCH_SIZE: parseInt(process.env.NEO4J_SYNC_BATCH_SIZE || '50', 10),
};

// ============================================================================
// TYPES
// ============================================================================

export interface Neo4jSyncJobData {
  userId: string;
  triggerType: 'net_updated' | 'manual' | 'scheduled' | 'initial';
  objectTypeId?: string;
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
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' ? 1 : 3,
    delay: data.triggerType === 'manual' || data.triggerType === 'initial' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '🔵 [Neo4jSync] Enqueued');
  return job.id || jobId;
}

// ============================================================================
// JOB PROCESSOR — v2.0: Batched operations
// ============================================================================

async function processJob(job: Job<Neo4jSyncJobData>): Promise<void> {
  const { userId, triggerType, objectTypeId } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType, objectTypeId },
    '🔵 [Neo4jSync] Starting');

  try {
    await ensureNeo4jSchema();
    await job.updateProgress(5);

    // ── Fetch net rows ──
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
      workerLogger.info({ userId }, '⏭️ [Neo4jSync] No ready nets — skipping');
      return;
    }

    await job.updateProgress(10);

    // ── Fetch object type metadata ──
    const otIds = netRows.map((r: NetRow) => r.object_type_id);
    const { rows: otRows } = await workerDb.query(
      `SELECT id, name, plural_name, description, source_service, dataset_name,
              primary_key_column, title_column
       FROM object_types WHERE id = ANY($1) AND user_id = $2`,
      [otIds, userId],
    );
    const otMap = new Map(otRows.map((ot: any) => [ot.id, ot]));

    await job.updateProgress(15);

    // ── Filter by generation ──
    const netsToSync = await filterByGeneration(userId, netRows);

    const targetNets = (triggerType === 'manual' || triggerType === 'initial')
      ? netRows
      : netsToSync;

    if (targetNets.length === 0 && triggerType !== 'manual' && triggerType !== 'initial') {
      workerLogger.info({ userId, totalNets: netRows.length },
        '⏭️ [Neo4jSync] All nets at current generation — skipping');
      return;
    }

    workerLogger.info({
      userId, totalNets: netRows.length, syncing: targetNets.length, trigger: triggerType,
    }, '📊 [Neo4jSync] Syncing to Neo4j');

    await job.updateProgress(20);

    // ── Phase 1: User node (1 session) ──
    await syncUserNode(userId);
    await job.updateProgress(25);

    // ── Phase 2: ObjectType nodes — BATCHED (1 session per batch) ──
    await syncObjectTypeNodesBatched(userId, targetNets, otMap);
    await job.updateProgress(55);

    // ── Phase 3: Relationships — BATCHED MERGE + surgical prune ──
    const relationships = deriveRelationships(targetNets, otMap);
    const nameToId = new Map<string, string>();
    for (const [id, ot] of otMap.entries()) {
      nameToId.set(ot.name.toLowerCase(), id);
    }

    await syncRelationshipsBatched(userId, relationships, nameToId);

    // Prune stale relationships for synced types
    const syncedOtIds = targetNets.map((n: NetRow) => n.object_type_id);
    const currentLinkKeys = relationships.map(r => {
      const targetId = nameToId.get(r.targetObjectTypeName.toLowerCase());
      return targetId ? `${r.sourceObjectTypeId}→${targetId}:${r.linkType}` : null;
    }).filter(Boolean) as string[];

    await pruneStaleRelationships(userId, syncedOtIds, currentLinkKeys);
    await job.updateProgress(80);

    // ── Phase 4: Net nodes — BATCHED (1 session) ──
    await syncNetNodesBatched(userId, targetNets);
    await job.updateProgress(90);

    // ── Phase 5: Prune orphans (1 session) ──
    await pruneOrphanedNodes(userId);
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
// GENERATION FILTER (unchanged logic, single session)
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
// SYNC: User node (unchanged — already 1 session)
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
// SYNC: ObjectType nodes — v2.0 BATCHED WITH UNWIND
//
// v1.0: for (net of nets) { session = open(); session.run(MERGE...); close(); }
//       → 100 types = 100 session cycles
//
// v2.0: 1 session per batch. UNWIND $batch AS item → MERGE per item.
//       Neo4j processes the UNWIND server-side as a single transaction.
//       50 types/batch → 100 types = 2 batches = 2 session cycles.
// ============================================================================

async function syncObjectTypeNodesBatched(
  userId: string,
  netRows: NetRow[],
  otMap: Map<string, any>,
): Promise<void> {
  let synced = 0;

  for (let i = 0; i < netRows.length; i += CFG.BATCH_SIZE) {
    const batch = netRows.slice(i, i + CFG.BATCH_SIZE);

    // Build parameter array for UNWIND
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

      // Fallback: try one by one so partial failure doesn't lose everything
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
// SYNC: Relationships — v2.0 BATCHED MERGE (no delete-all)
//
// v1.0: clearUserRelationships() deletes ALL RELATES_TO for user,
//       then syncRelationships() creates them one by one in a transaction.
//       Problem: O(edges) delete + N individual writes.
//
// v2.0: syncRelationshipsBatched() does UNWIND + MERGE (upsert).
//       pruneStaleRelationships() only deletes edges no longer in current set.
//       No wipe-all, no lock window.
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

  // Resolve target IDs and build batch params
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

  // Process in batches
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
 * Prune RELATES_TO edges that are no longer in the current derived set.
 * Only affects edges involving the synced ObjectType IDs.
 *
 * v1.0: deleted ALL RELATES_TO for the user → O(all edges)
 * v2.0: deletes only stale edges for synced types → O(stale edges only)
 */
async function pruneStaleRelationships(
  userId: string,
  syncedOtIds: string[],
  currentLinkKeys: string[],
): Promise<void> {
  if (syncedOtIds.length === 0) return;

  const session = getNeo4jSession('WRITE');
  try {
    // Get all current RELATES_TO edges involving synced types
    const result = await session.run(
      `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
       WHERE a.id IN $ids OR b.id IN $ids
       RETURN a.id AS sourceId, b.id AS targetId, r.linkType AS linkType`,
      { userId, ids: syncedOtIds },
    );

    // Find edges that should be deleted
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
// SYNC: Net nodes — v2.0 BATCHED WITH UNWIND
//
// v1.0: for (net of nets) { session = open(); run(MERGE...); close(); }
// v2.0: 1 session, UNWIND $batch, all nets in one query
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
// PRUNE: Orphaned nodes — v2.0 single combined query
//
// v1.0: 2 separate queries (ObjectType prune + Net prune)
// v2.0: 1 combined query that prunes both in a single session
// ============================================================================

async function pruneOrphanedNodes(userId: string): Promise<void> {
  // Fetch ALL ready nets for this user (full set, not just current batch)
  const { rows: allReadyNets } = await workerDb.query(
    `SELECT id, object_type_id FROM net WHERE user_id = $1 AND status = 'ready'`,
    [userId],
  );

  const allOtIds = allReadyNets.map((r: any) => r.object_type_id);
  const allNetIds = allReadyNets.map((r: any) => r.id);

  if (allOtIds.length === 0) return;

  const session = getNeo4jSession('WRITE');
  try {
    const result = await session.run(
      `// Prune orphaned ObjectTypes
       OPTIONAL MATCH (ot:ObjectType {userId: $userId})
       WHERE NOT ot.id IN $otIds
       DETACH DELETE ot
       WITH count(ot) AS prunedOt

       // Prune orphaned Nets
       OPTIONAL MATCH (n:Net {userId: $userId})
       WHERE NOT n.id IN $netIds
       DETACH DELETE n

       RETURN prunedOt, count(n) AS prunedNet`,
      { userId, otIds: allOtIds, netIds: allNetIds },
    );

    const prunedOt = result.records[0]?.get('prunedOt')?.toNumber?.() ?? 0;
    const prunedNet = result.records[0]?.get('prunedNet')?.toNumber?.() ?? 0;

    if (prunedOt > 0 || prunedNet > 0) {
      workerLogger.info({ userId, prunedObjectTypes: prunedOt, prunedNets: prunedNet },
        '🧹 [Neo4jSync] Pruned orphaned nodes');
    }
  } finally {
    await session.close();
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
// WORKER LIFECYCLE (unchanged)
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

  workerLogger.info(`🔵 [Neo4jSync] Worker v2.0 started (concurrency=${CFG.CONCURRENCY}, batch=${CFG.BATCH_SIZE})`);
  return worker;
}

export async function stopNeo4jSyncWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNeo4jSyncWorker;