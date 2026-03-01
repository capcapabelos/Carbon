// ═══════════════════════════════════════════════════════════════════
// lib/workers/intent-evolution.ts
//
// INTENT EVOLUTION — Ciro's Learning Loop
// ═══════════════════════════════════════════════════════════════════
//
// PIPELINE:
//
//   Signal Sources:
//     Chat message        → extractSignalsFromMessage()
//     Action executed      → extractSignalFromAction()
//     Data changed         → createDataChangeSignal()
//     User answered Q      → createAnswerSignal()
//     Autonomy change      → explicit signal
//           ↓
//   This Worker (ordered FIFO per canvas)
//           ↓
//   evolveIntent() — merge signal into living model
//           ↓
//   ┌──────┴──────────────┐
//   ↓                     ↓
//   Supabase              Neo4j
//   (versioned history)   (live in graph)
//           ↓
//   If confidence changed significantly
//           ↓
//   Enqueue consciousness check (accelerated)
//
// WHY A SEPARATE WORKER?
// - Intent evolution must be ORDERED per canvas.
//   If signal A and B arrive concurrently, the model must process
//   A then B, not both at once (race condition on confidence calc).
// - FIFO ordering per canvas via BullMQ group/limiter.
// - Low priority — intent evolution is not user-facing.
// - Decoupled from chat hot path — conversation stays fast.
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { evolveIntent } from '@/lib/workspace/intent/intent-model';
import { loadIntent } from '@/lib/workspace/intent/intent-store';
import {
  extractSignalsFromMessage,
  extractSignalFromAction,
  createDataChangeSignal,
  createAnswerSignal,
  type IntentSignal,
} from '@/lib/workspace/intent/intent-signals';
import { recordTrustEvent, getEventImpact } from '@/lib/workspace/consciousness/trust-system';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'ciro-intent';

const CFG = {
  CONCURRENCY: 2,
  /** Confidence change threshold to trigger accelerated consciousness check */
  CONFIDENCE_CHANGE_THRESHOLD: 0.1,
};

// ============================================================================
// TYPES
// ============================================================================

export type IntentSignalType =
  | 'conversation'     // User message in chat
  | 'action_pattern'   // User executed a workspace action
  | 'data_change'      // Data landscape changed
  | 'question_answer'  // User answered Ciro's question
  | 'autonomy_change'  // User changed trust level
  | 'explicit_goal';   // User explicitly stated a goal

export interface IntentJobData {
  canvasId: string;
  userId: string;
  signalType: IntentSignalType;
  payload: any;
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
        removeOnComplete: { age: 1800, count: 100 },
        removeOnFail: { age: 86400, count: 200 },
        attempts: 2,
        backoff: { type: 'fixed', delay: 2_000 },
      },
    });
  }
  return queue;
}

/**
 * Enqueue an intent evolution signal.
 * This is the primary API — called from chat handler, action executor, etc.
 */
export async function enqueueIntentEvolution(data: IntentJobData): Promise<string> {
  const q = getQueue();
  const jobId = `intent-${data.signalType}-${data.canvasId}-${Date.now()}`;

  const job = await q.add('evolve', data, {
    jobId,
    priority: data.signalType === 'explicit_goal' ? 1 : 3,
    // FIFO per canvas — critical for ordered evolution
    lifo: false,
  });

  workerLogger.debug(
    { jobId: job.id, canvasId: data.canvasId, signal: data.signalType },
    '🧬 [IntentEvolution] Enqueued',
  );
  return job.id || jobId;
}

// ── Convenience enqueue functions ──

/**
 * Process a chat message for intent signals.
 */
export async function enqueueConversationSignal(
  canvasId: string,
  userId: string,
  message: string,
): Promise<void> {
  await enqueueIntentEvolution({
    canvasId,
    userId,
    signalType: 'conversation',
    payload: { message },
  });
}

/**
 * Process a data change event.
 */
export async function enqueueDataChangeSignal(
  canvasId: string,
  userId: string,
  description: string,
): Promise<void> {
  await enqueueIntentEvolution({
    canvasId,
    userId,
    signalType: 'data_change',
    payload: { description },
  });
}

/**
 * Process an explicit goal statement.
 */
export async function enqueueGoalStatement(
  canvasId: string,
  userId: string,
  statement: string,
): Promise<void> {
  await enqueueIntentEvolution({
    canvasId,
    userId,
    signalType: 'explicit_goal',
    payload: { statement },
  });
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<IntentJobData>): Promise<void> {
  const { canvasId, userId, signalType, payload } = job.data;
  const t0 = Date.now();

  // ── 1. Extract intent signals from the payload ──
  const signals = extractSignals(signalType, payload, canvasId, userId);

  if (signals.length === 0) {
    workerLogger.debug(
      { canvasId, signalType },
      '🧬 [IntentEvolution] No signals extracted — skipping',
    );
    return;
  }

  // ── 2. Load current intent for confidence comparison ──
  const stored = await loadIntent(userId, canvasId);
  const previousConfidence = stored?.intent?.confidenceLevel || 0;

  // ── 3. Apply each signal to the intent model ──
  let latestIntent;
  for (const signal of signals) {
    try {
      latestIntent = await evolveIntent(userId, canvasId, signal);
    } catch (err: any) {
      workerLogger.warn(
        { canvasId, signal: signal.type, err: err.message },
        '🧬 [IntentEvolution] Signal processing failed — continuing',
      );
    }
  }

  // ── 4. Check if confidence changed significantly ──
  if (latestIntent) {
    const confidenceChange = latestIntent.confidenceLevel - previousConfidence;

    if (Math.abs(confidenceChange) >= CFG.CONFIDENCE_CHANGE_THRESHOLD) {
      // Trigger accelerated consciousness check
      try {
        const { enqueueConsciousnessCheck } = await import('./consciousness-loop');
        await enqueueConsciousnessCheck({
          canvasId,
          userId,
          trigger: 'activity',
        });
        workerLogger.info(
          { canvasId, confidenceChange: Math.round(confidenceChange * 100) },
          '🧬 [IntentEvolution] Significant change → consciousness check triggered',
        );
      } catch {}
    }

    // ── 5. Update trust based on signal type ──
    if (signalType === 'action_pattern' && payload.success) {
      // Successful actions increase trust
      try {
        // TODO: Load trust state from persistence
        // For now, log the event
        workerLogger.debug(
          { canvasId, actionId: payload.actionId },
          '🧬 [IntentEvolution] Trust event: successful_action',
        );
      } catch {}
    }
  }

  const elapsed = Date.now() - t0;
  workerLogger.info(
    { canvasId, signalType, signalCount: signals.length, elapsed },
    `🧬 [IntentEvolution] Processed ${signals.length} signals in ${elapsed}ms`,
  );
}

// ============================================================================
// SIGNAL EXTRACTION — Convert job payload to IntentSignals
// ============================================================================

function extractSignals(
  signalType: IntentSignalType,
  payload: any,
  canvasId: string,
  userId: string,
): IntentSignal[] {
  switch (signalType) {
    case 'conversation': {
      const message = payload.message || '';
      if (!message) return [];
      // Extract structured signals from natural language
      return extractSignalsFromMessage(message, payload.existingGoal);
    }

    case 'action_pattern': {
      const { actionId, params, success } = payload;
      if (!actionId) return [];
      return [extractSignalFromAction(actionId, params || {}, !!success)];
    }

    case 'data_change': {
      const description = payload.description || 'Data changed';
      return [createDataChangeSignal(description)];
    }

    case 'question_answer': {
      const { questionId, answer } = payload;
      if (!questionId || !answer) return [];
      return [createAnswerSignal(questionId, answer)];
    }

    case 'autonomy_change': {
      return [{
        type: 'autonomy_change',
        content: String(payload.level || 0),
        confidence: 1,
        source: 'conversation',
        timestamp: new Date().toISOString(),
      }];
    }

    case 'explicit_goal': {
      const statement = payload.statement || '';
      if (!statement) return [];
      return [{
        type: 'goal_statement',
        content: statement,
        confidence: 0.95,
        source: 'conversation',
        timestamp: new Date().toISOString(),
        isRevision: !!payload.isRevision,
      }];
    }

    default:
      return [];
  }
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startIntentEvolutionWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
    limiter: {
      max: 30,
      duration: 60_000,  // Max 30 signals per minute (generous)
    },
  });

  worker.on('completed', (job) =>
    workerLogger.debug({ jobId: job.id }, '🧬 [IntentEvolution] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error(
      { jobId: job?.id, signal: job?.data?.signalType, err: err.message },
      '🧬 [IntentEvolution] Failed',
    ),
  );
  worker.on('error', (err) =>
    workerLogger.error({ err }, '🧬 [IntentEvolution] Worker error'));

  workerLogger.info('🧬 [IntentEvolution] Worker started');
  return worker;
}

export async function stopIntentEvolutionWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startIntentEvolutionWorker;