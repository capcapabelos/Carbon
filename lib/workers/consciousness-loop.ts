// ═══════════════════════════════════════════════════════════════════
// lib/workers/consciousness-loop.ts
//
// CONSCIOUSNESS LOOP — Ciro's Heartbeat
// ═══════════════════════════════════════════════════════════════════
//
// PIPELINE:
//
//   BullMQ Repeatable Job (every 5-15 min per active canvas)
//           ↓
//   computeAwareness() → AwarenessState
//           ↓
//   ┌──────┴──────┐
//   ↓             ↓
//   Check       Generate
//   Monitors    Proactive
//   Rules       Messages
//   ↓             ↓
//   Trigger     Store in
//   Alerts      Supabase
//   (if met)    (for UI)
//           ↓
//   Emit via Redis PubSub → Frontend (real-time)
//
// This is the worker that makes Ciro ALIVE.
// Without it, Ciro only reacts. With it, Ciro observes.
//
// SCHEDULING:
// - On canvas activity → enqueue immediate consciousness check
// - On canvas creation → start repeatable job (every 10 min)
// - On canvas idle (>24h) → pause repeatable, switch to 1h cadence
// - On canvas delete → remove repeatable job
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { neo4jQuery } from '@/lib/db/neo4j';
import { computeAwareness, type AwarenessState } from '@/lib/workspace/consciousness/ciro-consciousness';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'ciro-consciousness';

const CFG = {
  CONCURRENCY: 3,
  /** Default cadence for active canvases (ms) */
  ACTIVE_INTERVAL_MS: 10 * 60 * 1000,   // 10 min
  /** Cadence for idle canvases (ms) */
  IDLE_INTERVAL_MS: 60 * 60 * 1000,      // 1 hour
  /** Max proactive messages per cycle */
  MAX_MESSAGES_PER_CYCLE: 3,
  /** Redis pubsub channel for real-time frontend push */
  PUBSUB_CHANNEL: 'ciro:proactive',
};

// ============================================================================
// TYPES
// ============================================================================

export interface ConsciousnessJobData {
  canvasId: string;
  userId: string;
  trigger: 'scheduled' | 'activity' | 'data_change' | 'manual';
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
        removeOnComplete: { age: 1800, count: 50 },
        removeOnFail: { age: 86400, count: 100 },
        attempts: 1,  // Consciousness is best-effort, no retries
      },
    });
  }
  return queue;
}

/**
 * Enqueue an immediate consciousness check for a canvas.
 * Called when user interacts, data changes, or manually requested.
 */
export async function enqueueConsciousnessCheck(
  data: ConsciousnessJobData,
): Promise<string> {
  const q = getQueue();
  const jobId = `ciro-think-${data.canvasId}-${Date.now()}`;
  const job = await q.add('think', data, {
    jobId,
    priority: data.trigger === 'manual' ? 1 : data.trigger === 'activity' ? 2 : 3,
    // Deduplicate: if a check is already pending for this canvas, skip
    deduplication: { id: `think-${data.canvasId}` },
  });
  workerLogger.info(
    { jobId: job.id, canvasId: data.canvasId, trigger: data.trigger },
    '🧠 [Consciousness] Enqueued',
  );
  return job.id || jobId;
}

/**
 * Start a repeating consciousness loop for a canvas.
 * Called once when canvas is created or becomes active.
 */
export async function startConsciousnessLoop(
  canvasId: string,
  userId: string,
  intervalMs: number = CFG.ACTIVE_INTERVAL_MS,
): Promise<void> {
  const q = getQueue();
  const repeatJobId = `ciro-loop-${canvasId}`;

  // Remove existing repeat if any
  try {
    const existing = await q.getRepeatableJobs();
    const match = existing.find(j => j.id === repeatJobId);
    if (match) {
      await q.removeRepeatableByKey(match.key);
    }
  } catch {}

  await q.add('think', { canvasId, userId, trigger: 'scheduled' } as ConsciousnessJobData, {
    repeat: { every: intervalMs },
    jobId: repeatJobId,
    priority: 4,
  });

  workerLogger.info(
    { canvasId, intervalMs },
    `🧠 [Consciousness] Repeatable loop started (every ${Math.round(intervalMs / 60000)} min)`,
  );
}

/**
 * Stop the consciousness loop for a canvas.
 */
export async function stopConsciousnessLoop(canvasId: string): Promise<void> {
  const q = getQueue();
  const repeatJobId = `ciro-loop-${canvasId}`;

  try {
    const existing = await q.getRepeatableJobs();
    const match = existing.find(j => j.id === repeatJobId);
    if (match) {
      await q.removeRepeatableByKey(match.key);
      workerLogger.info({ canvasId }, '🧠 [Consciousness] Loop stopped');
    }
  } catch (err) {
    workerLogger.warn({ canvasId, err }, '🧠 [Consciousness] Could not stop loop');
  }
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<ConsciousnessJobData>): Promise<void> {
  const { canvasId, userId, trigger } = job.data;
  const t0 = Date.now();

  workerLogger.info(
    { canvasId, trigger, jobId: job.id },
    '🧠 [Consciousness] Thinking...',
  );

  // ── 1. Compute full awareness ──
  let awareness: AwarenessState;
  try {
    awareness = await computeAwareness(canvasId, userId);
  } catch (err: any) {
    workerLogger.error(
      { canvasId, err: err.message },
      '🧠 [Consciousness] Failed to compute awareness',
    );
    return;
  }

  // ── 2. Check monitor rules ──
  const alertsFired = await checkMonitorRules(canvasId, userId, awareness);

  // ── 3. Store proactive messages ──
  const messagesStored = await storeProactiveMessages(
    canvasId,
    userId,
    awareness.pendingMessages.slice(0, CFG.MAX_MESSAGES_PER_CYCLE),
  );

  // ── 4. Publish to frontend via Redis PubSub ──
  if (messagesStored > 0 || alertsFired > 0) {
    await publishToFrontend(canvasId, userId, awareness, alertsFired);
  }

  // ── 5. Log awareness summary ──
  const elapsed = Date.now() - t0;
  workerLogger.info({
    canvasId,
    trigger,
    elapsed,
    intentClarity: awareness.intentClarity,
    dataHealth: awareness.dataHealth,
    gaps: awareness.gaps.length,
    risks: awareness.risks.length,
    opportunities: awareness.opportunities.length,
    messages: messagesStored,
    alerts: alertsFired,
    status: awareness.selfAssessment.status,
  }, `🧠 [Consciousness] Done in ${elapsed}ms — status: ${awareness.selfAssessment.status}`);
}

// ============================================================================
// MONITOR RULE CHECKING
// ============================================================================

async function checkMonitorRules(
  canvasId: string,
  _userId: string,
  awareness: AwarenessState,
): Promise<number> {
  try {
    // Load active monitor rules
    const rules = await neo4jQuery<any>(
      `MATCH (c:Canvas {id: $canvasId})-[:HAS_MONITOR]->(mr:MonitorRule {enabled: true})
       RETURN mr.id AS id, mr.name AS name,
              mr.conditionJson AS condition, mr.severity AS severity,
              mr.messageTemplate AS template, mr.channel AS channel,
              mr.lastTriggered AS lastTriggered, mr.triggerCount AS triggerCount`,
      { canvasId }, 'READ',
    );

    if (rules.length === 0) return 0;

    let fired = 0;

    for (const rule of rules) {
      const condition = safeParse(rule.condition);
      const shouldTrigger = evaluateCondition(condition, awareness);

      if (shouldTrigger) {
        // Mark as triggered
        await neo4jQuery(
          `MATCH (mr:MonitorRule {id: $ruleId})
           SET mr.lastTriggered = datetime(),
               mr.triggerCount = COALESCE(mr.triggerCount, 0) + 1`,
          { ruleId: rule.id }, 'WRITE',
        );

        // TODO: Route to channel (slack, email, etc.)
        // For now, store as proactive message
        workerLogger.info(
          { canvasId, ruleId: rule.id, ruleName: rule.name, severity: rule.severity },
          `🔔 [Consciousness] Monitor triggered: ${rule.name}`,
        );
        fired++;
      }
    }

    return fired;
  } catch (err: any) {
    workerLogger.warn({ canvasId, err: err.message }, '🧠 [Consciousness] Monitor check failed');
    return 0;
  }
}

/**
 * Evaluate a monitor condition against the awareness state.
 * Basic implementation — checks metric against threshold.
 */
function evaluateCondition(
  condition: any,
  awareness: AwarenessState,
): boolean {
  if (!condition?.metric || condition.threshold === undefined) return false;

  let currentValue: number | null = null;

  // Map metric names to awareness values
  switch (condition.metric) {
    case 'anomaly_count':
      currentValue = awareness.observations.filter(o => o.type === 'anomaly').length;
      break;
    case 'data_health':
      currentValue = awareness.dataHealth;
      break;
    case 'gap_count':
      currentValue = awareness.gaps.length;
      break;
    case 'risk_count':
      currentValue = awareness.risks.length;
      break;
    case 'record_count':
      // Would need specific type — use total from types
      break;
    default:
      return false;
  }

  if (currentValue === null) return false;

  // Evaluate operator
  switch (condition.operator) {
    case 'gt': return currentValue > condition.threshold;
    case 'lt': return currentValue < condition.threshold;
    case 'eq': return currentValue === condition.threshold;
    case 'exceeds': return currentValue > condition.threshold;
    case 'drops_below': return currentValue < condition.threshold;
    default: return false;
  }
}

// ============================================================================
// PROACTIVE MESSAGE STORAGE
// ============================================================================

async function storeProactiveMessages(
  canvasId: string,
  userId: string,
  messages: any[],
): Promise<number> {
  if (messages.length === 0) return 0;

  try {
    const { supabaseAdmin } = await import('@/lib/db/client');

    const rows = messages.map(msg => ({
      canvas_id: canvasId,
      user_id: userId,
      message_id: msg.id,
      trigger: msg.trigger,
      priority: msg.priority,
      content: msg.content,
      choices: msg.choices || null,
      proposed_action: msg.proposedAction || null,
      seen: false,
      acted_on: false,
    }));

    const { error } = await supabaseAdmin
      .from('ciro_proactive_messages')
      .insert(rows);

    if (error) {
      workerLogger.warn({ canvasId, err: error.message }, '🧠 [Consciousness] Failed to store messages');
      return 0;
    }

    return messages.length;
  } catch (err: any) {
    workerLogger.warn({ canvasId, err: err.message }, '🧠 [Consciousness] Message storage error');
    return 0;
  }
}

// ============================================================================
// REAL-TIME FRONTEND PUSH
// ============================================================================

async function publishToFrontend(
  canvasId: string,
  userId: string,
  awareness: AwarenessState,
  alertsFired: number,
): Promise<void> {
  try {
    const redis = getRedisConnection();
    const payload = JSON.stringify({
      type: 'consciousness_update',
      canvasId,
      userId,
      timestamp: awareness.computedAt,
      summary: {
        status: awareness.selfAssessment.status,
        intentClarity: awareness.intentClarity,
        dataHealth: awareness.dataHealth,
        pendingMessages: awareness.pendingMessages.length,
        alertsFired,
        topMessage: awareness.pendingMessages[0]?.content || null,
      },
    });

    await redis.publish(`${CFG.PUBSUB_CHANNEL}:${userId}`, payload);
  } catch {
    // PubSub failure is non-fatal
  }
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startConsciousnessWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
    limiter: {
      max: 10,
      duration: 60_000, // Max 10 canvas checks per minute
    },
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '🧠 [Consciousness] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '🧠 [Consciousness] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '🧠 [Consciousness] Worker error'));

  workerLogger.info('🧠 [Consciousness] Worker started');
  return worker;
}

export async function stopConsciousnessWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startConsciousnessWorker;

// ============================================================================
// HELPERS
// ============================================================================

function safeParse(raw: any): any {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return {}; }
}