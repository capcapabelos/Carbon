// ═══════════════════════════════════════════════════════════════════
// lib/workers/action-executor.ts
//
// ACTION EXECUTOR — Ciro's Hands
// ═══════════════════════════════════════════════════════════════════
//
// PIPELINE:
//
//   User/Ciro requests action (chat or workflow)
//           ↓
//   API enqueues job with actionId + params
//           ↓
//   This Worker
//           ↓
//   ┌──────┴──────────────┐
//   ↓                     ↓
//   WorkspaceExecutor     interpretResult()
//   (run the action)      (LLM → domain narrative)
//           ↓                     ↓
//   Raw structured data    Human-readable response
//           ↓
//   ┌──────┴──────┐
//   ↓             ↓
//   Store in      Publish via
//   Supabase      Redis PubSub
//   (result log)  (real-time to chat)
//
// WHY A WORKER?
// - explain_pattern, generate_report, find_hidden_segments all call
//   LLMs that take 2-8 seconds. Can't block the API request.
// - With a worker, the API returns immediately with a jobId.
//   The frontend subscribes to ciro:actions:{userId} for results.
// - Workers retry on failure. API routes don't.
// - Workers have their own concurrency limiter. At scale, this
//   prevents 50 simultaneous LLM calls from one chatty user.
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue, QueueEvents } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { executeAction as executeWorkspaceAction } from '@/lib/workspace/executor';
import type { ActionResult } from '@/lib/workspace/types';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'ciro-actions';

const CFG = {
  CONCURRENCY: 4,
  /** LLM-powered actions get more time */
  TIMEOUT_MS: 60_000,
  /** Pubsub channel for real-time results */
  PUBSUB_CHANNEL: 'ciro:actions',
};

// ============================================================================
// TYPES
// ============================================================================

export interface ActionJobData {
  /** The workspace action to execute */
  actionId: string;
  /** Canvas context */
  canvasId: string;
  /** User who requested it */
  userId: string;
  /** Action parameters */
  params: Record<string, any>;
  /** How it was triggered */
  source: 'chat' | 'workflow' | 'proactive' | 'monitor';
  /** Original user message (for interpretResult) */
  userMessage?: string;
  /** Correlation ID for the chat UI to match request → response */
  correlationId?: string;
}

export interface ActionJobResult {
  actionId: string;
  canvasId: string;
  correlationId?: string;
  success: boolean;
  result: ActionResult;
  interpretedResponse?: string;
  elapsed: number;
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
        removeOnComplete: { age: 3600, count: 200 },
        removeOnFail: { age: 86400, count: 500 },
        attempts: 2,
        backoff: { type: 'exponential', delay: 5_000 },
      },
    });
  }
  return queue;
}

/**
 * Enqueue a workspace action for background execution.
 * Returns the jobId — frontend uses this to track completion.
 */
export async function enqueueAction(data: ActionJobData): Promise<string> {
  const q = getQueue();
  const jobId = `action-${data.actionId.split('.').pop()}-${Date.now()}`;

  // Determine priority from action category
  const priority = getActionPriority(data.actionId, data.source);

  const job = await q.add('execute', data, {
    jobId,
    priority,
  });

  workerLogger.info(
    { jobId: job.id, actionId: data.actionId, canvasId: data.canvasId, source: data.source },
    '⚡ [ActionExecutor] Enqueued',
  );
  return job.id || jobId;
}

/**
 * Enqueue and wait for the result (for synchronous API routes).
 * Uses Job.waitUntilFinished() with a timeout.
 */
export async function enqueueAndWait(
  data: ActionJobData,
  timeoutMs: number = CFG.TIMEOUT_MS,
): Promise<ActionJobResult | null> {
  const q = getQueue();
  const jobId = `action-sync-${data.actionId.split('.').pop()}-${Date.now()}`;
  const priority = getActionPriority(data.actionId, data.source);

  const job = await q.add('execute', data, { jobId, priority });

  const queueEvents = new QueueEvents(QUEUE_NAME, {
    connection: getRedisConnection(),
    prefix: 'bull',
  });

  try {
    const result = await job.waitUntilFinished(
      queueEvents,
      timeoutMs,
    );
    return result as ActionJobResult;
  } catch (err: any) {
    workerLogger.warn(
      { jobId, actionId: data.actionId, err: err.message },
      '⚡ [ActionExecutor] Timed out waiting for result',
    );
    return null;
  } finally {
    await queueEvents.close();
  }
}

function getActionPriority(actionId: string, source: string): number {
  // Chat-initiated actions are highest priority (user is waiting)
  if (source === 'chat') return 1;

  // Meta actions (consciousness-driven) are medium
  if (actionId.includes('.meta.')) return 2;

  // Workflow actions are normal
  if (source === 'workflow') return 3;

  // Proactive/scheduled are low priority
  return 4;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<ActionJobData>): Promise<ActionJobResult> {
  const { actionId, canvasId, userId, params, source, userMessage, correlationId } = job.data;
  const t0 = Date.now();

  workerLogger.info(
    { actionId, canvasId, source, jobId: job.id },
    '⚡ [ActionExecutor] Executing...',
  );

  // ── 1. Execute the workspace action ──
  let result: ActionResult;
  try {
    result = await executeWorkspaceAction(actionId, {
      canvasId,
      userId,
      params,
    });
  } catch (err: any) {
    workerLogger.error(
      { actionId, canvasId, err: err.message },
      '⚡ [ActionExecutor] Execution failed',
    );

    const failResult: ActionJobResult = {
      actionId,
      canvasId,
      correlationId,
      success: false,
      result: { success: false, summary: `Action failed: ${err.message}` },
      elapsed: Date.now() - t0,
    };

    // Still publish failure to frontend
    await publishResult(userId, failResult);
    return failResult;
  }

  // ── 2. Log the action for intent evolution ──
  await logAction(canvasId, userId, actionId, params, result.success);

  // ── 3. Trigger intent signal from action pattern ──
  await enqueueIntentSignal(canvasId, userId, actionId, params, result.success);

  // ── 4. Build job result ──
  const elapsed = Date.now() - t0;
  const jobResult: ActionJobResult = {
    actionId,
    canvasId,
    correlationId,
    success: result.success,
    result,
    elapsed,
  };

  // ── 5. Publish to frontend ──
  await publishResult(userId, jobResult);

  // ── 6. Log completion ──
  workerLogger.info({
    actionId,
    canvasId,
    success: result.success,
    elapsed,
    hasArtifacts: !!(result.artifacts?.length),
    followUps: result.suggestedFollowUps?.length || 0,
  }, `⚡ [ActionExecutor] Done in ${elapsed}ms`);

  return jobResult;
}

// ============================================================================
// ACTION LOGGING — For intent evolution and trust scoring
// ============================================================================

async function logAction(
  canvasId: string,
  userId: string,
  actionId: string,
  params: Record<string, any>,
  success: boolean,
): Promise<void> {
  try {
    const { supabaseAdmin } = await import('@/lib/db/client');
    await supabaseAdmin.from('canvas_action_log').insert({
      canvas_id: canvasId,
      user_id: userId,
      action_id: actionId,
      params: params,
      success,
      executed_at: new Date().toISOString(),
    });
  } catch {
    // Non-fatal — action logging is best-effort
  }
}

// ============================================================================
// INTENT SIGNAL — Feed action patterns to the intent system
// ============================================================================

async function enqueueIntentSignal(
  canvasId: string,
  userId: string,
  actionId: string,
  params: Record<string, any>,
  success: boolean,
): Promise<void> {
  try {
    // Lazy import to avoid circular deps
  //@ts-ignore
    const { enqueueIntentEvolution } = await import('./intent-evolution');
    await enqueueIntentEvolution({
      canvasId,
      userId,
      signalType: 'action_pattern',
      payload: { actionId, params, success },
    });
  } catch {
    // Non-fatal — intent evolution is best-effort
  }
}

// ============================================================================
// REAL-TIME FRONTEND PUSH
// ============================================================================

async function publishResult(userId: string, result: ActionJobResult): Promise<void> {
  try {
    const redis = getRedisConnection();
    const payload = JSON.stringify({
      type: 'action_result',
      ...result,
      timestamp: new Date().toISOString(),
    });

    await redis.publish(`${CFG.PUBSUB_CHANNEL}:${userId}`, payload);
  } catch {
    // PubSub failure is non-fatal
  }
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startActionExecutorWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
    limiter: {
      max: 20,
      duration: 60_000,  // Max 20 actions per minute
    },
  });

  worker.on('completed', (job, result) => {
    const r = result as ActionJobResult;
    workerLogger.info(
      { jobId: job.id, actionId: r?.actionId, elapsed: r?.elapsed },
      '⚡ [ActionExecutor] Done',
    );
  });

  worker.on('failed', (job, err) =>
    workerLogger.error(
      { jobId: job?.id, actionId: job?.data?.actionId, err: err.message },
      '⚡ [ActionExecutor] Failed',
    ),
  );

  worker.on('error', (err) =>
    workerLogger.error({ err }, '⚡ [ActionExecutor] Worker error'));

  workerLogger.info('⚡ [ActionExecutor] Worker started');
  return worker;
}

export async function stopActionExecutorWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startActionExecutorWorker;