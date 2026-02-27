// lib/workers/neo4j-sync.ts
/**
 * Neo4j Sync Worker v1.0 — Net → Graph Bridge
 *
 * PIPELINE POSITION:
 *
 *   Networker → net (ready) → NodeWorker (unified intelligence)
 *                  ↓
 *            Neo4jSyncWorker ← YOU ARE HERE
 *                  ↓
 *            Neo4j Aura (graph database)
 *
 * PURPOSE:
 *   Synchronizes all `net` rows (status='ready') for a user into Neo4j
 *   Aura as a navigable graph. Each net row becomes an :ObjectType node
 *   with full intelligence facets. Relationships are derived from
 *   relationship_topology and cross_type_context.
 *
 * FEATURES:
 * - Differential sync by generation (skip unchanged nets)
 * - MERGE-based upserts (idempotent — safe to re-run)
 * - Relationship derivation from topology facets
 * - Tenant isolation via userId property + constraints
 * - Chained from Networker (non-fatal if fails)
 * - Debounced for non-manual triggers
 * - Full graph rebuild option (manual trigger)
 *
 * GRAPH MODEL:
 *
 *   (:User {id})
 *       -[:OWNS]->
 *   (:ObjectType {id, name, userId, generation, synthesis, ...facets})
 *       -[:RELATES_TO {linkType, cardinality, linkCount, ...}]->
 *   (:ObjectType)
 *
 *   (:Net {id, userId, objectTypeId, generation, status})
 *       -[:REPRESENTS]->
 *   (:ObjectType)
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
  CONCURRENCY: 1,           // Neo4j Aura free tier — keep it gentle
  DEBOUNCE_MS: 15_000,      // 15s debounce for automatic triggers
  BATCH_SIZE: 10,            // Max nets per transaction batch
};

// ============================================================================
// TYPES
// ============================================================================

export interface Neo4jSyncJobData {
  userId: string;
  triggerType: 'net_updated' | 'manual' | 'scheduled' | 'initial';
  objectTypeId?: string;    // Optional: sync only this one net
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
// QUEUE + ENQUEUE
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

/**
 * Enqueue a Neo4j sync job.
 * Called from: Networker (after net is ready), API handler (manual), scheduler.
 */
export async function enqueueNeo4jSyncJob(data: Neo4jSyncJobData): Promise<string> {
  const q = getQueue();
  // Use timestamp in jobId to avoid BullMQ dedup blocking from stale completed/failed jobs
  const jobId = `neo4j-sync-${data.userId}-${data.triggerType}-${Date.now()}`;
  const job = await q.add('sync', data, {
    jobId,
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' ? 1 : 3,
    delay: data.triggerType === 'manual' || data.triggerType === 'initial' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info(
    { jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '🔵 [Neo4jSync] Enqueued',
  );
  return job.id || jobId;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<Neo4jSyncJobData>): Promise<void> {
  const { userId, triggerType, objectTypeId } = job.data;
  const t0 = Date.now();

  workerLogger.info(
    { jobId: job.id, userId, trigger: triggerType, objectTypeId },
    '🔵 [Neo4jSync] Starting',
  );

  try {
    // ── Ensure Neo4j schema on first run ──
    await ensureNeo4jSchema();

    await job.updateProgress(5);

    // ── Fetch net rows from Supabase ──
    let netQuery = `
      SELECT id, user_id, object_type_id,
             schema_analysis, relationship_topology,
             population_analysis, cross_type_context,
             data_lineage, synthesis, data_fingerprint,
             status, generation, last_analyzed_at
      FROM net
      WHERE user_id = $1 AND status = 'ready'
    `;
    const params: any[] = [userId];

    if (objectTypeId) {
      netQuery += ` AND object_type_id = $2`;
      params.push(objectTypeId);
    }

    const { rows: netRows } = await workerDb.query(netQuery, params);

    if (netRows.length === 0) {
      workerLogger.info({ userId }, '⏭️ [Neo4jSync] No ready nets found — skipping');
      return;
    }

    await job.updateProgress(15);

    // ── Fetch object type metadata for all nets ──
    const otIds = netRows.map((r: NetRow) => r.object_type_id);
    const { rows: otRows } = await workerDb.query(
      `SELECT id, name, plural_name, description, source_service, dataset_name,
              primary_key_column, title_column
       FROM object_types
       WHERE id = ANY($1) AND user_id = $2`,
      [otIds, userId],
    );
    const otMap = new Map(otRows.map((ot: any) => [ot.id, ot]));

    await job.updateProgress(25);

    // ── Check which nets need sync (generation comparison) ──
    const netsToSync = await filterByGeneration(userId, netRows);

    if (netsToSync.length === 0 && triggerType !== 'manual' && triggerType !== 'initial') {
      workerLogger.info({ userId, totalNets: netRows.length },
        '⏭️ [Neo4jSync] All nets already synced at current generation — skipping');
      return;
    }

    // Manual/initial: force sync all
    const targetNets = (triggerType === 'manual' || triggerType === 'initial')
      ? netRows
      : netsToSync;

    workerLogger.info({
      userId,
      totalNets: netRows.length,
      syncing: targetNets.length,
      trigger: triggerType,
    }, '📊 [Neo4jSync] Syncing nets to Neo4j');

    await job.updateProgress(30);

    // ── Sync: User node ──
    await syncUserNode(userId);

    await job.updateProgress(35);

    // ── Sync: ObjectType nodes (batched) ──
    for (let i = 0; i < targetNets.length; i += CFG.BATCH_SIZE) {
      const batch = targetNets.slice(i, i + CFG.BATCH_SIZE);
      await syncObjectTypeNodes(userId, batch, otMap);

      const progress = 35 + Math.floor(((i + batch.length) / targetNets.length) * 40);
      await job.updateProgress(progress);
    }

    await job.updateProgress(75);

    // ── Sync: Relationships ──
    // Scope clear to only the types being synced (avoids wiping other types' edges)
    const syncedOtIds = targetNets.map((n: NetRow) => n.object_type_id);
    await clearUserRelationships(userId, objectTypeId ? syncedOtIds : undefined);
    await syncRelationships(userId, targetNets, otMap);

    await job.updateProgress(90);

    // ── Sync: Net metadata nodes ──
    await syncNetNodes(userId, targetNets);

    await job.updateProgress(95);

    // ── Prune: Remove ObjectType nodes that no longer have a net ──
    await pruneOrphanedNodes(userId, netRows);

    await job.updateProgress(100);

    const durationMs = Date.now() - t0;
    workerLogger.info({
      userId,
      netsSynced: targetNets.length,
      totalNets: netRows.length,
      durationMs,
    }, '✅ [Neo4jSync] Done');

    // ── Chain → Digital Twin Worker ──
    try {
      await enqueueDigitalTwinJob({ userId, triggerType: 'sync_complete' });
      workerLogger.info({ userId }, '🔗 [Neo4jSync] Chained → DigitalTwin');
    } catch (chainErr: any) {
      workerLogger.warn({ userId, err: chainErr.message },
        '⚠️ [Neo4jSync] DigitalTwin chain failed — twin will catch up on next trigger');
    }

  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Neo4jSync] Failed');
    throw err;
  }
}

// ============================================================================
// SYNC FUNCTIONS
// ============================================================================

/**
 * Filter nets that have a newer generation than what's in Neo4j.
 */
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
      neo4jGenerations.set(record.get('id'), record.get('generation')?.toNumber?.() ?? record.get('generation') ?? 0);
    }

    return netRows.filter((net: NetRow) => {
      const neo4jGen = neo4jGenerations.get(net.object_type_id);
      // Sync if: not in Neo4j yet, or generation is newer
      return neo4jGen === undefined || net.generation > neo4jGen;
    });
  } finally {
    await session.close();
  }
}

/**
 * MERGE the User node.
 */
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

/**
 * MERGE ObjectType nodes with all facets from net rows.
 */
async function syncObjectTypeNodes(
  userId: string,
  netRows: NetRow[],
  otMap: Map<string, any>,
): Promise<void> {
  let synced = 0;

  for (const net of netRows) {
    const ot = otMap.get(net.object_type_id);
    if (!ot) continue;

    const session = getNeo4jSession('WRITE');
    try {
      // Flatten facets for Neo4j properties
      // Neo4j only accepts primitives — all complex data stored as JSON strings
      const params = sanitizeParams({
        id: net.object_type_id,
        userId,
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
        lastAnalyzedAt: net.last_analyzed_at || null,
        totalObjects: safeExtract(net.population_analysis, 'totalActive',
          safeExtract(net.data_fingerprint, 'objectCount', 0)),
        totalLinks: safeExtract(net.data_fingerprint, 'linkCount', 0),
        propertyCount: safeExtract(net.data_fingerprint, 'propertyCount', 0),
        dataQualityScore: safeExtract(net.population_analysis, 'dataQualityScore', null),
        graphPosition: safeExtract(net.relationship_topology, 'graphPosition', null),
        centralityScore: safeExtract(net.cross_type_context, 'centralityScore', null),
        workspaceRole: safeExtract(net.cross_type_context, 'workspaceRole', null),
      });

      // Debug: verify all params are primitives
      for (const [k, v] of Object.entries(params)) {
        if (v !== null && typeof v === 'object') {
          workerLogger.error({ key: k, type: typeof v, constructor: v?.constructor?.name },
            '🚨 [Neo4jSync] Non-primitive param detected after sanitize!');
          params[k] = JSON.stringify(v);
        }
      }

      await session.run(
        `MERGE (ot:ObjectType {id: $id})
         ON CREATE SET ot.createdAt = datetime()
         SET ot.userId = $userId,
             ot.netId = $netId,
             ot.name = $name,
             ot.pluralName = $pluralName,
             ot.description = $description,
             ot.sourceService = $sourceService,
             ot.datasetName = $datasetName,
             ot.primaryKeyColumn = $primaryKeyColumn,
             ot.titleColumn = $titleColumn,
             ot.schemaAnalysis = $schemaAnalysis,
             ot.relationshipTopology = $relationshipTopology,
             ot.populationAnalysis = $populationAnalysis,
             ot.crossTypeContext = $crossTypeContext,
             ot.dataLineage = $dataLineage,
             ot.synthesis = $synthesis,
             ot.dataFingerprint = $dataFingerprint,
             ot.generation = $generation,
             ot.status = $status,
             ot.lastAnalyzedAt = $lastAnalyzedAt,
             ot.totalObjects = $totalObjects,
             ot.totalLinks = $totalLinks,
             ot.propertyCount = $propertyCount,
             ot.dataQualityScore = $dataQualityScore,
             ot.graphPosition = $graphPosition,
             ot.centralityScore = $centralityScore,
             ot.workspaceRole = $workspaceRole,
             ot.lastSyncAt = datetime()

         WITH ot
         MERGE (u:User {id: $userId})
         MERGE (u)-[:OWNS]->(ot)`,
        params,
      );

      synced++;
    } catch (err: any) {
      workerLogger.error({
        userId,
        objectTypeId: net.object_type_id,
        otName: ot.name,
        err: err.message,
      }, '❌ [Neo4jSync] Failed to sync ObjectType — skipping');
      // Continue with next net row instead of failing the whole batch
    } finally {
      await session.close();
    }
  }

  workerLogger.info({ userId, synced, total: netRows.length },
    `🔵 [Neo4jSync] ObjectType nodes synced: ${synced}/${netRows.length}`);
}

/**
 * Clear all RELATES_TO relationships for a user before rebuilding.
 * This ensures stale relationships are removed.
 */
async function clearUserRelationships(userId: string, scopedOtIds?: string[]): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    if (scopedOtIds && scopedOtIds.length > 0) {
      // Scoped clear: only delete relationships involving the synced types
      await session.run(
        `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]-(b:ObjectType {userId: $userId})
         WHERE a.id IN $ids OR b.id IN $ids
         DELETE r`,
        { userId, ids: scopedOtIds },
      );
    } else {
      // Full clear: delete all
      await session.run(
        `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
         DELETE r`,
        { userId },
      );
    }
  } finally {
    await session.close();
  }
}

/**
 * Derive and create RELATES_TO relationships from relationship_topology
 * and cross_type_context facets.
 */
async function syncRelationships(
  userId: string,
  netRows: NetRow[],
  otMap: Map<string, any>,
): Promise<void> {
  const relationships = deriveRelationships(netRows, otMap);

  if (relationships.length === 0) {
    workerLogger.info({ userId }, '🔵 [Neo4jSync] No relationships to sync');
    return;
  }

  // Build a name→id lookup for resolving target types by name
  const nameToId = new Map<string, string>();
  for (const [id, ot] of otMap.entries()) {
    nameToId.set(ot.name.toLowerCase(), id);
  }

  const session = getNeo4jSession('WRITE');
  try {
    const tx = session.beginTransaction();

    for (const rel of relationships) {
      // Resolve target by name
      const targetId = nameToId.get(rel.targetObjectTypeName.toLowerCase());
      if (!targetId) continue; // Target type not in this user's nets

      await tx.run(
        `MATCH (source:ObjectType {id: $sourceId, userId: $userId})
         MATCH (target:ObjectType {id: $targetId, userId: $userId})
         MERGE (source)-[r:RELATES_TO {linkType: $linkType}]->(target)
         SET r.displayName = $displayName,
             r.cardinality = $cardinality,
             r.linkCount = $linkCount,
             r.coveragePct = $coveragePct,
             r.avgLinksPerObject = $avgLinksPerObject,
             r.meaning = $meaning,
             r.lastSyncAt = datetime()`,
        sanitizeParams({
          userId,
          sourceId: rel.sourceObjectTypeId,
          targetId,
          linkType: rel.linkType,
          displayName: rel.displayName,
          cardinality: rel.cardinality,
          linkCount: rel.linkCount,
          coveragePct: rel.coveragePct,
          avgLinksPerObject: rel.avgLinksPerObject,
          meaning: rel.meaning,
        }),
      );
    }

    await tx.commit();
    workerLogger.info({ userId, relationships: relationships.length },
      '🔵 [Neo4jSync] Relationships synced');
  } finally {
    await session.close();
  }
}

/**
 * Sync lightweight :Net metadata nodes linked to :ObjectType.
 */
async function syncNetNodes(userId: string, netRows: NetRow[]): Promise<void> {
  for (const net of netRows) {
    const session = getNeo4jSession('WRITE');
    try {
      const params = sanitizeParams({
        netId: net.id,
        userId,
        objectTypeId: net.object_type_id,
        generation: net.generation,
        status: net.status,
        lastAnalyzedAt: net.last_analyzed_at ? String(net.last_analyzed_at) : null,
      });

      await session.run(
        `MERGE (n:Net {id: $netId})
         ON CREATE SET n.createdAt = datetime()
         SET n.userId = $userId,
             n.objectTypeId = $objectTypeId,
             n.generation = $generation,
             n.status = $status,
             n.lastAnalyzedAt = $lastAnalyzedAt,
             n.lastSyncAt = datetime()

         WITH n
         MATCH (ot:ObjectType {id: $objectTypeId, userId: $userId})
         MERGE (n)-[:REPRESENTS]->(ot)`,
        params,
      );
    } catch (err: any) {
      workerLogger.error({ userId, netId: net.id, err: err.message },
        '❌ [Neo4jSync] Failed to sync Net node — skipping');
    } finally {
      await session.close();
    }
  }
}

/**
 * Remove ObjectType and Net nodes that no longer exist in Supabase.
 */
async function pruneOrphanedNodes(userId: string, _currentNetRows: NetRow[]): Promise<void> {
  // ── CRITICAL: Always fetch ALL ready net IDs for this user ──
  // The sync job may be scoped to a single objectTypeId, but prune
  // must compare against the FULL set of ready nets to avoid deleting
  // valid ObjectType nodes that aren't in the current batch.
  const { rows: allReadyNets } = await workerDb.query(
    `SELECT id, object_type_id FROM net WHERE user_id = $1 AND status = 'ready'`,
    [userId],
  );
  const allOtIds = allReadyNets.map((r: any) => r.object_type_id);
  const allNetIds = allReadyNets.map((r: any) => r.id);

  if (allOtIds.length === 0) {
    workerLogger.debug({ userId }, '🧹 [Neo4jSync] No ready nets — skipping prune');
    return;
  }

  const session = getNeo4jSession('WRITE');
  try {
    // Prune orphaned ObjectType nodes
    const pruneResult = await session.run(
      `MATCH (ot:ObjectType {userId: $userId})
       WHERE NOT ot.id IN $currentIds
       DETACH DELETE ot
       RETURN count(ot) AS pruned`,
      { userId, currentIds: allOtIds },
    );
    const prunedOt = pruneResult.records[0]?.get('pruned')?.toNumber?.() ?? 0;

    // Prune orphaned Net nodes
    const pruneNetResult = await session.run(
      `MATCH (n:Net {userId: $userId})
       WHERE NOT n.id IN $currentIds
       DETACH DELETE n
       RETURN count(n) AS pruned`,
      { userId, currentIds: allNetIds },
    );
    const prunedNet = pruneNetResult.records[0]?.get('pruned')?.toNumber?.() ?? 0;

    if (prunedOt > 0 || prunedNet > 0) {
      workerLogger.info({ userId, prunedObjectTypes: prunedOt, prunedNets: prunedNet,
        keptObjectTypes: allOtIds.length },
        '🧹 [Neo4jSync] Pruned orphaned nodes');
    }
  } finally {
    await session.close();
  }
}

// ============================================================================
// RELATIONSHIP DERIVATION
// ============================================================================

/**
 * Extract relationships from relationship_topology and cross_type_context.
 */
function deriveRelationships(
  netRows: NetRow[],
  otMap: Map<string, any>,
): DerivedRelationship[] {
  const relationships: DerivedRelationship[] = [];
  const seen = new Set<string>();

  for (const net of netRows) {
    const ot = otMap.get(net.object_type_id);
    if (!ot) continue;

    // ── From relationship_topology.linkTypes ──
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
          linkCount: 0,
          coveragePct: 0,
          avgLinksPerObject: 0,
          meaning: lt.meaning || lt.patterns || '',
        });
      }
    }

    // ── From cross_type_context.relatedTypes ──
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
          linkCount: 0,
          coveragePct: 0,
          avgLinksPerObject: 0,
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
 * Convert any value to a JSON string safe for Neo4j.
 * Neo4j only accepts primitives (string, number, boolean, null)
 * and arrays of primitives as property values.
 */
function safeJsonString(value: any): string {
  if (value === null || value === undefined) return '{}';
  if (typeof value === 'string') return value;
  try {
    // Handle Map objects (pg driver can return these)
    if (value instanceof Map) {
      return JSON.stringify(Object.fromEntries(value));
    }
    if (typeof value === 'object' && Object.keys(value).length === 0) {
      return '{}';
    }
    return JSON.stringify(value);
  } catch {
    return '{}';
  }
}

/**
 * Safely extract a nested primitive from a JSONB field.
 * Returns the value only if it's a Neo4j-compatible primitive.
 * Handles cases where the field is a string (needs parsing), an object, or a Map.
 */
function safeExtract(obj: any, key: string, fallback: any = null): string | number | boolean | null {
  if (obj === null || obj === undefined) return fallback;

  // If it's a string, try to parse as JSON first
  let source = obj;
  if (typeof obj === 'string') {
    try { source = JSON.parse(obj); } catch { return fallback; }
  }

  // Handle Map
  if (source instanceof Map) {
    source = Object.fromEntries(source);
  }

  if (typeof source !== 'object') return fallback;

  const val = source[key];
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return val;
  return fallback;
}

/**
 * Sanitize all params to ensure Neo4j compatibility.
 * Neo4j driver throws "Property values can only be of primitive types or arrays thereof"
 * if any value is an object/Map.
 *
 * NUCLEAR APPROACH: JSON roundtrip everything to break Map/Proxy/custom-object references
 * that the pg driver may return for JSONB columns.
 */
function sanitizeParams(params: Record<string, any>): Record<string, any> {
  // First: JSON roundtrip the entire params to break any Map/Proxy references
  let plain: Record<string, any>;
  try {
    plain = JSON.parse(JSON.stringify(params));
  } catch {
    // If even this fails, stringify each value individually
    plain = {};
    for (const [key, value] of Object.entries(params)) {
      try {
        plain[key] = JSON.parse(JSON.stringify(value));
      } catch {
        plain[key] = String(value);
      }
    }
  }

  // Second: ensure every value is a Neo4j-safe primitive
  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(plain)) {
    if (value === null || value === undefined) {
      clean[key] = null;
    } else if (typeof value === 'string') {
      clean[key] = value;
    } else if (typeof value === 'number') {
      // Neo4j doesn't like NaN or Infinity
      clean[key] = Number.isFinite(value) ? value : null;
    } else if (typeof value === 'boolean') {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      // Neo4j accepts arrays of primitives only
      clean[key] = value
        .map(v => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') ? v : String(v))
        .filter(v => v !== null && v !== undefined);
    } else if (typeof value === 'object') {
      // Any remaining object → JSON string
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

  workerLogger.info('🔵 [Neo4jSync] Worker started');
  return worker;
}

export async function stopNeo4jSyncWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNeo4jSyncWorker;