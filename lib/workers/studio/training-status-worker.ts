// lib/workers/studio/training-status-worker.ts
/**
 * Training Status Poller Worker — Monitors fine-tuning jobs across providers
 *
 * This worker solves a key UX problem: the frontend needs live training
 * metrics (loss, progress, epoch) but shouldn't pass the user's API key
 * on every poll request. Instead:
 *
 *   1. When a training job starts, the API key is encrypted and stored
 *      temporarily in Redis (TTL: 24h) keyed by trainingRunId
 *   2. This worker runs every 30s, finds all active training runs,
 *      retrieves the cached API key, polls the provider, and updates
 *      the training run metadata in Supabase
 *   3. The frontend polls GET /api/studio/train (without apiKey) and
 *      gets the cached status from metadata — no API key needed
 *   4. When the job completes: persist key indefinitely (for Playground + Canvas Agent)
 *      When the job fails/cancels: clean up the key
 *      User manages their key via agent chat settings (remove, replace, etc.)
 *
 * ARCHITECTURE:
 * ┌──────────────────────────────────────────────────────────────────┐
 * │  studio-training-status (BullMQ Queue)                           │
 * │                                                                   │
 * │  Repeatable Job: every 30s                                        │
 * │    → Query Supabase for runs with status='training'               │
 * │    → For each: retrieve cached apiKey from Redis                  │
 * │    → Poll provider API for fresh status                           │
 * │    → Update project_files metadata with progress/metrics          │
 * │    → On completion: mark as 'ready', save model ID, extend key TTL │
 * │    → On failure: mark as 'failed', save error, delete key          │
 * │    → Clean up Redis key when job is terminal                      │
 * │                                                                   │
 * │  One-shot Job: 'poll-single'                                      │
 * │    → Poll a specific trainingRunId (triggered on demand)          │
 * └──────────────────────────────────────────────────────────────────┘
 *
 * SECURITY:
 *   - API keys are encrypted with AES-256-GCM before storing in Redis
 *   - Keys have a 24h TTL during training, persisted indefinitely on success
 *   - User manages keys via agent/playground settings; deleted on failure/cancel
 *   - Encryption key comes from TRAINING_KEY_SECRET env var
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import {
  getProvider,
  type ProviderName,
  type ExternalJobStatus,
  type TrainingJobStatus,
} from '@/lib/training/providers';
import crypto from 'crypto';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'studio-training-status';
const POLL_INTERVAL_MS = 30_000;          // 30 seconds
const API_KEY_TTL_SECONDS = 86_400;       // 24 hours
const API_KEY_PREFIX = 'training-key:';   // Redis key prefix
const MAX_CONSECUTIVE_ERRORS = 10;        // Stop polling after N consecutive errors

// Terminal states — stop polling when job reaches one of these
const TERMINAL_STATES: ExternalJobStatus[] = ['succeeded', 'failed', 'cancelled'];

// ============================================================================
// API KEY ENCRYPTION — AES-256-GCM
// ============================================================================

function getEncryptionKey(): Buffer {
  const secret = process.env.TRAINING_KEY_SECRET || process.env.NEXTAUTH_SECRET || 'default-dev-key-change-in-prod';
  // Derive a 32-byte key from the secret
  return crypto.createHash('sha256').update(secret).digest();
}

function encryptApiKey(apiKey: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Format: iv:authTag:encrypted (all base64)
  return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptApiKey(encryptedStr: string): string {
  const key = getEncryptionKey();
  const parts = encryptedStr.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted key format');

  const iv = Buffer.from(parts[0], 'base64');
  const authTag = Buffer.from(parts[1], 'base64');
  const encrypted = Buffer.from(parts[2], 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

// ============================================================================
// REDIS KEY MANAGEMENT
// ============================================================================

/**
 * Store an encrypted API key in Redis for a training run.
 * Called by the /api/studio/train POST handler after starting a job.
 */
export async function cacheApiKey(trainingRunId: string, apiKey: string): Promise<void> {
  const redis = getRedisConnection();
  const encrypted = encryptApiKey(apiKey);
  await redis.set(
    `${API_KEY_PREFIX}${trainingRunId}`,
    encrypted,
    'EX',
    API_KEY_TTL_SECONDS,
  );
}

/**
 * Retrieve and decrypt the API key for a training run.
 */
async function retrieveApiKey(trainingRunId: string): Promise<string | null> {
  const redis = getRedisConnection();
  const encrypted = await redis.get(`${API_KEY_PREFIX}${trainingRunId}`);
  if (!encrypted) return null;
  try {
    return decryptApiKey(encrypted);
  } catch (err) {
    workerLogger.error({ trainingRunId, error: (err as Error).message }, '[TrainStatus] Failed to decrypt API key');
    return null;
  }
}

/**
 * Delete the cached API key (called on job completion/failure).
 */
async function clearApiKey(trainingRunId: string): Promise<void> {
  const redis = getRedisConnection();
  await redis.del(`${API_KEY_PREFIX}${trainingRunId}`);
}

// ============================================================================
// QUEUE
// ============================================================================

let statusQueue: Queue | null = null;

export function getTrainingStatusQueue(): Queue {
  if (!statusQueue) {
    statusQueue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
  }
  return statusQueue;
}

/**
 * Start the repeatable polling schedule.
 * Called once from start-workers.ts on server boot.
 */
export async function startPollingSchedule(): Promise<void> {
  const queue = getTrainingStatusQueue();

  // Remove any existing repeatable jobs to avoid duplicates on restart
  const existing = await queue.getRepeatableJobs();
  for (const job of existing) {
    await queue.removeRepeatableByKey(job.key);
  }

  // Add the repeatable poll-all job
  await queue.add('poll-all', {}, {
    repeat: { every: POLL_INTERVAL_MS },
    removeOnComplete: { count: 5 },
    removeOnFail: { count: 10 },
  });

  workerLogger.info(`[TrainStatus] Polling schedule started (every ${POLL_INTERVAL_MS / 1000}s)`);
}

/**
 * Enqueue a one-shot poll for a specific training run.
 * Useful for immediate status check after starting a job.
 *
 * workspaceId is accepted for forward-compat — poll-single operates entirely
 * on project_files.metadata (no INSERTs), but we pass it through so future
 * downstream jobs can stamp workspace context if needed.
 */
export async function enqueuePollSingle(
  trainingRunId: string,
  userId: string,
  workspaceId?: string,
): Promise<void> {
  const queue = getTrainingStatusQueue();
  await queue.add('poll-single', { trainingRunId, userId, workspaceId }, {
    removeOnComplete: true,
    removeOnFail: { age: 300 },
    attempts: 2,
    backoff: { type: 'fixed', delay: 5000 },
  });
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job): Promise<{
  polled: number;
  updated: number;
  completed: number;
  failed: number;
}> {
  const result = { polled: 0, updated: 0, completed: 0, failed: 0 };

  if (job.name === 'poll-single') {
    // Poll a specific run
    const { trainingRunId, userId } = job.data;
    if (!trainingRunId || !userId) return result;

    const success = await pollTrainingRun(trainingRunId, userId);
    result.polled = 1;
    if (success) result.updated = 1;
    return result;
  }

  // poll-all: find all active training runs and poll each
  const { rows: activeRuns } = await workerDb.query(`
    SELECT id, created_by, metadata
    FROM project_files
    WHERE type = 'training_run'
      AND trash_status = 'active'
      AND metadata->>'status' = 'training'
      AND metadata->'training_job'->>'externalJobId' IS NOT NULL
    ORDER BY updated_at DESC
    LIMIT 50
  `);

  if (activeRuns.length === 0) return result;

  workerLogger.info({ count: activeRuns.length }, '[TrainStatus] Polling active training runs');

  for (const run of activeRuns) {
    result.polled++;
    try {
      const status = await pollTrainingRun(run.id, run.created_by);
      if (status === 'updated') result.updated++;
      else if (status === 'completed') result.completed++;
      else if (status === 'failed') result.failed++;
    } catch (err) {
      workerLogger.error({
        runId: run.id,
        error: (err as Error).message,
      }, '[TrainStatus] Error polling run');
    }
  }

  if (result.completed > 0 || result.failed > 0) {
    workerLogger.info(result, '[TrainStatus] Poll cycle complete');
  }

  return result;
}

// ============================================================================
// POLL A SINGLE TRAINING RUN
// ============================================================================

async function pollTrainingRun(
  trainingRunId: string,
  userId: string,
): Promise<'updated' | 'completed' | 'failed' | 'skipped' | 'no_key'> {
  // Fetch current metadata
  const { rows: [run] } = await workerDb.query(
    `SELECT metadata FROM project_files WHERE id = $1 AND created_by = $2`,
    [trainingRunId, userId],
  );

  if (!run?.metadata?.training_job?.externalJobId) return 'skipped';

  const meta = run.metadata;
  const job = meta.training_job;

  // Already in terminal state
  if (TERMINAL_STATES.includes(job.status)) return 'skipped';

  // Check consecutive error count
  const errorCount = job._consecutiveErrors || 0;
  if (errorCount >= MAX_CONSECUTIVE_ERRORS) {
    workerLogger.warn({ trainingRunId, errorCount }, '[TrainStatus] Max errors reached, stopping polls');
    return 'skipped';
  }

  // Retrieve cached API key
  const apiKey = await retrieveApiKey(trainingRunId);
  if (!apiKey) {
    workerLogger.warn({ trainingRunId }, '[TrainStatus] No cached API key, skipping');
    return 'no_key';
  }

  // Poll the provider
  let status: TrainingJobStatus;
  try {
    const provider = getProvider(job.provider as ProviderName);
    status = await provider.getJobStatus(job.externalJobId, apiKey);
  } catch (err) {
    // Increment error counter but don't fail the whole worker
    const updatedJob = {
      ...job,
      _consecutiveErrors: errorCount + 1,
      _lastError: (err as Error).message,
      _lastErrorAt: new Date().toISOString(),
    };
    await workerDb.query(
      `UPDATE project_files SET metadata = jsonb_set(metadata, '{training_job}', $1::jsonb), updated_at = NOW()
       WHERE id = $2 AND created_by = $3`,
      [JSON.stringify(updatedJob), trainingRunId, userId],
    );
    return 'failed';
  }

  // Build updated metadata
  const isTerminal = TERMINAL_STATES.includes(status.status);
  const now = new Date().toISOString();

  const updatedJob = {
    ...job,
    status: status.status,
    fineTunedModelId: status.fineTunedModelId || job.fineTunedModelId,
    metrics: status.metrics || job.metrics,
    trainedTokens: status.trainedTokens || job.trainedTokens,
    epochs: status.epochs || job.epochs,
    error: status.error || null,
    _consecutiveErrors: 0, // reset on success
    _lastPolledAt: now,
    ...(isTerminal ? { completedAt: now } : {}),
  };

  // Determine new run status
  let newRunStatus: string;
  if (status.status === 'succeeded') newRunStatus = 'ready';
  else if (status.status === 'failed' || status.status === 'cancelled') newRunStatus = 'failed';
  else newRunStatus = 'training';

  const updatedMeta = {
    ...meta,
    status: newRunStatus,
    progress: status.progress,
    training_job: updatedJob,
    ...(status.status === 'succeeded' ? {
      completed_at: now,
      metrics: {
        ...meta.metrics,
        fine_tuned_model_id: status.fineTunedModelId,
        training_loss: status.metrics?.trainingLoss,
        validation_loss: status.metrics?.validationLoss,
        trained_tokens: status.trainedTokens,
      },
    } : {}),
  };

  // Write to DB
  await workerDb.query(
    `UPDATE project_files SET metadata = $1::jsonb, updated_at = NOW()
     WHERE id = $2 AND created_by = $3`,
    [JSON.stringify(updatedMeta), trainingRunId, userId],
  );

  // API key lifecycle on terminal state:
  // - SUCCEEDED: KEEP the key INDEFINITELY — needed for Playground + Canvas Agent
  //   The user manages their key via the agent chat settings (re-enter, remove, etc.)
  // - FAILED/CANCELLED: DELETE the key (no longer useful)
  if (isTerminal) {
    if (status.status === 'succeeded') {
      // Remove TTL — key persists until user manually removes it or re-enters a new one
      try {
        const redis = getRedisConnection();
        const keyExists = await redis.exists(`${API_KEY_PREFIX}${trainingRunId}`);
        if (keyExists) {
          await redis.persist(`${API_KEY_PREFIX}${trainingRunId}`);
          workerLogger.info({ trainingRunId }, '[TrainStatus] API key persisted indefinitely for Playground/Agent use');
        }
      } catch (err) {
        workerLogger.warn({ trainingRunId, error: (err as Error).message }, '[TrainStatus] Failed to persist API key');
      }
    } else {
      // Failed or cancelled — clean up
      await clearApiKey(trainingRunId);
    }
    workerLogger.info({
      trainingRunId,
      status: status.status,
      modelId: status.fineTunedModelId,
      provider: job.provider,
    }, `[TrainStatus] Job ${status.status === 'succeeded' ? '✅ completed' : '❌ ' + status.status}`);
  }

  if (status.status === 'succeeded') return 'completed';
  if (status.status === 'failed' || status.status === 'cancelled') return 'failed';
  return 'updated';
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

let statusWorker: Worker | null = null;

export function startTrainingStatusWorker(): Worker {
  statusWorker = new Worker(
    QUEUE_NAME,
    async (job) => processJob(job),
    {
      connection: createRedisConnection(),
      concurrency: 1, // sequential polling to avoid rate limits
      limiter: {
        max: 2,
        duration: 1000, // max 2 jobs per second
      },
    },
  );

  statusWorker.on('completed', (job, result) => {
    if (result && (result.completed > 0 || result.failed > 0)) {
      workerLogger.info({
        jobName: job.name,
        ...result,
      }, '[TrainStatus] Poll job completed');
    }
  });

  statusWorker.on('failed', (job, err) => {
    workerLogger.error({
      jobId: job?.id,
      jobName: job?.name,
      error: err.message,
    }, '[TrainStatus] Poll job failed');
  });

  workerLogger.info('[TrainStatus] Worker started');
  return statusWorker;
}

export async function stopTrainingStatusWorker(): Promise<void> {
  if (statusWorker) {
    await statusWorker.close();
    statusWorker = null;
    workerLogger.info('[TrainStatus] Worker stopped');
  }
}
