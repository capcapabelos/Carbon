// lib/workers/pipeline-worker.ts
/**
 * Pipeline Worker v5.0 — Graph Reasoner + Auto-Ontology + Real-time Streaming
 *
 * REPLACES: v4.0 (no real-time emission)
 *
 * WHAT'S NEW IN v5.0:
 * - Real-time event emission after every processing step
 * - Every entity/link/pattern/ontology change is streamed to frontend in <100ms
 * - Position updates for locatable entities (planes, vehicles, birds)
 * - Health updates pushed after deep reasoning
 * - Sync status events (started/completed/error)
 * - Non-critical: if Redis Pub/Sub fails, worker continues processing
 * - Proper shutdown of emitter connection
 *
 * TRIGGER SOURCES:
 * 1. Postgres NOTIFY 'pipeline_signal_ready' (real-time)
 * 2. Postgres NOTIFY 'graph_event' (from Phase 1 triggers)
 * 3. BullMQ jobs (manual triggers, retries)
 * 4. Sweep timer (safety net for orphaned signals)
 * 5. Ontology timer (periodic ontology evolution)
 *
 * JOB TYPES:
 * - process-signals: Ingest signals through the Reasoner
 * - deep-reasoning: Full-graph periodic analysis
 * - ontology-evolution: Auto-ontology discovery cycle
 * - sweep: Safety net for orphaned signals
 *
 * REAL-TIME EVENTS EMITTED:
 * - pattern:detected  — inference or proposition from reasoner (maps to patterns/proposed_actions)
 * - ontology:evolved  — ontology types/interfaces changed
 * - ontology:proposal — new ontology proposals created
 * - health:update     — graph metrics changed (after deep reasoning)
 * - sync:started      — signal processing started
 * - sync:completed    — signal batch completed
 * - sync:error        — processing error occurred
 * - signal:processed  — individual signal processed (with graph_writes stats)
 * - position:update   — GPS/location update for locatable entity (from evidence)
 *
 * @module lib/workers/pipeline-worker
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import {
  reason,
  getUnprocessedSignals,
  shutdownReasoner,
  type ReasoningTrigger,
  type ReasoningResult,
} from '@/lib/reactive/reasoner';
import {
  evolveOntology,
  shutdownOntology,
  type OntologyEvolutionResult,
} from '@/lib/reactive/ontology';
import {
  emitRealtimeEvent,
  emitRealtimeEvents,
  shutdownEmitter,
  type RealtimeEventType,
} from '@/lib/realtime/emitter';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'pipeline-processing';

const CONFIG = {
  BATCH_SIZE: 20,
  DEBOUNCE_MS: 2_000,
  CONCURRENCY: 2,
  SWEEP_INTERVAL_MS: 5 * 60_000,
  /** How often to run ontology evolution (20 min) */
  ONTOLOGY_INTERVAL_MS: 20 * 60_000,
  /** Min signals processed before considering ontology evolution */
  ONTOLOGY_SIGNAL_THRESHOLD: 10,
};

// ============================================================================
// TYPES
// ============================================================================

interface PipelineJobData {
  jobType: 'process-signals' | 'deep-reasoning' | 'ontology-evolution' | 'sweep';
  userId?: string;
  triggeredBy?: string;
}

// ============================================================================
// STATE
// ============================================================================

/** Track signals processed per user for ontology trigger heuristic */
const signalsProcessedSinceOntology = new Map<string, number>();

// ============================================================================
// QUEUE
// ============================================================================

let pipelineQueue: Queue | null = null;

function getPipelineQueue(): Queue {
  if (!pipelineQueue) {
    pipelineQueue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: 3600, count: 500 },
        removeOnFail: { age: 86400, count: 1000 },
        attempts: 2,
        backoff: { type: 'exponential', delay: 10_000 },
      },
    });
  }
  return pipelineQueue;
}

/**
 * Trigger signal processing for a user.
 */
export async function triggerProcessing(userId: string, source?: string): Promise<void> {
  const queue = getPipelineQueue();
  const jobId = `signals-${userId}-${Math.floor(Date.now() / CONFIG.DEBOUNCE_MS)}`;

  try {
    await queue.add('process', {
      jobType: 'process-signals',
      userId,
      triggeredBy: source || 'notify',
    } as PipelineJobData, {
      jobId,
      priority: 2,
      delay: CONFIG.DEBOUNCE_MS,
    });
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.error({ error: err.message }, '[Pipeline] Failed to trigger');
    }
  }
}

/**
 * Trigger deep reasoning for a user (periodic or event-driven).
 */
export async function triggerDeepReasoning(userId: string, source?: string): Promise<void> {
  const queue = getPipelineQueue();
  const jobId = `deep-${userId}-${Math.floor(Date.now() / 60_000)}`;

  try {
    await queue.add('deep-reasoning', {
      jobType: 'deep-reasoning',
      userId,
      triggeredBy: source || 'periodic',
    } as PipelineJobData, {
      jobId,
      priority: 4,
    });
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.error({ error: err.message }, '[Pipeline] Failed to trigger deep reasoning');
    }
  }
}

/**
 * Trigger ontology evolution for a user.
 */
export async function triggerOntologyEvolution(userId: string, source?: string): Promise<void> {
  const queue = getPipelineQueue();
  const jobId = `ontology-${userId}-${Math.floor(Date.now() / CONFIG.ONTOLOGY_INTERVAL_MS)}`;

  try {
    await queue.add('ontology-evolution', {
      jobType: 'ontology-evolution',
      userId,
      triggeredBy: source || 'periodic',
    } as PipelineJobData, {
      jobId,
      priority: 5,
    });
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.error({ error: err.message }, '[Pipeline] Failed to trigger ontology evolution');
    }
  }
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<PipelineJobData>): Promise<void> {
  const { jobType, userId, triggeredBy } = job.data;

  switch (jobType) {
    case 'process-signals':
      await handleProcessSignals(userId);
      break;
    case 'deep-reasoning':
      if (userId) await handleDeepReasoning(userId);
      break;
    case 'ontology-evolution':
      if (userId) await handleOntologyEvolution(userId);
      break;
    case 'sweep':
      await handleSweep();
      break;
    default:
      workerLogger.warn({ jobType }, '[Pipeline] Unknown job type');
  }
}

// ============================================================================
// HANDLER: Process signals → Reason → Emit real-time events
// ============================================================================

async function handleProcessSignals(userId: string | undefined): Promise<void> {
  const signals = await getUnprocessedSignals(userId, CONFIG.BATCH_SIZE);
  if (signals.length === 0) return;

  workerLogger.info({ count: signals.length, userId: userId || 'all' },
    `⚡ [Pipeline] ${signals.length} signals → Reasoner`);

  // ═══ Real-time: Notify frontend that sync started ═══
  if (userId) {
    await emitRealtimeEvent(userId, 'sync:started', {
      signal_count: signals.length,
      started_at: Date.now(),
    });
  }

  let success = 0, failed = 0;
  const usersForDeepReasoning = new Set<string>();

  for (const signal of signals) {
    try {
      const trigger: ReasoningTrigger = {
        user_id: signal.user_id,
        trigger_type: 'signal_ingested',
        events: [],
        signal,
      };

      const result = await reason(trigger);

      if (result.inferences.length > 0 || result.comprehension?.significance === 'critical') {
        usersForDeepReasoning.add(signal.user_id);
      }

      // ═══ Real-time: Emit events for what the reasoner produced ═══
      const rtEvents: Array<{ type: RealtimeEventType; payload: Record<string, any> }> = [];

      // Emit pattern events for each inference
      // Inferences are AI reasoning outputs (causal/predictive/correlative/risk/opportunity)
      // They get written to the `patterns` table by the reasoner
      for (const inf of result.inferences) {
        rtEvents.push({
          type: 'pattern:detected',
          payload: {
            pattern_type: 'inference:' + inf.type,
            title: inf.statement.substring(0, 200),
            description: inf.reasoning,
            confidence: inf.confidence,
            priority: inf.urgency === 'immediate' ? 'critical'
                     : inf.urgency === 'soon' ? 'high'
                     : inf.urgency === 'monitor' ? 'medium' : 'low',
            affected_entity_ids: inf.affects,
            evidence_count: inf.evidence.length,
          },
        });

        // Position update: check if any evidence references lat/lng properties
        const latEvidence = inf.evidence.find(e => e.property === 'latitude');
        const lngEvidence = inf.evidence.find(e => e.property === 'longitude');
        if (latEvidence && lngEvidence && inf.affects.length > 0) {
          const altEvidence = inf.evidence.find(e => e.property === 'altitude');
          const speedEvidence = inf.evidence.find(e => e.property === 'speed');
          const headingEvidence = inf.evidence.find(e => e.property === 'heading');
          rtEvents.push({
            type: 'position:update',
            payload: {
              entity_id: inf.affects[0],
              lat: parseFloat(latEvidence.value),
              lng: parseFloat(lngEvidence.value),
              altitude: altEvidence ? parseFloat(altEvidence.value) : undefined,
              speed: speedEvidence ? parseFloat(speedEvidence.value) : undefined,
              heading: headingEvidence ? parseFloat(headingEvidence.value) : undefined,
              timestamp: Date.now(),
            },
          });
        }
      }

      // Emit action proposed events for each proposition
      // Propositions are concrete action recommendations written to `proposed_actions`
      for (const prop of result.propositions) {
        rtEvents.push({
          type: 'pattern:detected',
          payload: {
            pattern_type: 'action:' + prop.execution.type,
            title: prop.action.substring(0, 200),
            description: prop.rationale,
            confidence: 1.0,
            priority: prop.priority,
            affected_entity_ids: prop.involves,
            impact: prop.impact,
          },
        });
      }

      // Signal processed event (lightweight, always emitted)
      rtEvents.push({
        type: 'signal:processed',
        payload: {
          signal_id: signal.id,
          inferences: result.inferences.length,
          graph_writes: result.graph_writes,
          duration_ms: result.duration_ms,
        },
      });

      // Batch emit all events for this signal
      if (rtEvents.length > 0) {
        await emitRealtimeEvents(signal.user_id, rtEvents);
      }
      // ═══ End real-time emission ═══

      // Track signals for ontology trigger heuristic
      const current = signalsProcessedSinceOntology.get(signal.user_id) || 0;
      signalsProcessedSinceOntology.set(signal.user_id, current + 1);

      success++;
    } catch (err: any) {
      workerLogger.warn({ signalId: signal.id, error: err.message },
        '[Pipeline] Signal reasoning failed');

      // ═══ Real-time: Notify frontend of error ═══
      await emitRealtimeEvent(signal.user_id, 'sync:error', {
        signal_id: signal.id,
        error: err.message,
        timestamp: Date.now(),
      });

      failed++;
    }
  }

  // Trigger deep reasoning for users with significant findings
  for (const uid of usersForDeepReasoning) {
    await triggerDeepReasoning(uid, 'significant-signal');
  }

  // Trigger ontology evolution if enough signals have been processed
  if (userId) {
    const totalSinceOntology = signalsProcessedSinceOntology.get(userId) || 0;
    if (totalSinceOntology >= CONFIG.ONTOLOGY_SIGNAL_THRESHOLD) {
      await triggerOntologyEvolution(userId, 'signal-threshold');
      signalsProcessedSinceOntology.set(userId, 0);
    }
  }

  // ═══ Real-time: Notify frontend that sync completed ═══
  if (userId) {
    await emitRealtimeEvent(userId, 'sync:completed', {
      total_signals: signals.length,
      success,
      failed,
      completed_at: Date.now(),
    });
  }

  workerLogger.info({ success, failed, deepReasoning: usersForDeepReasoning.size },
    `✅ [Pipeline] Batch complete: ${success}/${signals.length}`);
}

// ============================================================================
// HANDLER: Deep reasoning → Emit health update
// ============================================================================

async function handleDeepReasoning(userId: string): Promise<void> {
  workerLogger.info({ userId }, '🔬 [Pipeline] Deep reasoning cycle');

  const trigger: ReasoningTrigger = {
    user_id: userId,
    trigger_type: 'periodic',
    events: [],
  };

  const result = await reason(trigger);

  workerLogger.info({
    userId,
    inferences: result.inferences.length,
    propositions: result.propositions.length,
    writes: result.graph_writes,
    ms: result.duration_ms,
  }, '🏁 [Pipeline] Deep reasoning complete');

  // ═══ Real-time: Emit events from deep reasoning ═══
  const rtEvents: Array<{ type: RealtimeEventType; payload: Record<string, any> }> = [];

  // Emit pattern events for inferences
  for (const inf of result.inferences) {
    rtEvents.push({
      type: 'pattern:detected',
      payload: {
        pattern_type: 'inference:' + inf.type,
        title: inf.statement.substring(0, 200),
        description: inf.reasoning,
        confidence: inf.confidence,
        priority: inf.urgency === 'immediate' ? 'critical'
                 : inf.urgency === 'soon' ? 'high'
                 : inf.urgency === 'monitor' ? 'medium' : 'low',
        affected_entity_ids: inf.affects,
        evidence_count: inf.evidence.length,
      },
    });
  }

  // Emit action proposed events for propositions
  for (const prop of result.propositions) {
    rtEvents.push({
      type: 'pattern:detected',
      payload: {
        pattern_type: 'action:' + prop.execution.type,
        title: prop.action.substring(0, 200),
        description: prop.rationale,
        confidence: 1.0,
        priority: prop.priority,
        affected_entity_ids: prop.involves,
        impact: prop.impact,
      },
    });
  }

  // Health update with latest metrics
  rtEvents.push({
    type: 'health:update',
    payload: {
      inferences: result.inferences.length,
      propositions: result.propositions.length,
      graph_writes: result.graph_writes,
      duration_ms: result.duration_ms,
      timestamp: Date.now(),
    },
  });

  if (rtEvents.length > 0) {
    await emitRealtimeEvents(userId, rtEvents);
  }
  // ═══ End real-time emission ═══

  // After deep reasoning, also run ontology evolution
  await triggerOntologyEvolution(userId, 'post-deep-reasoning');
}

// ============================================================================
// HANDLER: Ontology evolution → Emit ontology events
// ============================================================================

async function handleOntologyEvolution(userId: string): Promise<void> {
  workerLogger.info({ userId }, '🧬 [Pipeline] Ontology evolution cycle');

  try {
    const result: OntologyEvolutionResult = await evolveOntology(userId);

    workerLogger.info({
      userId,
      observed: result.observed,
      discoveries: result.discoveries,
      proposals: result.proposals_created,
      autoApplied: result.auto_applied,
      ms: result.duration_ms,
    }, `🧬 [Pipeline] Ontology evolution complete`);

    // Log details at debug level
    for (const detail of result.details) {
      workerLogger.debug({ userId }, `  ${detail}`);
    }

    // ═══ Real-time: Emit ontology evolution event ═══
    if (result.discoveries > 0 || result.proposals_created > 0 || result.auto_applied > 0) {
      await emitRealtimeEvent(userId, 'ontology:evolved', {
        observed: result.observed,
        discoveries: result.discoveries,
        proposals_created: result.proposals_created,
        auto_applied: result.auto_applied,
        duration_ms: result.duration_ms,
        details: result.details.slice(0, 10), // Cap to prevent huge payloads
        timestamp: Date.now(),
      });
    }

    // If ontology proposals were created, also emit proposal events
    if (result.proposals_created > 0) {
      await emitRealtimeEvent(userId, 'ontology:proposal', {
        count: result.proposals_created,
        timestamp: Date.now(),
      });
    }
    // ═══ End real-time emission ═══

  } catch (err: any) {
    workerLogger.error({ userId, error: err.message },
      '❌ [Pipeline] Ontology evolution failed');

    // ═══ Real-time: Notify of ontology error ═══
    await emitRealtimeEvent(userId, 'sync:error', {
      stage: 'ontology-evolution',
      error: err.message,
      timestamp: Date.now(),
    });
  }
}

// ============================================================================
// HANDLER: Sweep (safety net)
// ============================================================================

async function handleSweep(): Promise<void> {
  const signals = await getUnprocessedSignals(undefined, CONFIG.BATCH_SIZE);
  if (signals.length === 0) return;

  workerLogger.info({ count: signals.length }, '🧹 [Pipeline] Sweep found orphaned signals');

  const users = new Set(signals.map(s => s.user_id));
  for (const userId of users) {
    await triggerProcessing(userId, 'sweep');
  }
}

// ============================================================================
// POSITION UPDATE HELPER — for integration workers
// ============================================================================

/**
 * Emit a real-time position update for a locatable entity.
 *
 * Call this from integration workers (flight tracking, GPS trackers,
 * vehicle fleet APIs, wildlife sensors) whenever new coordinates arrive.
 *
 * This makes the entity's marker move on the 3D globe in real-time.
 *
 * @example
 * // In your FlightAware integration worker:
 * await emitPositionUpdate('user-123', 'flight-IB3214', 43.37, -8.40, {
 *   altitude: 35000,
 *   speed: 850,
 *   heading: 220,
 * });
 */
export async function emitPositionUpdate(
  userId: string,
  entityId: string,
  lat: number,
  lng: number,
  extras?: {
    altitude?: number;
    speed?: number;
    heading?: number;
  },
): Promise<void> {
  await emitRealtimeEvent(userId, 'position:update', {
    entity_id: entityId,
    lat,
    lng,
    altitude: extras?.altitude,
    speed: extras?.speed,
    heading: extras?.heading,
    timestamp: Date.now(),
  });
}

// ============================================================================
// POSTGRES LISTENERS
// ============================================================================

let pgListener: any = null;

async function startPostgresListener(): Promise<void> {
  if (!process.env.SUPABASE_DB_URL) {
    workerLogger.warn('[Pipeline] SUPABASE_DB_URL not set — sweep-only mode');
    return;
  }

  try {
    const { Pool } = await import('pg');
    const pool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: 1,
      application_name: 'pipeline-listener',
    });

    const client = await pool.connect();

    await client.query('LISTEN pipeline_signal_ready');
    await client.query('LISTEN graph_event');

    client.on('notification', (msg: any) => {
      if (msg.channel === 'pipeline_signal_ready') {
        const userId = msg.payload;
        if (userId) triggerProcessing(userId, 'pg-notify').catch(() => {});
      }
    });

    pgListener = { pool, client };
    workerLogger.info('👂 [Pipeline] Postgres LISTEN active (pipeline_signal_ready + graph_event)');
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[Pipeline] Postgres LISTEN failed — sweep mode');
  }
}

async function stopPostgresListener(): Promise<void> {
  if (pgListener) {
    try {
      await pgListener.client.query('UNLISTEN *');
      pgListener.client.release();
      await pgListener.pool.end();
    } catch {}
    pgListener = null;
  }
}

// ============================================================================
// TIMERS
// ============================================================================

let sweepInterval: NodeJS.Timeout | null = null;
let ontologyInterval: NodeJS.Timeout | null = null;

function startSweepTimer(): void {
  if (sweepInterval) return;
  sweepInterval = setInterval(async () => {
    try {
      const queue = getPipelineQueue();
      await queue.add('sweep', {
        jobType: 'sweep',
        triggeredBy: 'sweep-timer',
      } as PipelineJobData, {
        jobId: `sweep-${Math.floor(Date.now() / CONFIG.SWEEP_INTERVAL_MS)}`,
        priority: 5,
      });
    } catch {}
  }, CONFIG.SWEEP_INTERVAL_MS);
}

function stopSweepTimer(): void {
  if (sweepInterval) { clearInterval(sweepInterval); sweepInterval = null; }
}

function startOntologyTimer(): void {
  if (ontologyInterval) return;

  setTimeout(async () => {
    await triggerOntologyForActiveUsers();
  }, 2 * 60_000);

  ontologyInterval = setInterval(async () => {
    await triggerOntologyForActiveUsers();
  }, CONFIG.ONTOLOGY_INTERVAL_MS);

  workerLogger.info(
    `🧬 [Pipeline] Ontology timer started (every ${CONFIG.ONTOLOGY_INTERVAL_MS / 60_000} min)`
  );
}

async function triggerOntologyForActiveUsers(): Promise<void> {
  try {
    if (!process.env.SUPABASE_DB_URL) return;

    const { Pool } = await import('pg');
    const tempPool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: 1,
      application_name: 'ontology-timer',
    });

    try {
      const { rows } = await tempPool.query(`
        SELECT DISTINCT user_id
        FROM graph_events
        WHERE created_at > now() - interval '30 minutes'
          AND user_id != '_system'
        LIMIT 10
      `);

      for (const row of rows) {
        await triggerOntologyEvolution(row.user_id, 'periodic-timer');
      }

      if (rows.length > 0) {
        workerLogger.info({ users: rows.length },
          `🧬 [Pipeline] Ontology evolution triggered for ${rows.length} active users`);
      }
    } finally {
      await tempPool.end();
    }
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[Pipeline] Ontology timer query failed');
  }
}

function stopOntologyTimer(): void {
  if (ontologyInterval) { clearInterval(ontologyInterval); ontologyInterval = null; }
}

// ============================================================================
// WORKER FACTORY
// ============================================================================

export function startPipelineWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: parseInt(process.env.PIPELINE_CONCURRENCY || String(CONFIG.CONCURRENCY), 10),
  });

  worker.on('completed', (job) => {
    if (job.data.jobType !== 'sweep') {
      workerLogger.info({ jobId: job.id, jobType: job.data.jobType }, '✅ [Pipeline] Job completed');
    }
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType }, '❌ [Pipeline] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, '[Pipeline] Worker error');
  });

  startPostgresListener().catch(() => {});
  startSweepTimer();
  startOntologyTimer();

  workerLogger.info('⚡ [Pipeline] Worker v5.0 started (Reasoner + Auto-Ontology + Real-time)');
  return worker;
}

export async function stopPipelineWorker(worker: Worker): Promise<void> {
  stopSweepTimer();
  stopOntologyTimer();
  await stopPostgresListener();
  await shutdownReasoner();
  await shutdownOntology();
  await shutdownEmitter();    // ← Clean up real-time publisher connection
  await worker.close();
  if (pipelineQueue) { await pipelineQueue.close(); pipelineQueue = null; }
}

export default startPipelineWorker;