// lib/workers/digital-twin.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin Worker v2.0 — Graph Engineering Orchestrator
// ═══════════════════════════════════════════════════════════════════
//
// PIPELINE:
//
//   Networker → net → Neo4jSyncWorker → ObjectType backbone (Neo4j)
//                                                ↓ chains
//                                      DigitalTwinWorker (THIS)
//                                                ↓
//                                  ┌─────────────┼─────────────┐
//                                  ↓             ↓             ↓
//                            Extraction    Connections    Compute
//                          (real facets   (cross-type    (Cypher
//                           → nodes)       discovery)     algorithms)
//                                  └─────────────┼─────────────┘
//                                                ↓
//                                           Analytics
//                                        (Cypher advanced)
//                                                ↓
//                                           Synthesis
//                                        (1 AI call, ~4K,
//                                         only if changed)
//                                                ↓
//                                         Living Digital Twin
//                                          in Neo4j Aura
//
// This worker is a LIGHTWEIGHT ORCHESTRATOR. It owns no algorithms.
// It delegates to five engines:
//
//   1. graph-extraction.ts   — Parse facet JSONs → native Neo4j nodes
//   2. graph-connections.ts  — Discover cross-type relationships (FK, deps, gravity)
//   3. graph-compute.ts      — Core metrics (centrality, community, health...)
//   4. graph-analytics.ts    — Advanced algorithms (PageRank, cascade, flow...)
//   5. graph-synthesis.ts    — ONE AI call for human narrative
//
// Cost: ~0 tokens if nothing changed, ~4K tokens when synthesis fires.
// Contrast: v1.0 burned ~38K tokens EVERY time.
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

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'digital-twin';

const CFG = {
  CONCURRENCY: 1,
  DEBOUNCE_MS: 20_000,       // 20s debounce — wait for sync to settle
};

// ============================================================================
// TYPES
// ============================================================================

export interface DigitalTwinJobData {
  userId: string;
  triggerType: 'sync_complete' | 'manual' | 'scheduled';
  forceRebuild?: boolean;    // Clear everything and rebuild from scratch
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
        attempts: 2,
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
  workerLogger.info(
    { jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '🧬 [Twin] Enqueued',
  );
  return job.id || jobId;
}

// ============================================================================
// JOB PROCESSOR — The Orchestrator
// ============================================================================

async function processJob(job: Job<DigitalTwinJobData>): Promise<void> {
  const { userId, triggerType, forceRebuild } = job.data;
  const t0 = Date.now();

  workerLogger.info(
    { jobId: job.id, userId, trigger: triggerType, forceRebuild: !!forceRebuild },
    '🧬 [Twin] Starting — graph engineering pipeline',
  );

  try {
    // ── Pre-check: Any ObjectTypes in Neo4j? ──
    const typeCheck = await neo4jQuery<{ count: number }>(
      `MATCH (ot:ObjectType {userId: $userId}) RETURN count(ot) AS count`,
      { userId },
      'READ',
    );
    const typeCount = toNum(typeCheck[0]?.count);

    if (typeCount === 0) {
      workerLogger.info({ userId }, '⏭️ [Twin] No ObjectTypes in Neo4j — skipping');
      return;
    }

    // ── Fingerprint check ──
    const currentFingerprint = await buildFingerprint(userId);
    const prevFingerprint = await getPreviousFingerprint(userId);

    if (!forceRebuild && triggerType !== 'manual' && currentFingerprint === prevFingerprint) {
      workerLogger.info({ userId }, '⏭️ [Twin] Fingerprint unchanged — skipping');
      return;
    }

    await job.updateProgress(5);

    // ══════════════════════════════════════════════════════════════
    // STEP 1: EXTRACTION — Parse facets → native Neo4j nodes
    // ══════════════════════════════════════════════════════════════

    if (forceRebuild) {
      await clearAllExtracted(userId);
    }

    const extraction = await extractGraphStructure(userId);
    const extractionChanged = extraction.processed > 0;

    workerLogger.info({
      userId,
      processed: extraction.processed,
      skipped: extraction.skipped,
      totalExtracted: extraction.segments + extraction.properties +
        extraction.linkPatterns + extraction.anomalies +
        extraction.crossBridges + extraction.dataSources,
    }, '🧬 [Twin] Step 1/5 — Extraction complete');

    await job.updateProgress(20);

    // ══════════════════════════════════════════════════════════════
    // STEP 2: CONNECTIONS — Discover cross-type relationships
    // ══════════════════════════════════════════════════════════════

    const connections = await discoverConnections(userId);

    workerLogger.info({
      userId,
      totalEdges: connections.totalEdgesCreated,
      fks: connections.inferredFKs,
      dependencies: connections.dependencies,
    }, '🧬 [Twin] Step 2/5 — Cross-type connections discovered');

    await job.updateProgress(35);

    // ══════════════════════════════════════════════════════════════
    // STEP 3: COMPUTE — Core metrics via pure Cypher
    // ══════════════════════════════════════════════════════════════

    const compute = await computeAllMetrics(userId);

    workerLogger.info({
      userId,
      communities: compute.communities,
      bridges: compute.bridges,
    }, '🧬 [Twin] Step 3/5 — Core metrics computed');

    await job.updateProgress(50);

    // ══════════════════════════════════════════════════════════════
    // STEP 4: ANALYTICS — Advanced algorithms via pure Cypher
    // ══════════════════════════════════════════════════════════════

    const analytics = await computeAllAnalytics(userId);
    const totalAnalyticsMs = analytics.reduce((s, a) => s + a.durationMs, 0);

    workerLogger.info({
      userId,
      algorithms: analytics.length,
      durationMs: totalAnalyticsMs,
    }, '🧬 [Twin] Step 4/5 — Advanced analytics computed');

    await job.updateProgress(75);

    // ══════════════════════════════════════════════════════════════
    // STEP 5: SYNTHESIS — AI narrative (conditional)
    // ══════════════════════════════════════════════════════════════
    //
    // Only synthesize if:
    //   - Extraction actually processed new types, OR
    //   - Manual trigger (user explicitly requested), OR
    //   - No previous synthesis exists

    const hasPrevSynthesis = await hasSynthesis(userId);
    const shouldSynthesize = extractionChanged || triggerType === 'manual' || !hasPrevSynthesis;

    let synthesized = false;
    if (shouldSynthesize) {
      synthesized = await synthesizeNarrative(userId);
      workerLogger.info({ userId, synthesized },
        '🧬 [Twin] Step 5/5 — Synthesis complete');
    } else {
      workerLogger.info({ userId },
        '⏭️ [Twin] Step 5/5 — Synthesis skipped (no material changes)');
    }

    await job.updateProgress(95);

    // ══════════════════════════════════════════════════════════════
    // PERSIST TWIN STATE
    // ══════════════════════════════════════════════════════════════

    await persistTwinState(userId, {
      fingerprint: currentFingerprint,
      extractionProcessed: extraction.processed,
      extractionSkipped: extraction.skipped,
      totalExtractedNodes: extraction.segments + extraction.properties +
        extraction.linkPatterns + extraction.anomalies +
        extraction.crossBridges + extraction.dataSources,
      connectionsDiscovered: connections.totalEdgesCreated,
      communities: compute.communities,
      analyticsRun: analytics.length,
      synthesized,
      durationMs: Date.now() - t0,
      triggerType,
    });

    await job.updateProgress(100);

    const durationMs = Date.now() - t0;
    workerLogger.info({
      userId, durationMs, typeCount,
      extractionProcessed: extraction.processed,
      extractedNodes: extraction.segments + extraction.properties +
        extraction.linkPatterns + extraction.anomalies +
        extraction.crossBridges + extraction.dataSources,
      connectionsDiscovered: connections.totalEdgesCreated,
      communities: compute.communities,
      analyticsRun: analytics.length,
      synthesized,
      tokensUsed: synthesized ? '~4K' : '0',
    }, '✅ [Twin] Digital twin is alive');

  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Twin] Failed');
    // Persist error state
    await persistTwinError(userId, err.message);
    throw err;
  }
}

// ============================================================================
// FINGERPRINT
// ============================================================================

async function buildFingerprint(userId: string): Promise<string> {
  const result = await neo4jQuery<{ id: string; gen: number }>(
    `MATCH (ot:ObjectType {userId: $userId})
     RETURN ot.id AS id, ot.generation AS gen
     ORDER BY ot.id`,
    { userId },
    'READ',
  );
  const gens = result.map(r => `${r.id}:${toNum(r.gen)}`).join(',');
  return `twin:${result.length}|${gens}`;
}

async function getPreviousFingerprint(userId: string): Promise<string | null> {
  const result = await neo4jQuery<{ fp: string }>(
    `MATCH (u:User {id: $userId})
     RETURN u.twinFingerprint AS fp`,
    { userId },
    'READ',
  );
  return result[0]?.fp || null;
}

async function hasSynthesis(userId: string): Promise<boolean> {
  const result = await neo4jQuery<{ s: string }>(
    `MATCH (u:User {id: $userId})
     RETURN u.twinSynthesis AS s`,
    { userId },
    'READ',
  );
  return !!result[0]?.s && result[0].s.length > 10;
}

// ============================================================================
// TWIN STATE PERSISTENCE (all on :User node in Neo4j)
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
}): Promise<void> {
  const session = getNeo4jSession('WRITE');
  try {
    await session.run(
      `MATCH (u:User {id: $userId})
       SET u.twinFingerprint = $fingerprint,
           u.twinStatus = 'alive',
           u.twinExtractionProcessed = $extractionProcessed,
           u.twinExtractionSkipped = $extractionSkipped,
           u.twinExtractedNodes = $totalExtractedNodes,
           u.twinConnectionsDiscovered = $connectionsDiscovered,
           u.twinCommunities = $communities,
           u.twinAnalyticsRun = $analyticsRun,
           u.twinSynthesized = $synthesized,
           u.twinDurationMs = $durationMs,
           u.twinTrigger = $triggerType,
           u.lastTwinAt = datetime()`,
      {
        userId,
        fingerprint: state.fingerprint,
        extractionProcessed: state.extractionProcessed,
        extractionSkipped: state.extractionSkipped,
        totalExtractedNodes: state.totalExtractedNodes,
        connectionsDiscovered: state.connectionsDiscovered,
        communities: state.communities,
        analyticsRun: state.analyticsRun,
        synthesized: state.synthesized,
        durationMs: state.durationMs,
        triggerType: state.triggerType,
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

  workerLogger.info('🧬 [Twin] Digital Twin Worker v2.0 started — graph engineering paradigm');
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