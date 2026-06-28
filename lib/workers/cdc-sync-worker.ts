// lib/workers/cdc-sync-worker.ts
// BullMQ glue for the CDC activation engine (Phase A). The processing logic
// lives in ./cdc/activate.ts; this file only wires the queue, the worker, and
// the enqueue helper (mirrors the table-export-worker split). The live WAL tail
// (Phase B) is owned by the CDC manager (./cdc/cdc-manager.ts), not this queue.

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getCDCSyncQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { runActivation } from './cdc/activate';
import { runTeardown } from './cdc/teardown';

const LOG = '[CDCSyncWorker]';

export interface CdcSyncJobData {
  op?: 'activate' | 'teardown';
  runId?: string;      // required for 'activate'
  syncId: string;
}

/** Enqueue a CDC activation. jobId = runId makes it idempotent across rapid
 *  double-clicks (BullMQ no-ops a duplicate id). */
export async function enqueueCdcActivation(data: { runId: string; syncId: string }): Promise<string> {
  const queue = getCDCSyncQueue();
  await queue.add('activate', { op: 'activate', ...data }, { jobId: data.runId });
  workerLogger.info({ runId: data.runId, syncId: data.syncId }, `${LOG} activation enqueued`);
  return data.runId;
}

/** Enqueue a CDC teardown (drop slot/publication on the source + delete config). */
export async function enqueueCdcTeardown(syncId: string): Promise<void> {
  const queue = getCDCSyncQueue();
  await queue.add('teardown', { op: 'teardown', syncId }, { jobId: `cdc-teardown-${syncId}` });
  workerLogger.info({ syncId }, `${LOG} teardown enqueued`);
}

let worker: Worker | null = null;

export function startCdcSyncWorker(): Worker {
  worker = new Worker(
    QUEUE_NAMES.CDC_SYNC,
    async (job: Job<CdcSyncJobData>) => {
      if (job.data.op === 'teardown') {
        await runTeardown(job.data.syncId);
      } else if (job.data.runId) {
        await runActivation(job.data.runId, job.data.syncId);
      } else {
        workerLogger.warn({ jobId: job.id }, `${LOG} job missing runId for activate — skipping`);
      }
    },
    { connection: createRedisConnection(), concurrency: 2 },
  );
  worker.on('completed', (job) => workerLogger.info({ jobId: job.id }, `${LOG} job completed`));
  worker.on('failed', (job, err) => workerLogger.error({ jobId: job?.id, error: err?.message }, `${LOG} job failed`));
  workerLogger.info(`${LOG} Worker started (concurrency: 2)`);
  return worker;
}

export async function stopCdcSyncWorker(w?: Worker): Promise<void> {
  const target = w || worker;
  if (target) {
    await target.close();
    worker = null;
  }
}
