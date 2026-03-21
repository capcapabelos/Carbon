// lib/workers/digital-twin.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin Worker v7.1 — EMBEDDING-AWARE + KNOWLEDGE REACTOR
// ═══════════════════════════════════════════════════════════════════
//
// v7.1 CHANGES (from v7.0):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - Step 6 now increments scaffold_generation via the Knowledge
//     Sync Reactor after scaffold completes. This lets the frontend
//     detect fresh enriched Knowledge data via generation polling
//     instead of relying on heartbeat timers.
//   - Lazy import of notifyPipelineScaffoldComplete from reactor.
//
// v7.0 (retained): Embedding generation, vector indexes, all engines.
//
// ENGINE EXECUTION ORDER:
//   ┌─────────────────────────────────────────────────────────────┐
//   │  Extract (Segments, Properties, Anomalies from ObjectType) │
//   │    ↓                                                       │
//   │  Embeddings (Gemini vectors — delta-only, non-blocking)    │
//   │    ↓                                                       │
//   │  ┌─┴──────────────────────┐                                │
//   │  ↓                        ↓                                │
//   │  Connect v2.0             Compute v2.0                     │
//   │  (Real Link Stats,        (Type metrics +                  │
//   │   FK, Gravity,             Instance Degree,                │
//   │   Co-Paths, ...)           Communities, PageRank,           │
//   │                            Aggregates → ObjectType)         │
//   │  └─┬──────────────────────┘                                │
//   │    ↓                                                       │
//   │  Analytics (GDS or fallback)                               │
//   │    ↓                                                       │
//   │  Synthesis (AI narrative — if changes detected)            │
//   │    ↓                                                       │
//   │  Scaffold (Knowledge folders — non-blocking)               │
//   └─────────────────────────────────────────────────────────────┘
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { neo4jQuery, getNeo4jSession } from '@/lib/db/neo4j';

// Graph Engineering Engines
import { extractGraphStructure, clearAllExtracted } from '@/lib/neo4j/graph-extraction';
import { discoverConnections } from '@/lib/neo4j/graph-connections';
import { computeAllMetrics } from '@/lib/neo4j/graph-compute';
import { computeAllAnalytics } from '@/lib/neo4j/graph-analytics';
import { synthesizeNarrative } from '@/lib/neo4j/graph-synthesis';
import { embedAllNodes, ensureVectorIndexes } from '@/lib/neo4j/graph-embeddings';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'digital-twin';

const CFG = {
  /** Configurable concurrency — 1 is safe default, increase if Neo4j can handle it */
  CONCURRENCY: parseInt(process.env.TWIN_CONCURRENCY || '1', 10),
  DEBOUNCE_MS: 20_000,
};

// ============================================================================
// TYPES
// ============================================================================

export interface DigitalTwinJobData {
  userId: string;
  triggerType: 'sync_complete' | 'manual' | 'scheduled';
  forceRebuild?: boolean;
}

interface EngineResult {
  name: string;
  success: boolean;
  durationMs: number;
  data?: any;
  error?: string;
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

export async function enqueueDigitalTwinJob(data: DigitalTwinJobData): Promise<string> {
  const q = getQueue();
  const jobId = `twin-${data.userId}-${data.triggerType}-${Date.now()}`;
  const job = await q.add('weave', data, {
    jobId,
    priority: data.triggerType === 'manual' ? 1 : 3,
    delay: data.triggerType === 'manual' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '🧬 [Twin] Enqueued');
  return job.id || jobId;
}

// ============================================================================
// RESILIENT ENGINE RUNNER (unchanged)
// ============================================================================

async function runEngine<T>(
  name: string,
  userId: string,
  fn: () => Promise<T>,
): Promise<EngineResult> {
  const t0 = Date.now();
  try {
    const data = await fn();
    const durationMs = Date.now() - t0;
    workerLogger.info({ userId, engine: name, durationMs },
      `🧬 [Twin] Engine "${name}" complete`);
    return { name, success: true, durationMs, data };
  } catch (err: any) {
    const durationMs = Date.now() - t0;
    workerLogger.error({ userId, engine: name, durationMs, error: err.message },
      `⚠️ [Twin] Engine "${name}" failed — pipeline continues`);
    return { name, success: false, durationMs, error: err.message };
  }
}

// ============================================================================
// HELPER: Resolve twinProjectId (unchanged)
// ============================================================================

async function getTwinProjectId(userId: string): Promise<string | null> {
  const supabaseAdmin = (await import('@/lib/db/client')).default;
  const { data } = await supabaseAdmin
    .from('user_projects')
    .select('id')
    .eq('user_id', userId)
    .ilike('name', '%Digital Twin%')
    .order('created_at', { ascending: true })
    .limit(1)
    .single();
  return data?.id ?? null;
}

// ============================================================================
// JOB PROCESSOR — v6.0: Instance-aware fingerprint
// ============================================================================

async function processJob(job: Job<DigitalTwinJobData>): Promise<void> {
  const { userId, triggerType, forceRebuild } = job.data;
  const t0 = Date.now();
  const engineResults: EngineResult[] = [];

  workerLogger.info({
    jobId: job.id, userId, trigger: triggerType, forceRebuild: !!forceRebuild,
  }, '🧬 [Twin] Starting — resilient graph engineering pipeline');

  try {
    // ── Pre-check: Any ObjectTypes? ──
    const typeCheck = await neo4jQuery<{ count: number }>(
      `MATCH (ot:ObjectType {userId: $userId}) RETURN count(ot) AS count`,
      { userId }, 'READ',
    );
    const typeCount = toNum(typeCheck[0]?.count);

    if (typeCount === 0) {
      workerLogger.info({ userId }, '⏭️ [Twin] No ObjectTypes — skipping');
      return;
    }

    // v7.0: Ensure vector indexes exist (idempotent, tier-safe, key-gated)
    await ensureVectorIndexes();

    // ── Fingerprint check (v6.0: includes instance counts) ──
    const currentFingerprint = await buildFingerprint(userId);
    const prevFingerprint = await getPreviousFingerprint(userId);

    if (!forceRebuild && triggerType !== 'manual' && currentFingerprint === prevFingerprint) {
      workerLogger.info({ userId }, '⏭️ [Twin] Fingerprint unchanged — skipping');
      return;
    }

    await job.updateProgress(5);

    // ══════════════════════════════════════════════════════════════
    // STEP 1: EXTRACTION (must run first — creates base graph nodes)
    // ══════════════════════════════════════════════════════════════

    if (forceRebuild) {
      await clearAllExtracted(userId);
    }

    const extractionResult = await runEngine('extraction', userId, () =>
      extractGraphStructure(userId),
    );
    engineResults.push(extractionResult);

    const extraction = extractionResult.data;
    const extractionChanged = extractionResult.success && extraction?.processed > 0;

    await job.updateProgress(20);

    // ══════════════════════════════════════════════════════════════
    // STEP 1.5: EMBEDDINGS (vector embeddings for all twin nodes)
    //
    // Runs AFTER extraction so all nodes (Segments, Properties,
    // Anomalies, etc.) exist before being embedded. Delta-only:
    // skips nodes where embeddingAt >= lastSyncAt.
    //
    // Non-blocking: if GEMINI_API_KEY is not set, this step returns
    // { embedded: 0 } immediately. The twin works without embeddings
    // — they just unlock semantic search in the Cypher Workspace.
    // ══════════════════════════════════════════════════════════════

    const embeddingResult = await runEngine('embeddings', userId, () =>
      embedAllNodes(userId),
    );
    engineResults.push(embeddingResult);

    await job.updateProgress(28);

    // ══════════════════════════════════════════════════════════════
    // STEP 2+3: CONNECTIONS v2.0 + COMPUTE v2.0 (parallel)
    //
    // Connections v2.0: Real link stats + FK + Co-paths + all inference
    // Compute v2.0: Type metrics + Instance degree/communities/PR/aggregates
    //
    // Both read from Neo4j backbone and instance layers.
    // They write to different properties/edges — safe to run concurrently.
    // ══════════════════════════════════════════════════════════════

    const [connectionsResult, computeResult] = await Promise.all([
      runEngine('connections', userId, () => discoverConnections(userId)),
      runEngine('compute', userId, () => computeAllMetrics(userId)),
    ]);
    engineResults.push(connectionsResult, computeResult);

    await job.updateProgress(50);

    // ══════════════════════════════════════════════════════════════
    // STEP 4: ANALYTICS (depends on Compute metrics)
    // ══════════════════════════════════════════════════════════════

    const analyticsResult = await runEngine('analytics', userId, () =>
      computeAllAnalytics(userId),
    );
    engineResults.push(analyticsResult);

    await job.updateProgress(65);

    // ══════════════════════════════════════════════════════════════
    // STEP 5: SYNTHESIS (only if changes, depends on all above)
    // ══════════════════════════════════════════════════════════════

    const hasPrevSynth = await hasSynthesis(userId);
    const shouldSynthesize = extractionChanged || triggerType === 'manual' || !hasPrevSynth;

    let synthesized = false;
    if (shouldSynthesize) {
      const synthesisResult = await runEngine('synthesis', userId, () =>
        synthesizeNarrative(userId),
      );
      engineResults.push(synthesisResult);
      synthesized = synthesisResult.success && !!synthesisResult.data;
    } else {
      workerLogger.info({ userId }, '⏭️ [Twin] Synthesis skipped (no material changes)');
    }

    await job.updateProgress(78);

    // ══════════════════════════════════════════════════════════════
    // PERSIST TWIN STATE — v6.0: includes instance metrics
    // ══════════════════════════════════════════════════════════════

    const successCount = engineResults.filter(e => e.success).length;
    const failCount = engineResults.filter(e => !e.success).length;

    // Read instance counts for state persistence
    const instanceStats = await neo4jQuery<{ instances: number; links: number }>(
      `MATCH (u:User {id: $userId})
       RETURN COALESCE(u.vitalInstanceCount, 0) AS instances,
              COALESCE(u.vitalRealLinkCount, 0) AS links`,
      { userId }, 'READ',
    );

    await persistTwinState(userId, {
      fingerprint: currentFingerprint,
      extractionProcessed: extraction?.processed || 0,
      extractionSkipped: extraction?.skipped || 0,
      totalExtractedNodes: extraction
        ? (extraction.segments || 0) + (extraction.properties || 0) +
          (extraction.linkPatterns || 0) + (extraction.anomalies || 0) +
          (extraction.crossBridges || 0) + (extraction.dataSources || 0)
        : 0,
      connectionsDiscovered: connectionsResult.data?.totalEdgesCreated || 0,
      communities: computeResult.data?.communities || 0,
      analyticsRun: analyticsResult.data?.length || 0,
      synthesized,
      durationMs: Date.now() - t0,
      triggerType,
      enginesSucceeded: successCount,
      enginesFailed: failCount,
      instanceCount: toNum(instanceStats[0]?.instances),
      realLinkCount: toNum(instanceStats[0]?.links),
      instanceDegreeComputed: computeResult.data?.instanceDegree || 0,
      instanceCommunitiesFound: computeResult.data?.instanceCommunities || 0,
      instancePageRankComputed: computeResult.data?.instancePageRank || 0,
      nodesEmbedded: embeddingResult.data?.embedded || 0,
    });

    await job.updateProgress(82);

    // ══════════════════════════════════════════════════════════════
    // STEP 6: KNOWLEDGE SCAFFOLD (non-blocking, unchanged)
    // ══════════════════════════════════════════════════════════════

    try {
      const twinProjectId = await getTwinProjectId(userId);

      if (!twinProjectId) {
        workerLogger.warn({ userId },
          '📁 [Twin] Step 6 — No twin project found, skipping scaffold');
      } else {
        const { scaffoldTwinKnowledge } = await import('@/lib/ai/twin-scaffolder');
        const scaffoldResult = await scaffoldTwinKnowledge(userId, twinProjectId, extractionChanged);

        // ── v7.1: Bump scaffold generation so frontend detects fresh data ──
        try {
          const { notifyPipelineScaffoldComplete } = await import(
            '@/lib/ai/knowledge-sync-reactor'
          );
          await notifyPipelineScaffoldComplete(userId);
        } catch (genErr: any) {
          workerLogger.warn({ userId, err: genErr.message },
            '📁 [Twin] Step 6 — Generation bump failed (non-fatal)');
        }

        workerLogger.info({
          userId, projectId: twinProjectId,
          foldersCreated: scaffoldResult.foldersCreated,
          snippetsCreated: scaffoldResult.snippetsCreated,
          total: scaffoldResult.totalItems,
          durationMs: scaffoldResult.durationMs,
        }, '📁 [Twin] Step 6 — Knowledge scaffold synced');
      }
    } catch (err) {
      workerLogger.warn({ userId, err },
        '📁 [Twin] Step 6 — Scaffold failed (twin still operational)');
    }

    await job.updateProgress(100);

    const durationMs = Date.now() - t0;
    workerLogger.info({
      userId, durationMs, typeCount,
      instanceCount: toNum(instanceStats[0]?.instances),
      realLinkCount: toNum(instanceStats[0]?.links),
      nodesEmbedded: embeddingResult.data?.embedded || 0,
      engines: engineResults.map(e => `${e.name}:${e.success ? '✓' : '✗'}(${e.durationMs}ms)`).join(', '),
      enginesOk: successCount,
      enginesFailed: failCount,
      synthesized,
    }, `✅ [Twin] Digital twin alive — ${successCount}/${engineResults.length} engines succeeded`);

  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Twin] Failed (infrastructure)');
    await persistTwinError(userId, err.message);
    throw err;
  }
}

// ============================================================================
// FINGERPRINT — v6.0: Instance-aware
//
// The fingerprint now captures THREE layers:
//   1. ObjectType count + generations (type-level changes)
//   2. Object instance count per type (instance additions/deletions)
//   3. LINKED_TO edge count (relationship changes)
//
// Any change in objects, links, or type generations triggers a rebuild.
// This is cheap — 2 Cypher queries that use indexes.
// ============================================================================

async function buildFingerprint(userId: string): Promise<string> {
  // ── Type-level: id + generation ──
  const typeResult = await neo4jQuery<{ id: string; gen: number }>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.generation AS gen
     ORDER BY ot.id`,
    { userId }, 'READ',
  );
  const typeGens = typeResult.map(r => `${r.id}:${toNum(r.gen)}`).join(',');

  // ── Instance-level: count of objects + links per type ──
  const instanceResult = await neo4jQuery<{ typeId: string; objCount: number; linkCount: number }>(
    `MATCH (ot:ObjectType {userId: $userId})
     OPTIONAL MATCH (o:Object {userId: $userId, objectTypeId: ot.id})
     WITH ot, count(o) AS objCount
     OPTIONAL MATCH (o2:Object {userId: $userId, objectTypeId: ot.id})-[r:LINKED_TO]->()
     WITH ot, objCount, count(r) AS linkCount
     RETURN ot.id AS typeId, objCount, linkCount
     ORDER BY ot.id`,
    { userId }, 'READ',
  );
  const instanceGens = instanceResult.map(r =>
    `${r.typeId}:${toNum(r.objCount)}o${toNum(r.linkCount)}l`
  ).join(',');

  return `twin:${typeResult.length}|${typeGens}|inst:${instanceGens}`;
}

async function getPreviousFingerprint(userId: string): Promise<string | null> {
  const result = await neo4jQuery<{ fp: string }>(
    `MATCH (u:User {id: $userId}) RETURN u.twinFingerprint AS fp`,
    { userId }, 'READ',
  );
  return result[0]?.fp || null;
}

async function hasSynthesis(userId: string): Promise<boolean> {
  const result = await neo4jQuery<{ s: string }>(
    `MATCH (u:User {id: $userId}) RETURN u.twinSynthesis AS s`,
    { userId }, 'READ',
  );
  return !!result[0]?.s && result[0].s.length > 10;
}

// ============================================================================
// TWIN STATE PERSISTENCE — v6.0: includes instance metrics
// ============================================================================

async function persistTwinState(userId: string, state: {
  fingerprint: string;
  extractionProcessed: number;
  extractionSkipped: number;
  totalExtractedNodes: number;
  connectionsDiscovered: number;
  communities: number;
  analyticsRun: number;
  synthesized: boolean;
  durationMs: number;
  triggerType: string;
  enginesSucceeded: number;
  enginesFailed: number;
  instanceCount: number;
  realLinkCount: number;
  instanceDegreeComputed: number;
  instanceCommunitiesFound: number;
  instancePageRankComputed: number;
  nodesEmbedded: number;
}): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (u:User {id: $userId})
       SET u.twinFingerprint = $fingerprint,
           u.twinStatus = $status,
           u.twinExtractionProcessed = $extractionProcessed,
           u.twinExtractionSkipped = $extractionSkipped,
           u.twinExtractedNodes = $totalExtractedNodes,
           u.twinConnectionsDiscovered = $connectionsDiscovered,
           u.twinCommunities = $communities,
           u.twinAnalyticsRun = $analyticsRun,
           u.twinSynthesized = $synthesized,
           u.twinDurationMs = $durationMs,
           u.twinTrigger = $triggerType,
           u.twinEnginesOk = $enginesSucceeded,
           u.twinEnginesFailed = $enginesFailed,
           u.twinInstanceCount = $instanceCount,
           u.twinRealLinkCount = $realLinkCount,
           u.twinInstanceDegreeComputed = $instanceDegreeComputed,
           u.twinInstanceCommunitiesFound = $instanceCommunitiesFound,
           u.twinInstancePageRankComputed = $instancePageRankComputed,
           u.twinNodesEmbedded = $nodesEmbedded,
           u.lastTwinAt = datetime()`,
      {
        userId,
        fingerprint: state.fingerprint,
        status: state.enginesFailed > 0 ? 'degraded' : 'alive',
        extractionProcessed: state.extractionProcessed,
        extractionSkipped: state.extractionSkipped,
        totalExtractedNodes: state.totalExtractedNodes,
        connectionsDiscovered: state.connectionsDiscovered,
        communities: state.communities,
        analyticsRun: state.analyticsRun,
        synthesized: state.synthesized,
        durationMs: state.durationMs,
        triggerType: state.triggerType,
        enginesSucceeded: state.enginesSucceeded,
        enginesFailed: state.enginesFailed,
        instanceCount: state.instanceCount,
        realLinkCount: state.realLinkCount,
        instanceDegreeComputed: state.instanceDegreeComputed,
        instanceCommunitiesFound: state.instanceCommunitiesFound,
        instancePageRankComputed: state.instancePageRankComputed,
        nodesEmbedded: state.nodesEmbedded,
      },
    );
  } finally {
    await session.close();
  }
}

async function persistTwinError(userId: string, error: string): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (u:User {id: $userId})
       SET u.twinStatus = 'error',
           u.twinLastError = $error,
           u.lastTwinAt = datetime()`,
      { userId, error: error.slice(0, 500) },
    );
  } catch { /* swallow — best effort */ }
  finally {
    await session.close();
  }
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startDigitalTwinWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [Twin] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [Twin] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[Twin] Worker error'));

  workerLogger.info(`🧬 [Twin] Digital Twin Worker v7.0 started (resilient, instance-aware, embedding-aware, concurrency=${CFG.CONCURRENCY})`);
  return worker;
}

export async function stopDigitalTwinWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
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

export default startDigitalTwinWorker;