// lib/workers/digital-twin.ts
// ═══════════════════════════════════════════════════════════════════
// Digital Twin Worker v8.0 — Native Supabase Engine
// ═══════════════════════════════════════════════════════════════════
//
// v8.0 CHANGES (from v7.1):
// ─────────────────────────────────────────────────────────────────
// REMOVED:
//   - All Neo4j dependencies (neo4jQuery, getNeo4jSession)
//   - All graph engine imports (extraction, compute, connections,
//     analytics, synthesis, embeddings)
//   - Neo4j fingerprinting and state persistence
//
// CHANGED:
//   - Fingerprinting reads from Supabase (object_types + objects counts)
//   - State persistence writes to Supabase user_twin_state table
//     (or user_projects metadata as fallback)
//   - Engine steps are no-ops pending Supabase-native implementations
//   - Knowledge scaffold step preserved (reads from Supabase)
//
// The DT pipeline is now a lightweight orchestrator. Heavy graph
// computation engines will be re-implemented as Supabase-native
// functions in future iterations.
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'digital-twin';

const CFG = {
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
// RESILIENT ENGINE RUNNER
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
// HELPER: Resolve twinProjectId
// ============================================================================

async function getTwinProjectId(userId: string): Promise<string | null> {
  const supabaseAdmin = (await import('@/lib/db/client')).default;
  const { data } = await supabaseAdmin
    .from('user_projects')
    .select('id')
    .eq('created_by', userId)
    .ilike('name', '%Digital Twin%')
    .order('created_at', { ascending: true })
    .limit(1)
    .single();
  return data?.id ?? null;
}

// ============================================================================
// SUPABASE HELPER
// ============================================================================

async function getSupabase() {
  return (await import('@/lib/db/client')).default;
}

// ============================================================================
// JOB PROCESSOR — v8.0: Supabase-native
// ============================================================================

async function processJob(job: Job<DigitalTwinJobData>): Promise<void> {
  const { userId, triggerType, forceRebuild } = job.data;
  const t0 = Date.now();
  const engineResults: EngineResult[] = [];
  const supabaseAdmin = await getSupabase();

  workerLogger.info({
    jobId: job.id, userId, trigger: triggerType, forceRebuild: !!forceRebuild,
  }, '🧬 [Twin] Starting — native Supabase pipeline');

  try {
    // ── Pre-check: Any ObjectTypes? ──
    const { count: typeCount } = await supabaseAdmin
      .from('object_types')
      .select('id', { count: 'exact', head: true })
      .eq('created_by', userId)
      .neq('status', 'archived');

    if (!typeCount || typeCount === 0) {
      workerLogger.info({ userId }, '⏭️ [Twin] No ObjectTypes — skipping');
      return;
    }

    // ── Fingerprint check ──
    const currentFingerprint = await buildFingerprint(userId, supabaseAdmin);
    const prevFingerprint = await getPreviousFingerprint(userId, supabaseAdmin);

    if (!forceRebuild && triggerType !== 'manual' && currentFingerprint === prevFingerprint) {
      workerLogger.info({ userId }, '⏭️ [Twin] Fingerprint unchanged — skipping');
      return;
    }

    await job.updateProgress(5);

    // ══════════════════════════════════════════════════════════════
    // STEP 1: EXTRACTION — no-op (Supabase twin-graph-download
    // creates extracted nodes on-the-fly from properties/link_types)
    // ══════════════════════════════════════════════════════════════

    const extractionResult: EngineResult = {
      name: 'extraction', success: true, durationMs: 0,
      data: { processed: typeCount, skipped: 0 },
    };
    engineResults.push(extractionResult);

    await job.updateProgress(20);

    // ══════════════════════════════════════════════════════════════
    // STEP 1.5: EMBEDDINGS — deferred (needs pgvector)
    // ══════════════════════════════════════════════════════════════

    const embeddingResult: EngineResult = {
      name: 'embeddings', success: true, durationMs: 0,
      data: { embedded: 0 },
    };
    engineResults.push(embeddingResult);

    await job.updateProgress(28);

    // ══════════════════════════════════════════════════════════════
    // STEP 2+3: CONNECTIONS + COMPUTE — basic Supabase metrics
    // ══════════════════════════════════════════════════════════════

    const [connectionsResult, computeResult] = await Promise.all([
      runEngine('connections', userId, async () => {
        // Count actual object_links per link_type pair
        const { count } = await supabaseAdmin
          .from('object_links')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId);
        return { totalEdgesCreated: count || 0 };
      }),
      runEngine('compute', userId, async () => {
        // No-op: computed metrics are deprecated.
        // Structural data (link_types, objects) is the source of truth.
        return { communities: 0 };
      }),
    ]);
    engineResults.push(connectionsResult, computeResult);

    await job.updateProgress(50);

    // ══════════════════════════════════════════════════════════════
    // STEP 4: ANALYTICS — deferred (complex graph algorithms)
    // ══════════════════════════════════════════════════════════════

    const analyticsResult: EngineResult = {
      name: 'analytics', success: true, durationMs: 0,
      data: [],
    };
    engineResults.push(analyticsResult);

    await job.updateProgress(65);

    // ══════════════════════════════════════════════════════════════
    // STEP 5: SYNTHESIS — deferred
    // ══════════════════════════════════════════════════════════════

    const synthesized = false;
    await job.updateProgress(78);

    // ══════════════════════════════════════════════════════════════
    // PERSIST TWIN STATE — Supabase
    // ══════════════════════════════════════════════════════════════

    const successCount = engineResults.filter(e => e.success).length;
    const failCount = engineResults.filter(e => !e.success).length;

    // Count instances and links
    const { count: instanceCount } = await supabaseAdmin
      .from('objects')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'active');

    const { count: realLinkCount } = await supabaseAdmin
      .from('object_links')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId);

    await persistTwinState(userId, supabaseAdmin, {
      fingerprint: currentFingerprint,
      durationMs: Date.now() - t0,
      triggerType,
      enginesSucceeded: successCount,
      enginesFailed: failCount,
      instanceCount: instanceCount || 0,
      realLinkCount: realLinkCount || 0,
    });

    await job.updateProgress(82);

    // ══════════════════════════════════════════════════════════════
    // STEP 6: KNOWLEDGE SCAFFOLD (unchanged)
    // ══════════════════════════════════════════════════════════════

    try {
      const twinProjectId = await getTwinProjectId(userId);

      if (!twinProjectId) {
        workerLogger.warn({ userId },
          '📁 [Twin] Step 6 — No twin project found, skipping scaffold');
      } else {
        const { scaffoldTwinKnowledge } = await import('@/lib/ai/twin-scaffolder');
        const extractionChanged = true;
        const scaffoldResult = await scaffoldTwinKnowledge(userId, twinProjectId, extractionChanged);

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
      instanceCount: instanceCount || 0,
      realLinkCount: realLinkCount || 0,
      engines: engineResults.map(e => `${e.name}:${e.success ? '✓' : '✗'}(${e.durationMs}ms)`).join(', '),
      enginesOk: successCount,
      enginesFailed: failCount,
      synthesized,
    }, `✅ [Twin] Digital twin alive — ${successCount}/${engineResults.length} engines succeeded`);

  } catch (err: any) {
    workerLogger.error({ userId, err: err.message }, '❌ [Twin] Failed (infrastructure)');
    throw err;
  }
}

// ============================================================================
// FINGERPRINT — v8.0: Supabase-native
// ============================================================================

async function buildFingerprint(userId: string, supabaseAdmin: any): Promise<string> {
  const { data: types } = await supabaseAdmin
    .from('object_types')
    .select('id, object_count, updated_at')
    .eq('created_by', userId)
    .neq('status', 'archived')
    .order('id');

  const typeGens = (types || []).map((t: any) =>
    `${t.id}:${t.object_count || 0}:${t.updated_at || ''}`
  ).join(',');

  const { count: linkCount } = await supabaseAdmin
    .from('object_links')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId);

  return `twin:${(types || []).length}|${typeGens}|links:${linkCount || 0}`;
}

async function getPreviousFingerprint(userId: string, supabaseAdmin: any): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('user_projects')
    .select('metadata')
    .eq('created_by', userId)
    .ilike('name', '%Digital Twin%')
    .limit(1)
    .single();
  return data?.metadata?.twinFingerprint || null;
}

// ============================================================================
// TWIN STATE PERSISTENCE — Supabase (via user_projects metadata)
// ============================================================================

async function persistTwinState(userId: string, supabaseAdmin: any, state: {
  fingerprint: string;
  durationMs: number;
  triggerType: string;
  enginesSucceeded: number;
  enginesFailed: number;
  instanceCount: number;
  realLinkCount: number;
}): Promise<void> {
  try {
    const { data: project } = await supabaseAdmin
      .from('user_projects')
      .select('id, metadata')
      .eq('created_by', userId)
      .ilike('name', '%Digital Twin%')
      .limit(1)
      .single();

    if (project) {
      const metadata = {
        ...(project.metadata || {}),
        twinFingerprint: state.fingerprint,
        twinStatus: state.enginesFailed > 0 ? 'degraded' : 'alive',
        twinDurationMs: state.durationMs,
        twinTrigger: state.triggerType,
        twinEnginesOk: state.enginesSucceeded,
        twinEnginesFailed: state.enginesFailed,
        twinInstanceCount: state.instanceCount,
        twinRealLinkCount: state.realLinkCount,
        lastTwinAt: new Date().toISOString(),
      };

      await supabaseAdmin
        .from('user_projects')
        .update({ metadata })
        .eq('id', project.id);
    }
  } catch (err: any) {
    workerLogger.warn({ userId, err: err.message }, '[Twin] State persistence failed (non-fatal)');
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

  workerLogger.info(`🧬 [Twin] Digital Twin Worker v8.0 started (Supabase-native, concurrency=${CFG.CONCURRENCY})`);
  return worker;
}

export async function stopDigitalTwinWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}
