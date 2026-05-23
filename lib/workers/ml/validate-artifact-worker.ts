// lib/workers/ml/validate-artifact-worker.ts
//
// BullMQ glue for the artifact validation worker. The pipeline lives in
// `process-validate-artifact.ts` (no Bull/Redis imports → unit-testable).
// This file just wires production deps and registers the Worker.

import { Worker, Job } from 'bullmq';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { createRedisConnection } from '@/lib/queues/redis';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import {
  processValidateArtifact,
  ValidateArtifactTransientError,
  type ValidateArtifactJobData,
  type ValidateArtifactOutcome,
} from './process-validate-artifact';


function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`[validate-artifact] ${name} is required`);
  return value;
}


async function processJob(
  job: Job<ValidateArtifactJobData>,
): Promise<ValidateArtifactOutcome> {
  const { versionId, version, modelId } = job.data;
  workerLogger.info(
    { jobId: job.id, versionId, version, modelId, attempt: job.attemptsMade + 1 },
    '[ValidateArtifact] Job picked up',
  );

  const result = await processValidateArtifact(job.data, {
    db: supabaseAdmin,
    mlRunnerUrl: requireEnv('ML_RUNNER_URL'),
    mlRunnerToken: requireEnv('ML_RUNNER_TOKEN'),
  });

  workerLogger.info(
    { jobId: job.id, versionId, ok: result.ok, status: result.status },
    `[ValidateArtifact] ${result.ok ? '✅' : '❌'} ${result.status}`,
  );
  return result;
}


let validateArtifactWorker: Worker | null = null;


export function startValidateArtifactWorker(): Worker {
  validateArtifactWorker = new Worker<ValidateArtifactJobData>(
    QUEUE_NAMES.ML_VALIDATE_ARTIFACT,
    async (job) => processJob(job),
    {
      connection: createRedisConnection(),
      concurrency: Number(process.env.ML_VALIDATE_ARTIFACT_CONCURRENCY ?? 3),
    },
  );

  validateArtifactWorker.on('completed', (job, result) => {
    workerLogger.info({ jobId: job.id, ...result }, '[ValidateArtifact] Job completed');
  });

  validateArtifactWorker.on('failed', (job, err) => {
    const transient = err instanceof ValidateArtifactTransientError;
    workerLogger.error(
      {
        jobId: job?.id,
        versionId: job?.data?.versionId,
        error: err.message,
        transient,
        attemptsMade: job?.attemptsMade,
        attemptsMax: job?.opts?.attempts,
      },
      transient
        ? '[ValidateArtifact] Transient failure — BullMQ will retry'
        : '[ValidateArtifact] Job failed',
    );
  });

  workerLogger.info('🧪 [ValidateArtifact] Worker started');
  return validateArtifactWorker;
}


export async function stopValidateArtifactWorker(): Promise<void> {
  if (validateArtifactWorker) {
    await validateArtifactWorker.close();
    validateArtifactWorker = null;
  }
}
