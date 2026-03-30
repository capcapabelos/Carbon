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
// v3.1: Digital Twin pipeline no longer auto-chains after sync.
// Twin engines (extract, compute, analytics, etc.) are now user-invoked on demand.
// import { enqueueDigitalTwinJob } from '@/lib/workers/digital-twin';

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

// v4.0: NetRow and DerivedRelationship removed — no longer reading from `net` table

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
// INLINE PROCESSOR — runs full sync without BullMQ/Redis
// ============================================================================

export async function processNeo4jSyncInline(userId: string): Promise<void> {
  const t0 = Date.now();
  workerLogger.info({ userId }, '🔵 [Neo4jSync] Starting inline sync');

  try {
    await ensureNeo4jSchema();
    const syncGen = Date.now();

    await syncUserNode(userId);

    // Phase 2: ObjectTypes (same query as processJob)
    const otQuery = `
      SELECT ot.id, ot.name, ot.plural_name, ot.description, ot.icon, ot.color,
             ot.source_service, ot.primary_key_column, ot.title_column,
             ot.status, ot.created_at, ot.twin_sync_config,
             (SELECT count(*) FROM object_type_properties p WHERE p.object_type_id = ot.id) AS property_count,
             (SELECT count(*) FROM objects o WHERE o.object_type_id = ot.id AND o.status = 'active') AS object_count,
             n.schema_analysis, n.population_analysis, n.cross_type_context,
             n.data_lineage, n.relationship_topology, n.synthesis
      FROM object_types ot
      LEFT JOIN net n ON n.object_type_id = ot.id AND n.user_id = ot.user_id
      WHERE ot.user_id = $1 AND ot.status != 'archived'
    `;
    const { rows: otRows } = await workerDb.query(otQuery, [userId]);

    // Build exclusion sets
    const excludedProps = new Map<string, Set<string>>();
    const excludedLinks = new Set<string>();
    for (const ot of otRows) {
      const cfg = typeof ot.twin_sync_config === 'string'
        ? (() => { try { return JSON.parse(ot.twin_sync_config); } catch { return null; } })()
        : ot.twin_sync_config;
      if (cfg?.excludePropertyIds?.length > 0) excludedProps.set(ot.id, new Set(cfg.excludePropertyIds));
      if (cfg?.excludeLinkTypeIds?.length > 0) for (const ltId of cfg.excludeLinkTypeIds) excludedLinks.add(ltId);
    }

    const otIds = otRows.map((r: any) => r.id);
    let propsSchema: Record<string, any[]> = {};
    let linksSchema: Record<string, any[]> = {};

    if (otIds.length > 0) {
      const { rows: propRows } = await workerDb.query(
        `SELECT p.id, p.object_type_id, p.column_name, p.data_type, p.role
         FROM object_type_properties p WHERE p.object_type_id = ANY($1)
         ORDER BY p.object_type_id, p.sort_order, p.column_name`,
        [otIds],
      );
      for (const p of propRows) {
        if (excludedProps.has(p.object_type_id) && excludedProps.get(p.object_type_id)!.has(p.id)) continue;
        if (!propsSchema[p.object_type_id]) propsSchema[p.object_type_id] = [];
        propsSchema[p.object_type_id].push({ column: p.column_name, type: p.data_type, role: p.role || '' });
      }

      const { rows: linkRows } = await workerDb.query(
        `SELECT lt.id, lt.source_type_id, lt.target_type_id, lt.name,
                lt.cardinality, st.name AS source_name, tt.name AS target_name
         FROM link_types lt
         JOIN object_types st ON st.id = lt.source_type_id
         JOIN object_types tt ON tt.id = lt.target_type_id
         WHERE (lt.source_type_id = ANY($1) OR lt.target_type_id = ANY($1))
           AND lt.status != 'archived'`,
        [otIds],
      );
      for (const l of linkRows) {
        if (excludedLinks.has(l.id)) continue;
        for (const otId of [l.source_type_id, l.target_type_id]) {
          if (!otIds.includes(otId)) continue;
          if (!linksSchema[otId]) linksSchema[otId] = [];
          const dir = otId === l.source_type_id ? 'outbound' : 'inbound';
          const targetName = otId === l.source_type_id ? l.target_name : l.source_name;
          linksSchema[otId].push({ name: l.name, targetName, cardinality: l.cardinality, direction: dir });
        }
      }
    }

    if (otRows.length > 0) await syncObjectTypesDirect(userId, otRows, syncGen, propsSchema, linksSchema);
    await syncLinkTypeRelationships(userId, syncGen);

    const twinSyncConfigs = await loadTwinSyncConfigs(userId);
    await syncObjectInstancesBatched(userId, syncGen, twinSyncConfigs);
    await syncObjectLinksBatched(userId, syncGen, twinSyncConfigs);
    await cleanupStaleObjects(userId, syncGen);

    workerLogger.info({ userId, typesSynced: otRows.length, durationMs: Date.now() - t0 },
      '✅ [Neo4jSync] Inline sync done');
  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Neo4jSync] Inline sync failed');
    throw err;
  }
}

// ============================================================================
// JOB PROCESSOR — v4.0: Direct Supabase → Neo4j (no net/Networker dependency)
//
// v4.0 CHANGES:
//   - Removed all dependency on `net` table and Networker AI output
//   - Phase 2 reads directly from `object_types` table
//   - Phase 3 reads directly from `link_types` table (real relationships)
//   - Phase 4 (Net nodes) removed entirely
//   - No auto-chain to DigitalTwin — engines are user-invoked on demand
//
// ARCHITECTURE (v4.0):
//   Phase 1: User node                                  (always)
//   Phase 2: ObjectType nodes from `object_types`       (always)
//   Phase 3: Relationships from `link_types`            (always)
//   Phase 4: Object instances from `objects`            (always, respects twin_sync_config)
//   Phase 5: Object links from `object_links`           (always, respects twin_sync_config)
//   Phase 6: Cleanup stale + deleted                    (always)
// ============================================================================

async function processJob(job: Job<Neo4jSyncJobData>): Promise<void> {
  const { userId, triggerType, objectTypeId, deletedTypeIds } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType, objectTypeId, deletedTypeIds },
    '🔵 [Neo4jSync] Starting');

  try {
    await ensureNeo4jSchema();
    await job.updateProgress(5);

    // ── Fast path for type_deleted — cleanup only ──
    if (triggerType === 'type_deleted') {
      if (deletedTypeIds && deletedTypeIds.length > 0) {
        await cleanupDeletedTypes(userId, deletedTypeIds);
      }
      await job.updateProgress(100);
      workerLogger.info({ userId, deletedTypeIds, durationMs: Date.now() - t0 },
        '✅ [Neo4jSync] Type deletion cleanup done');
      return;
    }

    const syncGen = Date.now();

    // ══════════════════════════════════════════════════════════════════
    // Phase 1: User node
    // ══════════════════════════════════════════════════════════════════

    await syncUserNode(userId);
    await job.updateProgress(10);

    // ══════════════════════════════════════════════════════════════════
    // Phase 2: ObjectType nodes + property schema + link type schema
    // ══════════════════════════════════════════════════════════════════

    let otQuery = `
      SELECT ot.id, ot.name, ot.plural_name, ot.description, ot.icon, ot.color,
             ot.source_service, ot.primary_key_column, ot.title_column,
             ot.status, ot.created_at, ot.twin_sync_config,
             (SELECT count(*) FROM object_type_properties p WHERE p.object_type_id = ot.id) AS property_count,
             (SELECT count(*) FROM objects o WHERE o.object_type_id = ot.id AND o.status = 'active') AS object_count,
             n.schema_analysis, n.population_analysis, n.cross_type_context,
             n.data_lineage, n.relationship_topology, n.synthesis
      FROM object_types ot
      LEFT JOIN net n ON n.object_type_id = ot.id AND n.user_id = ot.user_id
      WHERE ot.user_id = $1 AND ot.status != 'archived'
    `;
    const otParams: any[] = [userId];
    if (objectTypeId) {
      otQuery += ` AND ot.id = $2`;
      otParams.push(objectTypeId);
    }

    const { rows: otRows } = await workerDb.query(otQuery, otParams);

    // Build per-type exclusion sets from twin_sync_config
    const excludedProps = new Map<string, Set<string>>(); // otId → set of excluded property IDs
    const excludedLinks = new Set<string>(); // global set of excluded link type IDs
    for (const ot of otRows) {
      const cfg = typeof ot.twin_sync_config === 'string'
        ? (() => { try { return JSON.parse(ot.twin_sync_config); } catch { return null; } })()
        : ot.twin_sync_config;
      if (cfg?.excludedPropertyIds?.length) {
        excludedProps.set(ot.id, new Set(cfg.excludedPropertyIds));
        workerLogger.info({ otId: ot.id, otName: ot.name, excludedCount: cfg.excludedPropertyIds.length, excludedIds: cfg.excludedPropertyIds },
          '🔵 [Neo4jSync] Phase 2: Property exclusions from twin_sync_config');
      }
      if (cfg?.excludedLinkTypeIds?.length) {
        for (const ltId of cfg.excludedLinkTypeIds) excludedLinks.add(ltId);
        workerLogger.info({ otId: ot.id, otName: ot.name, excludedLinkCount: cfg.excludedLinkTypeIds.length },
          '🔵 [Neo4jSync] Phase 2: Link exclusions from twin_sync_config');
      }
      if (!cfg) {
        workerLogger.info({ otId: ot.id, otName: ot.name, rawConfig: ot.twin_sync_config },
          '🔵 [Neo4jSync] Phase 2: No twin_sync_config for type');
      }
    }

    // Load property definitions for all types being synced
    const otIds = otRows.map((r: any) => r.id);
    let propsSchema: Record<string, any[]> = {};
    if (otIds.length > 0) {
      let propQuery = `SELECT p.id, p.object_type_id, p.column_name, p.display_name, p.data_type,
                p.role, p.enabled, p.searchable, p.sort_order
         FROM object_type_properties p
         WHERE p.object_type_id = ANY($1)
         ORDER BY p.sort_order`;
      let propRows: any[];
      try {
        // Try with description column first
        const res = await workerDb.query(
          `SELECT p.id, p.object_type_id, p.column_name, p.display_name, p.data_type,
                  p.role, p.enabled, p.searchable, p.sort_order, p.description
           FROM object_type_properties p
           WHERE p.object_type_id = ANY($1)
           ORDER BY p.sort_order`,
          [otIds],
        );
        propRows = res.rows;
      } catch {
        // Fallback without description
        const res = await workerDb.query(propQuery, [otIds]);
        propRows = res.rows;
      }
      for (const p of propRows) {
        // Skip properties excluded by twin_sync_config
        const excl = excludedProps.get(p.object_type_id);
        if (excl && excl.has(p.id)) continue;

        if (!propsSchema[p.object_type_id]) propsSchema[p.object_type_id] = [];
        propsSchema[p.object_type_id].push({
          column: p.column_name,
          name: p.display_name || p.column_name,
          type: p.data_type,
          role: p.role,
          enabled: p.enabled,
          searchable: p.searchable,
          description: p.description || '',
        });
      }
    }

    // Load link type definitions for all types
    let linksSchema: Record<string, any[]> = {};
    if (otIds.length > 0) {
      const { rows: ltRows } = await workerDb.query(
        `SELECT lt.id, lt.name, lt.display_name, lt.cardinality,
                lt.source_type_id, lt.target_type_id,
                st.name AS source_name, tt.name AS target_name
         FROM link_types lt
         LEFT JOIN object_types st ON lt.source_type_id = st.id
         LEFT JOIN object_types tt ON lt.target_type_id = tt.id
         WHERE lt.user_id = $1 AND lt.status != 'archived'
           AND (lt.source_type_id = ANY($2) OR lt.target_type_id = ANY($2))`,
        [userId, otIds],
      );
      for (const lt of ltRows) {
        // Skip link types excluded by twin_sync_config
        if (excludedLinks.has(lt.id)) continue;

        const key = lt.source_type_id;
        if (!linksSchema[key]) linksSchema[key] = [];
        linksSchema[key].push({
          id: lt.id,
          name: lt.display_name || lt.name,
          cardinality: lt.cardinality,
          targetTypeId: lt.target_type_id,
          targetName: lt.target_name || '?',
          sourceName: lt.source_name || '?',
        });
        // Also index on target side
        const tKey = lt.target_type_id;
        if (tKey !== key) {
          if (!linksSchema[tKey]) linksSchema[tKey] = [];
          linksSchema[tKey].push({
            id: lt.id,
            name: lt.display_name || lt.name,
            cardinality: lt.cardinality,
            targetTypeId: lt.source_type_id,
            targetName: lt.source_name || '?',
            sourceName: lt.target_name || '?',
            direction: 'inbound',
          });
        }
      }
    }

    if (otRows.length > 0) {
      const typesSynced = await syncObjectTypesDirect(userId, otRows, syncGen, propsSchema, linksSchema);
      workerLogger.info({ userId, typesSynced }, '🔵 [Neo4jSync] ObjectTypes synced');
    }
    await job.updateProgress(25);

    // ══════════════════════════════════════════════════════════════════
    // Phase 3: Relationships from `link_types` — real user-defined links
    // ══════════════════════════════════════════════════════════════════

    const linkTypesSynced = await syncLinkTypeRelationships(userId, syncGen);
    await job.updateProgress(35);

    // ══════════════════════════════════════════════════════════════════
    // Load twin_sync_config per ObjectType (used by Phase 4 + 5)
    // ══════════════════════════════════════════════════════════════════

    const twinSyncConfigs = await loadTwinSyncConfigs(userId);

    // ══════════════════════════════════════════════════════════════════
    // Phase 4: Object instances (respects twin_sync_config)
    // ══════════════════════════════════════════════════════════════════

    const objSynced = await syncObjectInstancesBatched(userId, syncGen, twinSyncConfigs);
    await job.updateProgress(65);

    // ══════════════════════════════════════════════════════════════════
    // Phase 5: Object links (respects twin_sync_config)
    // ══════════════════════════════════════════════════════════════════

    const linksSynced = await syncObjectLinksBatched(userId, syncGen, twinSyncConfigs);
    await job.updateProgress(85);

    // ══════════════════════════════════════════════════════════════════
    // Phase 6: Cleanup stale + deleted
    // ══════════════════════════════════════════════════════════════════

    const stale = await cleanupStaleObjects(userId, syncGen);
    await cleanupDeletedTypes(userId, deletedTypeIds);
    await job.updateProgress(95);

    const durationMs = Date.now() - t0;
    workerLogger.info({
      userId, typesSynced: otRows.length, linkTypesSynced, objSynced, linksSynced,
      staleObjects: stale.objects, staleLinks: stale.links,
      durationMs,
    }, '✅ [Neo4jSync] Done');

    await job.updateProgress(100);

    // ══════════════════════════════════════════════════════════════════
    // Phase 7: Re-scaffold Knowledge (Tier 1 — structural refresh)
    // ══════════════════════════════════════════════════════════════════
    try {
      const { quickRefresh } = await import('@/lib/ai/knowledge-sync-reactor');
      const scaffoldResult = await quickRefresh(userId);
      if (scaffoldResult.success) {
        workerLogger.info({ userId, generation: scaffoldResult.generation, durationMs: scaffoldResult.durationMs },
          '🔵 [Neo4jSync] Knowledge scaffolded');
      }
    } catch (scaffoldErr: any) {
      // Non-fatal — sync succeeded, scaffold is best-effort
      workerLogger.warn({ userId, err: scaffoldErr.message }, '⚠️ [Neo4jSync] Knowledge scaffold failed (non-fatal)');
    }

  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Neo4jSync] Failed');
    throw err;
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
// SYNC: ObjectType nodes — v4.0: Direct from object_types table
// ============================================================================

async function syncObjectTypesDirect(
  userId: string,
  otRows: any[],
  syncGen: number,
  propsSchema: Record<string, any[]> = {},
  linksSchema: Record<string, any[]> = {},
): Promise<number> {
  let synced = 0;

  for (let i = 0; i < otRows.length; i += CFG.BATCH_SIZE) {
    const batch = otRows.slice(i, i + CFG.BATCH_SIZE);

    // Build per-type params with flattened property/link fields
    for (const ot of batch) {
      const props = propsSchema[ot.id] || [];
      const links = linksSchema[ot.id] || [];

      // Sanitize key for Cypher parameter names: replace non-alphanumeric with _
      const safeKey = (s: string) => s.replace(/[^a-zA-Z0-9_]/g, '_');

      // Build flat property fields: prop_{column} = "Type (Role)"
      const propFields: Record<string, string> = {};
      for (const p of props) {
        const roleSuffix = p.role === 'primary' ? ' (PK)' : p.role === 'title' ? ' (Title)' : '';
        propFields[`prop_${safeKey(p.column)}`] = `${p.type}${roleSuffix}`;
      }

      // Build flat link fields: link_{name} = "→ targetName (cardinality)"
      const linkFields: Record<string, string> = {};
      for (const l of links) {
        const dir = l.direction === 'inbound' ? '←' : '→';
        linkFields[`link_${safeKey(l.name)}`] = `${dir} ${l.targetName} (${l.cardinality})`;
      }

      // Stringify JSON intelligence fields (Neo4j stores them as strings)
      const safeJson = (v: any): string | null => {
        if (!v) return null;
        if (typeof v === 'string') return v;
        try { return JSON.stringify(v); } catch { return null; }
      };

      const params = sanitizeParams({
        id: ot.id,
        name: ot.name || 'Unknown',
        pluralName: ot.plural_name || `${ot.name}s`,
        description: ot.description || '',
        icon: ot.icon || 'cube',
        color: ot.color || '#2d72d2',
        sourceService: ot.source_service || '',
        primaryKeyColumn: ot.primary_key_column || '',
        titleColumn: ot.title_column || '',
        status: ot.status || 'active',
        propertyCount: parseInt(ot.property_count, 10) || 0,
        totalObjects: parseInt(ot.object_count, 10) || 0,
        schemaAnalysis: safeJson(ot.schema_analysis),
        populationAnalysis: safeJson(ot.population_analysis),
        crossTypeContext: safeJson(ot.cross_type_context),
        dataLineage: safeJson(ot.data_lineage),
        relationshipTopology: safeJson(ot.relationship_topology),
        synthesis: ot.synthesis || null,
        ...propFields,
        ...linkFields,
      });

      const session = getNeo4jSession('WRITE');
      try {
        // Build dynamic SET clause for prop_ and link_ fields
        const dynamicSets = Object.keys(params)
          .filter(k => k.startsWith('prop_') || k.startsWith('link_'))
          .map(k => `ot.\`${k}\` = $${k}`)
          .join(', ');

        const setClause = `
          ot.userId = $userId,
          ot.name = $name,
          ot.pluralName = $pluralName,
          ot.description = $description,
          ot.icon = $icon,
          ot.color = $color,
          ot.sourceService = $sourceService,
          ot.primaryKeyColumn = $primaryKeyColumn,
          ot.titleColumn = $titleColumn,
          ot.status = $status,
          ot.propertyCount = $propertyCount,
          ot.totalObjects = $totalObjects,
          ot.schemaAnalysis = $schemaAnalysis,
          ot.populationAnalysis = $populationAnalysis,
          ot.crossTypeContext = $crossTypeContext,
          ot.dataLineage = $dataLineage,
          ot.relationshipTopology = $relationshipTopology,
          ot.synthesis = $synthesis,
          ot.syncGen = $syncGen,
          ot.lastSyncAt = datetime()
          ${dynamicSets ? ', ' + dynamicSets : ''}`;

        // Step 1: Read existing prop_/link_ keys to find stale ones
        const existingResult = await session.run(
          `MATCH (ot:ObjectType {id: $id, userId: $userId})
           RETURN [k IN keys(ot) WHERE k STARTS WITH 'prop_' OR k STARTS WITH 'link_'] AS dynamicKeys`,
          { id: params.id, userId },
        );
        const existingKeys: string[] = existingResult.records[0]?.get('dynamicKeys') || [];
        const freshKeys = new Set(Object.keys(params).filter(k => k.startsWith('prop_') || k.startsWith('link_')));
        const staleKeys = existingKeys.filter(k => !freshKeys.has(k));

        // Step 2: Remove stale keys + legacy blobs
        if (staleKeys.length > 0 || existingKeys.length > 0) {
          const removes = [...staleKeys, 'propertiesSchema', 'linkTypesSchema']
            .map(k => `ot.\`${k}\` = null`)
            .join(', ');
          if (removes) {
            await session.run(
              `MATCH (ot:ObjectType {id: $id, userId: $userId}) SET ${removes}`,
              { id: params.id, userId },
            );
          }
        }

        // Step 3: Write fresh data
        await session.run(
          `MERGE (ot:ObjectType {id: $id})
           ON CREATE SET ot.createdAt = datetime()
           SET ${setClause}
           WITH ot
           MERGE (u:User {id: $userId})
           MERGE (u)-[:OWNS]->(ot)`,
          { ...params, userId, syncGen },
        );

        synced++;
      } catch (err: any) {
        workerLogger.error({ userId, otId: ot.id, otName: ot.name, err: err.message },
          '❌ [Neo4jSync] ObjectType sync failed — skipping');
      } finally {
        await session.close();
      }
    }
  }

  return synced;
}

// ============================================================================
// SYNC: Relationships from link_types — v4.0: Real user-defined links
// ============================================================================

async function syncLinkTypeRelationships(
  userId: string,
  syncGen: number,
): Promise<number> {
  const { rows } = await workerDb.query(
    `SELECT lt.id, lt.name, lt.display_name, lt.description,
            lt.source_type_id, lt.target_type_id,
            lt.cardinality, lt.foreign_key_column
     FROM link_types lt
     WHERE lt.user_id = $1 AND lt.status != 'archived'`,
    [userId],
  );

  if (rows.length === 0) return 0;

  const batchParams = rows.map((lt: any) => sanitizeParams({
    id: lt.id,
    name: lt.name || '',
    displayName: lt.display_name || lt.name || '',
    description: lt.description || '',
    sourceTypeId: lt.source_type_id,
    targetTypeId: lt.target_type_id,
    cardinality: lt.cardinality || 'many_to_many',
    foreignKeyColumn: lt.foreign_key_column || '',
  }));

  for (let i = 0; i < batchParams.length; i += CFG.BATCH_SIZE) {
    const batch = batchParams.slice(i, i + CFG.BATCH_SIZE);

    const session = getNeo4jSession('WRITE');
    try {
      await session.run(
        `UNWIND $batch AS lt
         MATCH (source:ObjectType {id: lt.sourceTypeId, userId: $userId})
         MATCH (target:ObjectType {id: lt.targetTypeId, userId: $userId})
         MERGE (source)-[r:RELATES_TO {id: lt.id}]->(target)
         SET r.name = lt.name,
             r.displayName = lt.displayName,
             r.description = lt.description,
             r.cardinality = lt.cardinality,
             r.foreignKeyColumn = lt.foreignKeyColumn,
             r.syncGen = $syncGen,
             r.lastSyncAt = datetime()`,
        { userId, batch, syncGen },
      );
    } catch (err: any) {
      workerLogger.error({ userId, batchStart: i, err: err.message },
        '❌ [Neo4jSync] LinkType relationships batch failed — skipping');
    } finally {
      await session.close();
    }
  }

  // Prune RELATES_TO edges whose link_type no longer exists
  const activeLtIds = rows.map((lt: any) => lt.id);
  const pruneSession = getNeo4jSession('WRITE');
  try {
    await pruneSession.run(
      `MATCH (a:ObjectType {userId: $userId})-[r:RELATES_TO]->(b:ObjectType {userId: $userId})
       WHERE r.id IS NOT NULL AND NOT r.id IN $ids
       DELETE r`,
      { userId, ids: activeLtIds },
    );
  } catch {
    // Non-fatal — stale edges will be cleaned next sync
  } finally {
    await pruneSession.close();
  }

  workerLogger.info({ userId, linkTypes: rows.length },
    `🔵 [Neo4jSync] LinkType relationships: ${rows.length}`);
  return rows.length;
}

// ============================================================================
// SYNC: Object Instances — v4.0
// ============================================================================
// TWIN SYNC CONFIG — Per-ObjectType filtering
//
// Reads twin_sync_config (JSONB) from object_types to determine which
// properties and link types the user has chosen to sync to Neo4j.
// If no config exists for a type, everything is synced (backwards-compatible).
// ============================================================================

interface TwinSyncConfig {
  excludedPropertyIds: string[];
  excludedLinkTypeIds: string[];
}

interface TwinSyncConfigMap {
  /** objectTypeId → set of excluded property column_names */
  excludedColumns: Map<string, Set<string>>;
  /** Global set of excluded link_type_ids across all types */
  excludedLinkTypeIds: Set<string>;
}

async function loadTwinSyncConfigs(userId: string): Promise<TwinSyncConfigMap> {
  const result: TwinSyncConfigMap = {
    excludedColumns: new Map(),
    excludedLinkTypeIds: new Set(),
  };

  try {
    // Load all object types with their config + properties for ID→column mapping
    const { rows: otRows } = await workerDb.query(
      `SELECT ot.id, ot.twin_sync_config
       FROM public.object_types ot
       WHERE ot.user_id = $1 AND ot.status != 'archived'
         AND ot.twin_sync_config IS NOT NULL`,
      [userId],
    );

    if (otRows.length === 0) return result;

    // Collect all excluded property IDs to resolve to column names
    const otIdsWithConfig: string[] = [];
    const configByOtId = new Map<string, TwinSyncConfig>();

    for (const row of otRows) {
      const cfg = typeof row.twin_sync_config === 'string'
        ? JSON.parse(row.twin_sync_config) : row.twin_sync_config;
      if (!cfg) continue;
      configByOtId.set(row.id, cfg);
      otIdsWithConfig.push(row.id);

      // Collect excluded link type IDs
      if (Array.isArray(cfg.excludedLinkTypeIds)) {
        for (const ltId of cfg.excludedLinkTypeIds) result.excludedLinkTypeIds.add(ltId);
      }
    }

    // Resolve property IDs → column_names for excluded properties
    if (otIdsWithConfig.length > 0) {
      const { rows: propRows } = await workerDb.query(
        `SELECT id, object_type_id, column_name
         FROM public.object_type_properties
         WHERE object_type_id = ANY($1)`,
        [otIdsWithConfig],
      );

      // Build ID → column_name lookup
      const propIdToColumn = new Map<string, { otId: string; col: string }>();
      for (const p of propRows) {
        propIdToColumn.set(p.id, { otId: p.object_type_id, col: p.column_name });
      }

      // Map excluded property IDs to column names per ObjectType
      configByOtId.forEach((cfg, otId) => {
        if (!Array.isArray(cfg.excludedPropertyIds) || cfg.excludedPropertyIds.length === 0) return;
        const excludedCols = new Set<string>();
        for (const propId of cfg.excludedPropertyIds) {
          const info = propIdToColumn.get(propId);
          if (info && info.otId === otId) excludedCols.add(info.col);
        }
        if (excludedCols.size > 0) result.excludedColumns.set(otId, excludedCols);
      });
    }

    workerLogger.info({
      userId,
      typesWithConfig: otIdsWithConfig.length,
      excludedLinkTypes: result.excludedLinkTypeIds.size,
    }, '🔵 [Neo4jSync] Loaded twin_sync_config');
  } catch (err: any) {
    // Non-fatal: if twin_sync_config column doesn't exist yet, sync everything
    workerLogger.warn({ userId, err: err.message },
      '⚠️ [Neo4jSync] Failed to load twin_sync_config — syncing all');
  }

  return result;
}
// Uses cursor-based pagination to handle arbitrarily large object counts.
// syncGen marks every touched node — cleanup deletes anything older.
// ============================================================================

async function syncObjectInstancesBatched(
  userId: string,
  syncGen: number,
  twinConfig: TwinSyncConfigMap,
): Promise<number> {
  let synced = 0;
  let offset = 0;

  while (true) {
    // v3.0.1 FIX: Removed `o.metadata` (does not exist).
    // Added `o.source_refs` which is the actual jsonb metadata column.
    // Use objects_resolved view to get merged dataset_row.data + property_overrides.
    // The view may not have source_refs, so we LEFT JOIN raw objects for geo data.
    const { rows } = await workerDb.query(
      `SELECT r.id, r.name, r.object_type_id, r.primary_key,
              r.properties, r.confidence,
              raw.source_refs
       FROM public.objects_resolved r
       LEFT JOIN public.objects raw ON raw.id = r.id
       WHERE r.user_id = $1 AND r.status = 'active'
       ORDER BY r.id
       LIMIT $2 OFFSET $3`,
      [userId, CFG.INSTANCE_BATCH_SIZE, offset],
    ).catch(() => workerDb.query(
      `SELECT o.id, o.name, o.object_type_id, o.primary_key,
              o.properties, o.source_refs, o.confidence
       FROM public.objects o
       WHERE o.user_id = $1 AND o.status = 'active'
       ORDER BY o.id
       LIMIT $2 OFFSET $3`,
      [userId, CFG.INSTANCE_BATCH_SIZE, offset],
    ));

    if (rows.length === 0) break;

    const batchParams = rows.map((row: any) => {
      // v3.0.2: Multi-source geo extraction with fallback chain.
      const { lat, lon } = extractGeoCoordinates(row.properties, row.source_refs);

      // v3.1: Filter properties based on twin_sync_config
      let props = row.properties;
      const excludedCols = twinConfig.excludedColumns.get(row.object_type_id);
      if (excludedCols && excludedCols.size > 0 && props && typeof props === 'object') {
        const filtered: Record<string, any> = {};
        for (const [key, val] of Object.entries(props)) {
          if (!excludedCols.has(key)) filtered[key] = val;
        }
        props = filtered;
      }

      // Flatten properties into Neo4j-safe scalar map
      const flatProps: Record<string, any> = {};
      // Reserved keys that must NOT be overwritten by dataset properties
      const RESERVED_KEYS = new Set([
        'id', 'userId', 'objectTypeId', 'name', 'primaryKey',
        'propertiesJson', 'confidence', 'syncGen', 'lastSyncAt',
        'createdAt', 'location',
      ]);
      // props may be a string (JSON) or object — normalize
      let propsObj = props;
      if (typeof propsObj === 'string') {
        try { propsObj = JSON.parse(propsObj); } catch { propsObj = null; }
      }
      if (propsObj && typeof propsObj === 'object' && !Array.isArray(propsObj)) {
        for (const [key, val] of Object.entries(propsObj)) {
          if (val == null) continue;
          if (RESERVED_KEYS.has(key)) continue; // never overwrite node identity/meta
          // Only store scalars — Neo4j doesn't support nested objects as properties
          if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
            flatProps[key] = val;
          } else {
            flatProps[key] = JSON.stringify(val);
          }
        }
      }

      const sanitized = sanitizeParams({
        id: String(row.id),
        objectTypeId: row.object_type_id,
        name: row.name || 'Unnamed',
        primaryKey: row.primary_key || '',
        propertiesJson: safeJsonString(props),
        confidence: typeof row.confidence === 'number' ? row.confidence : 1.0,
        lat,
        lon,
      });
      // Keep flatProps as a raw map — sanitizeParams would stringify it
      sanitized.flatProps = flatProps;
      return sanitized;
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
         SET o += item.flatProps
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
             SET o += $flatProps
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
  twinConfig: TwinSyncConfigMap,
): Promise<number> {
  let synced = 0;
  let offset = 0;
  const excludedLtIds = twinConfig.excludedLinkTypeIds;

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

    // v3.1: Filter out link types excluded by twin_sync_config
    const filteredRows = excludedLtIds.size > 0
      ? rows.filter((row: any) => !excludedLtIds.has(row.link_type_id))
      : rows;

    const batchParams = filteredRows.map((row: any) => sanitizeParams({
      id: row.id,
      linkTypeId: row.link_type_id,
      sourceObjectId: row.source_object_id,
      targetObjectId: row.target_object_id,
      linkTypeName: row.link_type_name || '',
      displayName: row.link_display_name || row.link_type_name || '',
      confidence: typeof row.confidence === 'number' ? row.confidence : 1.0,
    }));

    // Skip Neo4j write if all rows in this page were excluded
    if (batchParams.length > 0) {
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

        synced += filteredRows.length;
      } catch (err: any) {
        workerLogger.error({
          userId, batchStart: offset, batchSize: filteredRows.length, err: err.message,
        }, '❌ [Neo4jSync] Object links batch failed — skipping batch');
      } finally {
        await session.close();
      }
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