// lib/workers/pipeline-worker.ts
/**
 * Pipeline Worker v2.0 — Cortex-Driven Reactive Processing
 *
 * NOT a cron-based batch processor. This is an EVENT-DRIVEN system
 * that reacts to changes in real-time via Postgres LISTEN/NOTIFY.
 *
 * HOW IT WORKS:
 *
 * 1. TRIGGER SOURCES:
 *    a) Postgres NOTIFY 'pipeline_signal_ready' — fired by a DB trigger
 *       when data_signals gets an INSERT with processing_layer='ingested'.
 *       This means ZERO latency from ingestion to processing.
 *    b) BullMQ jobs — for manual triggers, retries, and deep analysis.
 *    c) Self-feeding — when the Cortex emits events during processing,
 *       some of those events trigger further processing (feedback loop).
 *
 * 2. PROCESSING:
 *    Each signal goes through the Cortex, which uses AI to decide
 *    which capabilities to activate. No fixed sequence.
 *
 * 3. FEEDBACK LOOP:
 *    Events emitted by the Cortex (object:created, anomaly:detected, etc.)
 *    can trigger deep analysis or further processing of related signals.
 *    The system is self-reinforcing — discoveries lead to more discoveries.
 *
 * 4. BACKPRESSURE:
 *    If too many signals arrive at once (bulk import), the system
 *    batches them and processes in priority order (communications first,
 *    then structured data, then DB profiles).
 *
 * INTEGRATION:
 * - Add to start-workers.ts (see patch instructions)
 * - Add PIPELINE_PROCESSING queue to definitions.ts
 * - Run the SQL trigger (see bottom of file)
 * - NO changes needed in existing workers
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import {
  processSignal,
  processBatch,
  runDeepAnalysis,
  getUnprocessedSignals,
  type CortexEvent,
} from '@/lib/pipeline/cortex';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'pipeline-processing';

const CONFIG = {
  /** Max signals to process per job */
  BATCH_SIZE: 30,
  /** How long to wait for more signals before processing (debounce) */
  DEBOUNCE_MS: 2_000,
  /** Max time to wait before forcing processing */
  MAX_WAIT_MS: 10_000,
  /** Concurrency for the BullMQ worker */
  CONCURRENCY: 2,
  /** How often to check for orphaned signals (safety net) */
  SWEEP_INTERVAL_MS: 5 * 60_000, // 5 minutes
};

// ============================================================================
// TYPES
// ============================================================================

interface PipelineJobData {
  jobType: 'process-signals' | 'deep-analysis' | 'react-to-event' | 'sweep';
  userId?: string;
  signalIds?: string[];
  event?: CortexEvent;
  triggeredBy?: string;
}

// ============================================================================
// QUEUE
// ============================================================================

let pipelineQueue: Queue | null = null;

export function getPipelineQueue(): Queue {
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
 * Trigger immediate signal processing for a user.
 * Called from Postgres NOTIFY listener or from other workers.
 */
export async function triggerProcessing(userId: string, source?: string): Promise<void> {
  const queue = getPipelineQueue();
  // Dedup: one job per user per 2 seconds (debounce)
  const jobId = `signals-${userId}-${Math.floor(Date.now() / CONFIG.DEBOUNCE_MS)}`;

  try {
    await queue.add('process', {
      jobType: 'process-signals',
      userId,
      triggeredBy: source || 'notify',
    } as PipelineJobData, {
      jobId,
      priority: 2,
      delay: CONFIG.DEBOUNCE_MS, // Wait a bit for more signals to accumulate
    });
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.error({ error: err.message }, '[Pipeline] Failed to trigger processing');
    }
    // Job already exists = another signal arrived within debounce window. Good — batch them.
  }
}

/**
 * Trigger deep analysis for a user.
 */
export async function triggerDeepAnalysis(userId: string, source?: string): Promise<void> {
  const queue = getPipelineQueue();
  const jobId = `deep-${userId}-${Math.floor(Date.now() / 60_000)}`; // Dedup per minute

  try {
    await queue.add('deep-analysis', {
      jobType: 'deep-analysis',
      userId,
      triggeredBy: source || 'cortex',
    } as PipelineJobData, {
      jobId,
      priority: 4, // Lower priority than signal processing
    });
  } catch (err: any) {
    if (!err.message?.includes('already exists')) {
      workerLogger.error({ error: err.message }, '[Pipeline] Failed to trigger deep analysis');
    }
  }
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<PipelineJobData>): Promise<void> {
  const { jobType, userId, event, triggeredBy } = job.data;

  switch (jobType) {
    case 'process-signals':
      await handleProcessSignals(userId, job);
      break;
    case 'deep-analysis':
      if (userId) await handleDeepAnalysis(userId);
      break;
    case 'react-to-event':
      if (event) await handleReactToEvent(event);
      break;
    case 'sweep':
      await handleSweep();
      break;
    default:
      workerLogger.warn({ jobType }, '[Pipeline] Unknown job type');
  }
}

// ============================================================================
// HANDLER: Process signals (L3→L5+)
// ============================================================================

async function handleProcessSignals(
  userId: string | undefined,
  job: Job<PipelineJobData>,
): Promise<void> {
  const signals = await getUnprocessedSignals(userId, CONFIG.BATCH_SIZE);

  if (signals.length === 0) {
    return; // Nothing to process — silent return
  }

  workerLogger.info({ count: signals.length, userId: userId || 'all' },
    `⚡ [Pipeline] Processing ${signals.length} signals`);

  const result = await processBatch(signals);

  workerLogger.info({
    total: result.total,
    success: result.success,
    failed: result.failed,
    events: result.events.length,
    deepUsers: result.deepAnalysisUsers.length,
    ms: result.durationMs,
  }, `✅ [Pipeline] Batch complete: ${result.success}/${result.total}`);

  // ── FEEDBACK LOOP: React to emitted events ──
  await propagateEvents(result.events);

  await job.updateProgress(100);
}

// ============================================================================
// HANDLER: Deep analysis (L6→L9)
// ============================================================================

async function handleDeepAnalysis(userId: string): Promise<void> {
  workerLogger.info({ userId }, '🔬 [Pipeline] Starting deep analysis');
  const results = await runDeepAnalysis(userId);
  workerLogger.info({ userId, ...results }, '🏁 [Pipeline] Deep analysis complete');
}

// ============================================================================
// HANDLER: React to Cortex events (feedback loop)
// ============================================================================

async function handleReactToEvent(event: CortexEvent): Promise<void> {
  switch (event.type) {
    case 'graph:grew':
      // Graph expanded significantly → run deep analysis
      if (event.payload.triggerDeepAnalysis) {
        await triggerDeepAnalysis(event.userId, 'graph-growth');
      }
      break;

    case 'anomaly:detected':
      // Anomaly found → run pattern analysis + recommendations
      await triggerDeepAnalysis(event.userId, 'anomaly-response');
      break;

    case 'pattern:confirmed':
      // Pattern confirmed → recommend actions
      await triggerDeepAnalysis(event.userId, 'pattern-confirmation');
      break;

    default:
      // Most events don't need reaction — they're informational
      break;
  }
}

// ============================================================================
// HANDLER: Sweep (safety net for orphaned signals)
// ============================================================================

async function handleSweep(): Promise<void> {
  const signals = await getUnprocessedSignals(undefined, CONFIG.BATCH_SIZE);

  if (signals.length === 0) return;

  workerLogger.info({ count: signals.length },
    '🧹 [Pipeline] Sweep found orphaned signals');

  // Group by user and trigger processing
  const users = new Set(signals.map(s => s.user_id));
  for (const userId of users) {
    await triggerProcessing(userId, 'sweep');
  }
}

// ============================================================================
// EVENT PROPAGATION
// ============================================================================

/**
 * Take events emitted by the Cortex and route them appropriately.
 * Some events trigger further processing (feedback loop).
 * Others are just logged for observability.
 */
async function propagateEvents(events: CortexEvent[]): Promise<void> {
  if (events.length === 0) return;

  const queue = getPipelineQueue();

  // Events that should trigger further processing
  const reactiveEvents = events.filter(e =>
    ['graph:grew', 'anomaly:detected', 'pattern:confirmed'].includes(e.type)
  );

  for (const event of reactiveEvents) {
    try {
      await queue.add(`react-${event.type}`, {
        jobType: 'react-to-event',
        userId: event.userId,
        event,
        triggeredBy: 'event-propagation',
      } as PipelineJobData, {
        priority: event.type === 'anomaly:detected' ? 1 : 3,
        delay: 5_000, // Small delay to let current batch finish
      });
    } catch {
      // Dedup — fine
    }
  }

  if (reactiveEvents.length > 0) {
    workerLogger.info({ count: reactiveEvents.length },
      `🔄 [Pipeline] Propagated ${reactiveEvents.length} reactive events`);
  }
}

// ============================================================================
// POSTGRES LISTEN/NOTIFY — Real-time trigger
// ============================================================================

let pgListener: any = null;

/**
 * Start listening for Postgres NOTIFY events.
 * When a new data_signal is inserted, a DB trigger fires
 * NOTIFY 'pipeline_signal_ready' with the user_id as payload.
 * We pick that up here and trigger immediate processing.
 *
 * REQUIRES: Run the SQL trigger at the bottom of this file.
 */
async function startPostgresListener(): Promise<void> {
  if (!process.env.SUPABASE_DB_URL) {
    workerLogger.warn('[Pipeline] SUPABASE_DB_URL not set — using sweep-only mode');
    return;
  }

  try {
    const { Pool } = await import('pg');
    const pool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      max: 1, // Single dedicated connection for LISTEN
      application_name: 'pipeline-listener',
    });

    const client = await pool.connect();
    await client.query('LISTEN pipeline_signal_ready');

    client.on('notification', (msg: any) => {
      const userId = msg.payload;
      if (userId) {
        triggerProcessing(userId, 'pg-notify').catch(() => {});
      }
    });

    pgListener = { pool, client };

    workerLogger.info('👂 [Pipeline] Postgres LISTEN active — real-time signal processing enabled');
  } catch (err: any) {
    workerLogger.warn({ error: err.message },
      '[Pipeline] Postgres LISTEN failed — falling back to sweep mode');
  }
}

async function stopPostgresListener(): Promise<void> {
  if (pgListener) {
    try {
      await pgListener.client.query('UNLISTEN pipeline_signal_ready');
      pgListener.client.release();
      await pgListener.pool.end();
    } catch {}
    pgListener = null;
  }
}

// ============================================================================
// SWEEP TIMER (safety net)
// ============================================================================

let sweepInterval: NodeJS.Timeout | null = null;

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
        priority: 5, // Lowest priority
      });
    } catch {}
  }, CONFIG.SWEEP_INTERVAL_MS);

  workerLogger.info({ intervalMs: CONFIG.SWEEP_INTERVAL_MS },
    '🧹 [Pipeline] Sweep timer started (safety net)');
}

function stopSweepTimer(): void {
  if (sweepInterval) {
    clearInterval(sweepInterval);
    sweepInterval = null;
  }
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
    if (job.data.jobType !== 'sweep') { // Don't log sweep completions
      workerLogger.info({ jobId: job.id, jobType: job.data.jobType },
        '✅ [Pipeline] Job completed');
    }
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType },
      '❌ [Pipeline] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, '[Pipeline] Worker error');
  });

  // Start real-time listener and sweep timer
  startPostgresListener().catch(() => {});
  startSweepTimer();

  workerLogger.info('⚡ [Pipeline] Worker started (Cortex-driven, event-reactive)');
  return worker;
}

export async function stopPipelineWorker(worker: Worker): Promise<void> {
  stopSweepTimer();
  await stopPostgresListener();
  await worker.close();
  if (pipelineQueue) {
    await pipelineQueue.close();
    pipelineQueue = null;
  }
}

export default startPipelineWorker;

// ============================================================================
// SQL: Postgres NOTIFY trigger
//
// Run this in your Supabase SQL editor to enable real-time triggering:
//
// CREATE OR REPLACE FUNCTION notify_pipeline_signal_ready()
// RETURNS TRIGGER AS $$
// BEGIN
//   IF NEW.processing_layer = 'ingested' OR NEW.processing_layer IS NULL THEN
//     PERFORM pg_notify('pipeline_signal_ready', NEW.user_id);
//   END IF;
//   RETURN NEW;
// END;
// $$ LANGUAGE plpgsql;
//
// DROP TRIGGER IF EXISTS trg_pipeline_signal_ready ON data_signals;
// CREATE TRIGGER trg_pipeline_signal_ready
//   AFTER INSERT ON data_signals
//   FOR EACH ROW
//   EXECUTE FUNCTION notify_pipeline_signal_ready();
//
// ============================================================================